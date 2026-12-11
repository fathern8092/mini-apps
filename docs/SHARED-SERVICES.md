# Mini Apps shared services

Mini Apps has one connection for its paid AI capabilities. Kin's Cookbook, Kart Klub and Sleevenote use the same small browser helper and Cloudflare service. Each task retains its own model configuration, prompt, validation and workflow. The launcher does not need to remain open.

## Connect a browser

Open [Mini Apps connection settings](https://fathern8092.github.io/mini-apps/launcher/settings.html), enter the service address and private access code, then choose the check-and-save action. Existing valid Sleevenote connections migrate automatically. A new browser or phone needs its own connection setup; browser storage does not synchronise credentials between devices.

The existing service address is `https://sleevenote.thedosullivan.workers.dev`. Its historical name is retained to keep existing phones connected. The access code is the existing `SCAN_TOKEN`. It is not the OpenAI API key. Keep both credentials out of this public repository, logs, screenshots and support messages.

Checking a connection confirms that the service accepts the access code. It does not make a paid model request or prove that billing and every model are available. Individual apps report model failures while preserving their usable results or queued work.

The public recipe-app link continues to allow the intended shared cookbook access. Paid AI calls additionally require the private Mini Apps connection. The service is intended for a trusted personal collection; it does not provide account login, separate family roles or per-device revocation.

## Where things live

| Component | Source | Runs or persists in |
| --- | --- | --- |
| Launcher and connection settings | `launcher/` | GitHub Pages / the browser. |
| Common browser connection helper | `shared/connection.js` | Each app's own page. |
| App interfaces and local workflows | `recipes/`, `cartnote/`, `sleevenote/`, `house-tinder/` | GitHub Pages / the browser. |
| Canonical AI backend | `services/ai/` | The existing Cloudflare Worker named `sleevenote`. |
| Provider credentials | Cloudflare runtime secrets | Worker environment only. |
| Kin's Cookbook recipes and photos | Its existing Sites API; recovery documentation in `recipes/` | D1 and R2, with independent weekly GitHub backups. |
| House Tinder catalogue | Scheduled handler in `services/ai/` and the [Apify monitor input](../house-tinder/apify-monitor-input.json) | Dedicated Cloudflare D1 database `house-tinder-catalogue`, bound as `HOUSE_DB`. Apify keeps a named comparison snapshot. |
| House Tinder Likes, passes, filters and destinations | `house-tinder/` | The browser that saved them. |
| Record/game histories and queues | Their existing app-specific storage | The browser/device that created them. |

The shared service does not become a common database for recipe or scan data. Future speech capabilities can be added as separate task modules when needed; they are not implemented by this refactor.

## Browser contract and migration

Load `../shared/connection.js` before an app's own scripts. It exposes `MiniAppsConnection`:

| Method | Contract |
| --- | --- |
| `read()` / `available()` | Read a validated connection or report whether one is available. |
| `check(connection, options)` | Authenticate against `GET /connection`; accept older services returning `ready: true`. |
| `save(connection)` | Save a validated connection; report whether it persisted or is available only in this page session. Settings check it with the service before replacing a working connection. |
| `clear()` | Disconnect the new and legacy connection records. |
| `onChange(callback)` | Observe local changes, other-tab storage changes and returning to the app. |
| `request(path, options)` | Send an authenticated, bounded request and return the HTTP response. The app validates its status and response data. |

The new storage key is `mini-apps.connection.v1`. A valid `sleevenote.connection` is migrated; the new record is authoritative. Saving also maintains the legacy connection for older cached apps. Disconnecting clears both records so an old value cannot silently reconnect the app. This compatibility concerns credentials only: never migrate or merge recipe data, histories, taste profiles or queues through this helper.

Only an HTTPS `.workers.dev` origin is accepted. Credentials are sent with `Authorization: Bearer ...`, with redirects and cookies disabled. The helper permits the known service routes, not arbitrary destinations. Individual apps keep their own cancellation and response-validation rules. Do not apply automatic retries to paid requests merely because a response was interrupted; a remote call may already have completed.

These apps share the `https://fathern8092.github.io` origin. Browser storage is shared at that origin; app folders and PWA manifest IDs are not security boundaries. Do not place untrusted applications or third-party scripts on this origin. The app icons and installation scopes remain separate.

## Backend operations

The backend preserves the existing HTTP paths so installed apps and older cached clients continue working.

| Route | Task | Capability |
| --- | --- | --- |
| `GET /health` | Public, fixed runtime marker; makes no provider request. | No authentication; no account or user data. |
| `GET /connection` | Check authentication and service metadata. | None required beyond the access code. |
| `GET /v1/capabilities` | Read the current service capabilities. | None required beyond the access code. |
| `GET /house-tinder/catalogue` | Read the complete catalogue. Pass the last verified `updatedAt` as `since` to check for changes. | Mini Apps access code and `HOUSE_DB`. |
| `GET /house-tinder/listings`, `POST /house-tinder/search` and `POST /house-tinder/search/status` | Legacy feed during initial cutover and older clients’ confirmed searches. | Mini Apps access code and Apify. |
| `POST /house-tinder/station-drive` | Calculate driving miles and time for the visible home to Woking station. | Mini Apps access code and the Worker secret `GOOGLE_ROUTES_API_KEY`. No AI model. |
| `POST /scan` | Identify a record sleeve. | `sleevenote.scan` |
| `POST /album-match` | Plan/compare catalogue searches and research album context or taste fit. | `sleevenote.album-match` |
| `POST /game-scan` and `/game-scan/terra` | Identify a game using Terra and the selected console constraint. | `kart-klub.scan` |
| `POST /shopping-list/normalize` | Propose equivalent ingredient groups, cleaned shopping labels and categories, with quantity checks and arithmetic retained in the frontend. | `recipes.shopping-list` |
| `POST /meal-plan/ingredients` | Identify recipe products, interpret a one-time pantry entry and assess coverage for the selected menu. The cookbook computes exact shortfalls. | `recipes.meal-plan` |
| `POST /recipes/photo` | Generate one candid home-cooked dish photo from the recipe text using GPT-Image-2.6 Sunburst. The photo stays in the form until the user saves. | `recipes.photo` |
| `POST /recipes/edit` | Propose revisions to an existing recipe from a written instruction. | `recipes.edit` |
| `POST /recipes/parse` | Arrange pasted recipe text into an editable draft. The user reviews and saves through the existing cookbook API. | `recipes.parse` |

Keep each task's model, output limits, reasoning, permitted tools, schema and prompt in its own server configuration or task module. Browser input must not select arbitrary models, prompts, tools or limits. The current intended game recognition behavior is the Terra implementation with console constraints; the old separate deployment copy had drifted and must not be restored wholesale.

Shopping cleanup uses the existing `recipes.shopping-list` task and connection, with `gpt-6-luna`, a 10,000-token output ceiling and a 35-second provider timeout. With `presentationVersion: 2`, the model identifies distinct purchases and aisles across the full list and quotes each contributing line’s measure. The app checks source coverage and quantities, sums compatible units and preserves unresolved wording. Older clients retain their response contracts. Cleanup operates on the current shopping list and never edits saved recipes. [Backend contract](../services/ai/README.md#shopping-presentation-contract)

With `mode: "staples"`, the meal planner and shopping-list picker submit unresolved recipe lines and the household’s configured staple names. The existing meal-plan task identifies each line by index and returns the matching staple index or `-1`. The browser caches decisions by exact recipe wording and the current set of staples. A failed match leaves the ingredient available to buy.

The meal planner sends one additional request for the selected menu when rough quantities need assessing. With `mode: "coverage"`, `pantry` contains the original phrase and matched name for each food. Each entry in `groceries` contains every source line for that product, including repeated nights, and its exact decision when available. The Worker returns `matches` with a grocery index (`row`), the contributing pantry indices (`stock`), and a `covered` or `check` decision. Missing foods keep their local shopping decision. The server rejects invalid or repeated row references. The client preserves exact shortfalls and user overrides. Pantry input and coverage results last only for the current plan.

Recipe parsing is a separate `recipes.parse` task, using `gpt-6-luna` with no reasoning effort, a 10,000-token output ceiling and a 45-second provider timeout. It accepts one pasted recipe up to 30,000 characters, makes one structured-output call without tools or retries, and returns only draft content and review warnings. IDs, photos and saved timestamps are not model output. Missing source details remain blank. The browser's 55-second request deadline includes the result transfer. This route never writes the cookbook; adding the reviewed draft uses the existing Sites API. It shares credentials and transport with shopping matching but has its own prompt, schema, limits and model configuration.

All paid routes require the existing access code. Origin checks supplement authentication; they are not a replacement for it. Requests and responses have task-specific size and time limits. Logs should contain only bounded operation metadata, such as the task name, model, duration, outcome and available usage counts. Never log tokens, images, ingredient text, taste profiles or research content.

Provider keys are runtime secrets, not public build variables. Preserve `OPENAI_API_KEY`, `SCAN_TOKEN` and optional `DISCOGS_TOKEN` on the existing Worker. Existing OpenAI project and spend settings are outside this source refactor. Optional rate-limit configuration is described with the backend; it must not be mistaken for an exact monetary spending cap.

## Deployment and source of truth

**Cutover status: live, verified on 6 December 2026.** The existing Worker is connected to `fathern8092/mini-apps`, branch `main`, root `services/ai`. Cloudflare successfully deployed [commit `009ef60`](https://github.com/fathern8092/mini-apps/commit/009ef601bb3f924c504be247e143127bb26a5f12) in [build `4a282cc8`](https://dash.cloudflare.com/a15fbc3ba82e40ec6163788ba5861f80/workers/services/view/sleevenote/production/builds/4a282cc8-6328-40ce-b8f7-5fb6aa15489e), producing Worker version `9c35786d-b49b-4629-8140-a05dd73d707a`. The live `/health` marker returned the expected Mini Apps service/version/status, and `/connection` rejected a request without the private access code. The browser used for release validation had no saved service connection, so an authenticated connection check and paid model calls were not performed.

The authoritative source is this repository's `services/ai/` directory. There must be no independently maintained backend mirror. The old `sleevenote/worker/` path is a documentation pointer. The historical `fathern8092/sleevenote` repository is retained for reference; its Git deployment trigger for this Worker has been disconnected. A GitHub Pages release alone does not deploy the AI backend.

**Recipe parsing release, 6 December 2026:** the existing Worker successfully built [commit `69f2842`](https://github.com/fathern8092/mini-apps/commit/69f284284638cd9d7e46a1b1e7c790fdf9575b85) in [Cloudflare build `f64d2ee9`](https://dash.cloudflare.com/a15fbc3ba82e40ec6163788ba5861f80/workers/services/view/sleevenote/production/builds/f64d2ee9-44c0-44f5-9267-584dd1dfc90d), confirmed by **Workers Builds: sleevenote**. The live health marker was correct and the new `/recipes/parse` route rejected an unauthenticated request. The release-validation browser showed **Not connected**, so parsing was verified with mocked provider responses and full browser integration, not a live paid request. Existing configured browsers use their saved connection without another setup step.

**Shopping cleanup release, 6 December 2026:** the existing Worker successfully built [commit `5617a30`](https://github.com/fathern8092/mini-apps/commit/5617a30a46961789814f2f3be4a0285ddde3b0ad) in [Cloudflare build `2907a124`](https://dash.cloudflare.com/a15fbc3ba82e40ec6163788ba5861f80/workers/services/view/sleevenote/production/builds/2907a124-385d-474a-aa0b-fb14472e3809), confirmed by **Workers Builds: sleevenote** and the active deployment. The live health marker was correct and `/shopping-list/normalize` rejected an unauthenticated request. Backend tests cover both response versions; the frontend uses controlled AI responses for repeatable cleanup, arithmetic, warning and cancellation checks. No paid live model call was made from the release-validation browser.

Configure the **existing Worker**, preserving its URL and secrets:

| Cloudflare build setting | Value |
| --- | --- |
| Worker | `sleevenote` |
| Git repository | `fathern8092/mini-apps` |
| Production branch | `main` |
| Root directory | `services/ai` |
| Build command | No additional build step unless required by the checked-in backend package. |
| Deploy command | `npx wrangler deploy` |
| Included build watch paths | `services/ai/*` |
| Preview builds | Disabled during this production migration. |
| Build cache | Enabled; existing build token retained. |

The service's checked-in Wrangler configuration must retain `name: "sleevenote"`. Creating a differently named Worker would not automatically transfer the runtime secrets or update saved browser connections. A repository connection change may require the owner's Cloudflare/GitHub authorisation; prepare and test the source before that final step.

GitHub Pages continues to publish the frontend from the repository root. Shared browser-code changes must also update the importing apps' cache declarations or versioned references. Cache only app shell assets; do not cache authenticated service responses or the shared cookbook as an offline replacement.

## Release checks

Run the common connection tests and every backend task's regression tests. Verify that each configured operation uses its own intended model and schema, rejected authentication makes no provider call, and legacy routes remain compatible. Check the shopping-list tests for Kin's Cookbook as well as its online-editing behavior when changing its integration.

At phone width, check the launcher settings, a migrated connection, invalid-code handling, disconnect/reconnect, and all three apps opening the common settings. Use mocked photo/model responses for repeatable UI tests; never add dummy recipes to the public cookbook or overwrite saved histories. Test background connection changes and interrupted requests so work is not lost or incorrectly reported as saved.

Before reporting a backend release as live, verify the **Workers Builds: sleevenote** result for the correct repository and commit, then confirm that `GET /health` returns `service: "mini-apps"`, `apiVersion: 1` and `status: "ok"`. Check the authenticated capabilities and intended route behavior through an already connected browser when available. The health marker verifies deployed code; a bare unauthenticated `401` verifies route protection. Neither verifies a paid model call. State clearly when authentication, a paid live call or a physical phone capability could not be tested.

To recover a future code change, revert the relevant change inside the current source layout and verify the new deployment. For an immediate runtime rollback, restore a known-good Worker version through Cloudflare's Deployments view, then fix the canonical source before its next deployment. The pre-migration reference was the historical repository's [commit `8a2db14`](https://github.com/fathern8092/sleevenote/commit/8a2db1494b7c5dcdcc015f530b13f933d4ef26a5). Do not revert the entire folder migration while leaving Cloudflare pointed at a deleted `services/ai` root; a deliberate return to the old layout would also require restoring its repository and build-root settings.

Keep source, non-secret configuration and recovery instructions in Git. Runtime credentials are restored or rotated through their provider; never put a secret backup into the public repository. Recipe recovery remains separate and follows the cookbook's existing backup documentation.

House Tinder also supports `POST /house-tinder/extra-drives` for one property and up to three locally configured UK destinations and an optional public National Rail station ID. This uses the existing Mini Apps access code and `GOOGLE_ROUTES_API_KEY`; no new secret or AI task is needed. Destination addresses remain in the user's browser, except for the routing request to the Worker and Google. Each configured route may use Google quota.

House Tinder’s monitor covers homes for sale within five miles of Woking from £850,000 to £1,300,000, including under-offer stock. The target Apify schedule is one run at 07:00 Europe/London, returning changes Monday–Saturday and the full inventory on Sunday. The fixed search uses `maxResults: 0` and an initial $0.50 maximum charge per run. See the [collection plan and spending limits](../house-tinder/README.md#budget-and-completeness) before changing the budget.

The same `sleevenote` Worker checks Apify every ten minutes using the scoped `APIFY_API_TOKEN`. Grant Read and List runs access to the additional task and its default run storages. Keep its task ID privately in D1. The Worker merges verified updates into the catalogue. The browser only reads results and filters locally. The previous 500-row feed is a temporary fallback before the first complete catalogue, so retain the old task and `HOUSE_TINDER_TASK_ID` during cutover. See [D1 and Worker configuration](../services/ai/README.md#house-tinder-catalogue) and [backup and rollback](../house-tinder/README.md#backup-and-rollback).
