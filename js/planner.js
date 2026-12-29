import { addDays, weekday } from './time.js';

const DAY = 86400, MAX_ROUNDS = 6;
const CHANGE = 60;            // changing trains without leaving the platform area
const ENTER = 120;            // station entrance to platform
export const WALK_SPEED = 1.2; // metres per second
const DETOUR = 1.3;           // streets are longer than straight lines
export const metres = ([a, b], [c, d]) => Math.hypot((a - c) * 111200, (b - d) * 111000);
export const walkTime = (a, b) => Math.round(metres(a, b) * DETOUR / WALK_SPEED);

export class Planner {
  constructor(net) {
    this.net = net;
    this.at = {};
    net.patterns.forEach((p, pi) => p.stops.forEach((s, i) => (this.at[s] ??= []).push([pi, i])));
    this.walks = {};
    for (const [a, b, t] of net.walks) { (this.walks[a] ??= []).push([b, t]); (this.walks[b] ??= []).push([a, t]); }
    this.running = new Map();
    this.holidays = new Set(net.holidays);
    // The dates each operator's timetables cover, first to last.
    this.covers = {};
    for (const [k, c] of Object.entries(net.calendar)) if (c.from && c.until) {
      const r = this.covers[k.split(':')[0]] ??= [c.from, c.until];
      if (c.from < r[0]) r[0] = c.from; if (c.until > r[1]) r[1] = c.until;
    }
    this.announced = [];
    this.spliced = new Map();
  }

  serviceRuns(svc, date) {
    const key = svc + date;
    if (this.running.has(key)) return this.running.get(key);
    const c = this.net.calendar[svc];
    let on = !!c?.days[weekday(date)];
    if (c?.from && c.until) {
      // Operators publish the next timetable beside the current one, so use each only on its own dates.
      // Outside every date given, carry on with the nearest timetable rather than showing no trains.
      const [first, last] = this.covers[svc.split(':')[0]], d = date.replaceAll('-', ''), day = d < first ? first : d > last ? last : d;
      if (day < c.from || day > c.until) on = false;
    }
    if (c?.holiday !== undefined && this.holidays.has(date)) on = !!c.holiday;
    const ex = c?.ex?.[date.replaceAll('-', '')];
    if (ex) on = ex === 1;
    this.running.set(key, on);
    return on;
  }

  /**
   * Announced train frequencies: [{from, to, lines: {KJL: 180}, date?}]. With a date they count on that day only;
   * without one, on ordinary weekdays. Later entries win. They never change when a line opens or closes.
   */
  announce(list) { this.announced = list; this.spliced.clear(); }

  windows(p, date) {
    for (const s in p.freq) if (this.serviceRuns(s, date)) {
      const mine = this.announced.filter((a) => a.lines[p.line] && (a.date ? a.date === date : /MonFri/.test(s)));
      if (!mine.length) return p.freq[s];
      const key = `${this.net.patterns.indexOf(p)} ${date}`;
      if (!this.spliced.has(key)) {
        let w = p.freq[s];
        for (const a of mine) {
          const from = Math.max(a.from, w[0][0]), to = Math.min(a.to, w.at(-1)[1]);
          if (from < to) w = [...w.flatMap(([x, y, h]) => [[x, Math.min(y, from), h], [Math.max(x, to), y, h]]), [from, to, a.lines[p.line]]].filter(([x, y]) => x < y).sort((x, y) => x[0] - y[0]);
        }
        this.spliced.set(key, w);
      }
      return this.spliced.get(key);
    }
    return null;
  }

  /** Next departure from stop i at or after t. Frequency lines give an expected (average) wait. */
  board(p, i, t, date) {
    if (p.freq) {
      const w = this.windows(p, date);
      if (!w) return null;
      const start = w[0][0], last = w.at(-1)[1] + p.dep[i];
      if (t > last) return null;
      // Trains enter service along the line, so every station opens at about the same time.
      const from = Math.max(t, start);
      const h = (w.find((x) => from < x[1]) ?? w.at(-1))[2];
      const dep = Math.min(from + h / 2, last);
      return { origin: dep - p.dep[i], dep, headway: h, last: dep >= last - h };
    }
    let best = null;
    for (const tr of p.trips) if (tr.dep[i] >= t && (!best || tr.dep[i] < best.dep) && this.serviceRuns(tr.svc, date)) best = { trip: tr, dep: tr.dep[i] };
    return best;
  }

