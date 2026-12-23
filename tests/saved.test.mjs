import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clean, remember, toggle, places, pack } from '../js/saved.js';
import { Planner } from '../js/planner.js';
const trip = (...ids) => ({ p: ids.map((id) => ({ id })), s: [] }), e = clean(null);
test('recent trips: newest first, no repeats, five at most, none already saved', () => {
  let d = e; for (const x of ['A', 'B', 'C', 'D', 'E', 'F', 'B']) d = remember(d, trip(x, 'Z'));
  assert.deepEqual(d.recent.map((x) => x.p[0].id), ['B', 'F', 'E', 'D', 'C']);
  d = toggle(d, trip('B', 'Z')); assert.equal(d.trips.length, 1); assert.ok(!d.recent.some((x) => x.p[0].id === 'B')); d = remember(d, trip('B', 'Z')); assert.equal(d.recent.length, 4); assert.equal(toggle(d, trip('B', 'Z')).trips.length, 0);
});
test('damaged storage is ignored', () => { for (const x of [5, 'x', [], { trips: [1, { p: [] }], home: { n: 3 }, recent: 'no' }]) assert.deepEqual(clean(x), e); });
test('places and packing', () => { assert.deepEqual(places({ ...e, home: { id: 'A' }, recent: [trip('A', 'B'), trip('C', 'B')] }).map((p) => p.id), ['B', 'C']); assert.deepEqual(pack({ street: true, name: 'X', c: [1, 2], stops: [] }), { n: 'X', c: [1, 2] }); });
const net = JSON.parse(readFileSync(new URL('../data/network.json', import.meta.url))), P = new Planner(net), at = (n) => net.stations.find((s) => s.name === n).ids.map((id) => ({ id, t: 0 }));
test('leaving by the last trip time always gets you there, and much later does not', () => {
  for (const [a, b] of [['KL Sentral', 'KLCC'], ['KLCC', 'KLIA T2'], ['Kajang', 'Gombak'], ['Batu Caves', 'Klang'], ['KL Sentral', 'Ipoh'], ['Putrajaya Sentral', 'Johan Setia']]) {
    const x = P.bounds(at(a), at(b), '2026-12-23'); assert.ok(x && x.first < x.last, `${a} ${b}`);
    const opt = { booked: a === 'KL Sentral' && b === 'Ipoh' };
    assert.ok(P.search(at(a), at(b), '2026-12-23', x.last, opt).length, `${a} ${b}`); assert.equal(P.search(at(a), at(b), '2026-12-23', x.last + 3600, opt).length, 0, `${a} ${b}`);
  }
});
