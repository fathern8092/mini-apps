# Kin's Cookbook

A small family recipe collection with search, optional photos, and collapsible, editable ingredients, steps and notes.

Published app: <https://fathern8092.github.io/mini-apps/recipes/>

## Design

| Component | Cookbook convention |
| --- | --- |
| Task container | Anchor the Add recipe choices beside their trigger. Keep browse multi-select on the library. Open writing, review and shopping tasks full screen. Keep the heading and footer in view while the body scrolls. |
| Navigation | Use one × in the header. Closing a shopping subtask returns to its checklist. Ask before discarding edits or replacing an edited list. Hide the Add recipe button under any overlay. |
| Actions | Put one full-width terracotta action in the footer. Use outlined buttons for alternatives, text links for inline navigation, and a red action for removal. |
| AI actions | Use the same sparkle throughout. Organise recipe uses white on a 110° terracotta-to-berry fill (`#B04632` to `#763864`). AI recipe and cleanup use a gradient outline with aubergine text (`#52243F`) on blush (`#FAF5F8`). A single connection link replaces cleanup when a connection is needed. |
| Recipe colours | Apply the chosen colour to the recipe, its card and its form fields. Keep the primary action terracotta. Align card titles to the top of the photo and show available servings, time and tags underneath. |
| Browsing and checklists | Use the library for recipe selection. Show checkmarks over the thumbnails. Separate cooking and grocery rows with a hairline and use a thin chevron for disclosures. |
| Save scope | Put a short scope notice immediately beneath each editing or creation header. Recipe changes are shared with the cookbook. Shopping edits apply to the current list. |

The standard tomato icons are `icon-192.png` and `icon-512.png`; `icon-maskable-512.png` adds space around the same artwork for Android icon masks. Keep their versioned URLs aligned in the manifest, page and service-worker shell list. Icon updates must preserve the app's manifest ID, start URL and scope.

## Shared cookbook

Kin's Cookbook saves recipes and edits online in its D1 database. Uploaded photos are stored in its R2 bucket. Everyone opening the app sees the same cookbook. There is deliberately no sign-in, write token or per-user copy: anyone with the app link can read and edit the shared recipes.

The GitHub repository contains the app and an initial `recipes.json` fixture. That file is a one-time seed for a new empty database, not the live cookbook or an offline fallback. **Editing the seed file does not add or update a live recipe.** App releases must not overwrite the database with the seed.

Shared API: <https://family-table-recipes-dan.kindheartedscone1.chatgpt.site/api/recipes>

## Add a recipe in the app

Tap the floating **+** to open **Shopping list**, **AI meal plan**, **AI recipe** and **Blank recipe**. The cookbook menu beside search opens each of those actions directly.

- Choose **AI recipe**, paste the recipe text and tap **Organise recipe**. AI arranges the supplied title, servings, ingredient groups, method and notes into a draft. This uses the same [Mini Apps connection](../launcher/settings.html) as shopping lists and the other apps; no separate provider key is needed. The connection link opens another tab so the pasted text stays available.
- **Blank recipe:** open the complete empty form and enter the recipe yourself. This works without an AI connection.

Both paths lead to the same editable form. Review the name, servings, ingredients, numbered steps and notes; add tags and an optional uploaded photo. Ingredient groups and steps can be added or removed. The original pasted text remains available beside the AI draft for comparison, and missing or ambiguous details are flagged for review. AI is instructed to preserve amounts, units, temperatures and optional choices, and leave absent details blank; check its transcription before saving. It does not fetch recipe URLs or import a photo from the pasted text.

Only **Add recipe** in the review form writes to the shared online cookbook. Only the recipe name is required. Enter servings as a number or range and total time in minutes. Tag suggestions come from the shared cookbook, ranked by tags you have added on this device and then by their frequency across the cookbook. The app assigns a stable random ID, reads the latest online revision, and adds only that new recipe. It never uses this form to replace an existing recipe. Concurrent cookbook changes leave the draft available for a fresh save; an interrupted save is checked against the online cookbook before another write, including uploaded photo hashes, to avoid duplicates and false success. The server controls the saved timestamp and stores uploaded photo bytes in R2. Existing recipes and independent weekly backups use the same storage and recovery path as before.

