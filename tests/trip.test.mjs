import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Planner, key } from '../js/planner.js';
import { planTrip, moment, daysApart } from '../js/trip.js';
const net = JSON.parse(readFileSync(new URL('../data/network.json', import.meta.url))), P = new Planner(net);
const at = (n) => { const s = net.stations.find((x) => x.name === n); return { name: n, c: s.c, stops: s.ids.map((id) => ({ id, t: 0 })) }; };
const now = { date: '2026-12-23', sec: 10 * 3600 }, names = ['KL Sentral', 'KLCC', 'Batu Caves', 'Kajang'].map(at);
const abs = (p, s) => daysApart(p.date, now.date) * 86400 + s;
const run = (o, places = names, stays = [3600, 1800]) => planTrip(P, places, stays, { mode: 'now', ...now, now, ...o });
test('each part leaves after the stay at the stop before it', () => {
  const { parts } = run(); assert.equal(parts.length, 3);
  assert.equal(abs(parts[1], parts[1].start), abs(parts[0], parts[0].end) + 3600); assert.equal(abs(parts[2], parts[2].start), abs(parts[1], parts[1].end) + 1800);
});
test('arrive by works backwards and keeps every stay', () => {
  const { parts, tooLate } = run({ mode: 'arrive', sec: 18 * 3600 }); assert.ok(!tooLate); assert.ok(parts[2].end <= 18 * 3600);
  assert.ok(parts[1].start - parts[0].end >= 3600); assert.ok(parts[2].start - parts[1].end >= 1800); assert.ok(parts[0].start >= now.sec - 60);
});
test('arrive by an impossible time falls back to leaving now', () => { const r = run({ mode: 'arrive', sec: 11 * 3600 }); assert.ok(r.tooLate); assert.ok(Math.abs(r.parts[0].start - now.sec) < 60); });
test('a stay past midnight carries on the next day', () => {
  const { parts } = run({ sec: 21 * 3600, now: { ...now, sec: 21 * 3600 } }, names.slice(0, 3), [9 * 3600]); assert.equal(parts[1].date, '2026-12-24'); assert.ok(abs(parts[1], parts[1].start) >= abs(parts[0], parts[0].end) + 9 * 3600);
});
test('choosing another route for one part moves the later parts', () => {
  const via = ['KL Sentral', 'KLIA T2', 'KL Sentral'].map(at), a = run({}, via), k = a.parts[0].journeys.findIndex((j) => j.end > a.parts[0].end); assert.ok(k > 0);
  const b = run({ picks: [key(a.parts[0].journeys[k])] }, via); assert.equal(b.parts[0].open, k); assert.ok(b.parts[1].start > a.parts[1].start);
});
test('a stop at the same station costs no travel time', () => { const { parts, failed } = run({}, [names[0], names[0], names[1]], [600]); assert.equal(failed, null); assert.equal(parts[1].start, now.sec + 600); });
test('moment', () => { assert.deepEqual(moment('2026-12-31', 90000), { date: '2027-01-01', sec: 3600 }); assert.deepEqual(moment('2026-12-31', -60), { date: '2026-12-30', sec: 86340 }); });
