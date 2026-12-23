import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Planner, stationsRidden } from '../js/planner.js';
import { planTrip } from '../js/trip.js';
const net = JSON.parse(readFileSync(new URL('../data/network.json', import.meta.url))), P = new Planner(net);
const place = (n, line) => { const s = net.stations.find((x) => x.name === n); return { name: n, c: s.c, line, stops: s.ids.map((id) => ({ id, t: 0 })) }; };
const now = { date: '2026-12-23', sec: 8 * 3600 };
const go = (places, o = {}) => planTrip(P, places, places.slice(2).map(() => 1800), { mode: 'now', ...now, now, ...o });
const linesAt = (n) => [...new Set(net.stations.find((x) => x.name === n).ids.flatMap((i) => net.stops[i].l))];
test('every route starts on the chosen line, leaving now or arriving by', () => {
  for (const o of [{}, { mode: 'arrive', sec: 15 * 3600 }]) for (const l of linesAt('KL Sentral')) for (const to of ['Kajang', 'KLCC', 'Bandar Tasik Selatan']) {
    const js = go([place('KL Sentral', l), place(to)], o).parts[0].journeys;
    if (['KJL', 'MRL', 'KTC', 'KTA'].includes(l)) assert.ok(js.length, `${l} ${to}`);
    for (const j of js) assert.equal(j.rides[0].line, l);
  }
});
test('every route arrives on the chosen line', () => {
  for (const [n, a] of [['Kajang', 'KLCC'], ['Titiwangsa', 'KL Sentral'], ['Bandar Tasik Selatan', 'KLCC'], ['KL Sentral', 'Gombak']]) { let some = 0; for (const l of linesAt(n)) for (const j of go([place(a), place(n, l)]).parts[0].journeys) { some++; assert.equal(j.rides.at(-1).line, l); assert.notEqual(j.legs.at(-1).type, 'walk'); } assert.ok(some > 1, n); }
});
test('a stop’s line is the one you leave it on', () => { const { parts } = go([place('KLCC'), place('KL Sentral', 'MRL'), place('Titiwangsa')]); assert.equal(parts[1].journeys[0].rides[0].line, 'MRL'); assert.ok(parts[0].journeys.length); });
test('stations are counted from after boarding to getting off', () => {
  const j = go([place('KL Sentral'), place('KLCC')]).parts[0].journeys[0]; assert.equal(stationsRidden(j), 5); // Pasar Seni, Masjid Jamek, Dang Wangi, Kampung Baru, KLCC
});
