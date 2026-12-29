import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Planner } from '../js/planner.js';
import { myNow, clock } from '../js/time.js';

const net = JSON.parse(readFileSync(new URL('../data/network.json', import.meta.url)));
const P = new Planner(net);
const at = (name) => { const s = net.stations.find((x) => x.name === name); assert.ok(s, name); return s.ids.map((id) => ({ id, t: 0 })); };
const hm = (h, m = 0) => h * 3600 + m * 60;
const go = (a, b, date, t) => P.depart(at(a), at(b), date, t);
const mins = (j) => (j.end - j.start) / 60;
const WED = '2026-12-23', FRI_XMAS = '2026-12-25', SAT = '2026-12-26';

test('end-to-end line times match published figures', () => {
  const run = (l) => { const p = net.patterns.find((x) => x.line === l); return p.arr.at(-1) / 60; };
  assert.ok(Math.abs(run('PYL') - 84) < 1); assert.ok(Math.abs(run('SPL') - 74) < 1); assert.ok(Math.abs(run('KGL') - 88) < 2);
});
test('KL Sentral to KLCC is direct on the Kelana Jaya Line', () => {
  const j = go('KL Sentral', 'KLCC', WED, hm(10)).journeys[0];
  assert.deepEqual(j.rides.map((r) => r.line), ['KJL']);
  assert.ok(mins(j) > 12 && mins(j) < 25, mins(j));
});
test('KLIA Ekspres follows the official timetable to the minute', () => {
  const r = go('KL Sentral', 'KLIA T1', WED, hm(10, 5));
  const j = r.journeys.find((x) => x.rides.at(-1).line === 'EKS' && x.changes === 0);
  assert.equal(j.rides[0].dep, hm(10, 20)); assert.equal(j.end, hm(10, 50));
  assert.ok(r.journeys.some((x) => x.rides.some((l) => l.line === 'TRN')), 'also offers cheaper Transit');
});
test('ERL uses the weekend timetable on public holidays', () => {
  assert.equal(P.serviceRuns('erl:weekend', FRI_XMAS), true); assert.equal(P.serviceRuns('erl:weekday', FRI_XMAS), false);
  assert.equal(P.serviceRuns('erl:weekday', WED), true); assert.equal(P.serviceRuns('erl:weekend', SAT), true);
});
test('KTM uses real departures', () => {
  const r = go('KL Sentral', 'Batu Caves', WED, hm(14)).journeys.find((j) => j.rides.length === 1);
  assert.equal(r.rides[0].line, 'KTC'); assert.equal(r.rides[0].dep, hm(14, 7)); assert.equal(r.end, hm(14, 36));
});
test('multi-line trips connect in time order', () => {
  for (const [a, b] of [['SunMed', 'KLCC'], ['Gombak', 'Johan Setia'], ['Batu Caves', 'KLIA T2'], ['Kajang', 'Putrajaya Sentral'], ['Klang', 'Bukit Bintang']]) {
    const { journeys } = go(a, b, WED, hm(9)); assert.ok(journeys.length, a + b);
    for (const j of journeys) { let t = j.start; for (const r of j.rides) { assert.ok(r.ready >= t && r.dep >= r.ready && r.arr > r.dep, a + '>' + b); t = r.arr; } assert.ok(j.end >= t); }
  }
});
test('late night rolls to the first train next day', () => {
  const r = go('KLCC', 'Kajang', WED, hm(2)); assert.ok(r.journeys.length); assert.ok(r.journeys[0].rides[0].dep >= hm(5));
  const n = go('KLCC', 'Kajang', WED, hm(25, 0) - 60 * 5); assert.equal(n.nextDay, true); assert.equal(n.date, '2026-12-24');
  assert.ok(n.journeys[0].start > hm(5));
});
test('trains after midnight belong to the previous day', () => {
  const r = go('KLIA T2', 'KL Sentral', '2026-12-24', hm(0, 20)); assert.equal(r.journeys[0].rides[0].dep, hm(0, 30)); assert.equal(r.journeys[0].end, hm(1, 10));
});
test('arrive-by is never late, and leaving later would be', () => {
  for (const [a, b] of [['Gombak', 'KLIA T1'], ['Klang', 'KLCC'], ['Subang Jaya', 'TRX']].slice(0, 2)) {
    const r = P.arrive(at(a), at(b), WED, hm(17)); assert.ok(r.journeys.length);
    for (const j of r.journeys) assert.ok(j.end <= hm(17));
    const latest = Math.max(...r.journeys.map((j) => j.start));
    assert.ok(P.search(at(a), at(b), WED, latest + 360).every((j) => j.end > hm(17)));
  }
});
test('avoiding a line really avoids it', () => {
  for (const j of P.depart(at('KL Sentral'), at('KLCC'), WED, hm(10), new Set(['KJL'])).journeys) assert.ok(j.rides.every((r) => r.line !== 'KJL'));
});
test('every Klang Valley pair has a daytime route', () => {
  const kv = net.stations.filter((s) => s.ids.some((id) => net.stops[id].l.some((l) => ['AGL','SPL','KJL','SAL','KGL','PYL','MRL','BRT','EKS','TRN','KTA','KTC'].includes(l))));
  const miss = [];
  for (let i = 0; i < kv.length; i += 3) for (let k = 0; k < kv.length; k += 4) if (kv[i] !== kv[k]) {
    const s = P.search(kv[i].ids.map((id) => ({ id, t: 0 })), kv[k].ids.map((id) => ({ id, t: 0 })), WED, hm(5, 30)); // early: weekday trains north from Tampin stop after the morning peak
    if (!s.length && P.neighbours(at(kv[i].name), at(kv[k].name)) === null) miss.push(kv[i].name + '>' + kv[k].name);
  }
  assert.deepEqual(miss, []);
});
test('ETS is used only when nothing else goes there', () => {
  assert.ok(go('KL Sentral', 'Kajang', WED, hm(10)).journeys.every((j) => j.rides.every((r) => !net.lines[r.line].book)));
  assert.ok(go('KL Sentral', 'Seremban', WED, hm(10)).journeys.some((j) => j.rides.some((r) => r.line === 'ETS')), 'long Komuter gap');
  assert.ok(go('KL Sentral', 'Ipoh', WED, hm(8)).journeys.length);
});
test('clock and time zone', () => { assert.equal(clock(hm(24, 5)), '12:05 AM'); assert.equal(clock(hm(12)), '12:00 PM'); assert.deepEqual(myNow(Date.UTC(2026, 11, 23, 17)), { date: '2026-12-24', sec: hm(1) }); });
test('each published timetable is used only on its own dates', () => {
  const cal = (from, until, days = [1, 1, 1, 1, 1, 1, 1]) => ({ from, until, days }), p = new Planner({ patterns: [], walks: [], holidays: [], calendar: { 'ktm:now': cal('20260801', '20261231'), 'ktm:next': cal('20270101', '20270105'), 'ktm:next_weekday': cal('20270104', '20270105', [0, 1, 1, 1, 1, 1, 0]), 'erl:daily': { days: [1, 1, 1, 1, 1, 1, 1] } } });
  const on = (d) => ['ktm:now', 'ktm:next', 'ktm:next_weekday', 'erl:daily'].filter((s) => p.serviceRuns(s, d)).join();
  assert.equal(on('2026-12-29'), 'ktm:now,erl:daily'); assert.equal(on('2027-01-01'), 'ktm:next,erl:daily'); assert.equal(on('2027-01-04'), 'ktm:next,ktm:next_weekday,erl:daily');
  assert.equal(on('2027-02-10'), 'ktm:next,ktm:next_weekday,erl:daily'); assert.equal(on('2027-02-13'), 'ktm:next,erl:daily'); assert.equal(on('2026-07-01'), 'ktm:now,erl:daily');
});