  /**
   * RAPTOR: earliest arrival for each number of trains. from/to are [{id, t, line?}] with access times in seconds.
   * A line on `from` must be the first one ridden; a line on `to` must be the last.
   */
  search(from, to, date, start, { avoid = new Set(), booked = false, skip = null } = {}) {
    const { patterns, lines } = this.net, best = {}, goal = new Map(to.map((x) => [x.id, x.t])), firstLine = from[0].line, lastLine = to[0].line;
    let marked = new Map(), goalBest = Infinity;
    const found = [];
    for (const { id, t } of from) { const time = start + t + ENTER; if (!(best[id]?.time <= time)) { best[id] = { time, access: t }; marked.set(id, best[id]); } }
    for (const [s, label] of [...marked]) for (const [b, t] of this.walks[s] ?? []) { // a neighbouring station may be the better start
      const time = label.time + t;
      if (!goal.has(b) && !(best[b]?.time <= time)) { best[b] = { time, prev: label, walk: { from: s, to: b, t } }; marked.set(b, best[b]); }
    }
    for (let round = 1; round <= MAX_ROUNDS && marked.size; round++) {
      const queue = new Map();
      for (const s of marked.keys()) for (const [pi, i] of this.at[s] ?? []) if (!(queue.get(pi) <= i)) queue.set(pi, i);
      const next = new Map(), rode = [];
      for (const [pi, first] of queue) {
        const p = patterns[pi], line = lines[p.line];
        if (avoid.has(p.line) || (line.book && !booked) || (round === 1 && firstLine && p.line !== firstLine)) continue;
        let on = null;
        for (let i = first; i < p.stops.length; i++) {
          const s = p.stops[i];
          if (skip?.has(s)) continue;
          if (on && !(lastLine && p.line !== lastLine && goal.has(s))) {
            const time = on.trip ? on.trip.arr[i] : on.origin + p.arr[i];
            if (time < (best[s]?.time ?? Infinity) && time < goalBest) {
              best[s] = { time, prev: on.label, ride: { line: p.line, pattern: pi, i: on.i, j: i, dep: on.dep, arr: time, ready: on.label.time, headway: on.headway, last: on.last, trip: on.trip?.id } };
              next.set(s, best[s]); rode.push(s);
            }
          }
          const label = marked.get(s);
          if (label) {
            const b = this.board(p, i, label.time + (label.ride ? CHANGE : 0), date);
            const better = b && (!on || (p.freq ? b.origin < on.origin : b.dep < on.trip.dep[i]));
            if (better) on = { ...b, i, label };
          }
        }
      }
      for (const s of new Set(rode)) {
        const label = next.get(s);
        for (const [b, t] of this.walks[s] ?? []) {
          const time = label.time + t;
          if (label.ride && !(lastLine && goal.has(b)) && time < (best[b]?.time ?? Infinity)) { best[b] = { time, prev: label, walk: { from: s, to: b, t } }; next.set(b, best[b]); }
        }
      }
      let win = null;
      for (const s of next.keys()) if (goal.has(s)) { const end = next.get(s).time + goal.get(s); if (end < goalBest) { goalBest = end; win = { label: next.get(s), egress: goal.get(s), end }; } }
      if (win) found.push(this.unwind(win, start));
      marked = next;
    }
    return found;
  }

  unwind({ label, egress, end }, start) {
    const legs = [];
    let access = 0;
    for (let l = label; l; l = l.prev) { if (l.ride) legs.unshift({ type: 'ride', ...l.ride }); else if (l.walk) legs.unshift({ type: 'walk', ...l.walk }); else access = l.access; }
    // A guaranteed timetable absorbs earlier waiting, so only later turn-up-and-go legs add uncertainty.
    const rides = legs.filter((l) => l.type === 'ride');
    const tail = rides.slice(rides.findLastIndex((l) => l.trip) + 1);
    return { start, end, access, egress, legs, rides, changes: rides.length - 1, spread: Math.sqrt(tail.reduce((a, l) => a + (l.headway / 2) ** 2, 0)) };
  }

