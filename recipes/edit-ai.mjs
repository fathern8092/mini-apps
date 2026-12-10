import { editFields, richInputSchema, matches, richProposalSchema } from "../shared/recipe-edit-format.mjs?v=inline-steps";

const labels = {
  title: "Recipe name", servings: "Serves", totalTime: "Total time", tags: "Tags",
  ingredients: "Ingredients", steps: "Steps", notes: "Notes", cardColor: "Card colour", excludeFromMealPlans: "Meal plans", photo: "Photo"
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const commonActions = {
  titles: "Give each step a short bold title followed by a bold colon. Keep the original step text.",
  expand: "Break long, multi-action steps into shorter, single-action steps in chronological order. Keep all original instructions and details.",
  combine: "Combine related micro-steps into fewer, logical compound steps by cooking stage. Keep all original instructions and details.",
  group: "Group ingredients by recipe component. Keep every ingredient line, quantity and alternative.",
  metric: "Convert weights, volumes and temperatures to metric equivalents. Keep counts and leave uncertain conversions as written.",
  typos: "Correct clear spelling mistakes in ingredients and steps. Keep quantities and cooking details intact."
};

export async function suggestEdits(draft, instruction, signal, connection, model) {
  const recipe = Object.fromEntries(editFields.map(key => [key, draft[key] ?? ""]));
  recipe.steps = draft.steps.map(step => ({ runs: model.stepRuns(step).filter(run => run.text) }));
  const edit = { recipe, richSteps: true, instruction: instruction.trim() };
  // An exact standalone shortcut can use the Worker's detail-preserving operation.
  // Mixed or edited instructions go together in one free-form request.
  const action = ["titles", "expand", "combine", "typos"].find(key => commonActions[key] === edit.instruction);
  const body = action ? { ...edit, action } : edit;
  if (!matches(edit, richInputSchema) || new TextEncoder().encode(JSON.stringify(body)).length > 128 * 1024)
    throw new Error("This recipe or instruction is too long for AI editing. You can still edit it by hand.");
  const response = await connection.request("/recipes/edit", { method: "POST", body, signal, timeoutMs: 55000 });
  if (!response.ok) {
    const errors = { 401: "Check your AI access code in Mini Apps settings.", 403: "Check your AI connection in Mini Apps settings.",
      404: "Your connected AI service needs the recipe editing update.", 413: "This recipe is too long for AI editing.",
      429: "AI is busy or has reached its usage limit. Try again shortly.", 504: "AI took too long. Try again." };
    throw Object.assign(new Error(errors[response.status] || "AI couldn’t suggest changes this time. Try again."), { status: response.status });
  }
  const { proposal } = await response.json();
  if (!matches(proposal, richProposalSchema)) throw new Error("AI returned an incomplete edit. Try adjusting your instruction.");
  const changes = Object.fromEntries(editFields.filter(key => proposal[key] !== null).map(key => [key, proposal[key]]));
  return model.normalizeRecipe({ ...draft, ...changes });
}

const pending = (current, changes) => Object.keys(changes).filter(key => !same(current[key] ?? "", changes[key] ?? ""));
export async function saveReviewed(base, changes, { apiRequest, acceptCatalogue, model, storedPhoto }) {
  function read(data) {
    acceptCatalogue(data);
    const raw = data.recipes.find(item => item.id === base.id);
    const current = raw && model.normalizeCatalogue({ schemaVersion: 1, recipes: [raw] }, { shared: true }).recipes[0];
    if (!current) throw new Error("This recipe was removed from the cookbook.");
    return current;
  }
  const expected = Object.hasOwn(changes, "photo") ? { ...changes, photo: await storedPhoto(changes.photo) } : changes;
  const snapshot = await apiRequest("/api/recipes");
  const current = read(snapshot);
  const keys = pending(current, expected);
  if (!keys.length) return;
  const conflicts = keys.filter(key => !same(current[key] ?? "", base[key] ?? ""));
  if (conflicts.length) return { current, conflicts };
  const replacement = model.forSharedApi(model.normalizeRecipe({ ...current, ...changes }));
  try {
    const saved = await apiRequest("/api/recipes/import", { method: "POST", body: JSON.stringify({
      schemaVersion: 1, baseRevision: snapshot.revision, recipes: [replacement]
    }) });
    if (pending(read(saved), expected).length) throw new Error("Couldn’t confirm these changes. Your review is still here.");
  } catch (error) {
    if (error.status === 409 && error.catalogue) {
      const latest = read(error.catalogue);
      return { current: latest, conflicts: pending(latest, expected).filter(key => !same(latest[key] ?? "", base[key] ?? "")) };
    }
    if (!error.status || error.status >= 500) {
      // A lost acknowledgement can follow a successful write. Check once, without repeating it.
      const latest = await apiRequest("/api/recipes");
      if (!pending(read(latest), expected).length) return;
    }
    throw error;
  }
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function comparisonValue(key, value, model) {
  const box = element("div");
  if (key === "steps") {
    const list = element("ol");
    for (const step of value) {
      const row = element("li");
      window.RecipeFields.renderStep(row, step);
      list.append(row);
    }
    if (list.childElementCount) box.append(list);
  } else if (key === "ingredients") {
    for (const group of value) {
      if (group.title) box.append(element("strong", group.title));
      const list = element("ul");
      for (const line of group.items) list.append(element("li", line));
      box.append(list);
    }
  } else if (key === "excludeFromMealPlans") {
    box.textContent = value ? "Excluded" : "Included";
  } else if (key === "photo" && value) {
    const photo = element("img");
    photo.src = value.src; photo.alt = value.alt || "Recipe photo";
    box.append(photo);
  } else {
    const text = key === "cardColor" ? model.CARD_COLORS[value] : Array.isArray(value) ? value.join(" · ") : value;
    if (text) box.textContent = text;
  }
  if (!box.hasChildNodes()) box.textContent = "None";
  return box;
}

export function openEditAI({ original, draft, apiRequest, acceptCatalogue, model, storedPhoto, onSaved, applyToDraft, returnLabel = "Return to recipe" }) {
  const byId = id => document.getElementById("ai-edit-" + id);
  const dialog = byId("dialog"), prompt = byId("prompt"), status = byId("status");
  const title = byId("title"), save = byId("save"), suggest = byId("suggest");
  const shortcuts = byId("shortcuts"), clear = byId("clear");
  const actions = Array.from(shortcuts.querySelectorAll("[data-action]"), button => {
    const heading = button.textContent.trim() + ":";
    const instruction = commonActions[button.dataset.action];
    return { button, heading, instruction, line: heading + " " + instruction };
  });
  const maxLength = richInputSchema.properties.instruction.maxLength;
  let promptText = "";
  const connection = window.MiniAppsConnection;
  let base = original, proposed = null, controller = null, saving = false, selected = new Set();
  // Track only fields included in the original review, even if other fields change on the server.
  let fields = [], checkConnection = false;
  const listeners = new AbortController();
  const listen = (node, event, fn) => node.addEventListener(event, fn, { signal: listeners.signal });
  const say = message => { status.textContent = message; status.hidden = !message; };
  byId("help").textContent = applyToDraft ? "Choose which changes to apply to your draft."
    : !same(original, draft) ? "Your manual edits are included. Choose which changes to save." : "Choose which changes to save.";
  byId("close").setAttribute("aria-label", applyToDraft ? "Return to recipe draft" : returnLabel);
  const connected = () => connection.available();
  const setControls = () => {
    byId("connect").hidden = !!proposed || (connected() && !checkConnection);
    byId("connect-label").textContent = connected() ? "Check AI connection" : "Connect AI to edit recipes";
    byId("prompt-panel").hidden = !!proposed;
    byId("review").hidden = !proposed;
    byId("back").hidden = !proposed;
    byId("back").disabled = saving;
    byId("close").disabled = saving;
    suggest.hidden = !!proposed || !!controller || !connected();
    suggest.disabled = !promptText.trim() || promptText.length > maxLength || !navigator.onLine;
    shortcuts.disabled = !!controller;
    clear.hidden = !promptText.length;
    clear.disabled = !!controller;
    prompt.toggleAttribute("data-empty", !promptText.length);
    const lines = promptText.split("\n").map(line => line.trim());
    for (const action of actions)
      action.button.setAttribute("aria-pressed", String(lines.includes(action.line)));
    byId("stop").hidden = !controller;
    const editable = controller ? "false" : "plaintext-only";
    if (prompt.contentEditable !== editable) prompt.contentEditable = editable;
    prompt.setAttribute("aria-readonly", String(!!controller));
    save.hidden = !proposed;
    save.disabled = saving || !selected.size || (!applyToDraft && !navigator.onLine);
    save.textContent = applyToDraft ? "Apply to draft" : saving ? "Saving…" : "Save selected changes";
    title.textContent = proposed ? "Review recipe changes" : "Edit with AI";
    byId("choices").disabled = saving;
  };
  function renderComparison() {
    const choices = byId("choices");
    choices.replaceChildren();
    for (const key of fields) {
      const section = element("section");
      const label = element("label");
      const check = element("input");
      check.type = "checkbox"; check.checked = selected.has(key);
      check.addEventListener("change", () => {
        if (check.checked) selected.add(key); else selected.delete(key);
        setControls();
      });
      label.append(check, labels[key]);
      const sides = element("div"); sides.className = "edit-comparison";
      for (const [caption, value] of [["Current", base[key]], ["Suggested", proposed[key]]]) {
        const side = element("div");
        side.append(element("h4", caption), comparisonValue(key, value, model));
        sides.append(side);
      }
      section.append(label, sides); choices.append(section);
    }
  }
  function stop() {
    controller?.abort(); controller = null;
    say(""); setControls();
  }
  function close() {
    if (saving) return;
    stop(); dialog.close();
  }
  listen(dialog, "cancel", event => { event.preventDefault(); close(); });
  listen(byId("close"), "click", close);
  listen(byId("stop"), "click", stop);
  // Only rebuild headings for button actions. Native typing keeps its caret and composition.
  function setPrompt(text) {
    const fragment = document.createDocumentFragment();
    text.split("\n").forEach((line, index) => {
      if (index) fragment.append("\n");
      const action = actions.find(item => line.startsWith(item.heading));
      if (action) fragment.append(element("strong", action.heading), line.slice(action.heading.length));
      else fragment.append(line);
    });
    prompt.replaceChildren(fragment);
    promptText = text;
    say(""); setControls();
  }
  listen(prompt, "input", () => {
    const text = window.RecipeFields.readFormattedText(prompt).runs.map(run => run.text).join("");
    // A blank editing host may retain a caret line break after Select All / Delete.
    promptText = /^\n*$/.test(text) ? "" : text;
    say(promptText.length > maxLength ? "Shorten your prompt to 2,000 characters to continue." : "");
    setControls();
  });
  listen(clear, "click", () => { setPrompt(""); prompt.focus(); });
  listen(shortcuts, "click", event => {
    const button = event.target.closest("button[data-action]");
    if (!button || shortcuts.disabled) return;
    const action = actions.find(item => item.button === button);
    if (button.getAttribute("aria-pressed") === "true") {
      setPrompt(promptText.split("\n\n").flatMap(paragraph => {
        const remaining = paragraph.split("\n").filter(line => line.trim() !== action.line);
        return remaining.length ? [remaining.join("\n")] : [];
      }).join("\n\n"));
    } else {
      let next = promptText;
      if (next && !next.endsWith("\n\n")) next += next.endsWith("\n") ? "\n" : "\n\n";
      next += action.line;
      if (next.length > maxLength) { say("Shorten your prompt before adding another action."); return; }
      setPrompt(next);
    }
  });
  listen(window, "online", setControls);
  listen(window, "offline", () => {
    stop();
    if (!(applyToDraft && proposed)) say("Reconnect to continue. Your edit is still here.");
  });
  const unsubscribe = connection.onChange(() => {
    checkConnection = false;
    if (controller) { stop(); say("Your AI connection changed. Review your prompt and try again."); }
    setControls();
  });
  listen(dialog, "close", () => { controller?.abort(); unsubscribe(); listeners.abort(); });
  listen(byId("back"), "click", () => {
    proposed = null; selected.clear(); say(""); setControls();
    prompt.focus();
  });
  listen(suggest, "click", async () => {
    if (controller || !connected() || suggest.disabled) return;
    const request = new AbortController();
    controller = request; say("Preparing suggestions…"); setControls();
    try {
      const instruction = promptText.split("\n").map(line =>
        actions.find(action => action.line === line.trim())?.instruction ?? line).join("\n");
      const result = await suggestEdits(draft, instruction, request.signal, connection, model);
      if (request.signal.aborted || !dialog.open) return;
      fields = Object.keys(labels).filter(key => !same(result[key] ?? "", original[key] ?? ""));
      if (!fields.length) { say("No changes suggested. Try a more specific instruction."); return; }
      base = original;
      proposed = result; selected = new Set(fields);
      say(""); renderComparison();
      byId("body").scrollTop = 0;
    } catch (error) {
      if (!request.signal.aborted) {
        checkConnection = [401, 403].includes(error.status);
        say(error.message || "Couldn’t get suggestions. Try again.");
      }
    } finally {
      if (controller === request) {
        controller = null; setControls();
        if (proposed) title.focus();
      }
    }
  });
  listen(save, "click", async () => {
    if (!proposed || !selected.size || saving) return;
    saving = true; say(""); setControls();
    try {
      const changes = Object.fromEntries([...selected].map(key => [key, proposed[key]]));
      if (applyToDraft) {
        applyToDraft(changes);
        dialog.close();
        return;
      }
      const review = await saveReviewed(base, changes, { apiRequest, acceptCatalogue, model, storedPhoto });
      if (review) {
        // New versions of previously unchecked fields also need fresh consent.
        for (const key of fields) if (!same(base[key] ?? "", review.current[key] ?? "")) selected.delete(key);
        base = review.current;
        renderComparison();
        say(review.conflicts.length ? "This recipe changed online. Review the updated values and reselect any changes you still want." :
          "The cookbook changed while saving. Check the comparison and save again.");
        byId("body").scrollTop = 0;
        return;
      }
      dialog.close(); onSaved();
    } catch (error) { say(error.message || "Couldn’t save these changes. Your review is still here."); }
    finally { saving = false; setControls(); }
  });
  byId("name").textContent = draft.title;
  byId("choices").replaceChildren(); setPrompt("");
  if (draft.cardColor) dialog.dataset.cardColor = draft.cardColor; else delete dialog.dataset.cardColor;
  dialog.showModal(); byId("body").scrollTop = 0;
}
