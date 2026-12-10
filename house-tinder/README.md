# House Tinder

Mobile-first solo property discovery app. Open https://fathern8092.github.io/mini-apps/house-tinder/ after Pages publishes. The clearly labelled demo uses fictional property data and original illustrations; it never fetches or writes live listings.

## MVP

For sale: Woking, Surrey + 10 miles; £850,000–£1,300,000; all types and bedrooms; exclude unavailable stock. The search is configured in an Apify saved task. Discovery supports horizontal swipes, like/pass buttons, undo, photos, property detail, original listing, shortlist, and pass-history reset. Demo and live state are separate. IndexedDB stores the last successful snapshot and local likes/passes. Likes persist even if a listing is no longer in the latest feed; no inference about whether it sold. No cross-device sync or couples mode yet. The latest successful daily run is read, not launched, by the app.

## Radius from Woking

The daily Apify task collects Rightmove’s 10-mile search around Woking. **Settings → Radius from Woking** filters Discover immediately on this device in one-mile steps from 1 to 10. The full 10-mile setting includes all results returned by the feed, including those with no station distance. Smaller settings use the estimated straight-line distance to Woking station shown on the card. A home with an unknown distance or a street range crossing the limit stays hidden until the radius is wide enough. Rightmove’s search area and the station-centred distances can differ.

The browser remembers the live and demo radii independently. Existing installations default to 10 miles. Changing the radius leaves the full snapshot, shortlist and swipe decisions intact and starts no Apify runs. Narrowing a capped feed only filters the homes already collected. The daily task radius and `MAX_RADIUS` in `core.js` should stay aligned.

## Connect the live feed

1. Create an Apify Free account: https://console.apify.com/sign-up. Review the listing provider's terms and obtain the permission or licence required for automated retrieval and displaying content. Non-commercial use alone does not grant that permission.
2. Use an Apify Actor or saved task for a property source you are authorised to use. Its output should use the fields in the adapter below. The search must cover the whole selected area each day, not just newly added listings. Configure Woking, 10-mile radius, price range above, all bedrooms/types, full property details, newest first, max 250 records initially. Do not include sold STC/under offer properties. Review cost and set a budget.
3. Run the saved task once, inspect its output and check that it contains the intended properties, prices, photos and floorplans. Copy the saved **task ID**, not the Actor ID or dataset ID. In Apify Schedules create a daily schedule at 07:00 Europe/London (0 7 * * *), attach the saved task, and enable it. Apify handles daily collection; the app only reads successful results.
4. Create an Apify API token in Apify Console → Settings/Integrations. Use a dedicated restricted token with access to the task and its run datasets where supported. Do not share this token or put it in the repo.
5. In Cloudflare Workers & Pages → existing `sleevenote` Worker → Settings → Variables and Secrets add **APIFY_API_TOKEN** as a secret and **HOUSE_TINDER_TASK_ID** as a variable or secret. Do not modify OPENAI_API_KEY, SCAN_TOKEN, or other bindings. Save/deploy the existing Worker. The source route is in services/ai/tasks/house-tinder.mjs. GitHub Pages deployment is separate from the Worker deployment.
6. Open House Tinder, ensure your existing Mini Apps connection is set, select Settings → Use live feed and refresh. If there is no completed run, the UI explains the blocker. If the feed fails, the last successful data remains intact.

Apify's free allowance is limited; check real run cost before enabling a schedule. At 250 results/run the initial cap may omit older listings; the UI flags the cap. Increase the cap and budget deliberately if needed. There are no paid calls from browsing or refreshing. The app does not scrape websites or start Actors itself.

## Dataset contract

Each row needs a stable `id` (or propertyId/listingId), HTTPS `url`, `displayAddress` (or address), and numeric GBP `price`. Optional fields: `propertyType`, `bedrooms`, `bathrooms`, `sizeSqFt`, `images` (HTTPS URL array), `floorplans`, `description`, `keyFeatures`, `tenure`, `agentName`, `listingType`, `status`. The adapter handles several common alternate names; it excludes prices outside the selected range and unavailable listings when identified. The configured task supplies the full search area. Only narrower local selections use the distance estimates described below. The Worker authenticates with the existing Mini Apps access code and reads only the latest succeeded task run. No token or dataset is checked into the public repository. The frontend uses the common connection reader and an app-specific read-only route; it does not modify AI routes.

## Checks

Run `node --test house-tinder/core.test.cjs` and `cd services/ai && npm test`. For phone testing: try the demo; swipe both directions, undo, open detail, switch photos, remove a like, reload, and confirm separate demo/live state. Verify the manifest ID `/mini-apps/house-tinder/`, start URL/scope `./`, both PNGs, and launcher discovery. Check Worker deployment independently; an unauthenticated GET to /house-tinder/listings must return 401 once deployed. A successful live call requires a configured task/token and authorised source. Never publish a dataset of live listings to GitHub.


## Discover card metrics

The card shows the first listed date (earliest valid original “Added on” date and firstVisibleDate, never a “Reduced on” date), its age in UK calendar days, and the published floor area in square feet (explicit square metre fields are converted if present). Price per square foot is calculated from current asking price and the unrounded area. Distance is the great-circle straight-line distance from the listing coordinates to Woking railway station (51.318469, -0.556960; [station data](https://www.botric.co.uk/locations/ukpt%3Alocation%3Arail%3A9100WOKING)). Listing coordinates may be approximate. Missing fields display as unavailable, never zero or a guessed value. Existing swipes remain intact and liked listings update on successful feed refresh. No new actor run or mapping service is needed. Demo records are fictional.

### Local distance fallback

If a listing has no valid coordinates, the app looks for the full published postcode, then a listing's explicitly published Woking railway station distance, then a named road in the locally bundled Ordnance Survey Open Names index. The road estimate uses the named road's representative point rather than a house position; ambiguous road names without a matching locality or postcode district are not guessed. Where several matching street points remain within a matching locality or district, a range of their approximate distances can be shown rather than a fabricated exact point. Distances are straight-line estimates, not travel distances. Only the public geographical index is bundled, never property data. Contains OS data © Crown copyright and database rights 2026; [Open Government Licence v3](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Regenerate using `python3 house-tinder/build-geodata.py` from the repository root (requires network access to OS Downloads API, no key).
