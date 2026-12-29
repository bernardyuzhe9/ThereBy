import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Planner } from '../js/planner.js';
import { Fares } from '../js/fares.js';
const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
const net = load('network'), P = new Planner(net), F = new Fares(net, load('fares'));
const at = (n) => net.stations.find((s) => s.name === n).ids.map((id) => ({ id, t: 0 }));
const go = (a, b, date = '2026-12-23', h = 10) => P.depart(at(a), at(b), date, h * 3600).journeys;
test('published fares', () => {
  assert.equal(F.one('rapid', 'KJ15', 'KJ10').rm, 2.1); assert.equal(F.one('rapid', 'KJ15', 'KJ10').cash, 2.4);
  assert.equal(F.one('rapid', 'SA1', 'SA26').rm, 4.3); assert.equal(F.one('rapid', 'SA26', 'SA1').cash, 4.9);
  assert.equal(F.one('ktm', '19100', '50600').rm, 2.3); assert.equal(F.one('ktm', '19100', '55200').rm, 5.4); assert.equal(F.one('ktm', '27800', '55200').rm, 19.4);
  assert.equal(F.one('erl', 'ERL6', 'ERL1', '2026-12-31').rm, 55); assert.equal(F.one('erl', 'ERL6', 'ERL1', '2027-01-01').rm, 65); assert.equal(F.one('erl', 'ERL3', 'ERL5', '2027-01-01').rm, 11.5);
});
test('one Rapid KL fare inside the gates, two when you tap out', () => {
  assert.ok(F.inside('KJ14', 'KG16')); assert.ok(F.inside('AG9', 'MR4')); assert.ok(!F.inside('KJ15', 'MR1')); assert.ok(!F.inside('KG09', 'SA1')); assert.ok(!F.inside('KJ9', 'PY20'));
});
test('direct trip price', () => { const p = F.price(go('KL Sentral', 'KLCC')[0]); assert.equal(p.total, 2.1); assert.equal(p.parts.length, 1); });
test('airport trips offer the cheap Putrajaya route', () => {
  for (const [a, b] of [['KL Sentral', 'KLIA T2'], ['KLIA T1', 'KLCC']]) {
    const js = go(a, b), s = js.find((j) => j.saver); assert.ok(s, a);
    assert.ok(F.price(s).total < 20, String(F.price(s).total)); assert.ok(F.price(js[0]).total >= 55);
  }
  const arr = P.arrive(at('KL Sentral'), at('KLIA T2'), '2026-12-23', 18 * 3600).journeys; assert.ok(arr.some((j) => j.saver)); assert.ok(arr.every((j) => j.end <= 18 * 3600));
});
test('ETS has no fixed fare, so none is invented', () => { const p = F.price(go('KL Sentral', 'Ipoh')[0]); assert.ok(p.partial); });
test('every Klang Valley station pair can be priced', () => {
  const kv = net.stations.filter((s) => s.ids.some((id) => net.stops[id].l.some((l) => !net.lines[l].book && !['KTN', 'KTI', 'KTS'].includes(l))));
  const bad = new Set();
  for (let i = 0; i < kv.length; i += 3) for (let k = 1; k < kv.length; k += 5) for (const j of P.search(kv[i].ids.map((id) => ({ id, t: 0 })), kv[k].ids.map((id) => ({ id, t: 0 })), '2026-12-23', 5.5 * 3600))
    { const p = F.price({ ...j, date: '2026-12-23' }); if (p.partial) bad.add(p.parts.filter((x) => x.rm === null).map((x) => net.stops[x.from].n + '>' + net.stops[x.to].n).join()); }
  assert.deepEqual([...bad].slice(0, 10), []);
});
test('a station too new for the fare table gets its dearer neighbour, marked approximate', () => {
  const p = net.patterns.find((x) => x.line === 'KTA' && x.stops.includes('18700') && x.stops.includes('19100')), stops = p.stops.flatMap((s) => s === '18700' ? ['18700', 'NEW'] : [s]);
  const G = new Fares({ ...net, patterns: [{ ...p, stops }] }, load('fares')), next = stops[stops.indexOf('NEW') + 1], f = G.one('ktm', 'NEW', '19100');
  assert.deepEqual(f, { rm: Math.max(G.one('ktm', '18700', '19100').rm, G.one('ktm', next, '19100').rm), approx: true });
  assert.equal(G.one('ktm', '18700', '19100').approx, false); assert.equal(G.one('ktm', 'NOWHERE', '19100'), null);
});
