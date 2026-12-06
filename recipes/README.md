# Family Table

A small family recipe collection with search, optional photos, and collapsible, editable ingredients, steps and notes.

Published app: <https://fathern8092.github.io/mini-apps/recipes/>

## Adding recipes through ChatGPT

The shared recipe collection lives in `recipes.json`. To add a recipe, give ChatGPT the recipe and ask it to add it to Family Table in `fathern8092/mini-apps`, following the repository's `AGENTS.md` and this format. A dedicated conversion skill can be added later; none is required to maintain this file now.

Add a recipe object to the existing `recipes` array, preserving all other recipes. Keep the document's `schemaVersion` at `1` unless the app gains an explicit migration. An existing recipe's `id` must stay unchanged when its title or contents change: bookmarks and saved edits use that identity.

```json
{
  "schemaVersion": 1,
  "recipes": [
    {
      "id": "stable-lowercase-hyphenated-id",
      "title": "Recipe title",
      "servings": "2–3",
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
      "updatedAt": "2026-12-06"
    }
  ]
}
```

### Format conventions

- Give each recipe a unique, stable, lowercase, hyphenated `id`.
- Preserve quantities, ranges, units, oven settings and serving information as text. Do not infer scaling rules or invent preparation time, cooking time, total time, nutrition or missing quantities.
- Preserve ingredient groups in order. Each group has a `title` and an `items` array of strings. Use an empty group title when the recipe has no ingredient headings.
- Store method steps as separate strings in their intended order. Do not include step numbers in the strings; the app supplies them.
- Store notes as a string, using newline characters for paragraphs if needed. Use an empty string when there are no notes.
- Use `tags` for useful, supported labels; leave the array empty if none are needed.
- Set `updatedAt` to the date the published recipe is added or changed, in `YYYY-MM-DD` format. It is maintenance metadata, not the recipe's original creation date.
- Use `photo: null` when no photo is available. Do not substitute an unrelated photo.

For a supplied photo, put the asset alongside the app, for example in `photos/`, and use a relative source and descriptive alternative text:

```json
"photo": {
  "src": "./photos/roasted-aubergine-flatbreads.webp",
  "alt": "Flatbreads topped with roasted aubergine, chickpeas, feta and herbs"
}
```

A local asset keeps the recipe independent of another site's image hosting. The app must remain usable if a photo is absent or cannot load.

The in-app photo chooser accepts JPEG, PNG and WebP images, resizes them, and saves the result with the local edit. Exports include that photo as a data URL. An `https` image address is also supported; externally hosted photos require a connection unless the browser has cached them.

## Edits, backups and shared updates

Editing a section in the app saves an override for that recipe and section on the current device. It does not commit to GitHub or automatically change another family member's copy. The shared published recipe remains in `recipes.json`.

Overrides apply only to the sections edited locally. New recipes and shared updates to other sections remain visible. For example, a local notes edit must not hide a later ingredient correction published through ChatGPT. An intentionally empty notes section remains empty. Restoring a section's published version removes its local override.

Use the app's export and import controls to back up or move recipe data. To make local changes part of the shared collection, give the exported file to ChatGPT and ask it to update the matching recipes in `recipes.json`, keeping their IDs. Review same-section changes when reconciling a newer published recipe with a local edit; do not silently discard either version.

The app caches the last valid shared collection and its shell for offline use after the first successful visit. Failed or malformed refreshes preserve the last valid recipes and local changes. Edits use the `family-table.edits.v1` browser-storage key; the optional recipe cache uses `family-table.catalogue.v1`. Do not change these keys without a migration. Browser data can be cleared or evicted, so exports are the portable backup.

## Maintenance and checks

The app uses plain HTML, CSS and JavaScript without a build step. `model.js` contains schema validation, searching and per-section merge behavior. Run its regression checks from the repository root:

```sh
node --test recipes/model.test.cjs
```

Serve the repository over HTTP for browser testing. Exercise search, section editors, save/reload, cancellation, optional photos, import/export, failed storage writes and offline reopening at phone width. Check that updates to an unedited shared section remain visible and that changes to an edited section retain the local version with a restore option. Also verify edits in separate tabs do not overwrite unrelated changes.

Bump the cache version in `sw.js` when changing the application shell. Keep the manifest identity `/mini-apps/recipes/` stable. The collection discovers this app from its manifest automatically; do not manually add it to the launcher.

## First recipe transcription

The starting flatbread recipe preserves the supplied servings, ingredient amounts, all nine method steps and the full final tip. Formatting was tidied, the empty ingredient bullet removed, and step 7 spacing corrected. Optional pomegranate seeds were added to the serving ingredients because they already appear in the supplied final method step; no amount was invented. No photo was supplied.
