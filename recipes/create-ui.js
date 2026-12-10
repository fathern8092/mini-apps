(function (root) {
  "use strict";

  const $ = id => document.getElementById(id);
  const blank = () => ({ title: "", servings: "", tags: [], ingredients: [], steps: [], notes: "" });
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function create(options) {
    const dialog = $("create-dialog");
    if (!dialog || !root.RecipeModel) return null;
    const titleInput = $("create-title");
    let id = "";
    let dirty = false;
    let formExists = false;
    let formEdited = false;
    let saving = false;
    let photo = null;
    let photoBusy = false;
    let generatingPhoto = false;
    let photoGeneration = 0;
    let parsing = false;
    let generation = 0;
    let controller = null;
    let fieldSequence = 0;
    let sourceMode = false;
    let opener;
    let readMetadata;
    let organisedDraft = false;
    let photoTile;

    function say(name, text) {
      $(name).textContent = text || "";
      $(name).hidden = !text;
    }

    function showError(name, text) {
      say(name, text);
      if (text && dialog.open) $(name).focus();
    }

    function aiAvailable() {
      try { return !!root.RecipeCreateAI?.available(); }
      catch { return false; }
    }

    function draftId() {
      if (!id) {
        const random = root.crypto.randomUUID ? root.crypto.randomUUID() :
          Array.from(root.crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, "0")).join("");
        id = "recipe-" + random;
      }
      return id;
    }

    function positionChoices() {
      if (!dialog.open || dialog.dataset.layout !== "choice") return;
      const anchor = opener.getBoundingClientRect();
      const below = root.innerHeight - anchor.bottom >= anchor.top;
      dialog.dataset.side = below ? "below" : "above";
      dialog.style.setProperty("--choice-offset", Math.round(below ? anchor.top : root.innerHeight - anchor.bottom) + "px");
      dialog.style.setProperty("--choice-right", Math.round(root.innerWidth - anchor.right) + "px");
    }

    function setPhase(next, focusId) {
      dialog.toggleAttribute("data-phase-change", dialog.open);
      dialog.dataset.layout = next;
      const review = next === "form" && organisedDraft;
      dialog.toggleAttribute("data-review", review);
      $("create-edit-ai").hidden = !review;
      $("create-details-heading").classList.toggle("sr-only", review);
      $("create-choice").hidden = next !== "choice";
      $("create-paste").hidden = next !== "paste";
      $("create-form").hidden = next !== "form";
      options.setCardColor(dialog, next === "form" ? $("create-form").elements.cardColor.value : "");
      const titles = { choice: "Cookbook actions", paste: "Paste a recipe", form: sourceMode ? "Review your recipe" : "New recipe" };
      $("create-dialog-title").textContent = titles[next];
      $("create-close").setAttribute("aria-label", next === "choice" ? "Close cookbook actions" : "Close add recipe");
      const backLabel = next === "form" && sourceMode ? "Edit pasted text" : opener === $("open-menu") ? "Cookbook menu" : "Import options";
      $("create-back").hidden = next === "choice";
      $("create-back").setAttribute("aria-label", backLabel);
      $("create-back").title = backLabel;
      const panel = $("create-" + next);
      (next === "choice" ? panel : panel.querySelector(".sheet-body")).scrollTop = 0;
      root.RecipeFields.fitTextareas(panel);
      updateAvailability();
      positionChoices();
      if (dialog.open && focusId) $(focusId).focus();
    }

    function canSave() {
      return !saving && !photoBusy && !generatingPhoto && root.navigator.onLine !== false;
    }

    function setTitleError(missing) {
      titleInput.setAttribute("aria-invalid", String(missing));
      say("create-title-error", missing ? "Enter a recipe name." : "");
    }

    function updateSaveButton() {
      const button = $("create-save");
      const missing = !titleInput.value.trim();
      button.disabled = !canSave();
      button.classList.toggle("needs-title", missing);
      if (!missing && !$("create-title-error").hidden) setTitleError(false);
    }

    function updateAvailability() {
      const online = root.navigator.onLine !== false;
      const connected = aiAvailable();
      const sourceTooLong = $("create-source").value.length > 30000;
      $("create-source-count").textContent = $("create-source").value.length.toLocaleString("en-GB") + " / 30,000";
      $("create-source").disabled = parsing;
      say("create-source-limit", sourceTooLong ? "AI can organise up to 30,000 characters at a time. Your full text is still here; shorten it or choose Fill in myself." : "");
      $("create-organise").disabled = !online || !connected || parsing || sourceTooLong || !$("create-source").value.trim();
      $("create-organise").hidden = parsing;
      $("create-stop").hidden = !parsing;
      $("create-manual").disabled = parsing;
      $("create-manual").textContent = formExists ? "Return to draft" : "Fill in myself";
      $("create-ai-connection").hidden = connected && online;
      $("create-ai-connection-copy").textContent = !online ? "Connect to the internet to organise this recipe. You can still fill it in yourself." : "Connect AI once in Mini Apps settings, or fill in the recipe yourself.";
      $("create-connect-ai").hidden = connected;
      $("create-fields").disabled = saving || photoBusy;
      $("create-fields").inert = saving || photoBusy;
      $("create-edit-ai").disabled = !canSave();
      updateSaveButton();
      $("create-save").textContent = saving ? "Saving online…" : photoBusy ? "Preparing photo…" : "Add recipe";
      $("create-close").disabled = saving;
      $("create-back").disabled = saving || photoBusy || generatingPhoto;
      $("create-form").setAttribute("aria-busy", String(saving || photoBusy || generatingPhoto));
      $("create-paste").setAttribute("aria-busy", String(parsing));
      say("create-online-notice", !online ? "You’re offline. This draft stays here while the page is open; reconnect to save it online." : "");
    }

    function stopParsing(reason) {
      generation++;
      controller?.abort();
      controller = null;
      if (parsing) say("create-ai-status", reason || "Organising stopped. Your recipe text is still here.");
      parsing = false;
      updateAvailability();
    }

    function field(labelText, type, value = "", extraClass = "") {
      const label = element("label", "field");
      const caption = element("span", "", labelText);
      const input = element(type === "textarea" ? "textarea" : "input", extraClass);
      input.id = "create-dynamic-" + (++fieldSequence);
      if (type !== "textarea") input.type = type;
      else input.rows = 3;
      input.value = value;
      label.htmlFor = input.id;
      label.append(caption, input);
      return { label, input, caption };
    }

    function markEdited() {
      dirty = true;
      formEdited = true;
    }

    function renumber() {
      for (const [index, block] of [...$("create-groups").children].entries()) {
        const single = $("create-groups").childElementCount === 1;
        block.querySelector(".create-row-heading").hidden = single;
        const title = block.querySelector(".create-group-title");
        title.closest("label").hidden = single && !title.value;
        block.querySelector(".create-group-items").closest("label").firstElementChild.classList.toggle("sr-only", single);
        block.querySelector(".create-row-label").textContent = "Group " + (index + 1);
        block.querySelector(".remove-item").setAttribute("aria-label", "Remove ingredient group " + (index + 1));
      }
      root.RecipeFields.numberSteps($("create-steps"));
    }

    function addGroup(group = { title: "", items: [] }, focus = false) {
      const block = element("div", "create-group");
      const heading = element("div", "create-row-heading");
      const remove = element("button", "remove-item", "Remove");
      remove.type = "button";
      heading.append(element("span", "create-row-label"), remove);
      const title = field("Group heading", "text", group.title || "", "create-group-title");
      title.input.placeholder = "e.g. For the sauce";
      const items = field("Ingredients", "textarea", group.items.join("\n"), "create-group-items");
      items.input.rows = Math.min(9, Math.max(3, group.items.length + 1));
      items.input.placeholder = "2 onions, finely sliced\n1 tbsp olive oil";
      block.append(heading, title.label, items.label);
      remove.addEventListener("click", () => {
        const next = block.nextElementSibling || block.previousElementSibling;
        block.remove();
        markEdited();
        renumber();
        (next?.querySelector("textarea") || $("create-add-group")).focus();
      });
      $("create-groups").append(block);
      renumber();
      if (focus) title.input.focus();
    }

    function addStep(step = "", focus = false) {
      const block = element("div", "create-step");
      root.RecipeFields.stepField(block, step, () => {
        const next = block.nextElementSibling || block.previousElementSibling;
        block.remove();
        markEdited();
        renumber();
        (next?.querySelector(".step-input") || $("create-add-step")).focus();
      });
      $("create-steps").append(block);
      renumber();
      if (focus) block.querySelector(".step-input").focus();
    }

    function fillFields(recipe, changes = recipe) {
      if ("title" in changes) {
        titleInput.value = recipe.title;
        setTitleError(false);
      }
      if (["tags", "servings", "totalTime"].some(key => key in changes)) {
        readMetadata = root.RecipeFields.metadata($("create-metadata"), "create", recipe, options.getRecipes, options.cardColorField(recipe.cardColor));
      }
      if ("notes" in changes) $("create-notes").value = recipe.notes;
      if ("ingredients" in changes) {
        $("create-groups").replaceChildren();
        (recipe.ingredients.length ? recipe.ingredients : [{ title: "", items: [] }]).forEach(group => addGroup(group));
      }
      if ("steps" in changes) {
        $("create-steps").replaceChildren();
        (recipe.steps.length ? recipe.steps : [""]).forEach(step => addStep(step));
      }
    }

    function populate(recipe, warnings = []) {
      draftId();
      photoTile?.stop();
      photoTile = root.RecipeFields.photoTile($("create-photo-tile"), "create", {
        select: choosePhoto, readRecipe, compact: organisedDraft,
        setGenerating(value) {
          generatingPhoto = value;
          updateAvailability();
        },
        remove() {
          photoGeneration++;
          photo = null;
          photoBusy = false;
          say("create-photo-status", "");
          photoTile.show(null);
          markEdited();
          updateAvailability();
        }
      });
      photoTile.show(photo);
      fillFields(recipe);
      $("create-warning-list").replaceChildren(...warnings.map(warning => element("li", "", warning)));
      $("create-warnings").hidden = warnings.length === 0;
      $("create-original-text").textContent = $("create-source").value;
      $("create-original").hidden = !$("create-source").value.trim();
      $("create-original").open = false;
      say("create-save-error", "");
      formExists = true;
      formEdited = false;
    }

    function reset() {
      photoTile?.stop();
      stopParsing();
      photoGeneration++;
      photoBusy = false;
      photo = null;
      id = "";
      dirty = false;
      formExists = false;
      formEdited = false;
      sourceMode = false;
      organisedDraft = false;
      $("create-source").value = "";
      $("create-form").reset();
      $("create-groups").replaceChildren();
      $("create-steps").replaceChildren();
      readMetadata = null;
      $("create-metadata").replaceChildren();
      for (const name of ["create-ai-status", "create-paste-error", "create-save-error"]) say(name, "");
      photoTile = null;
      $("create-photo-tile").replaceChildren();
      setPhase("choice");
    }

    function open(trigger = $("add-recipe"), layout = "choice") {
      if (dialog.open) return;
      opener = trigger;
      if (layout === "form") populate(blank());
      sourceMode = layout === "paste";
      setPhase(layout);
      dialog.showModal();
      positionChoices();
      const focus = layout === "choice" ? $("create-choice").querySelector("button:enabled") : $(layout === "form" ? "create-title" : "create-source");
      focus.focus({ preventScroll: true });
    }

    async function discardDraft() {
      if (dirty && !(await options.confirmDiscard("Your recipe draft will be lost.", "Discard recipe draft?"))) return false;
      reset();
      return true;
    }

    async function close(animateMenu = false) {
      const wasMenu = dialog.dataset.layout === "choice";
      if (dialog.hasAttribute("data-dismissing") || saving || !(await discardDraft())) return false;
      function finish() {
        dialog.close();
        dialog.removeAttribute("data-dismissing");
        $("create-choice").inert = false;
        opener?.focus({ preventScroll: true });
      }
      if (animateMenu && wasMenu && dialog.getAnimations && root.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
        dialog.setAttribute("data-dismissing", "");
        $("create-choice").inert = true;
        $("create-close").focus({ preventScroll: true });
        const motions = dialog.getAnimations({ subtree: true });
        Promise.allSettled(motions.map(motion => motion.finished)).then(finish);
      } else finish();
      return true;
    }

    async function organise() {
      const source = $("create-source").value;
      if (parsing || root.navigator.onLine === false || !aiAvailable() || !source.trim() || source.length > 30000) return;
      if (formExists && formEdited && !root.confirm("Organising this text again will replace the recipe fields you edited. Continue?")) return;
      stopParsing();
      const requestGeneration = ++generation;
      controller = new AbortController();
      const signal = controller.signal;
      parsing = true;
      dirty = true;
      say("create-paste-error", "");
      say("create-ai-status", "Organising ingredients, steps and notes…");
      updateAvailability();
      try {
        const result = await root.RecipeCreateAI.parse(source, { signal });
        if (signal.aborted || requestGeneration !== generation) return;
        parsing = false;
        controller = null;
        sourceMode = true;
        organisedDraft = true;
        populate(result.recipe, result.warnings);
        say("create-ai-status", "");
        setPhase("form", "create-dialog-title");
      } catch (error) {
        if (signal.aborted || requestGeneration !== generation) return;
        say("create-ai-status", "");
        showError("create-paste-error", error.message || "Couldn’t organise this recipe. Your original text is still here; try again or fill it in yourself.");
      } finally {
        if (requestGeneration === generation) {
          parsing = false;
          controller = null;
          updateAvailability();
        }
      }
    }

    async function choosePhoto(file, alt = "") {
      if (!file || saving) return;
      const requestGeneration = ++photoGeneration;
      photoBusy = true;
      dirty = true;
      say("create-photo-status", "Preparing photo…");
      say("create-save-error", "");
      updateAvailability();
      try {
        const prepared = await options.preparePhoto(file);
        if (requestGeneration !== photoGeneration) return;
        photo = { src: prepared.src, alt };
        markEdited();
        photoTile.show(photo);
        say("create-photo-status", "Photo ready. It will be saved when you add the recipe.");
      } catch (error) {
        if (requestGeneration !== photoGeneration) return;
        say("create-photo-status", "");
        showError("create-save-error", error.message || "That photo couldn’t be opened. Choose a JPEG, PNG or WebP image.");
      } finally {
        if (requestGeneration === photoGeneration) {
          photoBusy = false;
          updateAvailability();
        }
      }
    }

    function readRecipe(fallbackTitle = "") {
      const ingredients = [...$("create-groups").children].map(group => ({
        title: group.querySelector(".create-group-title").value,
        items: group.querySelector(".create-group-items").value.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      }));
      const steps = root.RecipeFields.readSteps($("create-steps"));
      return root.RecipeModel.normalizeRecipe({
        id: draftId(), title: titleInput.value.trim() || fallbackTitle, ...readMetadata(),
        cardColor: $("create-form").elements.cardColor.value,
        ingredients, steps, notes: $("create-notes").value,
        photo: photo ? { ...photo } : null
      });
    }

    async function editDraftWithAI() {
      const draftAtOpen = id;
      try {
        const { openEditAI } = await options.loadEditAI();
        if (!dialog.open || dialog.dataset.layout !== "form" || draftAtOpen !== id ||
            $("create-edit-ai").hidden || !canSave() || $("ai-edit-dialog").open) return;
        const invalid = $("create-form").querySelector("input:invalid:not(#create-title), textarea:invalid");
        if (invalid) { invalid.reportValidity(); return; }
        // An import can omit the name. Give AI a working title without filling the user's field.
        const draft = readRecipe("Untitled recipe");
        say("create-save-error", "");
        openEditAI({ original: draft, draft, model: root.RecipeModel, applyToDraft(changes) {
          fillFields({ ...draft, ...changes }, changes);
          markEdited();
          updateAvailability();
          root.RecipeFields.fitTextareas($("create-form"));
        } });
      } catch (error) {
        if (dialog.open && draftAtOpen === id) showError("create-save-error", error.message || "Couldn’t open the AI editor. Your draft is still here.");
      }
    }

    async function save(event) {
      event.preventDefault();
      if (!canSave()) return;
      say("create-save-error", "");
      if (!titleInput.value.trim()) {
        setTitleError(true);
        titleInput.focus({ preventScroll: true });
        titleInput.closest(".field").scrollIntoView({
          block: "center", behavior: root.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
        });
        return;
      }
      if (!$("create-form").reportValidity()) return;
      let recipe;
      try { recipe = readRecipe(); }
      catch (error) { showError("create-save-error", error.message); return; }
      saving = true;
      updateAvailability();
      let saved;
      try { saved = await options.saveRecipe(recipe); }
      catch (error) {
        showError("create-save-error", error.message || "Couldn’t confirm the save. Your draft is still here; try again.");
        if (error.code === "RECIPE_ALREADY_EXISTS" && typeof error.recipeId === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(error.recipeId)) {
          const link = element("a", "create-saved-link", "Open saved recipe");
          link.href = "#recipe/" + encodeURIComponent(error.recipeId);
          link.addEventListener("click", async event => {
            event.preventDefault();
            if (await close()) location.hash = link.hash;
          });
          $("create-save-error").append(document.createTextNode(" "), link);
        }
        return;
      } finally {
        saving = false;
        updateAvailability();
      }
      reset();
      dialog.close();
      options.onSaved?.(saved);
    }

    $("create-paste-choice").addEventListener("click", async () => {
      if (!sourceMode && !(await discardDraft())) return;
      sourceMode = true;
      setPhase("paste", "create-source");
    });
    $("create-blank-choice").addEventListener("click", async () => {
      if (!formExists || sourceMode) {
        if (!(await discardDraft())) return;
        populate(blank());
      }
      setPhase("form", "create-title");
    });
    $("choice-plan").addEventListener("click", async () => {
      if (await close()) options.openPlanner(opener);
    });
    $("choice-shopping").addEventListener("click", async () => {
      if (await close()) options.openShopping(opener);
    });
    $("create-back").addEventListener("click", async () => {
      if (opener === $("open-menu") && !(dialog.dataset.layout === "form" && sourceMode)) {
        if (await close()) $("open-menu").click();
        return;
      }
      if (dialog.dataset.layout === "paste") {
        if (parsing) stopParsing();
        setPhase("choice", "create-paste-choice");
      } else if (sourceMode) setPhase("paste", "create-source");
      else setPhase("choice", "create-blank-choice");
    });
    $("create-manual").addEventListener("click", () => {
      sourceMode = true;
      if (!formExists) populate(blank());
      $("create-original-text").textContent = $("create-source").value;
      $("create-original").hidden = !$("create-source").value.trim();
      setPhase("form", "create-title");
    });
    $("create-source").addEventListener("input", () => {
      dirty = !!$("create-source").value || formExists || formEdited;
      say("create-paste-error", "");
      updateAvailability();
    });
    $("create-organise").addEventListener("click", organise);
    $("create-edit-ai").addEventListener("click", editDraftWithAI);
    $("create-stop").addEventListener("click", () => stopParsing());
    $("create-add-group").addEventListener("click", () => { addGroup(undefined, true); markEdited(); });
    $("create-add-step").addEventListener("click", () => { addStep("", true); markEdited(); });
    $("create-form").addEventListener("input", markEdited);
    titleInput.addEventListener("input", updateSaveButton);
    $("create-form").addEventListener("submit", save);
    $("create-close").addEventListener("click", () => close(true));
    dialog.addEventListener("click", event => {
      if (dialog.dataset.layout === "choice" && !event.target.closest("button")) close(true);
    });
    dialog.addEventListener("cancel", event => { event.preventDefault(); close(true); });
    root.addEventListener("resize", positionChoices);
    root.addEventListener("online", updateAvailability);
    root.addEventListener("offline", () => { stopParsing("You’re offline. Your recipe text is still here; reconnect to organise it."); updateAvailability(); });
    root.addEventListener("beforeunload", event => {
      if (!dirty && !saving) return;
      event.preventDefault();
      event.returnValue = "";
    });
    root.MiniAppsConnection?.onChange(() => {
      stopParsing("The AI connection changed. Your recipe text is still here; choose Organise recipe to try again.");
      updateAvailability();
    });
    updateAvailability();
    return Object.freeze({ open, updateAvailability });
  }

  root.RecipeCreateUI = Object.freeze({ create });
})(globalThis);