The paste step opens full screen. **Blank recipe**, **Fill in myself** and AI review all open the same full-screen form, with the fields scrolling between the close control and the save action. **Import options** returns to the paste and blank choices. **Continue draft** resumes unfinished work from those choices. On the paste screen, **Return to draft** reopens an existing form. Closing with × or Escape asks before discarding an unsaved recipe. After discard, **Add recipe** starts fresh. Offline or failed saves keep the draft available for retry. Discarding a draft stops any pending AI request and ignores photos that finish processing later.

The v1 storage API requires nonempty ingredient and step lists. The app represents empty lists with marked empty-state text at the API boundary. The form, exports, backups and shopping lists use ordinary empty arrays. Older clients can display “No ingredients added yet” or “No steps added yet”.

The AI route is `POST /recipes/parse`, capability `recipes.parse`, in the canonical Cloudflare backend. It sends only the pasted text and accepts at most 30,000 characters / 128 KiB of JSON. Its independent task configuration uses `gpt-6-luna`, no reasoning effort, structured JSON, no tools, a 10,000-token output ceiling and `store: false`. There is one request per Organise action and no paid automatic retry. Output is validated on both server and browser before preview; empty source fields remain editable drafts, while malformed output is rejected without losing the source. OpenAI processes the submitted text; `store: false` is not a claim of zero service retention.

In a new recipe, paste review or **Edit steps**, select any words and tap **B** for bold or *I* for italic. You can combine the two or tap a style before typing. Ctrl/Cmd+B and Ctrl/Cmd+I also work. Existing bold step titles open with their emphasis intact.

After organising a pasted recipe, choose **Edit with AI** on **Review your recipe** to refine the draft. Compare the suggestions, choose which ones to keep and tap **Apply to draft**. You can make another pass or tap **Add recipe** to save it.

From any recipe pencil, choose **Edit with AI** and describe the change you want. For example, ask it to split a long step or group the ingredients by component. **Suggest changes** sends the current recipe text and your instruction through your Mini Apps AI connection. Compare the current and suggested values, untick anything you want to keep as it is, then choose **Save selected changes**. The back arrow lets you revise your instruction. Closing the review returns to the manual editor with your draft intact.

On an open recipe, tap **Share** to share its link or copy it on browsers without native sharing. Tap **Recipe info** (ⓘ) to see when it was first added and last edited. Older recipes show “Not recorded” for any missing date.

On an open recipe, tap **Log meal** and confirm to record today in the shared cookbook. The confirmation toast shows the date. Tap **Undo** to remove that entry. Each recipe keeps one entry per local calendar day. **Recipe info** shows its last cook, and **Sort → Last cooked** puts recently cooked dishes first. Choose **Cooking log** in the cookbook menu to see all recorded cooks in date order. Tap **Newest first** to reverse the order. On a recipe, expand **Cooking log** below Notes to see each date, newest first. Choose **Remove** beside a date and confirm to delete that entry. Cooking dates are included in recipe exports and backups.

## Shopping lists

Tap a photo inside a recipe to view it full screen. Pinch to zoom, then drag to look around. The **+** and **−** controls also change the zoom. Close the viewer to return to the recipe.

Choose **List**, **Grid** or **Full width** under **Home layout** in the cookbook menu. Spread two fingers on the cards to move one level from List to Grid to Full width. Pinch them together to return one level. The choice is saved on this device. Grid shows two square thumbnails per row. Full width shows the entire photo at its original proportions, with the recipe name and metadata underneath. Recipes without a photo have a compact pastel card with a vegetable icon beside the name.

The search bar has **Filter** (sliders) and **Sort** (up and down arrows) on the right. Each time you open or reload the cookbook, the library starts in Name order (A–Z), with both toolbar arrows neutral. The checked row in Sort shows the current order. Tap it to reverse the list, including on the first tap of Name. Switching to Date created or Last cooked starts newest first, Total time starts shortest first and Servings starts fewest first. After a selection, the toolbar emphasises the current direction. **Filter** narrows the results by a recipe tag or by whether a recipe has a photo. Choose **All recipes** to clear the filter. Search works within the filtered results.

Hold a recipe, choose **Shopping list** in the cookbook menu, or tap **Shopping list** under the floating **+**. All three use the library cards and the same bottom bar. Select up to 20 recipes. Search and filter keep your selections. Tap **Make shopping list** to build the list or × to cancel.

**View current list** reopens a checklist from this session. **Change recipes** returns to the library with that list’s recipes checked. Replacing a manually edited list asks for confirmation. Quantities use each recipe's stated servings; this feature does not scale recipes to a different number of people.

