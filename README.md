# ThereBy

**Know when you'll be there by.** Pick your places in Malaysia and see your arrival time by rail, plus whether each line is running right now.

- **Lines:** MRT, LRT (including Shah Alam), Monorail, BRT Sunway, KTM (Komuter, ETS, Intercity), KLIA Ekspres and KLIA Transit
- **Leave now, leave at, or arrive by** any time
- **Choose your line:** at a station with several lines, pick the colour you want to start or arrive on
- **First and last trips**, with a warning when the last train is close
- **Home, Work, saved and recent trips**, kept in your browser only
- **Share** your arrival time and a link
- **English, Bahasa Melayu and Chinese**
- **Station count** for every train and the whole trip
- **Stops along the way:** up to four, with how long you'll stay at each, and one total time and cost
- **Any starting point:** a station, a mall or street, or your current location, with walking time included
- **What it costs**, broken down by operator, including a much cheaper way to KLIA
- **Live status** for each line, refreshed every minute, and routes that avoid lines reported as stopped
- **Live KTM trains** on the map, with how late your train is

## Where the numbers come from

| What | Source | How exact |
|---|---|---|
| KTM times | [data.gov.my](https://developer.data.gov.my) GTFS | Real timetable, train by train |
| KLIA Ekspres and Transit times | Official ERL PDFs, transcribed in `scripts/sources/erl-timetable.csv` | Real timetable, train by train |
| MRT, LRT, Monorail, BRT times | [data.gov.my](https://developer.data.gov.my) GTFS | Average: no exact departures are published, so the app adds half the gap between trains and shows a range |
| Rapid KL fares | [Integrated fare table](https://github.com/pkhz/fare-table-ocr), every station pair | Adult card and cash fares |
| KTM Komuter fares | [KTMB cashless table](https://www.klsentral.info/wp-content/uploads/2018/04/touchngo-ktm-komuter-fare.pdf), in force since December 2015 | Abdullah Hukum and Kajang 2 opened later, so those are estimates |
| KLIA fares | [ERL](https://www.kliaekspres.com/happenings/news-events/fare-adjustment/) | Switches to the new fares on 1 January 2027 |
| Line status | [MTREC](https://documenter.getpostman.com/view/40279048/2sAYBd67bZ), a community service | Can lag behind official announcements |
| KTM train positions | data.gov.my GTFS Realtime | Live GPS |
| Place search and map | [OpenStreetMap](https://www.openstreetmap.org/copyright) | |

### Known limits

- The open feed's running times for the Putrajaya and Sri Petaling lines are about 20% shorter than published end-to-end times (84 and 74 minutes). The app scales them to match; the Ampang Line shares track, so it uses the same factor. See `scripts/sources/overrides.json`.
- For the Kelana Jaya Line the feed says 98 minutes end to end; a news report from its opening said 84. The app uses the feed, so it may predict slightly late.
- ETS, Intercity, Komuter Utara and Shuttle Selatan prices aren't included: no fixed fare table is published.
- Fares don't update automatically. Edit `data/fares.json` when an operator changes them.
- Interchange walking times are estimates.
- The BRT has no public live feed, so the app says so instead of guessing.
- Rapid KL may run fewer trains on public holidays; the feed doesn't say.
- ERL publishes no open feed. When it changes its timetable, update `erl-timetable.csv` by hand.

## Run it

No build step and no dependencies (Node 22 for the scripts):

```sh
npx http-server .              # open the site
node scripts/build-data.mjs    # refresh the timetables
npm test
```

A GitHub Action refreshes timetables every night and deploys to GitHub Pages. To turn the site on: **Settings → Pages → Source: GitHub Actions**, then run the workflow once.

## Privacy

There are no accounts or trackers. Place searches go to OpenStreetMap's Nominatim. If you allow it, ThereBy finds your location when you open it. The exact position is worked on in your browser, never saved and never put in the link. The map loads its tiles from OpenStreetMap for the area you view.

Not affiliated with Rapid KL, KTMB or ERL. Code is MIT licensed; Leaflet (BSD-2-Clause) and Mona Sans (OFL) are bundled in `vendor/`.
