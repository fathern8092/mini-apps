# timber

[Open timber](https://fathern8092.github.io/mini-apps/house-tinder/) to browse homes for sale within five miles of Woking, Surrey, from £850,000 to £1,300,000. The search covers all property types and bedroom counts. The fictional demo uses original illustrations and separate local history.

## Browse and save homes

Swipe right to like, left to pass or up to Super Like. The blue star also gives a Super Like. You get one new star every 24 hours per signed-in account (the demo has its own local allowance). Undoing a swipe, removing a Like or un-starring a home keeps the original reset time. Tap a listing for details, photos, floorplans and the agent’s listing where available.

In **Settings → Search criteria**, enter a radius of 1–5 miles and whole-pound prices within the range above. Both endpoints are inclusive. **Apply for both of us** updates both signed-in accounts online. A partner’s changes appear at the next sync. Demo filters apply on this device. **Reset filters** shows the full search. At five miles, homes without a reliable map pin remain eligible. Smaller radii use straight-line distances from Woking station and hide homes with unknown distances or estimates straddling the boundary. Rightmove’s search centre can differ slightly.

Sign in with one of the household’s two Google accounts. Likes, passes and seen homes sync to that account. An undecided home stays in Discover. The Matches tab shows mutual likes and incoming Super Likes, including homes you passed. Like back to match or dismiss the recommendation privately. Undoing or removing a Like updates the shared result. Decisions made on a loaded deck while offline sync on reconnect. A Super Like requires a connection.

timber celebrates a mutual Like as soon as the service confirms it. On opening or returning to the app, new matches and incoming Super Likes appear together in one popup. **View matches** opens the shared list. Dismiss the popup to carry on browsing. Each signed-in profile on this phone remembers which announcements it has shown. Opening a phone notification goes straight to the home and skips its popup. Withdrawn homes remain in Matches without a new celebration.

Use **Settings → Previous history on this phone** for read-only solo history. Accounts start fresh. Manual marks stay local. Signed-in destinations sync between both accounts. To receive a match or Super Like while timber is closed, open the app in Android Chrome, sign in, choose **Settings → Enable phone notifications**, allow the Android prompt and choose **Send test notification**. You can install the app from Chrome’s menu.

When all matching listings have a synced Like or Pass, a successful update with new matching listing IDs sends one notification to that account’s subscribed phones. Open it to put those homes first in Discover. Viewed but undecided cards still count as pending. A price change or a returning listing with the same ID does not trigger the alert.

### Test notifications

Open **Settings → Feed & system → Diagnostics**. Preview match and Super Like popups, toasts, the shared destinations notice and notification wording without making any decisions. **Show sample on this phone** uses this device’s notification permission and labels the sample as a preview. It works without sending a push to either account. **Send test notification** uses the real server push route for the current signed-in phone only. Tapping a sample or test notification opens Diagnostics.

### Reset and sync

The first approved Google address in `HOUSE_ALLOWED_EMAILS` is the household owner. Settings → **Clear my history** removes that account’s decisions and seen history. **Reset household for a fresh start** clears both histories, resets both daily stars and restores the shared search. Both accounts and the catalogue remain available. Offline changes from before a reset are discarded when the phone reconnects. **Erase timber data on this phone** removes this app’s local profiles, queued swipes, old history and push registration. Use it on each phone for a fresh-install test.

### Set up the household

1. Configure the Google Auth Platform branding and select **External** for the audience. You can leave the publishing status at **Testing** and skip **Test users**. timber uses only Sign in with Google, which qualifies for [Google’s basic sign-in exception](https://support.google.com/cloud/answer/15549945?hl=en). In [Clients](https://console.cloud.google.com/auth/clients), create a **Web application** client. Add `https://fathern8092.github.io` under **Authorized JavaScript origins** and leave **Authorized redirect URIs** empty. Copy the client ID for step 3.
2. Deploy the backend from `services/ai` to the existing `sleevenote` Worker with its existing `HOUSE_DB` binding. The account tables initialize additively on first configured request.
3. From a trusted terminal with Wrangler access to that Worker, run `node services/ai/setup-house-accounts.mjs` from the repository root. Enter the Web client ID and both approved addresses privately. The helper generates a Web Push signing key on first setup and preserves it on reruns. Keep the allowlist and private key out of Git.
4. Check `GET /house-tinder/account/config` on the existing Worker. It returns the public client ID and public push key. Before publishing the sign-in UI, verify both approved accounts and a denied third account using the account build. After Pages deploys, sign in on each phone, enable notifications, and send a test with the receiving app closed. Test a mutual like and an incoming Super Like, including tapping the notification to open the property.

### Fresh start on 11 December 2026

On first opening this update, each browser clears the old timber data once. This resets Likes, Super Likes, passes, the 24-hour allowance, manual marks, saved destinations, filters, demo history and cached property data. The app opens in live mode and requests the complete current catalogue. The shared Mini Apps connection and the monitor’s price and availability history stay intact. Future launches keep new decisions.

The reset runs inside the version 2 upgrade of the dedicated IndexedDB database `house-tinder-v1`. Old tabs may hold it open. Close those tabs if prompted and the update will continue. The previous decisions cannot be recovered from Git. Keep the database version and the new state keys when rolling back unrelated code.

## What happens when a listing changes

- **Discover** excludes unavailable homes. Undo and **Review passed homes** cannot restore them. The daily update merges changes by Rightmove listing ID, so a day with zero changes keeps the whole deck.
- **Likes** keeps the saved details, date and star. An explicit Sold STC, Under offer or Reserved status appears on the saved home. A verified removal is labelled Off market. A newer active result for the same ID restores the home and updates its details. Readvertising under a new ID can create a new card.
- **Availability unconfirmed** means there is no reliable current status. A home can disappear because the asking price left the search range. A home missing from a complete search drops out of Discover without being declared sold. Inconsistent removal checks block that update. A change in the overall count cannot identify which homes have left the search.
- **Price changes** compare the asking price with the last different price observed for that listing. The observation date can differ from the date the agent changed the price. A full refresh keeps existing price history.
- **Mark off market** hides a listing on this device even if it becomes active again. Use **Settings → Marked off market → Clear mark** to follow the feed again.
- **Settings → Property feed** shows the latest update, last full search and catalogue counts. If a complete daily check reports fewer homes than the catalogue contains, timber keeps confirmed additions, price changes and status changes. It retains unidentified homes and shows the discrepancy until a verified full search. Check availability before making plans.
- On Discover, Likes and Matches, tap the info icon in the header to see the latest update time and why timber kept any extra listings. This applies to the whole search. If an update is late, the header shows **Delayed** and the last usable feed stays available. Discover pauses seven days after the last verified inventory, even if more daily changes arrived in the meantime. Saved homes remain accessible.

## Set up the monitor

Use a source you have permission to retrieve and display. Check the listing provider’s terms. Non-commercial use alone does not grant permission.

1. Save a task for [Xerneas Rightmove](https://apify.com/xerneas_ftw/rightmove) in [Apify Console](https://console.apify.com/) using [apify-monitor-input.json](apify-monitor-input.json). Set the initial maximum charge to **$0.50 per run**. Keep the old saved task for rollback.
2. For the **first run**, override `onlyChanges` to `false` to collect a complete baseline. Reuse a successful matching full run if available. Check the run’s input, totals, errors, dataset, unavailable statuses and a sample of galleries before enabling recurring runs. A changes-only dataset cannot initialise the catalogue.
3. Extend the existing scoped token’s **Read** and **List runs** permissions to the new saved task, including read access to its runs’ default datasets and key-value stores. Keep `APIFY_API_TOKEN` in Cloudflare as a Worker secret. The monitor only reads Apify and needs no permission to start runs.
4. Follow the [Worker setup](../services/ai/README.md#house-tinder-catalogue) to bind the dedicated D1 database and enter the saved task ID privately. Keep the old `HOUSE_TINDER_TASK_ID` during cutover. GitHub Pages and the existing `sleevenote` Worker deploy separately.
5. After the next ten-minute Worker check, connect via **Settings → Mini Apps connection settings**, select **Use live feed** if in demo mode and refresh. Confirm **Daily catalogue** and compare the full search time and total with Apify. A successful Mini Apps connection check alone cannot verify Apify permissions. See [feed diagnostics](../services/ai/README.md#diagnose-a-feed-problem) if Discover is paused.
6. Once the first full catalogue is verified, pause the old schedule and use the two schedules below. Check their next run times and confirm that only one fires each day. Keep the same task, search and named snapshot store across both schedules.

### Target schedule

Use the **Europe/London** time zone for both schedules so 07:00 follows UK daylight saving. The saved task defaults to `onlyChanges: true`.

| Days | Cron | Task input override | Purpose |
| --- | --- | --- | --- |
| Monday–Saturday | `0 7 * * 1-6` | None | Check the search and return only new, changed and removed listings. |
| Sunday | `0 7 * * 0` | `{"onlyChanges": false}` | Rebuild the full inventory and refresh details, including edits the daily tracker may miss. |

Keep `trackChanges`, `includeDetails`, `includeUnderOffer` and `failOnSearchErrors` enabled. `maxResults: 0` removes the task’s result-count limit. Do not apply an added-date filter, which would hide older stock. Apify holds the named comparison snapshot. The Worker checks for runs every ten minutes and writes accepted updates to Cloudflare D1. Refreshing, changing filters or reopening the app never launches another scrape. Google driving lookups can still consume Routes quota.

### Budget and completeness

The first full search returned **806 listings across 34 pages** for **$0.403**. At the observed [detailed result price](https://apify.com/xerneas_ftw/rightmove/pricing) of $0.50 per 1,000, the initial $0.50 ceiling covers about 1,000 detailed rows. A proposed **$0.75 per run** would allow about 1,500 at that rate and needs approval before use. The ceiling protects spending. It cannot guarantee coverage.

For example, five full Sundays at 806 rows plus 26 days averaging 20 changed rows would cost about **$2.28** for 4,550 detailed rows at that rate. Allow separately for the initial baseline, retries, extra full checks, other tasks and changes in pricing. Check actual charges, account credit and result counts in Apify before increasing limits or frequency.

No scraper can guarantee every property. A search can fail, hit a spending limit or miss a listing that appears and disappears between checks. Compare the full search count like for like, including Sold STC and under-offer homes. Never use a partial run as evidence of a sale. If the chain of updates breaks, check the error or budget issue. The Worker retries existing results and the next successful scheduled Sunday search restores the inventory without an extra paid run.

## Backup and rollback

The [pre-monitor code backup](https://github.com/fathern8092/mini-apps/tree/backup/house-tinder-before-monitor-20261211) preserves the prior application and Worker code. The [legacy input](apify-daily-input.json) belongs to the old 500-result task. Git does not back up private Apify settings, Worker secrets, database contents or browser decisions.

The current app accepts only the monitor catalogue. An unavailable catalogue pauses Discover. For deliberate rollback, pause the new schedules, verify a fresh run of the old task and restore its daily schedule. Restore only the necessary feed and Worker changes from the backup, keeping the version 2 database handling and preserving other apps’ changes. Deploy both services, verify the previous feed, and retain D1 and the named Apify store for recovery.

## Checks

Run `node --test house-tinder/*.test.cjs shared/*.test.cjs services/ai/*.test.mjs` from the repository root using Node 24. Verify the **Workers Builds: sleevenote** deployment and GitHub Pages separately. An unauthenticated GET to `/house-tinder/catalogue` should return 401. With a configured connection, confirm a full catalogue, an unchanged refresh, a price update and an unavailable Like. On a phone, try swiping, undo, gallery navigation, local filters, reload and switching to the separate demo. Keep live datasets and credentials out of Git.

## Discover card metrics

The card measures age in UK calendar days. If an earlier price reduction or other dated update proves the listing was already online, the card shows a minimum age such as **Listed 90+ days ago**. In details, **Listed by** gives the earliest date we can confirm. A minimum age never earns a **New today** badge.

**Reduced** shows the latest known price cut for the same Rightmove listing. The card includes the year for older reductions. Details always show the full date. If the only evidence is that the app observed a lower price, it can show the amount and when it was seen without guessing a reduction date.

The card shows the published floor area in square feet and converts explicit square metre fields where needed. Price per square foot is calculated from current asking price and the unrounded area. The local radius filter uses great-circle straight-line distance from the listing coordinates to Woking railway station (51.318469, -0.556960; [station data](https://www.botric.co.uk/locations/ukpt%3Alocation%3Arail%3A9100WOKING)). Listing coordinates may be approximate. Cards and property details omit the price per square foot when it cannot be calculated. Other missing fields display as unavailable. Existing swipes remain intact and liked listings update on successful feed refresh. Demo records and demo drive times are illustrative.

### Driving destinations

Discover and property details show estimated driving miles and minutes to the configured card destinations. Google Routes uses a listing pin where available, then a full postcode or a street with a locality or district. Pins can be approximate. A street or postcode can represent multiple homes. Durations exclude live traffic. In property details, Location shows buttons for the property pin, Woking station and up to three saved destinations, prioritising places pinned to cards. Choose any additional places under More destinations. The map and Google Maps link remember your selection on this device.

Enable Routes API on a billing-enabled Google Cloud project, restrict the key to Routes API and set an appropriate quota. In the production Worker, create an encrypted runtime secret named exactly `GOOGLE_ROUTES_API_KEY`. Put the Google key in the value field only. The two mounted Discover cards are rendered with live route data: the front card starts immediately, the under-card begins after a short delay. Each mounted card requests one route matrix for up to three configured destinations and the nearest National Rail station. Promotion preserves the under-card’s active request and result; only the next newly mounted card starts a lookup. A detail view shares its mounted card’s result. When a card leaves the rendered deck or the page is hidden, its routing state is discarded. No results are persisted to IndexedDB or reused as a historical cache. The demo skips route lookups. Revisiting a removed card can make a new request. See [privacy and terms](privacy.html).

If routing fails or a location is too vague, the corresponding drive is shown as unavailable; a straight-line Woking estimate is not substituted for driving distance. Check both cards and details on a phone, including late replies after a swipe, undo, loss of connectivity, and changing a saved connection.

### Drives in Likes

Likes reads the same configured destinations from Settings. List loads driving miles and minutes as saved homes come into view. Compare and sorting by a destination calculate routes across the full shortlist, one home at a time. Each configured destination and the automatic nearest railway station can use one Google Routes element per home. The first tap sorts by shortest road distance. A second tap reverses the order. Missing routes stay last. Compare highlights the shortest drives after the shortlist finishes loading. Both views and Property Details share results in memory during the visit to Likes. Leaving Likes clears those results.

### Local distance fallback

If a listing has no valid coordinates, the app looks for the full published postcode, then a listing's explicitly published Woking railway station distance, then a named road in the locally bundled Ordnance Survey Open Names index. The road estimate uses the named road's representative point rather than a house position; ambiguous road names without a matching locality or postcode district are not guessed. Where several matching street points remain within a matching locality or district, a range of their approximate distances can be shown rather than a fabricated exact point. Distances are straight-line estimates, not travel distances. Only the public geographical index is bundled, never property data. Contains OS data © Crown copyright and database rights 2026; [Open Government Licence v3](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Regenerate using `python3 house-tinder/build-geodata.py` from the repository root (requires network access to OS Downloads API, no key).

### Extra card destinations

In **Settings → Shared destinations**, add a name and UK address or postcode. Pin up to three places to cards. Both accounts can edit or remove places while online. The other person sees a notice on sync or next sign-in until they tap **Got it**. A stale save cannot overwrite a newer edit.

The first sync merges this profile’s saved places by address. Shared names, icons and pins take priority. Additional places remain available on the map. Signed-in places are stored in Cloudflare D1 and guest places stay on this phone. Routes send addresses to the Worker and Google. The Woking search centre remains unchanged; Woking station is still an optional map destination. For each currently rendered live card, one authenticated route matrix includes the configured destinations. Results are mapped by destination index, with independent unavailable slots. Routes use the existing Google Routes key and traffic-unaware driving, with no persistent result cache. Each destination uses one Google Routes element. No new API key or Apify call is needed.

### Nearest National Rail station

The Discover card and property details display the station name, driving miles and minutes, with a train icon. The same station appears on Likes list and compare. The station row comes before the configured destination rows so their order stays unchanged. There is no walking estimate or walking request. Select the closest National Rail station listed by Rightmove (excluding tube-only/tram-only entries), cross-reference its name with the public DfT NaPTAN rail access point index, and use the nearest active RLY point by direct distance from the listing pin if no reliable named match exists. A missing station or uncertain name with no pin displays unavailable. The index covers 60 miles around Woking, includes 865 rail access points at generation, and contains public station IDs and coordinates only. Station selection is geographic, not a ranking by driving duration or London service frequency. The selected station ID is sent alongside the configured addresses and resolved server-side; the route is appended to the response so older three-destination clients retain their response contract. No walking calls, separate Places key or extra Apify search are needed. One station adds one Google Routes element. Existing saved property snapshots and Likes without the new station field automatically resolve the nearest station from their listing pin against the same NaPTAN index bundled in the browser. No feed refresh or new Apify run is needed. A property with neither reliable station metadata nor a usable map pin still shows unavailable. Contains public sector information from Department for Transport NaPTAN licensed under the [Open Government Licence v3](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Regenerate with `python3 house-tinder/build-rail-stations.py` (network access to DfT required).
