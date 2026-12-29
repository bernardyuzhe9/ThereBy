// Builds data/network.json from Malaysia's official open GTFS feeds plus scripts/sources/.
// No dependencies: `node scripts/build-data.mjs`. Writes nothing unless validation passes.
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const FEEDS = {
  rapid: 'https://api.data.gov.my/gtfs-static/prasarana?category=rapid-rail-kl',
  ktm: 'https://api.data.gov.my/gtfs-static/ktmb',
};
const here = (p) => new URL(p, import.meta.url);
const fixes = JSON.parse(readFileSync(here('sources/overrides.json')));

function unzip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Not a zip file');
  const files = {};
  let p = buf.readUInt32LE(e + 16);
  for (let n = buf.readUInt16LE(e + 10); n > 0; n--) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (/^[a-z_]+\.txt$/.test(name)) files[name] = (method ? inflateRawSync(raw) : raw).toString('utf8');
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return files;
}
function csv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (const c of text.replace(/^\uFEFF/, '') + '\n') {
    if (c === '"') q = !q;
    else if (c === ',' && !q) { row.push(cell); cell = ''; }
    else if (c === '\n' && !q) { row.push(cell.replace(/\r$/, '')); if (row.length > 1) rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  const head = rows.shift().map((h) => h.trim());
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
async function feed(url) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}`);
      const f = unzip(Buffer.from(await r.arrayBuffer()));
      return Object.fromEntries(Object.entries(f).map(([k, v]) => [k.replace('.txt', ''), csv(v)]));
    } catch (e) { if (i === 2) throw e; await new Promise((r) => setTimeout(r, 3000 * (i + 1))); }
  }
}
const sec = (t) => { const [h, m, s = 0] = t.split(':').map(Number); return h * 3600 + m * 60 + s; };
const group = (a, k) => { const m = new Map(); for (const x of a) (m.get(x[k]) ?? m.set(x[k], []).get(x[k])).push(x); return m; };
const UPPER = new Set(['KLCC', 'PWTC', 'UPM', 'UKM', 'USJ', 'SS', 'IOI', 'BK5', 'JB', 'CIQ', 'KL', 'UITM']);
function pretty(raw) {
  const s = raw.replace(/ - (UOB|REDONE|BANK RAKYAT|CBP.*|PETWORLD|SA SENTRAL)$/, '').replace(/\s+/g, ' ').trim();
  return s.split(' ').map((w) => UPPER.has(w) ? (w === 'UITM' ? 'UiTM' : w)
    : w.toLowerCase().replace(/(^|[-/(])([a-z])/g, (_, a, b) => a + b.toUpperCase())).join(' ').replace(/^Kg\.? /, 'Kampung ').replace(/^Sg /, 'Sungai ');
}

const [rapid, ktm] = await Promise.all([feed(FEEDS.rapid), feed(FEEDS.ktm)]);
const stops = {}, lines = {}, patterns = [];
const addStop = (id, name, lat, lon) => {
  const c = fixes.coordinates[id] ?? [+lat, +lon];
  stops[id] = { n: fixes.names[id] ?? name, c: c.map((x) => +x.toFixed(6)), l: [] };
};

// --- Rapid KL: one template trip per direction, repeated at a published headway ---
const MODE = { AGL: 'LRT', SPL: 'LRT', KJL: 'LRT', SAL: 'LRT', KGL: 'MRT', PYL: 'MRT', MRL: 'Monorail', BRT: 'BRT' };
for (const s of rapid.stops) addStop(s.stop_id, pretty(s.stop_name), s.stop_lat, s.stop_lon);
const shapes = group(rapid.shapes, 'shape_id');
const routeCode = Object.fromEntries(rapid.routes.map((r) => [r.route_id, r.route_short_name]));
for (const r of rapid.routes) lines[r.route_short_name] = {
  name: r.route_long_name === 'Sunway Line' ? 'BRT Sunway Line' : r.route_long_name, mode: MODE[r.route_short_name] ?? r.category,
  color: r.route_short_name === 'SAL' ? '#00A4E4' : '#' + r.route_color.toUpperCase(), op: 'Rapid KL', freq: true,
};
const calendar = {};
for (const [k, f] of Object.entries({ rapid, ktm })) for (const c of f.calendar)
  calendar[`${k}:${c.service_id}`] = { days: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => +c[d]), from: c.start_date, until: c.end_date };
for (const x of ktm.calendar_dates ?? []) ((calendar[`ktm:${x.service_id}`] ??= { days: [0,0,0,0,0,0,0] }).ex ??= {})[x.date] = +x.exception_type;

const rTimes = group(rapid.stop_times, 'trip_id'), rFreq = group(rapid.frequencies, 'trip_id');
const factor = {};
const scaleFor = (code) => {
  const rule = fixes.runtimeCalibration[code];
  if (!rule) return 1;
  if (rule.sameFactorAs) return scaleFor(rule.sameFactorAs);
  if (factor[code]) return factor[code];
  const trip = rapid.trips.find((t) => routeCode[t.route_id] === code);
  const st = rTimes.get(trip.trip_id);
  const run = sec(st.at(-1).arrival_time) - sec(st[0].departure_time);
  // If the feed is ever corrected to within 8% of the published time, trust the feed.
  const f = rule.publishedMinutes * 60 / run;
  return factor[code] = Math.abs(f - 1) < 0.08 ? 1 : f;
};
const byShape = new Map();
for (const t of rapid.trips) {
  const code = routeCode[t.route_id], st = rTimes.get(t.trip_id).sort((a, b) => a.stop_sequence - b.stop_sequence);
  const t0 = sec(st[0].arrival_time), k = scaleFor(code);
  const p = {
    line: code, stops: st.map((s) => s.stop_id),
    arr: st.map((s) => Math.round((sec(s.arrival_time) - t0) * k)), dep: st.map((s) => Math.round((sec(s.departure_time) - t0) * k)),
    freq: { [`rapid:${t.service_id}`]: rFreq.get(t.trip_id).map((f) => [sec(f.start_time), sec(f.end_time), +f.headway_secs]) },
  };
  const key = code + p.stops.join() + p.arr.join();
  if (byShape.has(key)) Object.assign(byShape.get(key).freq, p.freq); else { byShape.set(key, p); patterns.push(p); }
  if (t.direction_id === '0' && !lines[code].path) {
    const pts = (shapes.get(t.shape_id) ?? []).sort((a, b) => a.shape_pt_sequence - b.shape_pt_sequence).map((s) => [+(+s.shape_pt_lat).toFixed(5), +(+s.shape_pt_lon).toFixed(5)]);
    lines[code].path = [pts.length > 1 ? pts : p.stops.map((s) => stops[s].c)];
  }
}

// --- KTM: every train has its own timetable ---
const KTM = {
  KA15_KD19: ['KTA', 'KTM Port Klang Line', 'KTM Komuter', '#DC2420'], KC05_KB18: ['KTC', 'KTM Seremban Line', 'KTM Komuter', '#3C5A9F'],
  '100_47300': ['KTN', 'KTM Padang Besar Line', 'KTM Komuter Utara', '#018000'], '100_9000': ['KTI', 'KTM Ipoh Line', 'KTM Komuter Utara', '#1964B7'],
  SS: ['KTS', 'KTM Shuttle Selatan', 'KTM Shuttle', '#0A3D7A'], ETS: ['ETS', 'KTM ETS', 'KTM ETS', '#B98900', 1],
  SH: ['SHT', 'KTM Shuttle Timuran', 'KTM Intercity', '#6E6E6E', 1], ERT: ['ERT', 'KTM Ekspres Rakyat Timuran', 'KTM Intercity', '#6E6E6E', 1], ST: ['STB', 'KTM Shuttle Tebrau', 'KTM Intercity', '#6E6E6E', 1],
};
for (const s of ktm.stops) addStop(s.stop_id, pretty(s.stop_name), s.stop_lat, s.stop_lon);
for (const r of ktm.routes) {
  const [code, name, mode, color, book] = KTM[r.route_id] ?? [r.route_id, `KTM ${r.route_long_name}`, 'KTM', '#' + r.route_color, 1];
  lines[code] = { name, mode, color, op: 'KTM', ...(book && { book: true }) };
}
const timed = new Map();
const addTrip = (line, stopIds, arr, dep, svc, id) => {
  const key = line + '|' + stopIds.join();
  const p = timed.get(key) ?? timed.set(key, { line, stops: stopIds, trips: [] }).get(key);
  p.trips.push({ id, svc, arr, dep });
};
const kTimes = group(ktm.stop_times, 'trip_id');
for (const t of ktm.trips) {
  const st = (kTimes.get(t.trip_id) ?? []).sort((a, b) => a.stop_sequence - b.stop_sequence);
  if (st.length > 1) addTrip((KTM[t.route_id] ?? [t.route_id])[0], st.map((s) => s.stop_id), st.map((s) => sec(s.arrival_time)), st.map((s) => sec(s.departure_time)), `ktm:${t.service_id}`, t.trip_id);
}

// --- ERL: official PDF timetables, transcribed ---
for (const [id, v] of Object.entries(fixes.erlStops)) if (id[0] !== '_') addStop(id, ...v);
lines.EKS = { name: 'KLIA Ekspres', mode: 'KLIA Ekspres', color: '#941C71', op: 'ERL', premium: true };
lines.TRN = { name: 'KLIA Transit', mode: 'KLIA Transit', color: '#0B8A83', op: 'ERL' };
calendar['erl:weekday'] = { days: [0, 1, 1, 1, 1, 1, 0], holiday: 0 };
calendar['erl:weekend'] = { days: [1, 0, 0, 0, 0, 0, 1], holiday: 1 };
calendar['erl:daily'] = { days: [1, 1, 1, 1, 1, 1, 1] };
for (const [i, r] of csv(readFileSync(here('sources/erl-timetable.csv'), 'utf8')).entries()) {
  const t = r.times.split(' ').map(sec);
  addTrip(r.service === 'ekspres' ? 'EKS' : 'TRN', r.stops.split(' '), t, t, `erl:${r.days}`, `erl${i}`);
}
// Trains that skip stations still pass them: draw their path through the stops of slower trains.
const via = {}, dist = ([a, b], [c, d]) => Math.hypot((a - c) * 111200, (b - d) * 111000);
const passed = (a, b) => {
  const k = [a, b].sort().join('|');
  if (k in via) return via[k] && (via[k][0] === a ? via[k] : [...via[k]].reverse());
  let best = null;
  for (const { stops: s } of timed.values()) {
    const i = s.indexOf(a), j = s.indexOf(b);
    if (i < 0 || j < 0 || Math.abs(i - j) < 2) continue;
    const mid = i < j ? s.slice(i, j + 1) : s.slice(j, i + 1).reverse();
    const len = mid.slice(1).reduce((n, x, m) => n + dist(stops[mid[m]].c, stops[x].c), 0);
    if (len < 1.6 * dist(stops[a].c, stops[b].c) && mid.length > (best?.length ?? 2)) best = mid;
  }
  via[k] = null; // guards against loops while expanding
  if (best) best = best.slice(1).flatMap((x, m) => (passed(best[m], x) ?? [best[m], x]).slice(m ? 1 : 0));
  via[k] = best;
  return best;
};
for (const p of timed.values()) {
  p.trips.sort((a, b) => a.dep[0] - b.dep[0]);
  patterns.push(p);
  const full = p.stops.slice(1).flatMap((x, i) => (passed(p.stops[i], x) ?? [p.stops[i], x]).slice(i ? 1 : 0));
  (lines[p.line].path ??= []).push(full.map((s) => stops[s].c));
}
// Keep only the segments that add something new to each drawn line.
for (const l of Object.values(lines)) if (!l.freq) {
  const seen = new Set(), out = [];
  for (const path of (l.path ?? []).sort((a, b) => b.length - a.length)) {
    const segs = path.slice(1).map((b, i) => [path[i], b].map(String).sort().join('|'));
    if (segs.some((s) => !seen.has(s))) { out.push(path); segs.forEach((s) => seen.add(s)); }
  }
  l.path = out;
}

// --- Interchanges ---
const walks = fixes.interchanges.pairs.map(([a, b, m]) => [a, b, m * 60]);
for (const id in stops) if (/^AG\d/.test(id)) { const sp = 'SP' + id.slice(2); if (stops[sp]?.n === stops[id].n) walks.push([id, sp, 60]); }

// --- Drop unused, group stations that share a name and are close together ---
for (const p of patterns) for (const s of p.stops) if (!stops[s].l.includes(p.line)) stops[s].l.push(p.line);
for (const id in stops) if (!stops[id].l.length) delete stops[id];
for (const id in lines) if (!patterns.some((p) => p.line === id)) delete lines[id];
const stations = [];
for (const [id, s] of Object.entries(stops)) {
  const g = stations.find((x) => x.name === s.n && dist(x.c, s.c) < 350);
  if (g) g.ids.push(id); else stations.push({ name: s.n, ids: [id], c: s.c, alias: fixes.aliases[s.n] });
}

// --- Validate: refuse to publish a broken network ---
const fail = (m) => { throw new Error('Validation failed: ' + m); };
for (const c of ['AGL', 'SPL', 'KJL', 'SAL', 'KGL', 'PYL', 'MRL', 'BRT', 'KTA', 'KTC', 'ETS', 'EKS', 'TRN']) if (!lines[c]) fail(`line ${c} missing`);
for (const [a, b] of walks) if (!stops[a] || !stops[b]) fail(`interchange ${a}-${b} refers to a missing stop`);
for (const p of patterns) for (const t of p.trips ?? [p]) for (let i = 1; i < p.stops.length; i++)
  if (!(t.arr[i] >= t.dep[i - 1]) || !(t.dep[i] >= t.arr[i])) fail(`times go backwards on ${p.line} ${t.id ?? ''} at ${p.stops[i]}`);
for (const s in stops) if (!stops[s].c.every(Number.isFinite)) fail(`no coordinates for ${s}`);

const out = { built: new Date().toISOString(), ktmUntil: ktm.calendar.map((c) => c.end_date).sort().at(-1), holidays: fixes.holidays.dates, lines, stops, stations, via: Object.fromEntries(Object.entries(via).filter(([, v]) => v)), walks, calendar, patterns };
writeFileSync(here('../data/network.json'), JSON.stringify(out));
console.log(`${Object.keys(lines).length} lines, ${stations.length} stations, ${patterns.length} patterns, ${(JSON.stringify(out).length / 1024).toFixed(0)} KB; scaling`, factor);
