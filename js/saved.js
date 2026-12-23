// Home, Work, saved and recent trips. Kept in this browser only and never sent anywhere.
const KEY = 'thereby.saved', EMPTY = () => ({ home: null, work: null, trips: [], recent: [] });
const isPlace = (p) => !!p && (typeof p.id === 'string' || (typeof p.n === 'string' && Array.isArray(p.c) && p.c.length === 2 && p.c.every(Number.isFinite)));
const isTrip = (x) => Array.isArray(x?.p) && x.p.length >= 2 && x.p.length <= 6 && x.p.every(isPlace) && Array.isArray(x.s);
/** Anything unreadable is dropped rather than breaking the page. */
export function clean(d) {
  const e = EMPTY();
  if (!d || typeof d !== 'object') return e;
  return { home: isPlace(d.home) ? d.home : null, work: isPlace(d.work) ? d.work : null, trips: Array.isArray(d.trips) ? d.trips.filter(isTrip) : [], recent: Array.isArray(d.recent) ? d.recent.filter(isTrip) : [] };
}
export function read() { try { return clean(JSON.parse(localStorage.getItem(KEY))); } catch { return EMPTY(); } }
export function write(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); return true; } catch { return false; } }
/** Stations by id; anywhere else by name and position. */
export const pack = (p) => ({ ...(p.street ? { n: p.name, c: p.c } : { id: p.stops[0].id }), ...(p.line && { line: p.line }) });
const placeKey = (p) => p.id ?? `${p.n}@${p.c}`;
export const tripKey = (x) => x.p.map(placeKey).join('>');
/** Newest first, no repeats, and nothing that is already saved. */
export const remember = (d, trip, max = 5) => ({ ...d, recent: [trip, ...d.recent.filter((x) => tripKey(x) !== tripKey(trip))].filter((x) => !d.trips.some((y) => tripKey(y) === tripKey(x))).slice(0, max) });
export const toggle = (d, trip) => {
  const k = tripKey(trip), had = d.trips.some((x) => tripKey(x) === k);
  return { ...d, trips: had ? d.trips.filter((x) => tripKey(x) !== k) : [trip, ...d.trips].slice(0, 12), recent: d.recent.filter((x) => tripKey(x) !== k) };
};
/** Places worth offering before anything is typed, most recent first. */
export const places = (d, max = 6) => { const seen = new Set([d.home, d.work].filter(Boolean).map(placeKey)), out = []; for (const x of [...d.recent, ...d.trips]) for (const { line, ...p } of [...x.p].reverse()) if (!seen.has(placeKey(p))) { seen.add(placeKey(p)); out.push(p); } return out.slice(0, max); };
