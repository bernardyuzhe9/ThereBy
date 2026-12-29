# ThereBy

**Know when you'll be there.** ThereBy is a free website that tells you what time you'll arrive when you travel by train in Malaysia, what it costs, and whether the lines are running right now.

### 👉 [Open ThereBy](https://bernardyuzhe9.github.io/ThereBy/)

It works on any phone or computer. There's nothing to install and no account to make.

| Your arrival time | Every step and the cost | Which lines are running |
|:---:|:---:|:---:|
| <img src="docs/plan.png" width="250" alt="A trip from KL Sentral to KLCC, with the arrival time in large type"> | <img src="docs/steps.png" width="250" alt="Steps from KLCC to Batu Caves with one change, and the fare for each train"> | <img src="docs/status.png" width="250" alt="Live status of each line in the Klang Valley"> |

## What it covers

MRT, LRT (including Shah Alam), Monorail, BRT Sunway, KTM (Komuter, ETS and Intercity), KLIA Ekspres and KLIA Transit.

## How to use it

1. **Choose where you start.** Allow your location, or type a station, mall or street in **From**.
2. **Choose where you're going** in **To**.
3. **Read your arrival time.** The steps below it show which train to take, where to change, how many stations to ride and the fare.

That's all you need. You can also:

| To do this | Tap |
|---|---|
| Travel later, or arrive by a certain time | **Leave at** or **Arrive by** |
| Visit up to four places on the way | **Add a stop**, then choose how long you'll stay |
| Start or finish on a certain line | The coloured dots under the station |
| Plan a trip home in one tap | **Home** or **Work** on the first page |
| Keep a trip for next time | **Save trip** |
| Send someone a picture of your trip | **Share** |
| Check whether a line is running | **Live status** |
| See the route, and KTM trains moving | **Map** |
| Use Bahasa Melayu or Chinese | **EN** at the top right |

Each trip also shows the first and last time you can leave, with a warning when the last train is close.

## When a line has a problem

<img src="docs/delay.png" width="250" alt="A trip from Kajang with a delay notice from Rapid KL, and another way to get there">

- **On your trip:** if your train's line has a problem, you see a warning and **another way to get there**, with how much longer it takes. Tap **Take this route** to use it. Lines reported as stopped are left out for you.
- **In Live status:** lines with problems are listed first. The start of Rapid KL's own notice is shown, with a link to read the rest.
- **Not sure?** Tap **Rider reports** to see what other passengers are saying.

Delays are **not** added to your arrival time, because operators don't say how many minutes they cost. Allow extra time when you see a warning.

## Without internet

After your first visit, ThereBy keeps a copy on your phone or computer. It still opens and plans trips when you have no signal, using the saved timetable. Live status, place search and the map background need internet.

## How it works

<img src="docs/how-it-works.svg" width="520" alt="You choose where and when. ThereBy combines that with timetables and fares, finds routes that skip stopped lines, adds walking, waiting and changing trains, and shows your arrival time, steps and cost.">

1. **Timetables.** ThereBy uses the operators' own timetables. At weekday busy times, train frequencies follow Rapid KL's latest notices instead.
2. **Routes.** It compares ways to get there, and avoids lines reported as stopped.
3. **Your time.** It adds up walking to the station, waiting, riding and changing trains.
    - **KTM and KLIA trains** have a real timetable, so it uses the exact departure.
    - **MRT, LRT, Monorail and BRT** don't publish exact departures, only how often they run. It allows for half the gap between trains, and shows a likely range such as "usually 10:15 to 10:22 AM".
4. **Live updates.** Line status, Rapid KL's notices and KTM train positions are checked while the app is open. KTM delays are worked out from each train's GPS position.

The route is worked out on your own phone or computer. There is no ThereBy server.

### How it stays up to date

| What | When |
|---|---|
| Line status, Rapid KL notices, KTM train positions | Every minute while ThereBy is open |
| A new version of ThereBy | Checked about every 5 minutes while open. It reloads by itself, or shows an update button if you're planning a trip |
| Timetables and peak-hour train frequencies | Every night, around 3 AM in Malaysia |
| KLIA train times and all fares | By hand, when the operators change them |

If a source can't be reached, ThereBy keeps the last good timetable, and says so when it can't check live information.

## Your privacy

- No accounts, adverts or trackers.
- Your exact location is used on your device to plan the trip. It's never saved, and never put in a shared link.
- Home, Work, saved and recent trips, and the copy for use without internet, stay in your browser. Clearing your browser data removes them.
- Rapid KL's notices are fetched through [Jina Reader](https://jina.ai/reader), a public page-reading service. It sees that someone opened Rapid KL's notices, but nothing about your trip.
- When you search for a mall or street, your search goes to OpenStreetMap. The map also loads from OpenStreetMap, for the area you're looking at.

