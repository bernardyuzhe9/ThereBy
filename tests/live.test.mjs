import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, parseStatus, parseVehicles, locate, mergeTrains, delays } from '../js/live.js';
test('status wording', () => {
  assert.equal(classify('Normal Service'), 'ok'); assert.equal(classify('Degraded Service'), 'warn'); assert.equal(classify('No Service'), 'down');
  assert.equal(classify('Service Suspended'), 'down'); assert.equal(classify('End of Service'), 'closed'); assert.equal(classify('Something new'), 'warn'); assert.equal(classify(''), 'unknown');
});
test('status feed mapping', () => {
  const r = parseStatus({ Timestamp: '2026-12-23 18:20:26', Data: [{ LineID: 'ERL', Status: 'Normal Service' }, { LineID: 'KC_Komuter', Status: 'Degraded Service', Remark: 'x' }] });
  assert.equal(r.lines.EKS.state, 'ok'); assert.equal(r.lines.KTC.remark, 'x'); assert.equal(r.at, Date.UTC(2026, 11, 23, 10, 20, 26));
  assert.throws(() => parseStatus({ Data: [] }));
});
test('GTFS-realtime decoding', () => {
  const s = (f, b) => [f << 3 | 2, b.length, ...b], str = (f, t) => s(f, [...Buffer.from(t)]);
  const fl = (f, v) => { const b = Buffer.alloc(4); b.writeFloatLE(v); return [f << 3 | 5, ...b]; };
  const veh = [...s(1, str(1, 'T1')), ...s(2, [...fl(1, 3.5), ...fl(2, 101.5)]), 5 << 3, 100, ...s(8, str(2, 'SCS22'))];
  assert.deepEqual(parseVehicles(Uint8Array.from(s(2, [...str(1, 'e'), ...s(4, veh)]))), [{ trip: 'T1', c: [3.5, 101.5], at: 100000, label: 'SCS22' }]);
});
test('train lateness', () => {
  const r = locate({ c: [3.05, 101] }, [[3, 101], [3.1, 101]], { dep: [0, 700], arr: [0, 600] }, 600);
  assert.equal(r.late, 5);
});
test('partial GPS feeds do not make trains vanish', () => {
  const seen = new Map(), t = (label, at) => ({ label, trip: label, at });
  assert.equal(mergeTrains(seen, [t('A', 1000), t('B', 1000)], 2000).length, 2);
  assert.equal(mergeTrains(seen, [t('A', 60000)], 61000).length, 2);
  assert.deepEqual(mergeTrains(seen, [t('A', 200000)], 302000).map((v) => v.label), ['A']);
});
test('line delays: one stray reading never marks a whole line', () => {
  assert.deepEqual(delays([]), { measured: 0, late: 0, most: 0, typical: 0, delayed: false });
  assert.equal(delays([69]).delayed, false);
  assert.equal(delays([2, 69]).delayed, false);
  assert.equal(delays([0, 3, 4, 45]).late, 1);
  assert.deepEqual(delays([12, 10, 25]), { measured: 3, late: 3, most: 25, typical: 12, delayed: true });
});