The list combines matching ingredient names and adds compatible quantities immediately. Shopping lines use the ingredient first and the quantity afterwards. Use `x` only for whole-item counts, such as `Onions x4`; fractions and measured quantities read `Cucumber ½`, `Feta 200 g`, `Garlic 2 cloves` or `Tomatoes 2 tins (400 g each)`. Fractions and quantity ranges are retained, and g/kg, ml/l and oz/lb are converted within their own measurement families. Common spelling variants and synonyms are recognized. Different pack sizes, teaspoons versus tablespoons, and mass versus counts remain explicit rather than being converted by guesswork. Fresh, dried and canned forms, named varieties, sizes, alternatives and optional ingredients remain distinguishable. When no amount is supplied, show just the ingredient without an amount placeholder or missing-quantity warning. An actual supplied amount that cannot be parsed stays visible with a specific explanation. Each generated row has an information control showing its exact original recipe lines.

If a combined ingredient includes an unmeasured portion, show its name without a quantity rather than presenting the known subtotal as a complete total. The original amounts remain available in its source details, with no missing-quantity warning.

Plain tap water is always assumed on hand. In the cookbook menu, open **Kitchen staples** to add or remove ingredients you usually keep. This personal list starts empty and is saved in this browser. New shopping lists omit matching staples before AI cleanup. In a meal plan, **Check items** lets you add a staple back for that trip. Specific products such as coconut water and olive oil remain purchases unless you configure them or supply them in your pantry.

Tick ingredients you already have to exclude them from export. **Edit list** lets you add, change or remove lines. **Copy list** copies the unticked items as text; if browser clipboard access is unavailable, selectable text is shown instead. On supported phones, **Share** opens the native share menu, where Google Keep can be chosen if it is installed and offered by the device. This shares text; it does not directly create a Keep checklist or confirm that a note was saved. If Keep is absent from Share, paste the copied text into a note. Cancelling Share does not silently copy or send anything.

Selections, edits and ticked items stay in memory for the current page session. Closing and reopening the shopping dialog retains that session's list; reloading the app clears it. Shopping-list edits do not change recipe ingredients, write browser storage, or create another online cookbook. Export any list you want to keep.

### Optional AI cleanup and matching

**AI cleanup** reads the included ingredient lines together and names each distinct supermarket purchase. It can group synonyms and different recipe preparations under a natural product name and choose an aisle. The original recipe wording stays available in the row’s sources.

Configure the shared connection through [Mini Apps connection settings](../launcher/settings.html); an existing valid Sleevenote connection migrates automatically in the same browser. Build the list, make any edits, then tap **AI cleanup** to request cleanup, matching and categorisation. Only unticked ingredients from the current list are processed. Added lines and manually restored staples are included. Checked items retain their text and tick. Without that connection, the basic list still uses consistent formatting, familiar preparation-word cleanup and a conservative local aisle classifier. Unrecognised items stay near the end, before frozen goods, with an explanation; AI refines category choices when available. The connection-settings link opens another tab so the current list survives while the connection is checked.

The same AI request assigns each ingredient group to one of these categories, in this fixed order:

1. Fruit, vegetables and fresh herbs.
2. Meat, poultry, fish and seafood.
3. Dairy products.
4. Bread and eggs.
5. Cupboard goods: dry ingredients, tins, jars, preserves, dried herbs, spices and sauces.
6. Alcohol.
7. Frozen products.

The app orders products by aisle and then by their earliest source. The model uses the original wording to distinguish fresh, tinned, dried and frozen forms. An uncertain aisle appears before frozen goods. Copy and Share use the wording and order on screen.

The app checks each quoted quantity and adds compatible measures. For a product needed in two units, both amounts appear on the same row. Complicated or unverifiable measures retain their original wording. **Check these ingredients** identifies rejected measures, uncertain aisles and failed requests.

The OpenAI API key stays in the Cloudflare Worker's `OPENAI_API_KEY` secret. The browser holds only the existing private scanner access code, sends it to the configured HTTPS `.workers.dev` endpoint, and never receives the OpenAI key. Neither credential belongs in this public repository. A visitor with only the recipe-app link can create and export a basic list; using the owner's paid AI service also requires that private connection.

