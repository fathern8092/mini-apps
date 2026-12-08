# Kin's Cookbook shared service

Kin's Cookbook remains at https://fathern8092.github.io/mini-apps/recipes/ and is listed in the Mini apps launcher. This service stores its shared cookbook in D1 and uploaded photos in R2.

- Sites project: `appgprj_6b14cb1d0880819185a097911c793652`
- Public service origin: `https://family-table-recipes-dan.kindheartedscone1.chatgpt.site`
- D1 binding: `DB`; R2 binding: `BUCKET`.
- The owner explicitly requested that anyone with the app link can read and edit. The API therefore accepts anonymous requests; it does not require a separate account or per-device credentials.

## Source and publication

`lib/recipes-api.mjs` contains the shared handlers. `lib/recipe-model.mjs` validates the portable recipe format. `app/api/[[...path]]/route.ts` connects them to the deployed bindings. `db/schema.ts` and the generated `drizzle/` migrations define the database. The existing Vinext Sites integration builds and packages the Worker.

Keep the project ID and binding names unchanged so updates retain the same database and photos. Follow the Sites skill for source credentials, builds, migrations and publication. Do not place credentials in source.

The initial recipe in `lib/seed-recipes.json` is seeded once transactionally. Changing this file or redeploying cannot replace subsequent edits. The database, not the seed, is the authoritative shared cookbook.

## API

All cookbook responses are `{schemaVersion: 1, revision, recipes: [...]}`. Responses are not browser-cached. Mutation bodies use `Content-Type: application/json`.

- `GET /api/recipes`: get the current shared snapshot and revision.
- `PATCH /api/recipes/:id/sections/:section`: submit `{base, value}` for `details`, `ingredients`, `steps` or `notes`. The base must be the section originally shown to the editor. A same-section conflict returns HTTP 409 with the current catalogue. Edits to other sections can proceed independently. Repeating an already-applied value is successful without a second write.
- `POST /api/recipes/import`: submit `{baseRevision, schemaVersion: 1, recipes: [...]}`. This atomically adds or replaces the supplied IDs while preserving all others. A stale revision returns 409 without partial changes.
- For deletion, the same import endpoint accepts `operation: "delete"` with one deletion record per selected ID. The revision guard covers the entire selection. A successful batch removes the selected database rows and preserves photo objects that other recipes may share.
- `GET /api/photos/:hash.ext`: retrieve an immutable uploaded photo.

Photo uploads are supplied as JPEG, PNG or WebP data URLs in the details section. They are validated and stored under a deterministic content hash; saved recipe data uses the resulting shared photo URL. A retry after a lost response resolves to the same photo. An unsuccessful recipe update may leave an unused photo object, but never removes a photo another recipe uses.

## Adding recipes through ChatGPT

Fetch the live catalogue to obtain the latest revision. Normalize the new recipe using the app's documented schema, preserve existing IDs, then call the import endpoint with only the intended new or changed recipes and the fetched `baseRevision`. Read back the result. On 409, fetch and review the newer data before retrying. Do not update the GitHub seed file expecting it to publish a recipe.

## Validation

Run `node --test tests/recipes-api.test.mjs` for the API's real-SQL transaction, conflict, retry, data validation and photo tests. After a schema change, generate and inspect appended migrations with `npm run db:generate`; never rewrite applied migrations. Build through the Sites build helper before packaging. Validate the published frontend against the actual public service before reporting completion.
