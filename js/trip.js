// Chains journeys through any number of stops, with time to stay at each.
import { walkTime, key } from './planner.js';
import { addDays } from './time.js';

const DAY = 86400;
export const daysApart = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
/** A second count that may run past midnight (or before it) as a real date and time. */
export const moment = (date, sec) => { const d = Math.floor(sec / DAY); return { date: addDays(date, d), sec: sec - d * DAY }; };

/** A place's line is the one to leave it on, or for the last place the one to arrive on. */
const on = ({ stops, line }) => line ? stops.map((x) => ({ ...x, line })) : stops;

/**
 * places: from, stops…, to. stays[i]: seconds to spend at places[i + 1] before going on.
 * avoid({date, sec}) gives the lines to leave out at that time; picks[i] is the route chosen for part i.
 * Returns { parts, tooLate, failed }. Part times are seconds from midnight on part.date.
 */
export function planTrip(planner, places, stays, { mode, date, sec, now, avoid = () => new Set(), picks = [] }) {
  const n = places.length - 1, parts = [], back = mode === 'arrive';
  let t = { date, sec };
  for (let c = 0; c < n; c++) {
    const i = back ? n - 1 - c : c, from = places[i], to = places[i + 1];
    if (c) t = back ? moment(parts[0].date, parts[0].start - stays[i]) : moment(parts.at(-1).date, parts.at(-1).end + stays[i - 1]);
    const r = planner[back ? 'arrive' : 'depart'](on(from), i === n - 1 ? on(to) : to.stops, t.date, t.sec, avoid(t));
    const street = from.street || to.street;
    const part = { from, to, asked: t.sec, date: t.date, ...r, ask: { from: on(from), to: i === n - 1 ? on(to) : to.stops, sec: t.sec, date: t.date, back }, open: 0, direct: street ? walkTime(from.c, to.c) : planner.neighbours(from.stops, to.stops) };
    if (r.same) {
      const walk = street ? walkTime(from.c, to.c) : 0;
      Object.assign(part, { date: t.date, start: back ? t.sec - walk : t.sec, end: back ? t.sec : t.sec + walk });
    }
    const past = (start) => start < now.sec - daysApart(part.date, now.date) * DAY - 60;
    if (back) { // leave out trips you would already have had to start
      const left = part.journeys.filter((j) => !past(j.start));
      if (r.same ? past(part.start) : r.journeys.length && !left.length) return { ...planTrip(planner, places, stays, { mode: 'now', ...now, now, avoid, picks }), tooLate: true };
      part.journeys = left;
    }
    if (part.journeys.length) {
      part.open = Math.max(0, part.journeys.findIndex((j) => key(j) === picks[i]));
      part.start = part.journeys[part.open].start; part.end = part.journeys[part.open].end;
    }
    back ? parts.unshift(part) : parts.push(part);
    if (!r.same && !part.journeys.length) return { parts, failed: part, tooLate: false };
  }
  return { parts, failed: null, tooLate: false };
}

/**
 * Another way to make one part of a trip, avoiding the lines of journey j that have problems.
 * bad(line) says whether a line has a problem. Returns { j, lines, also }: `lines` to avoid to get this route,
 * `also` any problem lines it still uses, because avoiding them too would take over 20 minutes more. Null when there is no other way that day.
 */
export function detour(planner, part, j, bad, { avoid = new Set(), now }) {
  const uses = (x) => [...new Set(x.rides.map((r) => r.line))].filter(bad), { ask } = part;
  const cost = (x) => ask.back ? -x.start : x.end;
  let lines = uses(j), first = null;
  if (!lines.length) return null;
  for (let n = 0; n < 6; n++) {
    const r = planner[ask.back ? 'arrive' : 'depart'](ask.from, ask.to, ask.date, ask.sec, new Set([...avoid, ...lines]));
    if (r.nextDay) break;
    const js = r.journeys.filter((x) => x.start >= now.sec - daysApart(ask.date, now.date) * DAY - 60);
    if (!js.length) break;
    const clean = js.find((x) => !uses(x).length);
    // A slow line still beats a clear one that gets you there much later.
    if (clean) return first && cost(clean) - cost(first.j) > 1200 ? first : { j: clean, lines, also: [] };
    first ??= { j: js[0], lines, also: uses(js[0]) };
    lines = [...lines, ...uses(js[0])];
  }
  return first;
}
