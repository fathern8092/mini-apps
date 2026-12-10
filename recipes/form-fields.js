/* Recipe controls shared by blank recipes, paste review and the section editors. */
(function (root) {
  "use strict";

  const M = root.RecipeModel;

  function mount(host, template, prefix) {
    host.replaceChildren(document.getElementById(template).content.cloneNode(true));
    for (const input of host.querySelectorAll("[data-field]")) input.id = prefix + "-" + input.dataset.field;
  }

  function button(text, onClick) {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = text;
    node.addEventListener("click", onClick);
    return node;
  }

  function changed(host) {
    host.dispatchEvent(new Event("input", { bubbles: true }));
  }

  // Preserve older descriptions like "overnight" until the cook replaces or clears them.
  function legacyValue(input, original) {
    const hint = input.closest("fieldset").querySelector(".legacy-value");
    function clear() {
      original = "";
      hint.hidden = true;
    }
    if (original) {
      hint.append("Saved as “" + original + "” ", button("Clear", () => { clear(); changed(input); input.focus(); }));
      hint.hidden = false;
      input.closest("fieldset").addEventListener("input", clear);
    }
    return () => original || "";
  }

  const TAG_USAGE_KEY = "kins-cookbook.tag-usage.v1";
  function tagUsage() {
    try { return new Map(JSON.parse(localStorage.getItem(TAG_USAGE_KEY) || "[]")); }
    catch { return new Map(); }
  }

  function rememberTags(previous, saved) {
    const existing = new Set(previous.map(tag => M.tagName(tag).toLowerCase()));
    const counts = tagUsage();
    for (const value of saved) {
      const key = M.tagName(value).toLowerCase();
      if (!existing.has(key)) counts.set(key, (counts.get(key) || 0) + 1);
      existing.add(key);
    }
    try { localStorage.setItem(TAG_USAGE_KEY, JSON.stringify([...counts])); }
    catch { /* Cookbook-wide suggestions also work without device storage. */ }
  }

  function tagField(host, input, initial, getRecipes) {
    const ranked = new Map();
    let choices = [], lastCatalogue;
    function loadChoices() {
      const catalogue = getRecipes();
      if (catalogue === lastCatalogue) return;
      lastCatalogue = catalogue;
      ranked.clear();
      for (const recipe of catalogue) {
        const seen = new Set();
        for (const value of recipe.tags) {
          const name = M.tagName(value), key = name.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          const entry = ranked.get(key) || { name, count: 0 };
          entry.count++;
          ranked.set(key, entry);
        }
      }
      const usage = tagUsage();
      choices = [...ranked.values()].sort((a, b) =>
        (usage.get(b.name.toLowerCase()) || 0) - (usage.get(a.name.toLowerCase()) || 0) ||
        b.count - a.count || a.name.localeCompare(b.name));
    }
    loadChoices();
    const selected = new Map();
    const chips = host.querySelector(".tag-chips"), picks = host.querySelector(".tag-picks");
    function canonical(value) {
      const name = M.tagName(value);
      return ranked.get(name.toLowerCase())?.name || name;
    }
    function add(value) {
      const name = canonical(value);
      if (name) selected.set(name.toLowerCase(), name);
    }
    initial.forEach(add);

    function commit(value) {
      add(value);
      input.value = "";
      render();
      changed(host);
      input.focus();
    }

    function suggest() {
      loadChoices();
      const query = input.value.trim().toLowerCase();
      const names = choices.filter(({ name }) => !selected.has(name.toLowerCase()) && name.toLowerCase().includes(query)).slice(0, 5).map(item => item.name);
      const typed = canonical(input.value);
      if (typed && !selected.has(typed.toLowerCase()) && !names.includes(typed)) names.push(typed);
      const row = picks.querySelector(".tag-pick-row");
      row.replaceChildren();
      picks.hidden = !names.length;
      picks.setAttribute("aria-label", query ? "Matching tags" : "Frequently used tags");
      if (!names.length) return;
      picks.querySelector(".field-help").textContent = query ? "Suggestions" : "Often used";
      for (const name of names) {
        const pill = button("+ " + name, () => commit(name));
        pill.setAttribute("aria-label", "Add " + name);
        pill.title = name;
        row.append(pill);
      }
    }
    function render() {
      chips.replaceChildren();
      chips.hidden = !selected.size;
      for (const [key, name] of selected) {
        const chip = button(name + " ×", () => { selected.delete(key); render(); changed(host); input.focus(); });
        chip.setAttribute("aria-label", "Remove " + name);
        chips.append(chip);
      }
      suggest();
    }
    input.addEventListener("focus", suggest);
    input.addEventListener("input", suggest);
    input.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "Enter" || event.key === ",") { event.preventDefault(); commit(input.value); }
      if (event.key === "ArrowDown" && !picks.hidden) { event.preventDefault(); picks.querySelector("button")?.focus(); }
    });
    render();
    return () => {
      const values = new Map(selected);
      const pending = canonical(input.value);
      if (pending) values.set(pending.toLowerCase(), pending);
      return [...values.values()];
    };
  }

  function metadata(host, prefix, recipe, getRecipes, colorPicker) {
    mount(host, "recipe-metadata-fields", prefix);
    host.querySelector(".meal-plan-setting").before(colorPicker);
    const input = name => host.querySelector('[data-field="' + name + '"]');
    const low = input("servings"), high = input("servings-max"), time = input("total-time");
    const excluded = input("exclude-from-meal-plans");
    excluded.checked = recipe.excludeFromMealPlans === true;
    const range = M.servingRange(recipe.servings), minutes = M.timeMinutes(recipe.totalTime);
    if (range) {
      low.value = range.min;
      if (range.min !== range.max) high.value = range.max;
    }
    if (minutes) time.value = minutes;
    const oldServes = legacyValue(low, !range && recipe.servings);
    const oldTime = legacyValue(time, !minutes && recipe.totalTime);
    const servingsHint = host.querySelector(".servings-hint");
    function validate() {
      high.min = low.value || "1";
      high.setCustomValidity(high.value && !low.value ? "Enter the starting number of servings." : "");
      for (const number of [low, time]) {
        number.setCustomValidity(number.value && !Number.isSafeInteger(number.valueAsNumber) ? "Enter a whole number." : "");
      }
      if (high.value && !Number.isSafeInteger(high.valueAsNumber)) high.setCustomValidity("Enter a whole number.");
      servingsHint.hidden = !low.value || !low.validity.valid || !!high.value || high.validity.badInput;
    }
    host.querySelector(".recipe-measures").addEventListener("input", validate);
    validate();
    const tags = tagField(host, input("tags"), recipe.tags, getRecipes);
    return () => ({
      servings: low.value ? M.servingLabel(high.value ? low.valueAsNumber + "–" + high.valueAsNumber : String(low.valueAsNumber)) : oldServes(),
      totalTime: time.value ? time.valueAsNumber + " min" : oldTime(),
      excludeFromMealPlans: excluded.checked,
      tags: tags()
    });
  }

  function photoTile(host, prefix, { select, remove, readRecipe, setGenerating, compact = prefix === "edit" }) {
    mount(host, "recipe-photo-tile", prefix);
    const tile = host.firstElementChild, preview = tile.querySelector("img"), clear = tile.querySelector(".tile-remove");
    const status = tile.querySelector(".photo-status");
    status.id = prefix === "edit" ? "photo-feedback" : "create-photo-status";
    const generate = tile.querySelector(".generate-photo"), label = generate.querySelector("span");
    if (compact) {
      tile.classList.add("compact-photo");
      tile.querySelector("legend").classList.remove("sr-only");
      for (const text of tile.querySelectorAll("[data-short-label]")) text.textContent = text.dataset.shortLabel;
      generate.classList.remove("ai-pill", "ai-outline");
      generate.classList.add("secondary-button", "photo-action");
    }
    const idleLabel = label.textContent;
    const connect = tile.querySelector(".photo-connect");
    let current = null;
    function report(message) {
      status.textContent = message;
      status.hidden = !message;
    }
    function stop(message = "") {
      if (!current) return;
      current.abort();
      current = null;
      label.textContent = idleLabel;
      generate.setAttribute("aria-label", "Generate photo");
      setGenerating(false);
      report(message);
    }
    generate.addEventListener("click", async () => {
      if (current) { stop("Photo generation stopped."); return; }
      connect.hidden = true;
      if (!root.MiniAppsConnection?.available()) {
        report("Connect AI to generate a recipe photo.");
        connect.hidden = false;
        return;
      }
      const request = new AbortController();
      current = request;
      const unsubscribe = root.MiniAppsConnection.onChange(() => {
        if (request === current) stop("AI connection changed. Generate the photo again when ready.");
      });
      try {
        const recipe = readRecipe();
        if (!recipe.title.trim()) throw new Error("Enter a recipe name first.");
        setGenerating(true);
        label.textContent = compact ? "Stop" : "Stop generating";
        generate.setAttribute("aria-label", "Stop generating photo");
        report("Generating photo…");
        const { generateRecipePhoto } = await import("./recipe-photo.mjs");
        const blob = await generateRecipePhoto(recipe, request.signal);
        if (request !== current) return;
        stop();
        await select(blob, "AI-generated photo of " + recipe.title.trim());
      } catch (error) {
        if (request !== current) return;
        stop(error.message || "AI couldn’t generate this photo. Try again.");
        connect.hidden = !["AI_CONNECTION", "AI_NOT_CONNECTED"].includes(error.code);
      } finally {
        unsubscribe();
      }
    });
    function choose(file) {
      stop();
      connect.hidden = true;
      select(file);
    }
    clear.addEventListener("click", () => { stop(); remove(); });
    for (const input of tile.querySelectorAll("input")) {
      input.addEventListener("change", () => {
        const file = input.files[0];
        input.value = "";
        if (file) choose(file);
      });
    }
    tile.addEventListener("dragover", event => { event.preventDefault(); });
    tile.addEventListener("drop", event => {
      event.preventDefault();
      const file = event.dataTransfer.files[0];
      if (file && !tile.querySelector("input").matches(":disabled")) choose(file);
    });
    const attachment = tile.querySelector(".photo-attachment");
    preview.addEventListener("error", () => { preview.hidden = true; });
    function show(photo) {
      connect.hidden = true;
      preview.classList.toggle("generated-preview", photo?.alt?.startsWith("AI-generated photo of ") === true);
      preview.alt = photo?.alt || "";
      attachment.hidden = !photo;
      preview.hidden = false;
      if (photo) preview.src = photo.src;
      else preview.removeAttribute("src");
    }
    return { show, stop };
  }

  function renderStep(host, step) {
    for (const run of M.stepRuns(step)) {
      if (!run.text) continue;
      let node = document.createTextNode(run.text);
      for (const tag of [run.italic && "em", run.bold && "strong"]) {
        if (!tag) continue;
        const wrapper = document.createElement(tag);
        wrapper.append(node);
        node = wrapper;
      }
      host.append(node);
    }
  }

  function readFormattedText(area) {
    // Browsers wrap new paragraphs in divs or paragraphs and may use a final
    // br as a caret placeholder. Only text, line breaks and the two marks persist.
    const runs = [];
    function append(text, bold, italic) {
      const last = runs.at(-1);
      if (last && last.bold === bold && last.italic === italic) last.text += text;
      else if (text) runs.push({ text, bold, italic });
    }
    function visit(parent, bold, italic) {
      let previousBlock = false;
      for (const node of parent.childNodes) {
        const block = node.nodeName === "DIV" || node.nodeName === "P";
        if (node.previousSibling && (block || previousBlock)) append("\n", false, false);
        previousBlock = block;
        if (node.nodeType === Node.TEXT_NODE) {
          append(node.data, bold, italic);
        } else if (node.nodeName === "BR") {
          // A br at the end of an inline mark still breaks the line if text follows that mark.
          let tail = node;
          while (!tail.nextSibling && tail.parentNode !== area && !["DIV", "P"].includes(tail.parentNode.nodeName)) {
            tail = tail.parentNode;
          }
          if (tail.nextSibling) append("\n", bold, italic);
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          const weight = node.style.fontWeight, style = node.style.fontStyle;
          const nextBold = weight ? weight === "bold" || Number(weight) >= 600 : bold || ["B", "STRONG"].includes(node.tagName);
          const nextItalic = style ? style === "italic" : italic || ["I", "EM"].includes(node.tagName);
          visit(node, nextBold, nextItalic);
        }
      }
    }
    visit(area, false, false);
    return { runs };
  }

  const stepSelections = new WeakMap();
  function rememberSelection(area) {
    const selection = window.getSelection();
    if (!selection.rangeCount || !area.contains(selection.anchorNode) || !area.contains(selection.focusNode)) return;
    stepSelections.set(area, selection.getRangeAt(0).cloneRange());
    for (const button of area.closest(".step-editor, .create-step").querySelectorAll("[data-format]")) {
      button.setAttribute("aria-pressed", String(document.queryCommandState(button.dataset.format)));
    }
  }
  document.addEventListener("selectionchange", () => {
    const area = document.activeElement;
    if (area?.matches(".step-input")) rememberSelection(area);
  });

  function stepField(block, step, onRemove) {
    block.append(document.getElementById("recipe-step-fields").content.cloneNode(true));
    const area = block.querySelector(".step-input");
    renderStep(area, step);
    area.addEventListener("focusout", () => rememberSelection(area));
    area.addEventListener("paste", event => {
      event.preventDefault();
      document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
    });
    area.addEventListener("drop", event => {
      event.preventDefault();
      const text = event.dataTransfer.getData("text/plain");
      if (text) {
        area.focus();
        const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY);
        if (caret && area.contains(caret.offsetNode)) window.getSelection().collapse(caret.offsetNode, caret.offset);
        document.execCommand("insertText", false, text);
      }
    });
    for (const button of block.querySelectorAll("[data-format]")) {
      button.addEventListener("pointerdown", event => event.preventDefault());
      button.addEventListener("click", () => {
        if (!area.isContentEditable) return;
        if (document.activeElement !== area) {
          const range = stepSelections.get(area);
          area.focus();
          const selection = window.getSelection();
          if (range && area.contains(range.commonAncestorContainer)) {
            selection.removeAllRanges();
            selection.addRange(range);
          } else selection.collapse(area, area.childNodes.length);
        }
        // Native editing keeps the selection, typing style and browser undo stack together.
        document.execCommand(button.dataset.format);
        rememberSelection(area);
      });
    }
    block.querySelector(".remove-item").addEventListener("click", onRemove);
  }

  function readSteps(container) {
    return Array.from(container.querySelectorAll(".step-input"), readFormattedText);
  }

  function numberSteps(container) {
    Array.from(container.children).forEach((block, index) => {
      const name = "Step " + (index + 1);
      block.querySelector(".step-label").textContent = name;
      const area = block.querySelector(".step-input");
      area.setAttribute("aria-label", name);
      area.setAttribute("aria-placeholder", index === 0 ? "Heat the oil in a large pan over medium heat." : "Describe the next step.");
      const remove = block.querySelector(".remove-item");
      remove.hidden = container.childElementCount === 1;
      remove.setAttribute("aria-label", "Remove step " + (index + 1));
    });
  }

  function fitTextarea(area) {
    if (!area.clientWidth) return;
    area.style.height = "auto";
    area.style.height = Math.ceil(area.scrollHeight + area.offsetHeight - area.clientHeight) + "px";
  }

  // field-sizing handles typing and width changes natively where available.
  function fitTextareas(host) {
    if (!CSS.supports("field-sizing", "content")) host.querySelectorAll("textarea").forEach(fitTextarea);
  }
  if (!CSS.supports("field-sizing", "content")) {
    document.addEventListener("input", event => {
      if (event.target.matches(".recipe-sheet textarea")) fitTextarea(event.target);
    });
    root.addEventListener("resize", () => document.querySelectorAll(".recipe-sheet[open]").forEach(fitTextareas));
  }

  root.RecipeFields = { metadata, photoTile, renderStep, stepField, readFormattedText, readSteps, numberSteps, fitTextareas, rememberTags };
})(globalThis);