The authenticated route is `POST /shopping-list/normalize` on <https://sleevenote.thedosullivan.workers.dev>. It uses `gpt-6-luna`, the Responses API, structured JSON output, no model tools, no reasoning effort and `store: false`. Only ingredient IDs, original ingredient text, parsed names and flags for optional, alternative or unparsed lines are sent. Recipe titles, photos, steps and notes are not included. OpenAI still processes the submitted ingredient text; this setting does not claim zero retention of all API service data.

The current client requests `presentationVersion: 2` with the eligible source lines. Each product carries its name, aisle and the individual source IDs, amounts and units. Missing, duplicate or unknown source IDs reject the result and keep the current list usable. Each source counts once, including identical lines from separate recipes. The meal planner sends only the amount still to buy. Older clients keep their original contracts.

AI cleanup and matching are limited to 150 ingredient lines, 400 characters per line and parsed name, and a 192 KiB request. The task makes one bounded model call for cleanup, matching and categorisation, with a 10,000-token output ceiling and a 35-second provider deadline. The browser allows 45 seconds including validation and result transfer. Larger or ambiguous lists keep their deterministic, locally sorted result. Matching can be stopped or retried, with no automatic paid retry. Any manual edit, checkbox change, export or shared-connection change stops pending matching so a late response cannot replace the list being used. Network, authentication, model and validation failures leave the existing list usable.

### Where each part runs

| Component | Hosting and source | Data and responsibility |
| --- | --- | --- |
| Recipe and shopping interface | GitHub Pages; `fathern8092/mini-apps`, `recipes/` | Display, search, recipe creation and editing, quantity arithmetic, temporary shopping list and exports. |
| Shared cookbook API | ChatGPT Sites project below; mirrored source in `recipes/server/` | Online recipes in D1, photos in R2, shared saves and conflict checks. |
| Optional AI recipe parsing and matching | Existing Cloudflare `sleevenote` Worker; canonical source in [`services/ai/`](../services/ai/) | Independent authenticated OpenAI tasks using the existing secret. No cookbook or shopping-list database. |
| Independent cookbook backups | GitHub Actions and the `recipe-backups` branch | Weekly portable copies of recipes and photo bytes; see the backup section below. |

See [Shared services and deployment](../docs/SHARED-SERVICES.md) for the authoritative source, current Cloudflare cutover status and connection migration. There is no independently maintained app-specific Worker mirror. A GitHub Pages release alone does not deploy the backend: verify the **Workers Builds: sleevenote** check for the actual deployment commit. Deploy the Worker before publishing a frontend that requires a new route. Existing Workers without shopping matching return a usable basic list with an update message.

## Delete recipes

Use the bin in **Edit recipe details** for one recipe. Long-press a library card or open **Shopping list** in the drawer to select several, then tap the bin. Confirmation names the recipes. A revision conflict requires another review before anything is removed.

Deletion uses a single revision-checked import with `operation: "delete"`. The original v1 service replaces each selected row with an empty deletion record. It retains the ID and uses one database slot. Current clients, exports and backups omit these records. Older clients and raw API readers may display “Deleted recipe”. The updated handler in `recipes/server/` deletes the rows directly. Uploaded photo objects and older independent backups keep their existing retention behaviour.

## Adding recipes through ChatGPT

Give ChatGPT the recipe and ask it to add it to Kin's Cookbook, using the live API and the format below. A dedicated conversion skill can be added later.

1. Fetch `GET /api/recipes` and retain its current `revision` and recipes.
2. Convert the supplied recipe without inventing missing quantities or cooking information. Preserve the ID when changing an existing recipe; choose a new unique ID when adding one.
3. Submit only the recipes being added or updated to `POST /api/recipes/import`, with `baseRevision` set to the revision just fetched. The import adds new IDs and replaces matching IDs while retaining unrelated recipes.
4. Check the successful response and fetch the live cookbook again to verify the intended result. If a request times out, fetch the cookbook before retrying; the save may already have succeeded.
5. If the API returns `409 CONFLICT`, compare the latest cookbook with the version used to prepare the import. Preserve intervening changes and resolve differences before submitting again. Never just substitute a newer revision and overwrite an unseen edit.

Do not update `recipes.json` as a substitute for publishing through the API. Keep the document's `schemaVersion` at `1` unless the app gains an explicit migration. Stable IDs support shared updates and bookmarks even when a recipe's title changes.