  /** Same-day search that also catches trains still running after midnight. */
  searchDay(from, to, date, sec, opt) {
    const out = this.search(from, to, date, sec, opt).map((j) => ({ ...j, date }));
    if (sec < 4 * 3600) {
      const y = addDays(date, -1);
      for (const j of this.search(from, to, y, sec + DAY, opt)) out.push(shift(j, -DAY, date));
    }
    return out;
  }

  /** Minutes on foot when the two stations are linked neighbours, e.g. KL Sentral and Muzium Negara. */
  neighbours(from, to) {
    let t = Infinity;
    for (const a of from) for (const [b, w] of this.walks[a.id] ?? []) { const z = to.find((x) => x.id === b); if (z) t = Math.min(t, a.t + w + z.t); }
    return t < Infinity ? t : null;
  }

  needsBooking(from, to) {
    const open = (l) => l.some(({ id }) => this.net.stops[id].l.some((x) => !this.net.lines[x].book));
    return !open(from) || !open(to) || [from[0], to[0]].some((x) => this.net.lines[x.line]?.book);
  }

  /** Up to four useful choices leaving at `sec` on `date`, best first. */
  depart(from, to, date, sec, avoid = new Set()) {
    if (from.some((a) => to.some((b) => a.id === b.id))) return { same: true, journeys: [] };
    const choices = this.needsBooking(from, to) ? [true] : [false, true];
    for (let d = 0; d < 2; d++) for (const booked of choices) {
      const day = addDays(date, d), t = d ? 4.5 * 3600 : sec;
      const opt = { avoid, booked };
      let js = this.searchDay(from, to, day, t, opt);
      if (!js.length) continue;
      const lead = rank(js)[0];
      for (const line of new Set(lead.rides.map((r) => r.line))) js.push(...this.searchDay(from, to, day, t, { avoid: new Set([...avoid, line]), booked }));
      if (!booked) { // Komuter gaps can last hours: offer ETS when it saves a lot of time.
        const quick = rank(this.searchDay(from, to, day, t, { avoid, booked: true }))[0];
        if (quick && quick.end < lead.end - 2700) js.push(quick);
      }
      js = this.withSaver(tidy(js), (o) => this.searchDay(from, to, day, t, { ...o, avoid: new Set([...avoid, 'EKS']), booked }));
      if (d) js = js.map((j) => { // Start the clock when it is worth leaving, not at 4.30 am.
        const r = j.rides[0], go = r.dep - (r.headway ? r.headway / 2 : 0) - ENTER - j.access;
        return { ...j, start: Math.max(j.start, go), legs: j.legs.map((l) => l === r ? { ...l, ready: Math.max(l.ready, go + ENTER + j.access) } : l) };
      });
      return { journeys: js, date: day, nextDay: d > 0 };
    }
    return { journeys: [] };
  }

  /** Latest departure that still arrives by `sec`. */
  arrive(from, to, date, sec, avoid = new Set()) {
    if (from.some((a) => to.some((b) => a.id === b.id))) return { same: true, journeys: [] };
    const early = sec < 4 * 3600, base = early ? addDays(date, -1) : date, limit = early ? sec + DAY : sec;
    for (const booked of this.needsBooking(from, to) ? [true] : [false, true]) {
      const ok = (t) => this.search(from, to, base, t, { avoid, booked }).filter((j) => j.end <= limit);
      for (let t = limit - 300; t > 4 * 3600; t -= 300) {
        let js = ok(t);
        if (!js.length) continue;
        for (let u = t + 240; u > t; u -= 60) { const k = ok(u); if (k.length) { js = k; t = u; break; } }
        const lead = rank(js)[0];
        for (const line of new Set(lead.rides.map((r) => r.line)))
          for (let u = t; u > Math.max(4 * 3600, t - 5400); u -= 300) {
            const k = this.search(from, to, base, u, { avoid: new Set([...avoid, line]), booked }).filter((j) => j.end <= limit);
            if (k.length) { js.push(...k); break; }
          }
        js = this.withSaver(tidy(js, true), (o) => {
          for (let u = t; u > Math.max(4 * 3600, t - 7200); u -= 300) { const k = this.search(from, to, base, u, { ...o, avoid: new Set([...avoid, 'EKS']), booked }).filter((j) => j.end <= limit); if (k.length) return k; }
          return [];
        }).map((j) => ({ ...j, date: base }));
        return { journeys: early ? js.map((j) => shift(j, -DAY, date)) : js, date };
      }
    }
    return { journeys: [] };
  }

