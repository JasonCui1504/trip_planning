# Trip Workshop

One place to plan and book a trip. You search flights, stays, activities, rental cars and restaurants side by side, save the options you like to a trip board, compare them, then book and track everything on a day-by-day itinerary and budget.

> **Real data only:** the app never shows made-up results. Flights show live Google Flights results once `SERPAPI_API_KEY` is set, and stays show live Hotels.com results once `RAPIDAPI_KEY` is set. Activities, cars and dining have no live source yet, so their tabs show no results, only buttons that run the same search on real sites (Kayak, Expedia, GetYourGuide, Viator, Google Maps, OpenTable…). After you book anywhere, record it on the trip board with **Add your own**. The **Setup** page in the app lists what's left to connect; the same list is under [Next steps](#next-steps) below.

## Quick start

```bash
npm install
npm run dev        # API on :8787 + web app on http://localhost:5173
```

Other scripts:

| Command | What it does |
| --- | --- |
| `npm test` | API + provider tests (Vitest + Supertest) |
| `npm run typecheck` | TypeScript across server, client and shared code |
| `npm run build && npm start` | Production build served from one port (8787) |

Trips are saved to `data/trips.json`, which is gitignored. Delete that file to start over.

## Install on your Mac (Dock app)

You do this once. You need [Node.js](https://nodejs.org) 20 or newer (`brew install node` works too).

```bash
git clone https://github.com/JasonCui1504/trip_planning.git ~/trip_planning
cd ~/trip_planning
git checkout claude/sleepy-rubin-8lyycm   # until this branch is merged
npm run mac:install
```

The script installs and builds the app. It also registers a background server that starts at login and restarts if it crashes, so the app is always there when you open it. When it's done, it opens http://localhost:8787. Then add it to the Dock:

- **Safari:** with the app open, **File → Add to Dock…**
- **Chrome:** click the install icon in the address bar, or **⋮ → Cast, save, and share → Install page as app…**. Then right-click its Dock icon and choose **Options → Keep in Dock**.

It opens in its own window with the Trip Workshop icon.

- **Updating:** run `git pull && npm run mac:install`.
- **Removing:** run `npm run mac:uninstall`, then drag the icon out of the Dock. Your trips stay in `data/`.
- **Logs:** `~/Library/Logs/TripWorkshop/server.log`

## Put it online at planning.jascui.com (free)

The app deploys to [Vercel](https://vercel.com)'s free Hobby plan, with a free [Upstash Redis](https://upstash.com) database for storage:

- **Website and server:** Vercel runs the API as a serverless function.
- **Storage:** Upstash Redis, because Vercel doesn't keep files between requests.
- **Login:** a password (`APP_PASSWORD`), so only you and the people you invite can see your trips or use your API credits.

You do this once:

1. **Import the repo.** In Vercel: **Add New → Project → Import `JasonCui1504/trip_planning`**. Leave the framework settings alone, since `vercel.json` sets the build, then click **Deploy**. The first deploy will show "Storage isn't set up"; that's expected.
2. **Add storage.** In the project, open **Storage → Create → Upstash (Redis) → Free plan**, then **Connect** it to the project. This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` for you.
3. **Set environment variables** under **Settings → Environment Variables**:
   - `APP_PASSWORD`: the password you'll log in with (required)
   - `APP_TIMEZONE`: e.g. `America/Los_Angeles`
   - `SERPAPI_API_KEY`: optional, turns on live Google Flights prices
   - `RAPIDAPI_KEY`: optional, turns on live Hotels.com prices
   - `TRAVEL_BUDGET_USERNAME` / `TRAVEL_BUDGET_PASSWORD`: optional, your travel.jascui.com travel budget login for **Export to travel budget** (otherwise you type it in the export dialog)
4. **Redeploy.** Go to **Deployments → ⋯ → Redeploy**, then open the `*.vercel.app` link and log in.
5. **Add your domain.** In **Settings → Domains**, add `planning.jascui.com`. Vercel shows one DNS record to create where jascui.com's DNS lives, normally a **CNAME** named `planning` pointing to `cname.vercel-dns.com`. If jascui.com's DNS is already on Vercel, this happens automatically. HTTPS is set up for you.

From then on, every push to the repo redeploys the site automatically.

Data you have on your Mac (`data/trips.json`) doesn't move online automatically. Ask if you want an import button.

## What's in the app

- **Prices (the dashboard):** set up a *grid* once and compare every combination's cheapest price in one table, instead of opening a tab per search.
  - **Flight grids:** a route you want to watch, e.g. DC (IAD, DCA, BWI) to the Bay Area (SFO, OAK, SJC) every Thursday leaving after 5 PM, for the next 12 weeks. Make one grid per route; you can watch as many routes as you like.
    - **Repeat weekly:** pick the weekday(s) and how many weeks ahead (up to 26). The dates roll forward: they're counted from the day you look, so past days drop off and new ones are added. You can also pick fixed dates instead.
    - **Departure window:** only flights leaving between two times (Google Flights' own time filter, so it costs nothing extra).
    - **Airports together:** by default all the "from" airports and all the "to" airports go into one search per date (Google Flights finds the cheapest across them), so 12 Thursdays is 12 searches. Turn it off to see each airport pair in its own row (one search per pair per date).
    - With more dates than routes, dates run down the page. Each cell shows the cheapest fare, the cheapest nonstop, the change since the last check, and Google Flights' "low / typical / high" read. Click a cell for the flights (with Google Flights links), your own price history, and Google's price history for that route.
  - **Hotel grids:** several places (cities or neighbourhoods) × several check-in dates on Hotels.com. Each cell shows the cheapest stay, the typical (median) price there, and the cheapest Chase Edit hotel; click for the options with Hotels.com links.
  - **Checking:** nothing runs on a schedule. Press **Check prices** while you're planning; press it again a few days later and every cell shows how its price moved since, with a chart per cell. The form shows how many searches a check costs and roughly what that comes to in a month if you check every 3 days, and grids are capped at 40 searches per check. The top bar shows how many SerpApi searches are left this month (SerpApi's account lookup is free) and refreshes after each check or flight search.

- **Planner:** the whole year on one page, because trips compete for the same PTO, points and card credits.
  - **Trips:** each trip's dates, PTO cost, PTO left afterwards, booking status, next cancellation deadline, points and credits. Untick a trip to see the year without it. Click a day to switch it between PTO, half a day and working remotely.
  - **Days off:** a calendar to play with. Pick PTO, sick or a half day and click days on or off, or block out a range such as a surgery and recovery. Balances and each break's length update as you click; nothing counts until you press **Save to plan**.
  - **On a phone:** the app opens on the Planner, and the menu has only Planner, Trips and Prices. The Planner is for viewing. It shows one month at a time (swipe, use the arrows, or **Year** to jump), what's in that month by name, then balances, notes and trips. Make changes on a wider screen.
  - **Carried-over PTO:** enter the days brought over from last year and when they expire (March 31 unless you change it). They're on top of the year's PTO and are used first; whatever isn't planned by then is lost.
  - **Work days left:** two counters by the calendar, days in person and all work days (work-from-home included), from today to your next quitting date, or to the end of the year without one. PTO, sick days, paid holidays and weekends are left out, and today counts if you work it.
  - **Holidays, quitting dates and other categories:** pick a category above the calendar and click a day (or enter a range) to add an entry. Its days take the category's color, split with any other category, sick day, PTO or trip on them. **Edit categories** adds, renames and recolors them. Each entry says what its workdays use: sick days (the start for Medical), PTO, nothing because they're paid days off (the start for Holiday), or no change. Weekends are never counted. A quitting date changes PTO only when you plan with earned PTO (below).
  - **Earned PTO:** above the balances, switch between the PTO you entered and what you've earned, 1.67 days a month unless you change it. Earning stops at the year's first quitting date, a month's days count once the month ends, and days after quitting need no PTO. The PTO you entered is kept, and people you share trips with only ever see that one.
  - **Work from home:** pick it and click a usual in-person day to plan it from home, e.g. while travelling. It still counts as a work day, but not in person, and on a trip it needs no PTO. Planned days look like your usual ones at home, on a trip too.
  - **Flights:** an orange box around the day. It goes inside a travel budget trip's box.
  - **Travel budget trips:** pick trips from travel.jascui.com to draw as a dark green box around their dates. They use no PTO and nothing on that site changes. Pull again to update their dates.
  - **Notes:** a plan that isn't a trip, just typed notes. Give a note dates and it colors those days on the calendar and says how many workdays it covers and which trips it overlaps; **Try as sick days** marks those workdays, e.g. to compare weeks for a surgery. Entries and notes are private to you, even on shared trips.
  - **Most time off for your PTO:** the longest breaks for each number of PTO days, or a whole year's PTO spread over breaks of at least the length you pick. **Try it** marks the days on the calendar. You can count work-from-home days as needing PTO (fully off) or not (out of the office).
  - **Sick days** have their own balance and never use PTO. On a trip, a sick day replaces that day's PTO.
  - **Conflicts:** which trip runs short of PTO and which earlier trips used it, overlapping dates, points promised twice, and credits about to expire. Each has a button to try the year without one of the trips.
  - **Most days at home:** the dates that give the most days at home, for one trip or spread over several, given how much PTO you'll spend. Work-from-home days (Monday and Friday unless you change them) are free on trips home, so Thursday evening to Monday is 4 days for no PTO, and 3 PTO days make it 11. **Add** puts the dates in the plan.
  - **In the tasks app:** tasks.jascui.com has a read-only Planner view of this page, signed in with your login here (`GET /api/planner/year/<year>`).
  - **Export:** creates the trip as a new one on the travel budget. It only happens when you press the button, never changes trips already there, and leaves out PTO, points and credits.
  - **Set up:** **PTO & work days** holds your PTO and sick days (all on January 1, or earned monthly), days to keep in reserve, work-from-home days and paid holidays. Only the six most common US holidays start ticked, so check the list. Cancellation dates go on each trip item, under **Free cancellation until**.
- **Points:** compares cash with an award for a flight route or hotel stay, for a Chase Sapphire Reserve and an Amex Gold.
  - **Is it worth it?:** type one flight's cash price, points price and fee for Southwest, United, Delta, American, Frontier, JetBlue or Alaska, and it says if the points are worth using against that airline's average.
  - **Points to money:** type an amount of points and see what it's usually worth in dollars at every airline.
  - **Cash or points:** **Get cash prices** loads the cheapest live fare per airline (one SerpApi search) or live hotel prices. No live source has award prices, so rows start with an estimate from the program's average point value (marked as one) until you type the real price in. The headline only uses prices you typed. Each row shows the most points worth paying, what each point gets you, and **Use points** or **Pay cash**; the headline names the best option overall.
  - **Deal rating:** Excellent, Good, Average or Bad, against what that program's points usually get.
  - **What counts as worth it:** each point has to save at least the value you set per card (1.5¢ to start). Taxes and Amex's fee on transfers to US airlines are taken off first. Points you'd earn by paying cash aren't counted.
  - **Conversion calculator:** what an amount of points becomes at every Chase and Amex partner. Add a transfer bonus with its last day and every comparison uses it until then.
  - Balances are the Planner's. Everything else on the page is kept in your browser. Ratios are in `shared/points.ts`, with the date they were last checked.
- **Planning together:** on the **People** page, create an invite link for someone; they open it, pick a password, and sign in with their name from then on. Press **Share** on a trip to let them see and edit it.
  - On a shared trip everyone can add ideas and calendar blocks, change bookings, plans, the checklist and notes, and see who added what. Changes show up within about 15 seconds. If two people change the same list or notes at once, the second is told instead of overwriting the first.
  - Everyone has their own Planner: their own PTO, work days, holidays, points and credits. On a shared trip you see each other's PTO days and how many they'd have left after it, never points, credits, sick days or trips that aren't shared. If a sick day covers part of a shared trip, others still see that day as the trip has it, usually PTO.
  - Price grids, price watches and Setup stay with the owner. Flight and hotel searches are open to everyone and use the owner's monthly searches.
- **Trips:** destination, dates, travelers and budget. Every search form is pre-filled from these.
- **Search & save:** tabs for Flights, Stays, Activities, Cars and Dining. Categories with a live source show results you can sort, filter by tag and max price, and open for details; you can also tick up to 4 results and **compare** them side by side. Categories without one link out to the same search on real sites.
- **Workshop:** build *scenarios*, i.e. different combinations of saved flights, cars, stays and activities plus drives, and compare their total cost, cost per person, time in the air, time on the road and estimated fuel side by side. **Suggest transfers** walks each scenario in time order (land, pick up the car, check in, activities, return flight) and adds the missing drives using real road routing. The map shows the flight arcs and the actual driving routes, with "On the ground" and "Whole trip" views.
- **Price watch:** press **Watch price** on any live flight or stay. Press refresh to re-check every watched option (nothing runs on its own); each refresh adds a point to its price history, and the dashboard shows the current price, change since the last check, change since you started watching, the low and high, and a chart with a table view.
- **More booking sites:** every flight and stay links to the same search on other sites (Kayak, Skyscanner, Expedia, Hotels.com, Google Hotels, Airbnb) for comparison shopping.
- **Export to travel budget:** sends a trip to [travel.jascui.com](https://travel.jascui.com). See [below](#export-to-the-travel-budget).
- **Setup:** a table of the steps left to connect real data, with the free API for each and whether it's done.
- **Trip board:** a panel that stays next to the search results and holds everything you've saved, grouped as *Idea → Shortlisted → Booked*. **Add your own** records things booked elsewhere (trains, tickets, reservations).
- **Book flow:** **Book** opens the provider in a new tab. A dialog then asks for the confirmation number and the final price, and marks the item as booked.
- **Itinerary:** one card per day showing check-ins and check-outs, flights (including the return leg), activities and dinners, plus which hotel you sleep at each night. Items with no date sit in an Unscheduled list until you assign them a day.
- **Budget:** booked vs. shortlisted vs. budget, the amount left per day, and a breakdown by category.
- **Checklist & notes:** a starter pre-trip checklist and notes that save automatically.

## Project layout

```
shared/timeoff.ts          Breaks on the calendar, and the best use of PTO
shared/points.ts           Transfer partners and ratios, and whether an award beats cash
shared/yearView.ts         The Planner's year worked out, for the tasks app
shared/planner.ts          Planner arithmetic: PTO per trip, the year's balance, best dates to be home
shared/types.ts            Data model shared by server and client (Trip, TripItem, Offer, search params)
server/
  index.ts                 Starts the API; serves dist/ in production
  app.ts                   Express routes (/api/search/:category, /api/trips, items)
  validate.ts              Request validation
  db.ts                    Store interface + JSON-file store (local)
  redis.ts                 Upstash Redis store (hosted)
  auth.ts                  Password login and invites (on when APP_PASSWORD is set)
  sharing.ts               Who can see a trip, and each person's own view of it
  vercel.ts                Vercel entry point (bundled to build/server.mjs; served by api/index.js)
  edit.ts                  Chase Edit hotel list (fetched from edithotelsearch.com, cached weekly)
  maps.ts                  Geocoding (OpenStreetMap Nominatim) + driving routes (OSRM, or Google with a key)
  places.ts                36 common destinations: airport code + coordinates, city centre (autocomplete, offline geocoding)
  watch.ts                 Daily price-watch job
  travelBudget.ts          Export a trip to travel.jascui.com through its API, and list the trips there
  config.ts                Env vars / API keys
  providers/
    index.ts               Provider registry: uses a live provider when its keys are set, otherwise returns no results
    serpapi.ts             Live Google Flights via SerpApi
    hotelscom.ts           Live Hotels.com stays via the Hotels.com Provider API (RapidAPI)
    links.ts               Deep links into real booking sites (+ the same search on other sites)
src/                       React app (Vite)
  components/              Home, Workspace, SearchPanel, TripBoard, Itinerary, Budget, Checklist, Setup, …
tests/                     API tests
```

## Real prices

Each category with real data has its own source:

| What | Where it comes from | Key |
| --- | --- | --- |
| Flights | **Google Flights** via [SerpApi](https://serpapi.com): results, prices, and Google's "prices are low/typical/high" insight. SerpApi is used for flights only. | `SERPAPI_API_KEY` (free plan: 250 searches a month) |
| Stays | **Hotels.com** via the [Hotels.com Provider API](https://rapidapi.com/tipsters/api/hotels-com-provider) on RapidAPI: nightly and total price, guest score, photo, map location, and a link straight to the hotel on Hotels.com | `RAPIDAPI_KEY` (free Basic plan) |
| Chase Edit | [edithotelsearch.com](https://edithotelsearch.com/): the Edit hotel list for your destination, and a **Chase Edit** badge on Hotels.com results that are in it | None |
| Price watch, Prices grids | The same live searches, re-run when you press refresh or Check | (uses the keys above) |

How it fits together: `server/providers/index.ts` picks the provider for each category (`serpapiFlights` for flights, `hotelsComHotels` for stays) once its key is set. Every provider maps its response into the shared `Offer` shape, and hotel results then go through the Chase Edit list to get their badges. The Stays tab also lists the Edit hotels at your destination; **Check price** on one runs a Hotels.com search for that hotel by name and puts it first.

A Hotels.com search is two requests: one to turn the destination into a Hotels.com region (cached), then the search itself. Hotels.com's official API (Expedia Rapid) is partner-only with an approval process, which is why this goes through RapidAPI.

Both adapters (`serpapi.ts`, `hotelscom.ts`) follow their APIs' documented response formats and are tested against sample responses in that format. They haven't been run against the live services yet, since there are no keys in this repo.

Not used:

- **Google Hotels (SerpApi):** replaced by Hotels.com, so SerpApi's searches all go to flights.
- **Amadeus Self-Service:** shut down in July 2026, so it's no longer an option for new apps.
- **Scraping Hotels.com directly:** against its terms and blocked by bot protection.
- **Bookable rates:** if you later want booking inside the app, the candidates are [LiteAPI](https://liteapi.travel) for hotels (free sandbox) and [Duffel](https://duffel.com) for flights.

## Export to the travel budget

On any trip, **Export to travel budget** sends it to [travel.jascui.com](https://travel.jascui.com). It signs in with your travel budget username and password and uses that site's own API. (An old `TRAVEL_BUDGET_URL` of `https://www.jascui.com`, from before the travel budget moved, is treated as travel.jascui.com.) Type the login in the dialog (used once, never stored), or save it as `TRAVEL_BUDGET_USERNAME` / `TRAVEL_BUDGET_PASSWORD`.

| Trip Workshop | Travel budget |
| --- | --- |
| Trip name and dates | A trip with the same name. The dates widen to cover anything just outside them, like a return flight the day after. |
| Dated flights | Calendar events marked **transit**, from departure to arrival (an overnight flight runs to midnight). A return flight gets its own event at its departure time. |
| Dated activities, dinners, custom items | Calendar events, **booked** or **not booked**, in half hours. Items without an end time get a default length (activities 3h, dinners 1.5h). |
| Stays | Each night's accommodation, with link and address; booked stays are marked **Confirmed**. |
| Rental cars | Each day's car; booked ones are marked **Confirmed**. |
| Ideas, and items without a date | The trip's Ideas list. |
| Bookings, totals, notes | The trip's doc, written on the first export only. |

Booked stays and cars win a day over shortlisted ones. Each event's notes carry the confirmation number, cost and provider.

Exporting again from the trip's own page updates the same trip (from the Planner, **Export** always creates a new one): it removes the events and ideas the last export added, clears the stay/car fields of days it no longer covers, and writes the current plan. Anything you added on the travel budget yourself stays. If you deleted the trip there, the next export creates a new one.

To add another provider, implement `SearchProvider` (see `server/providers/index.ts`), map its response into the shared `Offer` shape, and add it to `liveProviders`. A provider is used once all of its `requiredKeys` are set; otherwise its category shows no results, only links to real sites.

## Next steps

Everything below is free. The app's **Setup** page shows the same table.

| # | Step | What it unlocks | API / service | Cost | How | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Get a SerpApi key | Real Google Flights results, prices and price watch | [SerpApi](https://serpapi.com/users/sign_up) (flights only) | Free plan: 250 searches a month | Sign up, copy the key, set `SERPAPI_API_KEY` in Vercel's environment variables (or `.env`), redeploy | To do |
| 2 | Get a RapidAPI key for Hotels.com | Real Hotels.com stays, Chase Edit badges on them, hotel price watch | [Hotels.com Provider API](https://rapidapi.com/tipsters/api/hotels-com-provider/pricing) on RapidAPI | Free Basic plan (check the monthly limit on its pricing tab) | Make a RapidAPI account, subscribe to Basic, set `RAPIDAPI_KEY` to your X-RapidAPI-Key, redeploy | To do |
| 3 | Check flights and stays against the live services | Confidence the results are mapped correctly | SerpApi, Hotels.com Provider | A few searches from the free plans | Run one flight and one hotel search for a real trip and compare with Google Flights and Hotels.com | To do |
| 4 | Save your travel budget login (optional) | Export without typing the password each time | travel.jascui.com travel budget | Free | Set `TRAVEL_BUDGET_USERNAME` and `TRAVEL_BUDGET_PASSWORD`, or type them in the Export dialog | To do |
| 5 | Plan your search budget | Not running out of free searches mid-month | SerpApi, RapidAPI | Free | A flight search uses 1 SerpApi search, a hotel search 2 RapidAPI requests. Nothing runs on a schedule; searches happen only when you press Search, Check prices or Refresh | To do |
| 6 | Put the site online | planning.jascui.com | Vercel Hobby + Upstash Redis | Free plans | Already online | Done |
| 7 | Connect activities | Real tours and attractions with prices | [Viator Partner API](https://partnerresources.viator.com/travel-commerce/affiliate/) (Basic Access) | Free: join the affiliate program; Basic Access needs no approval | Get the API key, then build `server/providers/viator.ts` and register it for `activities` | To do |
| 8 | Connect restaurants | Real restaurants near your stay, filterable by cuisine (no prices or ratings) | [OpenStreetMap Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) | Free, no key | Build `server/providers/overpass.ts` that queries `amenity=restaurant` around the destination and register it for `dining` | To do |
| 9 | Car rentals | Real rental prices | None found that is free | Rental price APIs are paid or partner-only | Keep using the Kayak, Expedia and Rentalcars links on the Cars tab, then record the booking with **Add your own** | No free option |
| 10 | Maps and driving times | Road routes, drive times, place search | OSRM + Nominatim + OpenStreetMap tiles | Free, no key | Already connected | Done |
| 11 | Chase Edit hotel list | Edit hotels at your destination, and badges on Hotels.com results | edithotelsearch.com | Free, no key | Already connected | Done |

## Chase "The Edit" hotels

The Stays tab lists the Chase Sapphire Reserve Edit hotels at your destination. The list comes from [edithotelsearch.com](https://edithotelsearch.com/), a community site that isn't affiliated with Chase. Its brand list flags the hotels that also get the 2026 $250 Select Hotels credit. Live hotel results that are in the Edit collection get a **Chase Edit** badge.

The server fetches the list on first use and caches it for a week (in `data/` locally, or in Redis when hosted). If the site can't be reached, the cached copy is used. Always confirm on Chase Travel before booking.

## Maps & driving times

Driving times use real road routing out of the box, with no key needed:

- **Routing:** the public [OSRM](https://project-osrm.org/) server, running on OpenStreetMap data.
- **Place search:** [Nominatim](https://nominatim.org/), rate-limited to its policy of one request per second, with cached results.
- **Map tiles:** OpenStreetMap.

To use Google Maps for routing instead, set `GOOGLE_MAPS_API_KEY` (Routes API). With `MAPS_OFFLINE=1`, or if those services can't be reached, the app falls back to a straight-line estimate and labels it "Estimate". The public OSRM and Nominatim servers are fine for personal use but not for heavy traffic; for production, host your own or use a paid provider.

## Known prototype limits

- Names and passwords only: no email, so a forgotten password means a new invite link from the owner (People → Reset password). The owner's own password is `APP_PASSWORD`.
- The Planner counts PTO by calendar year. Points and credits are entered by hand, not read from your accounts.
- Price watch only runs while the server is running. It catches up on its next start, but missed days aren't backfilled.
- Drive legs are priced as fuel only. Tolls, parking and taxis/trains aren't modelled yet.
- All prices are in USD.
- Booking happens on the provider's site. The app records the result but doesn't take payment.