```json
{
  "schemaVersion": 1,
  "recipes": [
    {
      "id": "stable-lowercase-hyphenated-id",
      "title": "Recipe title",
      "servings": "2–3",
      "totalTime": "45 minutes",
      "tags": ["Vegetarian"],
      "photo": null,
      "ingredients": [
        {
          "title": "Ingredient group title",
          "items": ["Quantity, ingredient and preparation"]
        }
      ],
      "steps": ["One complete method step."],
      "notes": "Tips, substitutions or family notes, if supplied.",
      "updatedAt": "2026-12-06T12:00:00.000Z"
    }
  ]
}
```

### Format conventions

- Give each recipe a unique, stable, lowercase, hyphenated `id`.
- `createdAt` records when a recipe was added. The app sets it on the first save or import and preserves it on edits and replacements. Older exports may omit it.
- `totalTime` is optional. Use the stated start-to-finish duration, including a range when supplied. The cookbook displays it alongside servings.
- Turn on **Exclude from meal plans** in recipe details to skip a dish in dinner suggestions, swaps and additions. A slashed circle marks it in the cookbook. Recipes are included by default and can always be selected for a shopping list.
- `cardColor` is optional. Under **Card colour**, choose Coral, Orange, Yellow, Light green, Mint, Light blue, Blue, Purple, Pink, Beige or Grey. Selecting a swatch previews the colour throughout the form. Saving applies it to the homepage card, the open recipe and its section editors. **None** is the default and omits the field. Existing recipes and imports map Tomato to Coral, Basil to Light green, Honey to Yellow and Plum to Purple when opened or listed. Exports and new saves use the new colour names in lowercase, with spaces replaced by hyphens.
- Preserve quantities, ranges, units, oven settings and serving information as text. Do not infer scaling rules or invent preparation time, cooking time, total time, nutrition or missing quantities.
- Preserve ingredient groups in order. Each group has a `title` and an `items` array of strings. Use an empty group title when the recipe has no ingredient headings.
- Store method steps in their intended order. Plain steps are strings. Formatted steps can contain a `runs` array with `text`, `bold` and `italic` on each run. Older first-line titles keep their compact representation. The app supplies step numbers.
- Store notes as a string, using newline characters for paragraphs if needed. Use an empty string when there are no notes.
- Use `tags` for useful, supported labels; leave the array empty if none are needed.
- The server sets `updatedAt` when a recipe is saved. Preserve it in exports; it may be omitted from newly prepared recipes. It is maintenance metadata, not the recipe's original creation date.
- Use `photo: null` when no photo is available. Do not substitute an unrelated photo.

For a supplied photo, use the app's photo chooser or include a JPEG, PNG or WebP data URL in the import's `photo.src`. The API stores the image once and returns a stable HTTPS address with descriptive alternative text:

```json
"photo": {
  "src": "https://family-table-recipes-dan.kindheartedscone1.chatgpt.site/api/photos/IMAGE_HASH.webp",
  "alt": "Flatbreads topped with roasted aubergine, chickpeas, feta and herbs"
}
```

`IMAGE_HASH` above is illustrative: use the actual photo address returned by the API. The app must remain usable if a photo is absent or cannot load. An existing HTTPS image address or a relative image asset committed alongside the app is also accepted.

The app's photo controls support choosing and removing a file, with no manual photo-address or description fields. Existing photo metadata is preserved when editing other details; new uploads use the recipe name as the display's alternative-text fallback. The API/import format still accepts existing photo URLs and alternative text.

When creating or editing a recipe, **Choose a photo** opens the file picker and **Take a photo** requests the rear camera on supported phones. Both options resize the image before saving it with the recipe. Photos are shared across devices. The returned recipe and subsequent exports contain the stored HTTPS photo URL, so repeatedly opening the cookbook does not download embedded image data as part of every recipe response. These exports back up recipe content and photo references; they do not embed a separate copy of the photo bytes.

## Edits, backups and shared updates

Editing a section sends a shared update to the API. A save is successful only when the server acknowledges it. An internet connection is required to read the current cookbook and save changes. There is no local edit mode, offline save queue or fallback to a device-specific recipe collection.

Each section save includes the original section as `base` and the proposed replacement as `value`. If another person changes that same section first, the API rejects the stale save and supplies the current cookbook. The editor keeps the unsaved draft so it can be reviewed against the latest version. Changes to unrelated sections are preserved. An intentionally empty notes string is a valid shared edit.

Exports contain the current shared recipes in the same schema. Importing a file writes to the shared cookbook for everyone; it is not a private import. An import uses the collection revision to avoid replacing recipes based on an outdated view. Retain exports when a separate backup is useful.

