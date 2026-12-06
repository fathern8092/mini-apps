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
| `POST /scan` | `tasks/sleevenote.mjs` | Record image identification, catalogue hints and optional Discogs matching. |
| `POST /album-match` | `tasks/sleevenote.mjs` | Separate `plan`, `choose`, `taste` and `about` stages, with the existing schemas and cited research. |
| `POST /game-scan` and `/game-scan/terra` | `tasks/kart-klub.mjs` | Terra game identification with optional console constraint. Both paths use the same task. |
| `POST /shopping-list/normalize` | `tasks/family-table.mjs` | Bounded ingredient grouping and shopping categories in one model call. The browser computes quantities and retains its basic list on failure. |
| `POST /recipes/parse` | `tasks/recipe-parse.mjs` | Organise pasted recipe text into an editable draft in one model call. The app saves only after the user reviews and submits it. |

All task and capability requests retain the existing bearer access code and allowed origin `https://fathern8092.github.io`. Public `/health` only verifies the deployed runtime. Authenticated readiness checks confirm that service credentials are configured; they do not perform a billable model call or prove API billing/model access. There is no browser-accessible endpoint for arbitrary model names, tools or prompts.

Family Table's response groups contain `name`, `sourceIds` and `category`. Supported categories, in shopping order, are `produce`, `meat`, `dairy`, `bread_eggs`, `cupboard`, `alcohol`, `frozen`. The server validates every category and returns groups sorted by that fixed order, then their earliest input source. The model uses original ingredient text to distinguish fresh, dried, canned and frozen forms; frozen takes precedence over the underlying food type. Category metadata cannot change quantities, ingredient names or source coverage. Optional, alternative and unparsed ingredient lines retain the existing singleton rules. Older app versions can ignore the added field and still receive the ordered groups.

`task-models.mjs` keeps each task's settings independent. The refactor retains existing model choices: Terra for sleeve identification, research and taste verdicts; 4.1 mini for album-search planning; Sol for album-candidate comparison; Terra with medium reasoning and an 80-second timeout for game identification; Luna with no reasoning for shopping normalization. Recipe parsing has its own Luna configuration: no reasoning, at most 10,000 output tokens and a 45-second provider deadline. Model lifecycle changes should be deliberate task changes with regression checks, rather than a global model replacement.

### Recipe draft contract

`POST /recipes/parse` accepts exactly `{ "text": "pasted recipe text" }`, up to 30,000 characters within a streamed 128 KiB JSON request. It advertises capability `recipes.parse`. The server selects the model; browser-supplied model names, tools and other request fields are rejected. There is no URL-import or image-reading mode in this task.

The response is `{ "recipe": { "title", "servings", "tags", "ingredients", "steps", "notes" }, "warnings": [] }`. Ingredient groups contain a `title` and `items` array. The draft has no ID, timestamp or photo; the app supplies those when the user explicitly saves to the existing shared cookbook. This service does not write or store recipes.

Source text is treated as untrusted data. The prompt preserves supplied quantities, fractions, ranges, temperatures, timings, optional choices, group headings and method order. Missing values remain empty for the user to fill in. It does not infer dietary tags, add ingredients mentioned only in a method, invent missing amounts, or silently merge several recipes. Ambiguities and missing content appear in review warnings. A human check is still required: structural validation cannot prove that a model copied every detail correctly.

Validation limits are 240 characters for the title or ingredient-group heading, 100 for servings, 12 tags of 40 characters, 40 groups with at most 100 ingredient lines each and 300 lines total (500 characters per line), 100 steps of 2,000 characters, 8,000 characters of notes, and 8 warnings of 300 characters. Empty title/servings/ingredients/steps are permitted in a draft. Existing groups and list entries cannot be empty. Unexpected fields, invalid text, truncation, refusals, malformed output and provider responses over 512 KiB are rejected. Failed calls are not automatically retried; the browser retains the pasted text for retry or manual entry.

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
