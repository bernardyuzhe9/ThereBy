import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAlerts, parseBody, noticeFor, wordsFor, brief, kindOf } from '../js/alerts.js';
const file = (f) => readFileSync(new URL('./fixtures/' + f, import.meta.url), 'utf8');
const D = ['2026-12-24'], A = (id, kind, lines = ['KGL'], date = D[0]) => ({ id, kind, lines, date });
test('real notices are read and matched to lines', () => {
  const l = parseAlerts(file('rail-alerts.html'));
  assert.deepEqual(l.map((a) => [a.kind, a.lines.join(), a.date]), [['delay', 'KGL', D[0]], ['info', 'AGL,SPL', D[0]], ['delay', 'KGL', D[0]]]);
  assert.match(l[0].url, /^https:\/\/myrapid\.com\.my\//); assert.match(l[0].ms, /Sungai Jernih/);
});
test('English text is found when given, without its title or thanks', () => { const b = parseBody(file('rail-alert.html')); assert.match(b.en, /^Trains are operating in manual mode/); assert.doesNotMatch(b.en, /Thank you/); assert.match(b.ms, /^Tren sedang dipandu/); assert.equal(parseBody('<p>Satu sahaja.</p>').en, ''); });
test('kinds', () => { for (const [s, k] of [['Kelewatan Tren: Laluan Kajang', 'delay'], ['Perkhidmatan Pulih: Laluan Putrajaya', 'restored'], ['Kemas Kini Kekerapan Tren (5.00 PM – 7.30 PM)', 'frequency'], ['Kemas Kini: Laluan Kajang (Stesen Merdeka)', 'info']]) assert.equal(kindOf(s), k, s); });
test('a delay stands until restored; news about something else does not hide it; old days do not count', () => {
  assert.equal(noticeFor([A(1, 'delay'), A(2, 'info')], 'KGL', D).id, 1);
  assert.equal(noticeFor([A(1, 'delay'), A(2, 'restored')], 'KGL', D), null);
  assert.equal(noticeFor([A(3, 'delay'), A(2, 'restored')], 'KGL', D).id, 3);
  assert.equal(noticeFor([A(1, 'delay'), A(2, 'restored'), A(3, 'info')], 'KGL', D).id, 3);
  assert.equal(noticeFor([A(1, 'delay', ['KGL'], '2026-12-23')], 'KGL', D), null); assert.equal(noticeFor([A(1, 'delay')], 'PYL', D), null);
});
test('bus notices, foreign links and junk are ignored', () => { assert.deepEqual(parseAlerts('<article class="post-1 tag-bus"><h3><a href="https://myrapid.com.my/x/">Kelewatan Bas</a></h3>December 24, 2026</article><article class="post-2"><h3><a href="https://evil.example/">Kelewatan Tren: Laluan Kajang</a></h3>December 24, 2026</article>'), []); assert.deepEqual(parseAlerts('Just a moment'), []); });
test('an English notice about the same delay is preferred, never one from before it was fixed', () => {
  const en = (id, k = 'delay') => ({ ...A(id, k), en: 'x' });
  assert.equal(wordsFor([A(3, 'delay'), en(2)], 'KGL', D, true).id, 2); assert.equal(wordsFor([A(3, 'delay'), en(2)], 'KGL', D, false).id, 3);
  assert.equal(wordsFor([A(3, 'delay'), A(2, 'restored'), en(1)], 'KGL', D, true).id, 3);
});
test('long notices end at a sentence', () => { const s = 'A'.repeat(100) + '. ' + 'b '.repeat(100); assert.equal(brief(s), 'A'.repeat(100) + '.'); assert.equal(brief('Short.'), 'Short.'); assert.ok(brief('word '.repeat(90)).endsWith('…')); });
