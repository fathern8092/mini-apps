# Mini Apps AI service

This directory is the canonical backend source for the Mini Apps collection. It contains one Cloudflare Worker with separate task modules and model settings. Its Worker name remains `sleevenote` so deployment updates the existing service at <https://sleevenote.thedosullivan.workers.dev> and preserves its configured runtime secrets.

## Deploy

Configure the existing Worker's Git integration to use `fathern8092/mini-apps`, branch `main`, root directory `services/ai`, and deploy command `npx wrangler deploy`. Build watch paths should include `services/ai/*`. No application build command is needed. Check every route's tests before deploying changes to shared code.

These Git settings were connected in Cloudflare on 6 December 2026 using the existing `sleevenote` build token. Production builds are enabled, preview builds are disabled and build caching is enabled. The former `fathern8092/sleevenote` Git trigger was disconnected. See the [current deployment status](../../docs/SHARED-SERVICES.md#deployment-and-source-of-truth) for the separately verified runtime release.

From an authenticated local checkout:

```sh
cd services/ai
node --test *.test.mjs
npx wrangler deploy
```

The AI and record lookup secrets are `OPENAI_API_KEY` and the existing private `SCAN_TOKEN`; `DISCOGS_TOKEN` remains optional. Keep their values out of Git, browser code and logs. A new deployment of the existing Worker must retain its secrets. Local development can use an ignored `.dev.vars` file copied from the empty example. OpenAI project settings and budget limits are managed separately.

## Tasks and compatibility

| Route | Task module | Behaviour |
| --- | --- | --- |
| `GET /health` | Router | Public fixed runtime marker: `service`, `apiVersion` and `status`. No credential, provider or billing check. |
| `GET /connection` | Router | Authenticated readiness and supported capabilities. Retains `ready: true` and `shoppingList: true` for older clients. |
| `GET /v1/capabilities` | Router | The same explicit capability contract. |
| `POST /house-tinder/station-drive` | `tasks/station-drive.mjs` | One drive from a listing pin or UK address to Woking station. Returns distance in metres, seconds and the origin type. |
| `GET /house-tinder/catalogue` | `tasks/house-monitor.mjs` and `tasks/house-catalogue.mjs` | Read the verified D1 catalogue or check for changes using an optional `since` timestamp. |
| `GET /house-tinder/listings` | `tasks/house-tinder.mjs` | Legacy capped feed for older clients and initial cutover. |
| `POST /house-tinder/search` | `tasks/house-search.mjs` | Legacy clients only. Start one fixed Rightmove Actor with the requested radius and price range after cost confirmation. Returns an encrypted receipt. |
| `POST /house-tinder/search/status` | `tasks/house-search.mjs` | Legacy clients only. Check a receipt and return pending or validated results. No Actor starts. |
| `POST /scan` | `tasks/sleevenote.mjs` | Record image identification, catalogue hints and optional Discogs matching. |
| `POST /album-match` | `tasks/sleevenote.mjs` | Separate `plan`, `choose`, `taste` and `about` stages, with the existing schemas and cited research. |
| `POST /game-scan` and `/game-scan/terra` | `tasks/kart-klub.mjs` | Terra game identification with optional console constraint. Both paths use the same task. |
| `POST /shopping-list/normalize` | `tasks/kins-cookbook.mjs` | Bounded ingredient grouping and shopping categories in one model call. The browser computes quantities and retains its basic list on failure. |
| `POST /recipes/photo` | `tasks/recipe-photo.mjs` | Generate a draft recipe photo using the Images API. |
| `POST /recipes/edit` | `tasks/recipe-edit.mjs` | Suggest field replacements from the cook’s prompt for review before saving. |
| `POST /recipes/parse` | `tasks/recipe-parse.mjs` | Organise pasted recipe text into an editable draft in one model call. The app saves only after the user reviews and submits it. |

timber supports its own account session for the catalogue, listings and driving routes. Other task and capability requests retain the existing bearer access code and allowed origin `https://fathern8092.github.io`. Public `/health` only verifies the deployed runtime. Authenticated readiness checks confirm that service credentials are configured; they do not perform a billable model call or prove API billing/model access. There is no browser-accessible endpoint for arbitrary model names, tools or prompts.

The legacy shopping-list response groups contain `name`, `sourceIds` and `category`. Supported legacy categories, in shopping order, are `produce`, `meat`, `dairy`, `bread_eggs`, `cupboard`, `alcohol`, `frozen`. The server validates every category and returns groups sorted by that fixed order, then their earliest input source. The model uses original ingredient text to distinguish fresh, dried, canned and frozen forms; frozen takes precedence over the underlying food type. Category metadata cannot change quantities, ingredient names or source coverage. Optional, alternative and unparsed ingredient lines retain the existing singleton rules.

### Shopping presentation contract

Current clients send `presentationVersion: 2` on the existing route. The Worker gives the model one required field per submitted line, with an ID and optional/alternative flags. The model assigns each line a purchase name, aisle and quoted measure. A compound quantity stays on its original line. The Worker groups matching names and aisles, keeps alternatives and optional lines separate, restores the original source IDs and returns `{products: [{name, category, parts: [{id, amount, unit}]}]}`. The product name and aisle describe the actual purchase. Each part quotes its amount and unit from its own source. An empty amount means unspecified and null preserves a complex measure. The browser checks quantities against the original text, sums compatible measures and retains the original wording when it cannot verify an amount. Duplicate, unknown and missing source references reject the result. Version 2 retains the version 1 request limits and model settings.

Version 1 clients opt in with `{ "sources": [...], "presentationVersion": 1 }`. Requests without that flag retain the existing response shape, seven categories, 120-character name limit and 64 KiB request limit. Version 1 permits source names up to 400 characters and JSON bodies up to 192 KiB, still with at most 150 source lines of 400 characters. Both declared and actual streamed sizes are bounded. Unknown presentation versions are rejected before a provider call.

Version 1 returns `{ "groups": [...], "cleanedSources": [...] }`. Each group contains `name`, `sourceIds`, `category` and `categoryReason`. The name remains an exact original source-name reference. `cleanedSources` contains only changed display proposals of `{ "sourceId", "text" }`; IDs must be unique and belong to the original request, text must be a non-empty line of at most 400 characters, and an empty array is valid. The original source lines are never replaced by the service.

The prompt allows obvious spelling/case corrections and removes irrelevant cooking or editorial prose, such as “save fronds for soup base”. It requires exact original quantities, fractions, ranges, units, pack sizes, optionalness, alternatives, buying forms, varieties and product names. Ambiguous cleanup should be omitted. The frontend checks each proposal's quantities and ingredient identity before applying it, keeps an unsafe proposal's original line, and performs all arithmetic. Optional, alternative and unparsed sources still remain singleton groups in the server response; the frontend may safely combine cleaned lines only after validating them.

Version 1 adds `other`, ordered after alcohol and before frozen. It is used for ingredients that cannot confidently be identified or assigned to one shopping section. `categoryReason` is a short factual explanation, up to 240 characters; known categories normally use an empty reason. An unsupported category becomes `other` with a fixed explanation, preserving the affected ingredient and the rest of the list. All explicitly frozen goods remain last. Missing/duplicate/unknown source IDs, malformed cleanup records, unsupported fields and invalid explanations still reject the structural result. Controlled validation errors start with `AI shopping check: `, are limited to 300 characters and may name a sanitized excerpt from a known input ingredient. The browser may show that explanation; upstream diagnostics are never forwarded or logged.

`task-models.mjs` keeps each task's settings independent. The refactor retains existing model choices: Terra for sleeve identification, research and taste verdicts; 4.1 mini for album-search planning; Sol for album-candidate comparison; Terra with medium reasoning and an 80-second timeout for game identification; Luna with no reasoning for shopping normalization. Shopping has a 10,000-token output ceiling to accommodate optional display proposals and a 35-second provider deadline. Recipe parsing has its own Luna configuration: no reasoning, at most 10,000 output tokens and a 45-second provider deadline. Model lifecycle changes should be deliberate task changes with regression checks, rather than a global model replacement.

### Recipe draft contract

`POST /recipes/parse` accepts exactly `{ "text": "pasted recipe text" }`, up to 30,000 characters within a streamed 128 KiB JSON request. It advertises capability `recipes.parse`. The server selects the model; browser-supplied model names, tools and other request fields are rejected. There is no URL-import or image-reading mode in this task.

The response is `{ "recipe": { "title", "servings", "tags", "ingredients", "steps", "notes" }, "warnings": [] }`. Ingredient groups contain a `title` and `items` array. The draft has no ID, timestamp or photo; the app supplies those when the user explicitly saves to the existing shared cookbook. This service does not write or store recipes.

Source text is treated as untrusted data. The prompt preserves supplied quantities, fractions, ranges, temperatures, timings, optional choices, group headings and method order. Missing values remain empty for the user to fill in. It does not infer dietary tags, add ingredients mentioned only in a method, invent missing amounts, or silently merge several recipes. Ambiguities and missing content appear in review warnings. A human check is still required: structural validation cannot prove that a model copied every detail correctly.

Validation limits are 240 characters for the title or ingredient-group heading, 100 for servings, 12 tags of 40 characters, 40 groups with at most 100 ingredient lines each and 300 lines total (500 characters per line), 100 steps of 2,000 characters, 8,000 characters of notes, and 8 warnings of 300 characters. Empty title/servings/ingredients/steps are permitted in a draft. Existing groups and list entries cannot be empty. Unexpected fields, invalid text, truncation, refusals, malformed output and provider responses over 512 KiB are rejected. Failed calls are not automatically retried; the browser retains the pasted text for retry or manual entry.

### Recipe edit contract

`POST /recipes/edit` accepts an instruction of up to 2,000 characters and the editable recipe text within a 128 KiB body. Each response field is either a complete replacement or null to keep the original. Steps carry text and a first-line formatting flag. The browser and Worker validate the same wire format in `shared/recipe-edit-format.mjs` at the repository root. Release changes to that contract together with the Worker task so the backend build watch path is triggered. The Worker has no cookbook write access.

## Shared transport and limits

`shared/openai.mjs` applies server-owned model settings, storage-disabled Responses requests, fixed request deadlines, bounded responses and safe errors. It makes no automatic paid retries. `shared/http.mjs` enforces streamed byte limits, while `shared/photo.mjs` validates JPEG uploads. App prompts, output validation, research rules and shopping arithmetic policy stay in their task modules.

Worker logs contain only task/model identifiers, HTTP status, durations and numeric token counts when supplied by OpenAI. They omit API keys, access codes, prompts, images, ingredient text, listener preferences, response prose and upstream exception messages. The timber catalogue has a dedicated D1 database. The AI tasks do not store user content there.

An optional Cloudflare Rate Limiting binding named `AI_RATE_LIMITER` can apply one shared authenticated allowance. If the binding is absent, request-size, timeout and output limits still apply; no distributed request-rate limit is claimed. A suggested configuration is 60 requests per 60 seconds, after selecting an unused numeric namespace for this Cloudflare account:

```json
"ratelimits": [
  { "name": "AI_RATE_LIMITER", "namespace_id": "CHOOSE_UNUSED_NUMERIC_ID", "simple": { "limit": 60, "period": 60 } }
]
```

Replace the illustrative namespace before using the configuration. Native limits are approximate and local to each Cloudflare location, so they are not a strict global spending cap. The binding is intentionally optional during migration. See [Cloudflare rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).

Speech-to-text and text-to-speech can be added later as separate task modules with their own input formats, models and limits. They should reuse authentication and connection handling without moving existing app data into this service.

## Migration validation

The focused Node suites cover authentication and legacy routes, public runtime health, per-task model settings, input/output bounds, schema rejection, safe errors, Discogs matching and fallback, cited album research, shopping grouping, recipe-draft parsing and the optional rate-limit contract. Provider responses are mocked; these tests do not perform paid OpenAI calls or establish live model/billing access. Deployment and live service verification are separate release steps.

## timber catalogue

The existing `sleevenote` Worker serves the catalogue using the Mini Apps bearer code. No OpenAI key is required for timber. The Cloudflare scheduled handler runs every ten minutes (`*/10 * * * *`) to check Apify for completed runs. This is a read-only operation on Apify. The separate [Apify schedules](../../house-tinder/README.md#target-schedule) control collection and costs. Neither serving the catalogue nor polling starts an Actor.

### Configure the existing Worker

1. Create or select the dedicated Cloudflare D1 database `house-tinder-catalogue` and verify the binding `HOUSE_DB` in the production Worker configuration. Keep the existing Worker name, secrets and unrelated bindings. Use a separate database from Kin’s Cookbook.
2. In that database’s **D1 Console**, replace the placeholder with the Apify saved monitor task ID and execute the following SQL. Use the saved task ID only, without any credentials. Keep it out of Git. The Worker initialises its separate catalogue, run, listing date and price tables.

```sql
CREATE TABLE IF NOT EXISTS house_monitor (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  task TEXT NOT NULL
);
INSERT INTO house_monitor (singleton, task)
VALUES (1, '<monitor task ID>')
ON CONFLICT(singleton) DO UPDATE SET task = excluded.task;
```

3. Grant the existing scoped `APIFY_API_TOKEN` **Read** and **List runs** access on this additional saved task and access to its runs’ default datasets and key-value stores for input and output checks. Keep the token in Worker secrets. The monitor does not need Run permission. Retain `HOUSE_TINDER_TASK_ID` and its read permissions for the previous feed.
4. Follow [timber setup](../../house-tinder/README.md#set-up-the-monitor) to initialise the full search before relying on changes-only runs. Verify deployment of the existing Worker, its D1 binding and its cron trigger separately from GitHub Pages. Check the authenticated endpoint and compare the baseline time and total with Apify. A green `/health` response or successful connection check does not validate the catalogue.

### Update and read contracts

- The monitor tracks the fixed Woking sale search at five miles, £850,000–£1,300,000, including under-offer homes. A complete first run establishes the baseline. Daily runs merge changes by Rightmove ID, including explicit status updates and verified removals. A home absent from a changes-only dataset retains its last known status. A full run reconciles the inventory and removes absent homes from active results. An unexplained absence alone cannot prove a sale.
- `tasks/house-monitor-map.mjs` validates the dataset and maps the detailed listings to stable app IDs. `tasks/house-catalogue.mjs` batches changes to `house_runs`, `house_listings`, `house_listing_dates` and `house_prices` in D1. It records observed price changes and keeps previous prices across full refreshes. Duplicate, malformed or incomplete updates must leave the last accepted catalogue intact. The next successful scheduled full search can recover a broken chain.
- `GET /house-tinder/catalogue` returns `source: "monitor"`, `complete: true`, `capped: false`, `limit: null`, the fixed `search`, ISO timestamps `updatedAt` and `baselineAt`, `rawCount`, `lastRunChanges`, active `listings` and explicit `unavailable` pairs of `{id,status}`. The count covers the search including unavailable stock. A listing can include `previousPrice`, a signed GBP `priceChange` and `priceChangedAt`. Unconfirmed missing records remain internal, so Likes can show availability as unconfirmed.
- `firstListedDate` is a UK calendar day in YYYY-MM-DD form, or null. When `listingDateIsMinimum` is true, this day is the earliest evidence that a home was already listed. Its actual listing date could be earlier. `lastReducedDate` is the most recent dated price reduction reported for that listing. The app keeps it separate from `priceChangedAt`, which records when the monitor observed a price change. Date history follows the Rightmove ID through changes, weekly checks and periods off market.
- With a complete, fresh catalogue in memory, pass the URL-encoded `updatedAt` in `GET /house-tinder/catalogue?since=…`. An unchanged response contains `source: "monitor"`, `unchanged: true` and the same `updatedAt`. It cannot renew the age of the underlying data. A changed response supplies the complete catalogue. The browser never has to reconstruct a deck from a changes-only run.
- The database stores shared listing data, status and price history, update metadata and the private task reference. Household sign-in uses separate ht_ tables in this database for revocable sessions, decisions, recommendations and notifications. Local marks, filters and routing destinations stay on each phone. The app sends no shortlist to Apify.

### Diagnose a feed problem

`GET /health?feed` returns a fixed processing stage and the latest catalogue age in whole hours. During reconciliation it also shows the last verified age, the count difference and how many homes entered and exited in the last update. These aggregates contain no listing IDs, task references or household data.

A complete daily search can have fewer results than the merged catalogue. The [monitor](https://apify.com/xerneas_ftw/rightmove) emits a removal only after confirmation on the listing page. A price change outside our range, for example, can leave a listing absent without evidence of a sale. The Worker verifies every emitted category, page and removal. When the local count is higher, it saves the validated changes and keeps unidentified homes. The same transaction records the reported count and last verified time in `house_reconciliation`. The stage is `reconciling` until a valid full search, even if counts temporarily agree. A local count below the reported total (`shortfall`), inconsistent change types (`changes`) or a bad full search still blocks the import.

The phone requests `previous=1` automatically. After an interruption or 36 hours without a check, a dated deck can be used until seven days after the last verified inventory. An uncertain inventory has `complete: false`, `previousFeed: true` and `reconciliation` with `verifiedAt`, `reported`, `entered` and `exited`. The response still includes the entire merged deck and `rawCount` counts retained search rows. A delayed verified deck has `complete: true` and `previousFeed: true`. Use `previousSince` for conditional reads of either fallback. Standard clients without `previous=1` receive 503 in both cases. Refreshing never starts a new scrape.

An authenticated `503` with `code: "monitor_pending"` means no verified baseline is available yet. In the D1 Console, inspect `SELECT stage, checked_at FROM house_sync WHERE singleton = 1;` after the next scheduled check. An empty table calls for checking the private task reference and cron configuration. A stage ending in `_access` points to an inaccessible task or storage. Confirm the saved task ID and scoped token permissions before spending credits on another run.

For `history`, check for a failed or missing run since the last successful import. For `input`, compare the saved task with the [monitor input](../../house-tinder/apify-monitor-input.json). For `coverage` or `dataset`, compare the run’s `OUTPUT` report with the dataset. The reported result count must match listings scanned and every emitted row must arrive, including removals. A report showing partial searches, truncation or unverified removal counts cannot advance the catalogue. Retry reads of existing results before considering any paid intervention. A valid scheduled full run resets reconciliation. Verify the latest accepted update in D1 with `SELECT updated_at, baseline_at, raw_count, active_count, changes_count FROM house_runs ORDER BY updated_at DESC LIMIT 1;`.

### Legacy compatibility

The new app can read `/house-tinder/listings` only before its first verified catalogue when the endpoint is absent or the monitor is pending. The legacy feed checks the old saved task’s input and uses a 500-row cap including Sold STC. Its separate one-off search routes exist for older clients. Starting an old search requires Run permission, `confirmCharge: true`, an allowed radius and whole-pound prices. The old limits are $0.35 and 500 rows per on-demand search. Never automatically retry starts. Receipts expire after 24 hours and rotating the Apify token invalidates them. Current filters run locally. See [backup and rollback](../../house-tinder/README.md#backup-and-rollback) before reverting.

### Woking station drives

Set the production secret `GOOGLE_ROUTES_API_KEY` on the existing Worker and restrict it to the Google Routes API. Configure a suitable quota in Google Cloud. The station endpoint requires the same Mini Apps access code as the listing feed. It accepts one JSON location (`latitude` and `longitude`, or `address`, `postcode` and `outcode` as available). It fixes the destination, driving mode, response fields and traffic settings server-side. Each routable request uses a Compute Routes lookup and can incur charges. It returns only `distanceMeters`, `durationSeconds` and `source` (pin, postcode or street). Route results use no-store. A missing location or route returns 422. A missing or rejected key returns 503. No new Apify run or AI call is involved.

The authenticated `POST /house-tinder/extra-drives` route accepts `{origin, destinations, stationId?}` with one validated property origin, up to three UK destination address strings and an optional public NaPTAN railway station ID. At least one address or station is required. The station route is appended to the response array; older clients retain their original row count. It uses the same Google secret to make one traffic-unaware Compute Route Matrix call for valid destinations only. Returns `{routes:[...]}` in original input order; an invalid or unroutable destination has a null slot. No route data or address is logged or persisted by the Worker. Google bills per origin–destination element. The existing station endpoint is unchanged.
