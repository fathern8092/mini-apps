import { editFields, matches, richProposalSchema } from "../../../shared/recipe-edit-format.mjs";
import { ApiError } from "../shared/http.mjs";

const object = properties => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const array = (items, maxItems = 150) => ({ type: "array", items, maxItems });
const text = maxLength => ({ type: "string", minLength: 0, maxLength });
const number = { type: "integer", minimum: 1 };
const stepText = step => step.runs.map(run => run.text).join("");
const invalidEdit = () => new ApiError(502, "The suggestion couldn’t be applied without changing the original recipe. Try again.");

export const editActions = {
  titles: {
    schema: object({ titles: array(text(80)) }),
    instruction: "Return a short descriptive title for every step, in order, with no markup or punctuation at the end. Use a few words naming the actual task. Where a title already exists, repeat it exactly without the colon. The app adds bold formatting and the colon."
  },
  combine: {
    schema: object({ joinToPrevious: array(number) }),
    instruction: "Group only adjacent steps that describe the same cooking task and read well together verbatim. Return the 1-based numbers of steps to join to the previous step. Use an empty array if the steps are already well grouped."
  },
  expand: {
    schema: object({ splits: array(object({ step: number, startsWith: text(200) })) }),
    instruction: "Split compound steps at natural action boundaries. For each split, give the 1-based step number and quote the exact beginning of the new action, long enough to be unique within that step. Choose a word boundary, preferably a new sentence. Return an empty array if no splits are useful."
  },
  typos: {
    schema: object({ corrections: array(object({ line: number, before: text(80), after: text(80) }), 500) }),
    instruction: "Each line is part of an ingredient or a method step. Correct only unambiguous, small spelling errors (up to two letters inserted, deleted or replaced). Give its 1-based line number, the exact misspelled word and its corrected spelling. The correction applies to whole, case-sensitive occurrences in that line. Preserve regional spellings, ingredient names, measures and culinary terms. Skip anything ambiguous; an empty array is fine."
  }
};

// Visit ingredient text and styled step runs in the same order for both the prompt and its corrections.
function mapRecipeText(recipe, visit) {
  return {
    ingredients: recipe.ingredients.map(group => ({
      title: group.title ? visit(group.title) : "", items: group.items.map(line => visit(line))
    })),
    steps: recipe.steps.map(step => ({ runs: step.runs.map(run => ({ ...run, text: visit(run.text) })) }))
  };
}

export function actionInput(action, recipe, instruction) {
  if (action !== "typos") return { recipeName: recipe.title, instruction, steps: recipe.steps.map(stepText) };
  const lines = [];
  mapRecipeText(recipe, line => { lines.push(line); return line; });
  return { recipeName: recipe.title, instruction, lines };
}

function splitSteps(steps, splits) {
  const offsets = steps.map(() => []);
  for (const { step, startsWith } of splits) {
    if (step > steps.length || !startsWith.trim()) throw invalidEdit();
    const original = stepText(steps[step - 1]);
    const at = original.indexOf(startsWith);
    if (at <= 0 || at !== original.lastIndexOf(startsWith) || !/\s/u.test(original[at - 1]) || /^\s/u.test(startsWith)) throw invalidEdit();
    offsets[step - 1].push(at);
  }
  return steps.flatMap((step, index) => {
    const cuts = [...new Set(offsets[index])].sort((a, b) => a - b);
    if (!cuts.length) return [step];
    const parts = [];
    let runs = [], offset = 0, next = 0;
    for (const run of step.runs) {
      const end = offset + run.text.length;
      let start = 0;
      while (next < cuts.length && cuts[next] < end) {
        const cut = cuts[next++] - offset;
        if (cut > start) runs.push({ ...run, text: run.text.slice(start, cut) });
        parts.push({ runs }); runs = []; start = cut;
      }
      if (start < run.text.length) runs.push({ ...run, text: run.text.slice(start) });
      offset = end;
    }
    return [...parts, { runs }];
  });
}

const word = /^[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*$/u;
const words = /[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;
// A typo may transpose two letters. A wholesale word substitution needs a free-form edit.
function closeSpelling(before, after) {
  const a = Array.from(before.normalize("NFC").toLowerCase());
  const b = Array.from(after.normalize("NFC").toLowerCase());
  if (Math.abs(a.length - b.length) > 2) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++)
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
    previous = row;
  }
  return previous[b.length] <= 2;
}
function correctTypos(recipe, corrections) {
  const byLine = new Map();
  for (const { line, before, after } of corrections) {
    if (!word.test(before) || !word.test(after) || !closeSpelling(before, after)) throw invalidEdit();
    if (!byLine.has(line)) byLine.set(line, new Map());
    const changes = byLine.get(line);
    if (changes.has(before) && changes.get(before) !== after) throw invalidEdit();
    changes.set(before, after);
  }
  let line = 0;
  const result = mapRecipeText(recipe, original => {
    const changes = byLine.get(++line);
    if (!changes) return original;
    byLine.delete(line);
    const found = new Set();
    const corrected = original.replace(words, token => {
      if (!changes.has(token)) return token;
      found.add(token);
      return changes.get(token);
    });
    if (found.size !== changes.size) throw invalidEdit();
    return corrected;
  });
  if (byLine.size) throw invalidEdit();
  return result;
}

export function applyAction(action, recipe, suggestions) {
  if (!matches(suggestions, editActions[action].schema)) throw invalidEdit();
  let changes;
  if (action === "titles") {
    if (suggestions.titles.length !== recipe.steps.length) throw invalidEdit();
    changes = { steps: recipe.steps.map((step, i) => {
      const title = suggestions.titles[i].trim().replace(/[:：]+$/u, "").trimEnd();
      if (!title || /[\r\n:*]/u.test(title)) throw invalidEdit();
      const original = stepText(step);
      if (original.startsWith(title + ":") || original.startsWith(title + "\n")) {
        const hasColon = original.startsWith(title + ":");
        let remaining = title.length + Number(hasColon);
        const runs = step.runs.flatMap(run => {
          const n = Math.min(remaining, run.text.length);
          remaining -= n;
          if (!n) return [run];
          const heading = { ...run, bold: true, text: run.text.slice(0, n) + (!remaining && !hasColon ? ":" : "") };
          return n === run.text.length ? [heading] : [heading, { ...run, text: run.text.slice(n) }];
        });
        return { runs };
      }
      if (step.runs[0]?.bold && /^[^:\n]+:(?:\s|$)/u.test(step.runs[0].text)) return step;
      return { runs: [{ text: title + ":", bold: true, italic: false }, { text: " ", bold: false, italic: false }, ...step.runs] };
    }) };
  } else if (action === "combine") {
    const joins = new Set(suggestions.joinToPrevious);
    if ([...joins].some(n => n < 2 || n > recipe.steps.length)) throw invalidEdit();
    const steps = [];
    for (const [index, step] of recipe.steps.entries()) {
      if (joins.has(index + 1)) steps.at(-1).runs.push({ text: " ", bold: false, italic: false }, ...step.runs);
      else steps.push({ runs: [...step.runs] });
    }
    changes = { steps };
  } else if (action === "expand") changes = { steps: splitSteps(recipe.steps, suggestions.splits) };
  else changes = correctTypos(recipe, suggestions.corrections);
  const proposal = Object.fromEntries(editFields.map(key => [key, null]));
  for (const [key, value] of Object.entries(changes)) {
    if (JSON.stringify(value) !== JSON.stringify(recipe[key])) proposal[key] = value;
  }
  if (!matches(proposal, richProposalSchema)) throw invalidEdit();
  return proposal;
}