  /**
   * First and last sensible times to set off on a service day (which runs past midnight), in seconds.
   * `last` allows for the longest wait at every change, not the average one, so it is safe to rely on.
   */
  bounds(from, to, date, avoid = new Set()) {
    if (from.some((a) => to.some((b) => a.id === b.id))) return null;
    const opt = { avoid, booked: this.needsBooking(from, to) }, look = (t) => this.search(from, to, date, t, opt);
    let early = rank(look(4.5 * 3600))[0];
    if (!early && !opt.booked) { opt.booked = true; early = rank(look(4.5 * 3600))[0]; }
    if (!early) return null;
    const r = early.rides[0], first = Math.max(4.5 * 3600, r.dep - (r.headway ? r.headway / 2 : 0) - ENTER - early.access);
    let t = 28 * 3600, js = [];
    while (t > first && !(js = look(t)).length) t -= 600;
    for (let u = t + 540; u > t; u -= 60) { const k = look(u); if (k.length) { js = k; t = u; break; } }
    const slack = Math.min(...js.map((j) => j.rides.reduce((n, x) => n + (x.headway ?? 0) / 2, 0)));
    return { first, last: Math.max(first, Math.floor((t - slack) / 300) * 300) };
  }

  /** Airport trains cost far less from Putrajaya, which the MRT reaches, so offer that slower route too. */
  withSaver(js, find) {
    if (!js[0]?.rides.some((r) => { const l = this.net.patterns[r.pattern].stops; return ['EKS', 'TRN'].includes(r.line) && CITY.has(l[r.i]) !== CITY.has(l[r.j]); })) return js;
    const best = rank(find({ skip: CITY }))[0];
    return best && best.end - best.start < 4 * 3600 ? [...js.filter((j) => key(j) !== key(best)).slice(0, 3), { ...best, saver: true }] : js;
  }

  /** Is this line in its operating hours, and how often does it run right now? */
  hours(line, date, sec) {
    let now = null, first = Infinity, last = 0;
    const look = (day, t) => {
      for (const p of this.net.patterns) if (p.line === line) {
        if (p.freq) {
          const w = this.windows(p, day);
          if (!w) continue;
          const end = w.at(-1)[1] + p.arr.at(-1);
          if (day === date) { first = Math.min(first, w[0][0]); last = Math.max(last, end); }
          if (t >= w[0][0] && t <= end) now = Math.min(now ?? Infinity, (w.find((x) => t < x[1]) ?? w.at(-1))[2]);
        } else for (const tr of p.trips) if (this.serviceRuns(tr.svc, day)) {
          if (day === date) { first = Math.min(first, tr.dep[0]); last = Math.max(last, tr.arr.at(-1)); }
          if (t >= tr.dep[0] && t <= tr.arr.at(-1)) now ??= 0;
        }
      }
    };
    look(date, sec);
    look(addDays(date, -1), sec + DAY);
    return { running: now !== null, headway: now || null, first, last };
  }
}

const shift = (j, by, date) => {
  const legs = j.legs.map((l) => l.type === 'ride' ? { ...l, dep: l.dep + by, arr: l.arr + by, ready: l.ready + by } : l);
  return { ...j, date, start: j.start + by, end: j.end + by, legs, rides: legs.filter((l) => l.type === 'ride') };
};
// A change is worth avoiding unless it saves more than a couple of minutes.
const CITY = new Set(['ERL1', 'ERL2']); // KL Sentral and Bandar Tasik Selatan airport platforms
export const key = (j) => j.rides.map((r) => r.line).join('>');
/** Stations ridden, counting the one you get off at but not the one you get on at. */
export const stationsRidden = (j) => j.rides.reduce((n, r) => n + r.j - r.i, 0);
const cost = (j) => j.end + 150 * j.changes;
const rank = (js) => [...js].sort((a, b) => cost(a) - cost(b));
function tidy(js, latest) {
  const seen = new Set(), out = [];
  const order = latest ? [...js].sort((a, b) => (b.start - 150 * b.changes) - (a.start - 150 * a.changes)) : rank(js);
  for (const j of order) {
    if (seen.has(key(j))) continue;
    seen.add(key(j));
    const lead = out[0];
    if (lead && (j.end - j.start) > (lead.end - lead.start) * 1.6 + 600) continue;
    out.push(j);
  }
  return out.slice(0, 4);
}
