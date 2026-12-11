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

The runtime secrets are `OPENAI_API_KEY` and the existing private `SCAN_TOKEN`; `DISCOGS_TOKEN` remains optional. Keep their values out of Git, browser code and logs. A new deployment of the existing Worker must retain its secrets. Local development can use an ignored `.dev.vars` file copied from the empty example. OpenAI project settings and budget limits are managed separately.

## Tasks and compatibility

| Route | Task module | Behaviour |
| --- | --- | --- |
| `GET /health` | Router | Public fixed runtime marker: `service`, `apiVersion` and `status`. No credential, provider or billing check. |
| `GET /connection` | Router | Authenticated readiness and supported capabilities. Retains `ready: true` and `shoppingList: true` for older clients. |
| `GET /v1/capabilities` | Router | The same explicit capability contract. |
| `POST /house-tinder/station-drive` | `tasks/station-drive.mjs` | One drive from a listing pin or UK address to Woking station. Returns distance in metres, seconds and the origin type. |
| `GET /house-tinder/listings` | `tasks/house-tinder.mjs` | Read the latest successful run of the saved Woking task. |
| `POST /house-tinder/search` | `tasks/house-search.mjs` | Start one fixed Rightmove Actor with the requested radius and price range after cost confirmation. Returns an encrypted receipt. |
| `POST /house-tinder/search/status` | `tasks/house-search.mjs` | Check a receipt and return pending or validated results. No Actor starts. |
| `POST /scan` | `tasks/sleevenote.mjs` | Record image identification, catalogue hints and optional Discogs matching. |
| `POST /album-match` | `tasks/sleevenote.mjs` | Separate `plan`, `choose`, `taste` and `about` stages, with the existing schemas and cited research. |
| `POST /game-scan` and `/game-scan/terra` | `tasks/kart-klub.mjs` | Terra game identification with optional console constraint. Both paths use the same task. |
| `POST /shopping-list/normalize` | `tasks/kins-cookbook.mjs` | Bounded ingredient grouping and shopping categories in one model call. The browser computes quantities and retains its basic list on failure. |
| `POST /recipes/photo` | `tasks/recipe-photo.mjs` | Generate a draft recipe photo using the Images API. |
| `POST /recipes/edit` | `tasks/recipe-edit.mjs` | Suggest field replacements from the cook’s prompt for review before saving. |
| `POST /recipes/parse` | `tasks/recipe-parse.mjs` | Organise pasted recipe text into an editable draft in one model call. The app saves only after the user reviews and submits it. |

House Tinder uses the same private access code without an OpenAI key. Keep `APIFY_API_TOKEN` and the saved `HOUSE_TINDER_TASK_ID` on the Worker. The saved task and on-demand Actor runs are independent. Search starts require `confirmCharge: true`, an allowed numeric radius and whole-pound `minPrice` and `maxPrice`. Only the fixed Woking sale search can run, with a $0.35 on-demand cap ($0.50 on the daily saved task) and a 500-item limit within five miles and £850,000–£1,300,000. All connected clients can start searches if the token has Run permission. Never automatically retry a start. The status route accepts only a server-issued receipt valid for 24 hours. Rotating the Apify token invalidates pending receipts. [House Tinder setup and usage](../../house-tinder/README.md)

Completed House Tinder daily and one-off responses include an active `listings` array and an `unavailable` array of `{id,status}` pairs. A listing-level flag or explicit current status can retire a listing with just a stable ID and URL. Possible codes are `sold`, `sold_stc`, `under_offer`, `withdrawn`, `reserved`, `let_agreed` and `off_market`. Only the browser compares results with local history or applies manual marks. Neither workflow submits the shortlist to Apify.

All task and capability requests retain the existing bearer access code and allowed origin `https://fathern8092.github.io`. Public `/health` only verifies the deployed runtime. Authenticated readiness checks confirm that service credentials are configured; they do not perform a billable model call or prove API billing/model access. There is no browser-accessible endpoint for arbitrary model names, tools or prompts.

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

Worker logs contain only task/model identifiers, HTTP status, durations and numeric token counts when supplied by OpenAI. They omit API keys, access codes, prompts, images, ingredient text, listener preferences, response prose and upstream exception messages. No application database or shared user-content store is introduced.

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

### Woking station drives

Set the production secret `GOOGLE_ROUTES_API_KEY` on the existing Worker and restrict it to the Google Routes API. Configure a suitable quota in Google Cloud. The station endpoint requires the same Mini Apps access code as the listing feed. It accepts one JSON location (`latitude` and `longitude`, or `address`, `postcode` and `outcode` as available). It fixes the destination, driving mode, response fields and traffic settings server-side. Each routable request uses a Compute Routes lookup and can incur charges. It returns only `distanceMeters`, `durationSeconds` and `source` (pin, postcode or street). Route results use no-store. A missing location or route returns 422. A missing or rejected key returns 503. No new Apify run or AI call is involved.

The authenticated `POST /house-tinder/extra-drives` route accepts `{origin, destinations, stationId?}` with one validated property origin, up to three UK destination address strings and an optional public NaPTAN railway station ID. At least one address or station is required. The station route is appended to the response array; older clients retain their original row count. It uses the same Google secret to make one traffic-unaware Compute Route Matrix call for valid destinations only. Returns `{routes:[...]}` in original input order; an invalid or unroutable destination has a null slot. No route data or address is logged or persisted by the Worker. Google bills per origin–destination element. The existing station endpoint is unchanged.

The daily endpoint verifies the completed run INPUT via its default key-value store before reading results; old broad runs are rejected. Daily and one-off feeds include `search`, `limit:500`, and `rawCount` in addition to availability and listing arrays. The daily task needs read access to its completed run's INPUT. Sold STC records count toward the cap but are excluded from active stock.
