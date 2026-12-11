# House Tinder

Mobile-first solo property discovery app. Open https://fathern8092.github.io/mini-apps/house-tinder/ after Pages publishes. The clearly labelled demo uses fictional property data and original illustrations; it never fetches or writes live listings.

## MVP

The daily search covers homes for sale within 10 miles of Woking, Surrey, priced £850,000–£1,300,000. It includes all property types and bedroom counts and excludes unavailable stock. Discovery supports horizontal swipes, like/pass buttons, undo, photos, property detail, original listing, shortlist, and pass-history reset. Demo and live state are separate. IndexedDB stores the last successful snapshot and local likes/passes. Likes persist even if a listing is no longer in the latest feed; no inference about whether it sold. No cross-device sync or couples mode yet. The latest successful daily run is read, not launched, by the app.

## Change the search

In **Settings → Search criteria**, choose 1–10 miles in single-mile steps, 15, 20, 30 or 40 miles. Enter both prices in whole pounds, with or without commas. Both endpoints are inclusive. The browser remembers the active search separately for live and demo. Existing installations keep their radius and decisions.

- **Apply filters** narrows the current results on this device. No Apify run starts. A narrower radius uses straight-line distances from Woking station. Homes with unknown distances or street ranges crossing the limit are hidden. The full source radius includes all returned homes, even if they have no reliable distance. Rightmove’s boundary can differ from distances measured from the station.
- **Search Rightmove** offers a one-off search when the requested area or price band extends beyond the available results. Confirm the cost to run the scraper. The server fixes the location to Woking and limits each request to $0.15 of Apify credit and 250 results, newest first. For 2, 4 and 6–9 miles it searches the next supported radius and applies the exact smaller filter locally. On capped or one-off results, **New search** can repeat a search with the same limits and confirmation.
- A one-off search uses the Rightmove Actor directly, separate from the saved daily task. The app keeps the previous deck until the new search succeeds. Refresh and reopening the app can check an unfinished search without submitting it again. A pending receipt expires after 24 hours. If the initial request times out without a receipt, check Apify Runs before trying again to avoid a duplicate charge. **Stop checking** drops the receipt and leaves the remote run alone.
- **Back to daily search** restores the 10-mile £850,000–£1,300,000 search. Likes and passes are shared across live searches. Demo data stays separate and never starts an Actor.

The current local postcode and street data covers roughly 12 miles from Woking station. Beyond that area, some homes may have no distance estimate. Narrowing an already capped set can omit homes further down the original search.

## Connect the live feed

