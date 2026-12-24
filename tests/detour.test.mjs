import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Planner } from '../js/planner.js';
import { planTrip, detour } from '../js/trip.js';
const net = JSON.parse(readFileSync(new URL('../data/network.json', import.meta.url), 'utf8')), P = new Planner(net), date = '2027-01-13', now = { date, sec: 10 * 3600 };
const place = (name) => ({ stops: net.stations.find((s) => s.name === name).ids.map((id) => ({ id, t: 0 })) });
const go = (a, b, bad, o = {}) => { const part = planTrip(P, [place(a), place(b)], [], { mode: 'now', ...now, now, ...o }).parts[0], j = part.journeys[0]; return { j, d: detour(P, part, j, (l) => bad.includes(l), { now }) }; };
const lines = (j) => j.rides.map((r) => r.line);
test('a detour avoids the problem line and starts no earlier than now', () => { const { j, d } = go('KL Sentral', 'KLCC', ['KJL']); assert.ok(lines(j).includes('KJL')); assert.ok(!lines(d.j).includes('KJL')); assert.deepEqual([d.lines, d.also], [['KJL'], []]); assert.ok(d.j.start >= now.sec - 60 && d.j.end >= j.end); });
test('it also steers clear of other problem lines', () => { const first = go('KL Sentral', 'KLCC', ['KJL']).d, more = lines(first.j)[0], { d } = go('KL Sentral', 'KLCC', ['KJL', more]); assert.ok(!lines(d.j).includes('KJL')); assert.equal(lines(d.j).includes(more), d.also.includes(more)); assert.ok(d.j.end >= first.j.end || d.also.length); });
test('no way round, or nothing wrong: null', () => { assert.equal(go('Gombak', 'Wangsa Maju', ['KJL']).d, null); assert.equal(go('KL Sentral', 'KLCC', []).d, null); });
test('when every other way has a problem, the best one is offered and named', () => { const all = Object.keys(net.lines), { d } = go('KL Sentral', 'KLCC', all); assert.ok(d.also.length && !lines(d.j).includes('KJL')); });
test('arrive by: the detour still arrives in time', () => { const { d } = go('KL Sentral', 'KLCC', ['KJL'], { mode: 'arrive', sec: 12 * 3600 }); assert.ok(d.j.end <= 12 * 3600 && !lines(d.j).includes('KJL')); });
test('a slow line is offered over a clear way that is much later (real case, 24 December 2026)', () => {
  const at = { date: '2026-12-24', sec: 17 * 3600 + 49 * 60 }, part = planTrip(P, [place('KL Sentral'), place('Kajang')], [], { mode: 'now', ...at, now: at }).parts[0];
  const j = part.journeys.find((x) => lines(x).includes('KTC')), d = detour(P, part, j, (l) => ['KTC', 'KGL'].includes(l), { now: at });
  assert.ok(lines(d.j).includes('KGL')); assert.deepEqual(d.also, ['KGL']); assert.deepEqual(d.lines, ['KTC']); assert.ok(d.j.end < 19.25 * 3600);
});