### Independent weekly backup

The **Kin's Cookbook weekly backup** GitHub Actions workflow copies the live cookbook and the actual photo files to the [`recipe-backups` branch](https://github.com/fathern8092/mini-apps/tree/recipe-backups) of this repository. It is scheduled for Sundays at 02:23 UTC (09:23 in Bangkok), and can also be run from GitHub's **Actions → Kin's Cookbook weekly backup → Run workflow** page. The schedule is hosted by GitHub; the backup job does not depend on this ChatGPT conversation or a ChatGPT scheduled task.

The branch stores a complete portable snapshot, checksums and the time of the last successful capture. Each successful run records a new commit, including when the recipe content is unchanged. Previous versions remain in Git history; these are repository files, not expiring Actions artifacts. Photo backups contain the image bytes, not just links to the original service.

If the live service or a required photo cannot be retrieved or validated, the job fails and does not publish a replacement snapshot. The previous backup stays available. A weekly schedule can lose changes made after the most recent successful backup; it is not a backup after each save. GitHub schedules can be delayed or disabled, so check the recorded capture time and workflow results rather than assuming that a configured schedule has succeeded.

See [Backup and recovery](./BACKUP-RECOVERY.md) for the files, download instructions and restoration procedure. Restoring into a nonempty app merges supplied recipes and replaces matching IDs; it does not delete recipes absent from the backup. Restoring the editable service requires a working replacement backend. The backup itself remains readable without one.

The original device-only version used `family-table.edits.v1` and `family-table.catalogue.v1` in browser storage. These old keys are left untouched but are never loaded as current recipes, merged into server data or written by the shared app. A recovery download can preserve the old raw data. Publishing recovered edits requires an explicit import after checking them against the current shared cookbook; recovery must never automatically overwrite online recipes.

After upgrading from the original version, refresh an already-open app page to enter the shared version. The service-worker upgrade removes the old offline recipe cache, but it does not force-reload a page and discard an unsaved draft.

## API contract

All paths below use `https://family-table-recipes-dan.kindheartedscone1.chatgpt.site`. JSON requests use `Content-Type: application/json`; no authentication header is needed. Successful operations return the complete cookbook:

```json
{
  "schemaVersion": 1,
  "revision": 12,
  "recipes": []
}
```

`revision` is server metadata for concurrency checks. Export files keep `schemaVersion` and `recipes`; a later import must fetch a fresh revision.

| Method and path | Request | Behaviour |
| --- | --- | --- |
| `GET /api/recipes` | None | Read the current shared cookbook and revision. |
| `PATCH /api/recipes/:id/sections/:section` | `{"base": originalSection, "value": replacementSection}` | Save one section if its original value still matches the server. Valid sections are `details`, `ingredients`, `steps` and `notes`. |
| `POST /api/recipes/import` | `{"baseRevision": currentRevision, "schemaVersion": 1, "recipes": [...]}` | Add or replace the supplied recipes atomically while retaining recipes absent from the import. |

For `details`, `base` and `value` contain `{title, servings, tags, photo}`. For other sections they contain the corresponding recipe field: an ingredient-group array, a step-string array, or the notes string. `RecipeModel.getSection()` creates the normalized section snapshot.

App exports and recovery files use optional `totalTime`, `createdAt`, `cardColor` and `excludeFromMealPlans` fields. For direct API writes, set `createdAt` on a new recipe and retain the existing value when editing details or replacing a recipe. Pass the portable recipe or replacement details with these fields through `RecipeModel.forSharedApi()`. It encodes them as reserved tags for the published v1 service. Read responses with `RecipeModel.normalizeCatalogue(response, { shared: true })` and retain the original API section for the patch base.

A stale write returns HTTP `409` with `{"error":"...","code":"CONFLICT","catalogue":{...}}`. Validate and review `catalogue`; do not report the rejected change as saved. On other network or validation failures, keep the draft and report the error without creating a local saved version.

The API validates recipe shape, stable IDs, image sources and sizes. A photo source is limited to 1,000,000 characters; a normalized recipe is limited to 1,500,000 UTF-8 bytes; an incoming request is limited to 8,000,000 bytes. Do not bypass these checks by splitting an oversized recipe into misleading fragments.

## Maintenance and checks