## How accurate is it?

Times are estimates, so leave extra time for flights and other things you can't miss.

| What | Source | How exact |
|---|---|---|
| KTM times | [data.gov.my](https://developer.data.gov.my) GTFS | Real timetable, train by train |
| KLIA Ekspres and Transit times | Official ERL PDFs, transcribed in `scripts/sources/erl-timetable.csv` | Real timetable, train by train |
| MRT, LRT, Monorail, BRT times | [data.gov.my](https://developer.data.gov.my) GTFS | Average: no exact departures are published, so the app adds half the gap between trains and shows a range |
| Peak-hour train frequency | Rapid KL's notices on [MyRapid](https://myrapid.com.my/tag/rail/) | Announced for weekday mornings and evenings; other times use the timetable |
| Rapid KL fares | [Integrated fare table](https://github.com/pkhz/fare-table-ocr), every station pair | Adult card and cash fares |
| KTM Komuter fares | [KTMB cashless table](https://www.klsentral.info/wp-content/uploads/2018/04/touchngo-ktm-komuter-fare.pdf), in force since December 2015 | Stations opened later, such as Abdullah Hukum, Kajang 2 and Segambut Utara, are estimates |
| KLIA fares | [ERL](https://www.kliaekspres.com/happenings/news-events/fare-adjustment/) | Switches to the new fares on 1 January 2027 |
| Line status | [MTREC](https://documenter.getpostman.com/view/40279048/2sAYBd67bZ), a community service | Can lag behind official announcements |
| Rapid KL delays | Rapid KL's notices on [MyRapid](https://myrapid.com.my/tag/rail/) | Official, but without a posting time |
| KTM train positions | data.gov.my GTFS Realtime | Live GPS |
| Place search and map | [OpenStreetMap](https://www.openstreetmap.org/copyright) | |

### Known limits

- The open feed's running times for the Putrajaya and Sri Petaling lines are about 20% shorter than published end-to-end times (84 and 74 minutes). The app scales them to match; the Ampang Line shares track, so it uses the same factor. See `scripts/sources/overrides.json`.
- For the Kelana Jaya Line the feed says 98 minutes end to end; a news report from its opening said 84. The app uses the feed, so it may predict slightly late.
- ETS, Intercity, Komuter Utara and Shuttle Selatan prices aren't included: no fixed fare table is published.
- Fares don't update automatically. Edit `data/fares.json` when an operator changes them.
- Rapid KL's notices are read through a third-party service. If it stops working, or the notices page changes, the app shows "Can't check right now" and trip planning still works.
- Rapid KL's notices are in Malay, often with English. There is no Chinese version, so Chinese users see the English or Malay text.
- The Malay and Chinese translations of the app haven't been checked by native speakers yet.
- Interchange walking times are estimates.
- The BRT has no public live feed, so the app says so instead of guessing.
- Rapid KL may run fewer trains on public holidays; the feed doesn't say.
- ERL publishes no open feed. When it changes its timetable, update `erl-timetable.csv` by hand.

## For developers

Plain HTML, CSS and JavaScript, with no build step and no dependencies (Node 22 for the scripts):

```sh
npx http-server .              # open the site
node scripts/build-data.mjs    # refresh the timetables
node scripts/frequency.mjs     # refresh Rapid KL's announced peak-hour frequencies
npm test
```

A GitHub Action refreshes timetables and frequencies every night and deploys to GitHub Pages. To turn the site on: **Settings → Pages → Source: GitHub Actions**, then run the workflow once.

| Folder | What's inside |
|---|---|
| `js/` | The app: `planner.js` finds routes, `fares.js` works out cost, `live.js` reads live status, `alerts.js` reads Rapid KL's notices, `i18n.js` holds the translations |
| `data/` | Timetables, train frequencies and fares the app reads |
| `sw.js` | Keeps the copy that works without internet |
| `scripts/` | Builds the timetables and prepares each release |
| `tests/` | Automatic checks, run before every release |

Found a wrong time, fare or translation? [Open an issue](https://github.com/bernardyuzhe9/ThereBy/issues) and say which trip it was.

## Credits

Not affiliated with Rapid KL, KTMB or ERL. Code is MIT licensed; Leaflet (BSD-2-Clause) and Mona Sans (OFL) are bundled in `vendor/`.