1. Create an Apify Free account: https://console.apify.com/sign-up. Review the listing provider's terms and obtain the permission or licence required for automated retrieval and displaying content. Non-commercial use alone does not grant that permission.
2. Use an Apify Actor or saved task for a property source you are authorised to use. Its output should use the fields in the adapter below. The search must cover the whole selected area each day, not just newly added listings. Configure Woking, 10-mile radius, price range above, all bedrooms/types, full property details, newest first, max 250 records initially. Do not include sold STC/under offer properties. Review cost and set a budget.
3. Run the saved task once, inspect its output and check that it contains the intended properties, prices, photos and floorplans. Copy the saved **task ID**, not the Actor ID or dataset ID. In Apify Schedules create a daily schedule at 07:00 Europe/London (0 7 * * *), attach the saved task, and enable it. Apify handles daily collection; the app only reads successful results.
4. Create an Apify API token in Apify Console → Settings/Integrations. For the daily feed, use a restricted token with Read and List runs on the saved task and access to default run storages. For optional one-off searches, allow Run on the [Rightmove scraper](https://apify.com/innolabs/rightmove-scraper) specifically, including the ability to check the runs it starts and read their results. Keep restricted access mode enabled. Anyone with the private Mini Apps code can submit a search when this is enabled. Do not share this token or put it in the repo.
5. In Cloudflare Workers & Pages → existing `sleevenote` Worker → Settings → Variables and Secrets add **APIFY_API_TOKEN** as a secret and **HOUSE_TINDER_TASK_ID** as a variable or secret. Do not modify OPENAI_API_KEY, SCAN_TOKEN, or other bindings. Save/deploy the existing Worker. The source route is in services/ai/tasks/house-tinder.mjs. GitHub Pages deployment is separate from the Worker deployment.
6. Open House Tinder, ensure your existing Mini Apps connection is set, select Settings → Use live feed and refresh. If there is no completed run, the UI explains the blocker. If the feed fails, the last successful data remains intact.

Apify's free allowance is limited; check real run cost before enabling a schedule. At 250 results/run the initial cap may omit older listings; the UI flags the cap. Increase the cap and budget deliberately if needed. Browsing and refreshing do not start Apify runs. Viewing a live home can use Google Routes quota. Only an explicitly confirmed one-off search asks the Worker to start an Actor.

## Dataset contract

Each row needs a stable `id` (or propertyId/listingId), HTTPS `url`, `displayAddress` (or address), and numeric GBP `price`. Optional fields: `propertyType`, `bedrooms`, `bathrooms`, `sizeSqFt`, `images` (HTTPS URL array), `floorplans`, `description`, `keyFeatures`, `tenure`, `agentName`, `listingType`, `status`. The adapter handles several common alternate names; it excludes prices outside the selected range and unavailable listings when identified. The Worker authenticates using the common Mini Apps access code. The daily route reads the latest successful saved task run. The one-off routes validate and apply the selected price band independently. The frontend uses the common connection reader. No provider token or listing dataset belongs in Git.

## Checks

Run `node --test house-tinder/*.test.cjs` and `cd services/ai && npm test`. For phone testing: try the demo; swipe both directions, undo, open detail, switch photos, remove a like, reload, and confirm separate demo/live state. Verify the manifest ID `/mini-apps/house-tinder/`, start URL/scope `./`, both PNGs, and launcher discovery. Check Worker deployment independently; an unauthenticated GET to /house-tinder/listings must return 401 once deployed. A successful live call requires a configured task/token and authorised source. Never publish a dataset of live listings to GitHub.


## Discover card metrics

The card shows the first listed date (earliest valid original “Added on” date and firstVisibleDate, never a “Reduced on” date), its age in UK calendar days, and the published floor area in square feet (explicit square metre fields are converted if present). Price per square foot is calculated from current asking price and the unrounded area. The local radius filter uses great-circle straight-line distance from the listing coordinates to Woking railway station (51.318469, -0.556960; [station data](https://www.botric.co.uk/locations/ukpt%3Alocation%3Arail%3A9100WOKING)). Listing coordinates may be approximate. Cards and property details omit the price per square foot when it cannot be calculated. Other missing fields display as unavailable. Existing swipes remain intact and liked listings update on successful feed refresh. Demo records and demo drive times are illustrative.

### Driving destinations

Discover and property details show estimated driving miles and minutes to the configured card destinations. Google Routes uses a listing pin where available, then a full postcode or a street with a locality or district. Pins can be approximate. A street or postcode can represent multiple homes. Durations exclude live traffic. The map picker includes Woking station alongside your own destinations.

Enable Routes API on a billing-enabled Google Cloud project, restrict the key to Routes API and set an appropriate quota. In the production Worker, create an encrypted runtime secret named exactly `GOOGLE_ROUTES_API_KEY`. Put the Google key in the value field only. The two mounted Discover cards are rendered with live route data: the front card starts immediately, the under-card begins after a short delay. Each mounted card requests one route matrix for up to three destinations. Promotion preserves the under-card’s active request and result; only the next newly mounted card starts a lookup. A detail view shares its mounted card’s result. When a card leaves the rendered deck or the page is hidden, its routing state is discarded. No results are persisted to IndexedDB or reused as a historical cache. The demo skips route lookups. Revisiting a removed card can make a new request. See [privacy and terms](privacy.html).

If routing fails or a location is too vague, the corresponding drive is shown as unavailable; a straight-line Woking estimate is not substituted for driving distance. Check both cards and details on a phone, including late replies after a swipe, undo, loss of connectivity, and changing a saved connection.

### Drives in Likes

Likes reads the same configured destinations from Settings. List loads driving miles and minutes as saved homes come into view. Compare and sorting by a destination calculate routes across the full shortlist, one home at a time. Each configured destination can use one Google Routes element per home. The first tap sorts by shortest road distance. A second tap reverses the order. Missing routes stay last. Compare highlights the shortest drives after the shortlist finishes loading. Both views and Property Details share results in memory during the visit to Likes. Leaving Likes clears those results.

### Local distance fallback

If a listing has no valid coordinates, the app looks for the full published postcode, then a listing's explicitly published Woking railway station distance, then a named road in the locally bundled Ordnance Survey Open Names index. The road estimate uses the named road's representative point rather than a house position; ambiguous road names without a matching locality or postcode district are not guessed. Where several matching street points remain within a matching locality or district, a range of their approximate distances can be shown rather than a fabricated exact point. Distances are straight-line estimates, not travel distances. Only the public geographical index is bundled, never property data. Contains OS data © Crown copyright and database rights 2026; [Open Government Licence v3](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Regenerate using `python3 house-tinder/build-geodata.py` from the repository root (requires network access to OS Downloads API, no key).

### Extra card destinations

In Settings → Card destinations, enter up to three display names and UK addresses or postcodes, then save. Existing two saved destinations are retained. Datapharm (public business address) defaults to the third row for new and existing installations, replacing the automatic station commute. All three rows can be edited; empty addresses hide their rows. Private addresses are stored only in this browser and sent to the Worker and Google for routing. The Woking search centre remains unchanged; Woking station is still an optional map destination. For each currently rendered live card, one authenticated route matrix includes the configured destinations. Results are mapped by destination index, with independent unavailable slots. Routes use the existing Google Routes key and traffic-unaware driving, with no persistent result cache. Each destination uses one Google Routes element. No new API key or Apify call is needed.