The API is hosted by Sites project `appgprj_6b14cb1d0880819185a097911c793652`. Its complete deployment checkout is maintained through that Site’s source repository. The service handlers, schema, migrations and regression tests are also mirrored in [`server/`](./server/) here for review and future maintenance; keep that mirror aligned when deploying service changes. API changes must be deployed through Sites, not GitHub Pages.

The frontend uses plain HTML, CSS and JavaScript without a build step. `model.js` contains schema validation, searching and section snapshots; it has no persistence or device-override helpers. Run its regression checks from the repository root:

```sh
node --test recipes/model.test.cjs
node --test recipes/shopping.test.cjs recipes/shopping-ai.test.cjs
node --test recipes/create-ai.test.cjs recipes/create-save.test.cjs
node --test shared/connection.test.cjs
node --test services/ai/*.test.mjs
```

Shopping-list changes also need phone-width browser checks with multiple fixture recipes: recipe selection and search, summed amounts, original source details, editing, exclusions, copying and clipboard failure, sharing and cancellation, unavailable AI and stale AI responses. Keep test recipes out of the live shared cookbook. Confirm the live route still requires the private access code and the basic list works without it. Native Keep selection and note creation require a check on the physical phone.

Recipe creation changes need phone-width checks for both entry paths, editing the AI preview, missing content, tags, photo uploads/removal, draft close/reopen, cancellation and late AI responses, no-connection/manual entry, failed saves, revision conflicts, lost save responses and duplicate clicks. Use a mock cookbook for write scenarios and verify the deployed form without adding test recipes to production. Check the new authenticated Worker route separately from the Pages frontend, preserving the shared connection migration and each other app's independent model selection.

Verify the deployed integration at phone width: search, collapsible sections, cancellation, optional photos, export/import, and save/reload. Use two independent browser sessions to confirm a saved edit appears in the other session and a stale same-section save is rejected. Check that unrelated section changes survive, failed saves retain their draft, and a connection failure does not silently open the old device cookbook. Follow the Sites deployment and browser-verification workflow when working on the API; do not substitute a local preview server for that managed workflow.

Keep the service-worker migration consistent with online-only recipe loading; never cache API cookbook responses as a substitute for reading the shared source. Keep the manifest identity `/mini-apps/recipes/` stable. The collection discovers this app from its manifest automatically; do not manually add it to the launcher.

## First recipe transcription

The starting flatbread recipe preserves the supplied servings, ingredient amounts, all nine method steps and the full final tip. Formatting was tidied, the empty ingredient bullet removed, and step 7 spacing corrected. Optional pomegranate seeds were added to the serving ingredients because they already appear in the supplied final method step; no amount was invented. No photo was supplied.

## Plan meals with AI

Choose **AI meal plan** from the floating **+** or **Plan meals with AI** from the cookbook drawer. Enter the food at home and choose 1–7 nights. Ingredient interpretation uses the existing Mini Apps connection automatically. Without it the planner uses local matches. Review ingredient names and **Use soon** flags, lock or swap dinners, then make the list. Quantities use each recipe's original yield.

Automatic suggestions rank distinct dinners by **Pantry match**, just like the **Add** and **Swap** pickers. Ties between positive matches favour ingredients marked **Use soon**. If more nights need filling, the planner draws from the zero-match recipes at random. Locked nights keep their recipes.

Each dinner shows a **Pantry match** for that recipe alone. It counts distinct ingredient entries that are covered or have a pantry match with an uncertain amount. Known shortfalls remain in **Still needed**. Saved kitchen staples count as matched ingredients, including when they also appear in the pantry note. Each ingredient counts once. Expand the percentage for the breakdown, or tap the title for the full recipe. **Swap** and **Add a dinner** open the cookbook in descending match order. A completed swap keeps the outgoing recipe off every night of this plan until you choose it again. The swap picker hides the outgoing recipe and marks dishes on other nights as **Already in meal plan**. Only unplanned dishes are available to choose. In **Pantry matches**, unmatched ingredients appear first and each entry can be corrected.

**Check items** compares the combined needs of the selected dinners against the pantry. Known shortfalls go on the list once. Uncertain pantry matches and your configured kitchen staples are assumed on hand. Tap **Add to List** beside any you need to buy. The final shopping list can be edited, copied or shared.

Only interpretations of cookbook ingredient lines are cached on the device. Pantry input and corrections are discarded on acceptance, cancellation or reload. The accepted menu and shopping list are kept for the current page session.
