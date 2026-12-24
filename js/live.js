// Live sources. Nothing here ever guesses: if a source cannot be reached, callers are told so.
const STATUS_URL = 'https://api.mtrec.name.my/api/servicestatus';
const TRAINS_URL = 'https://api.data.gov.my/gtfs-realtime/vehicle-position/ktmb/';
const FEED_LINES = { KA_Komuter: ['KTA'], KC_Komuter: ['KTC'], ERL: ['EKS', 'TRN'] };

/** Maps the feed's wording to: ok, warn (running with problems), down (not running), closed (outside hours). */
export function classify(text) {
  const s = (text || '').toLowerCase();
  if (/no service|not available|suspend|terminated|halted|out of service|service unavailable|\bdown\b/.test(s)) return 'down';
  if (/end of service|ended|closed|not operating|outside|non-operat/.test(s)) return 'closed';
  if (/^(normal|good)( service)?$/.test(s.trim())) return 'ok';
  return s ? 'warn' : 'unknown';
}
async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(12000), cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r;
}
export function parseStatus(json) {
  if (!Array.isArray(json?.Data) || !json.Data.length) throw new Error('Unexpected status format');
  const lines = {};
  for (const d of json.Data) for (const id of FEED_LINES[d.LineID] ?? [d.LineID])
    lines[id] = { state: classify(d.Status), text: String(d.Status ?? ''), remark: String(d.Remark ?? '').trim() };
  return { lines, at: Date.parse(String(json.Timestamp).replace(' ', 'T') + '+08:00') || Date.now() };
}
export const fetchStatus = async () => parseStatus(await (await get(STATUS_URL)).json());

// --- Minimal GTFS-realtime (protobuf) reader: just vehicle positions ---
function fields(buf, start = 0, end = buf.length) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), out = {};
  let p = start;
  const varint = () => { let v = 0, m = 1, b; do { if (p >= end) throw new Error('Truncated feed'); b = buf[p++]; v += (b & 127) * m; m *= 128; } while (b & 128); return v; };
  while (p < end) {
    const tag = varint(), f = tag >>> 3;
    let v;
    switch (tag & 7) {
      case 0: v = varint(); break;
      case 1: v = view.getFloat64(p, true); p += 8; break;
      case 5: v = view.getFloat32(p, true); p += 4; break;
      case 2: { const n = varint(); if (p + n > end) throw new Error('Truncated feed'); v = buf.subarray(p, p + n); p += n; break; }
      default: throw new Error('Unexpected wire type');
    }
    (out[f] ??= []).push(v);
  }
  return out;
}
const text = (b) => (b ? new TextDecoder().decode(b) : '');
export function parseVehicles(buf) {
  const root = fields(buf), out = [];
  for (const e of root[2] ?? []) {
    const v = fields(e)[4]?.[0];
    if (!v) continue;
    const f = fields(v), trip = f[1] ? fields(f[1][0]) : {}, pos = f[2] ? fields(f[2][0]) : null, veh = f[8] ? fields(f[8][0]) : {};
    if (pos?.[1] && pos?.[2]) out.push({ trip: text(trip[1]?.[0]), c: [pos[1][0], pos[2][0]], at: (f[5]?.[0] ?? 0) * 1000, label: text(veh[2]?.[0]) || text(veh[1]?.[0]) });
  }
  return out;
}
/** The feed sometimes sends only part of the fleet, so keep each train until its last report is 5 minutes old. */
export function mergeTrains(seen, fresh, now = Date.now()) {
  for (const v of fresh) { const k = v.label || v.trip; if (v.at && !(seen.get(k)?.at > v.at)) seen.set(k, v); }
  for (const [k, v] of seen) if (now - v.at > 5 * 60e3) seen.delete(k);
  return [...seen.values()];
}
/** Sums up how late a line's trains are, in minutes. One stray GPS reading never marks a whole line as delayed. */
export function delays(minutes) {
  const m = [...minutes].sort((a, b) => a - b), late = m.filter((x) => x >= 5), typical = m.length ? m[Math.floor((m.length - 1) / 2)] : 0;
  return { measured: m.length, late: late.length, most: late.at(-1) ?? 0, typical, delayed: m.length >= 2 && typical >= 10 };
}
const seenTrains = new Map();
export const fetchTrains = async () => mergeTrains(seenTrains, parseVehicles(new Uint8Array(await (await get(TRAINS_URL)).arrayBuffer())));

/** Where a timetabled train is along its route, and roughly how late. */
export function locate(vehicle, stopCoords, trip, secAt) {
  const [y, x] = vehicle.c, k = 0.998;
  let best = null;
  for (let i = 1; i < stopCoords.length; i++) {
    const [ay, ax] = stopCoords[i - 1], [by, bx] = stopCoords[i];
    const dx = (bx - ax) * k, dy = by - ay, len = dx * dx + dy * dy || 1e-12;
    const f = Math.min(1, Math.max(0, ((x - ax) * k * dx + (y - ay) * dy) / len));
    const d = Math.hypot((x - ax) * k - f * dx, y - ay - f * dy) * 111200;
    if (!best || d < best.d) best = { d, i, f };
  }
  if (!best || best.d > 3000) return null;
  const { i, f } = best;
  const due = trip.dep[i - 1] + f * (trip.arr[i] - trip.dep[i - 1]);
  const late = Math.round((secAt - due) / 60);
  return { near: f < 0.5 ? i - 1 : i, late: Math.abs(late) <= 120 ? late : null };
}
