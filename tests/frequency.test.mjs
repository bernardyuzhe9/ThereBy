import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseFrequency } from '../js/alerts.js';
import { Planner } from '../js/planner.js';
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), html = read('tests/fixtures/rail-frequency.html'), T = 'Kemas Kini Kekerapan Tren (5.00 PM – 7.30 PM)', H = 3600;
const net = JSON.parse(read('data/network.json')), day = '2027-01-13', sat = '2027-01-16', P = () => new Planner(net);
const at = (n) => net.stations.find((s) => s.name === n).ids.map((id) => ({ id, t: 0 }));
test('a real notice is read', () => assert.deepEqual(parseFrequency(T, html), { from: 17 * H, to: 19.5 * H, lines: { KJL: 180, SPL: 300, AGL: 300, MRL: 360, KGL: 300, PYL: 300, SAL: 480 } }));
test('ranges use the middle; odd times and numbers are refused', () => {
  assert.equal(parseFrequency('(7.00 AM – 9.30 AM)', '<p>Laluan Kajang: 4-5 minit</p>').lines.KGL, 270); assert.equal(parseFrequency('(7.00 AM – 9.30 AM)', '<p>Laluan Kajang: 4-5 minit</p>').from, 7 * H);
  for (const [t, h] of [['Kekerapan Tren', html], ['(9.00 PM – 7.00 AM)', html], [T, '<p>Laluan Kajang: 0 minit</p>'], [T, '<p>Laluan Kajang: 500 minit</p>'], [T, 'Just a moment']]) assert.equal(parseFrequency(t, h), null, t + h.slice(0, 40));
});
test('announced frequency changes the wait in that window only, and never the opening hours', () => {
  const a = P(), b = P(), f = { from: 17 * H, to: 19.5 * H, lines: { KJL: 180 } }; b.announce([f]);
  const every = (p, d, h) => p.hours('KJL', d, h * H).headway;
  assert.equal(every(b, day, 18), 180); assert.equal(every(b, day, 19.4), 180); assert.equal(every(b, day, 19.6), every(a, day, 19.6)); assert.equal(every(b, day, 12), every(a, day, 12)); assert.equal(every(b, sat, 18), every(a, sat, 18));
  assert.deepEqual([b.hours('KJL', day, 18 * H).first, b.hours('KJL', day, 18 * H).last], [a.hours('KJL', day, 18 * H).first, a.hours('KJL', day, 18 * H).last]);
  const end = (p) => p.search(at('KL Sentral'), at('KLCC'), day, 18 * H)[0].end; assert.equal(end(a) - end(b), 30);
  b.announce([f, { ...f, lines: { KJL: 600 }, date: day }]); assert.equal(every(b, day, 18), 600); assert.equal(every(b, '2027-01-14', 18), 180);
  for (const p of net.patterns.filter((x) => x.line === 'KJL')) { const w = b.windows(p, day); for (let i = 1; i < w.length; i++) assert.equal(w[i][0], w[i - 1][1]); }
});
test('saved frequencies are sound', () => { const l = JSON.parse(read('data/frequency.json')); assert.equal(l.length, 2); for (const f of l) { assert.match(f.seen, /^\d{4}-\d\d-\d\d$/); assert.ok(f.from < f.to && Object.keys(f.lines).length >= 5); for (const v of Object.values(f.lines)) assert.ok(v >= 120 && v <= 1800); } });
