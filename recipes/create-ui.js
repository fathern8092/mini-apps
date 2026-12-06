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
    let phase = "choice";
    let id = "";
    let dirty = false;
    let formExists = false;
    let formEdited = false;
    let saving = false;
    let photo = null;
    let photoBusy = false;
    let photoGeneration = 0;
    let parsing = false;
    let generation = 0;
    let controller = null;
    let fieldSequence = 0;
    let sourceMode = false;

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

    function setPhase(next, focusId) {
      phase = next;
      $("create-choice").hidden = phase !== "choice";
      $("create-paste").hidden = phase !== "paste";
      $("create-form").hidden = phase !== "form";
      $("create-dialog-title").textContent = phase === "paste" ? "Paste a recipe" : phase === "form" ? "Review your recipe" : "Add recipe";
      dialog.scrollTop = 0;
      updateAvailability();
      if (dialog.open && focusId) $(focusId).focus();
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
      $("create-resume-form").hidden = !formExists;
      $("create-blank-choice").querySelector("strong").textContent = formExists ? "Continue draft" : "Blank recipe";
      $("create-blank-choice").querySelector("small").textContent = formExists ? "Return to the recipe you’re working on." : "Fill in the details yourself.";
      $("create-resume-form").disabled = parsing;
      $("create-ai-connection").hidden = connected && online;
      $("create-ai-connection-copy").textContent = !online ? "Connect to the internet to organise this recipe. You can still fill it in yourself." : "Connect AI once in Mini Apps settings, or fill in the recipe yourself.";
      $("create-connect-ai").hidden = connected;
      $("create-fields").disabled = saving || photoBusy;
      $("create-save").disabled = saving || photoBusy || !online;
      $("create-save").textContent = saving ? "Saving online…" : photoBusy ? "Preparing photo…" : "Add recipe";
      $("create-close").disabled = saving;
      $("create-form-close").disabled = saving;
      $("create-edit-source").disabled = saving || photoBusy;
      $("create-start-over").disabled = saving || photoBusy;
      $("create-edit-source").textContent = sourceMode ? "← Recipe text" : "← Add options";
      $("create-form").setAttribute("aria-busy", String(saving || photoBusy));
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
        block.querySelector(".create-row-label").textContent = "Group " + (index + 1);
        block.querySelector(".remove-item").setAttribute("aria-label", "Remove ingredient group " + (index + 1));
      }
      for (const [index, block] of [...$("create-steps").children].entries()) {
        block.querySelector(".create-row-label").textContent = "Step " + (index + 1);
        block.querySelector(".remove-item").setAttribute("aria-label", "Remove step " + (index + 1));
        block.querySelector("textarea").setAttribute("aria-label", "Step " + (index + 1));
      }
    }

    function addGroup(group = { title: "", items: [] }, focus = false) {
      const block = element("div", "create-group");
      const heading = element("div", "create-row-heading");
      const remove = element("button", "remove-item", "Remove");
      remove.type = "button";
      heading.append(element("span", "create-row-label"), remove);
      const title = field("Group heading (optional)", "text", group.title || "", "create-group-title");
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
        (next?.querySelector("input") || $("create-add-group")).focus();
      });
      $("create-groups").append(block);
      renumber();
      if (focus) title.input.focus();
    }

    function addStep(text = "", focus = false) {
      const block = element("div", "create-step");
      const heading = element("div", "create-row-heading");
      const remove = element("button", "remove-item", "Remove");
      remove.type = "button";
      heading.append(element("span", "create-row-label"), remove);
      const value = field("Method step", "textarea", text, "create-step-text");
      value.caption.className = "sr-only";
      block.append(heading, value.label);
      remove.addEventListener("click", () => {
        const next = block.nextElementSibling || block.previousElementSibling;
        block.remove();
        markEdited();
        renumber();
        (next?.querySelector("textarea") || $("create-add-step")).focus();
      });
      $("create-steps").append(block);
      renumber();
      if (focus) value.input.focus();
    }

    function showPhoto() {
      const src = photo?.src || "";
      const preview = $("create-photo-preview");
      let safe = false;
      try {
        safe = /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/]+={0,2}$/i.test(src) ||
          (() => { const url = new URL(src); return url.protocol === "https:" && !url.username && !url.password && !/[\u0000-\u001f\u007f]/.test(src); })();
      } catch { /* Incomplete addresses remain editable without being loaded. */ }
      preview.hidden = !safe;
      if (safe) {
        preview.alt = $("create-photo-alt").value || "Recipe photo preview";
        preview.src = src;
      } else preview.removeAttribute("src");
      $("create-photo-remove").hidden = !src && !$("create-photo-file").value;
    }

    function populate(recipe, warnings = []) {
      draftId();
      $("create-title").value = recipe.title;
      $("create-servings").value = recipe.servings;
      $("create-tags").value = recipe.tags.join(", ");
      $("create-notes").value = recipe.notes;
      $("create-groups").replaceChildren();
      $("create-steps").replaceChildren();
      (recipe.ingredients.length ? recipe.ingredients : [{ title: "", items: [] }]).forEach(group => addGroup(group));
      (recipe.steps.length ? recipe.steps : [""]).forEach(step => addStep(step));
      $("create-warning-list").replaceChildren(...warnings.map(warning => element("li", "", warning)));
      $("create-warnings").hidden = warnings.length === 0;
      $("create-original-text").textContent = $("create-source").value;
      $("create-original").hidden = !$("create-source").value.trim();
      $("create-original").open = false;
      $("create-review-help").textContent = sourceMode ? "Check the ingredients, quantities and steps against your original. You can edit everything and add a photo or tags." : "Fill in the details, add a photo or tags, then save your recipe.";
      say("create-save-error", "");
      formExists = true;
      formEdited = false;
    }

    function reset() {
      stopParsing();
      photoGeneration++;
      photoBusy = false;
      photo = null;
      id = "";
      dirty = false;
      formExists = false;
      formEdited = false;
      sourceMode = false;
      $("create-source").value = "";
      $("create-form").reset();
      $("create-groups").replaceChildren();
      $("create-steps").replaceChildren();
      $("create-photo-options").open = false;
      for (const name of ["create-ai-status", "create-paste-error", "create-save-error", "create-photo-status"]) say(name, "");
      showPhoto();
      setPhase("choice");
    }

    function open() {
      if (!dialog.open) dialog.showModal();
      updateAvailability();
      if (phase === "choice") $("create-paste-choice").focus();
      else if (phase === "paste") $("create-source").focus();
      else $("create-title").focus();
    }

    function close() {
      if (saving) return;
      stopParsing();
      dialog.close();
    }

    async function organise() {
      if (parsing || root.navigator.onLine === false || !aiAvailable() || !$("create-source").value.trim() || $("create-source").value.length > 30000) return;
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
        const result = await root.RecipeCreateAI.parse($("create-source").value, { signal });
        if (signal.aborted || requestGeneration !== generation) return;
        parsing = false;
        controller = null;
        sourceMode = true;
        populate(result.recipe, result.warnings);
        say("create-ai-status", "");
        setPhase("form", "create-title");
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

    async function choosePhoto() {
      const file = $("create-photo-file").files[0];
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
        photo = { src: prepared.src, alt: $("create-photo-alt").value };
        $("create-photo-url").value = "";
        markEdited();
        showPhoto();
        say("create-photo-status", "Photo ready. It will be saved when you add the recipe.");
      } catch (error) {
        if (requestGeneration !== photoGeneration) return;
        $("create-photo-file").value = "";
        say("create-photo-status", "");
        showError("create-save-error", error.message || "That photo couldn’t be opened. Choose a JPEG, PNG or WebP image.");
      } finally {
        if (requestGeneration === photoGeneration) {
          photoBusy = false;
          updateAvailability();
        }
      }
    }

    function readRecipe() {
      const ingredients = [...$("create-groups").children].map(group => ({
        title: group.querySelector(".create-group-title").value,
        items: group.querySelector(".create-group-items").value.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      }));
      const steps = [...$("create-steps").querySelectorAll("textarea")].map(input => input.value.trim()).filter(Boolean);
      return root.RecipeModel.normalizeRecipe({
        id: draftId(), title: $("create-title").value, servings: $("create-servings").value,
        tags: $("create-tags").value.split(",").map(tag => tag.trim()).filter(Boolean),
        ingredients, steps, notes: $("create-notes").value,
        photo: photo ? { src: photo.src, alt: $("create-photo-alt").value } : null
      });
    }

    async function save(event) {
      event.preventDefault();
      if (saving || photoBusy || root.navigator.onLine === false) return;
      say("create-save-error", "");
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
          link.addEventListener("click", close);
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

    $("create-paste-choice").addEventListener("click", () => { sourceMode = true; setPhase("paste", "create-source"); });
    $("create-blank-choice").addEventListener("click", () => {
      if (!formExists) { sourceMode = false; populate(blank()); }
      setPhase("form", "create-title");
    });
    $("create-paste-back").addEventListener("click", () => { stopParsing(); setPhase("choice", "create-paste-choice"); });
    $("create-edit-source").addEventListener("click", () => setPhase(sourceMode ? "paste" : "choice", sourceMode ? "create-source" : "create-blank-choice"));
    $("create-resume-form").addEventListener("click", () => setPhase("form", "create-title"));
    $("create-manual").addEventListener("click", () => {
      sourceMode = true;
      if (!formExists) populate(blank());
      $("create-original-text").textContent = $("create-source").value;
      $("create-original").hidden = !$("create-source").value.trim();
      setPhase("form", "create-title");
    });
    $("create-source").addEventListener("input", () => { dirty = !!$("create-source").value || formExists || formEdited; updateAvailability(); });
    $("create-organise").addEventListener("click", organise);
    $("create-stop").addEventListener("click", () => stopParsing());
    $("create-add-group").addEventListener("click", () => { addGroup(undefined, true); markEdited(); });
    $("create-add-step").addEventListener("click", () => { addStep("", true); markEdited(); });
    $("create-form").addEventListener("input", markEdited);
    $("create-form").addEventListener("submit", save);
    $("create-photo-file").addEventListener("change", choosePhoto);
    $("create-photo-url").addEventListener("input", () => {
      photoGeneration++;
      photoBusy = false;
      $("create-photo-file").value = "";
      const src = $("create-photo-url").value.trim();
      photo = src ? { src, alt: $("create-photo-alt").value } : null;
      say("create-photo-status", "");
      showPhoto();
      updateAvailability();
    });
    $("create-photo-alt").addEventListener("input", showPhoto);
    $("create-photo-preview").addEventListener("error", () => {
      $("create-photo-preview").hidden = true;
      say("create-photo-status", "This photo could not be previewed. Check its address or choose a photo file.");
    });
    $("create-photo-remove").addEventListener("click", () => {
      photoGeneration++;
      photo = null;
      photoBusy = false;
      $("create-photo-url").value = "";
      $("create-photo-file").value = "";
      $("create-photo-alt").value = "";
      say("create-photo-status", "");
      showPhoto();
      markEdited();
      updateAvailability();
    });
    $("create-start-over").addEventListener("click", () => {
      if (dirty && !root.confirm("Discard this unsaved recipe and start over?")) return;
      reset();
      $("create-paste-choice").focus();
    });
    $("create-close").addEventListener("click", close);
    $("create-form-close").addEventListener("click", close);
    dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
    dialog.addEventListener("close", () => stopParsing());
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
