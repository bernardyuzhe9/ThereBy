import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEXT, t, setLang } from '../js/i18n.js';
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const vars = (s) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
test('every phrase has both translations with the same blanks', () => { for (const [k, v] of Object.entries(TEXT)) { assert.equal(v.length, 2, k); for (const x of v) { assert.ok(x, k); assert.equal(vars(x), vars(k), k); } } });
test('every phrase used in the page is translated', () => {
  const used = new Set(), src = read('js/app.js') + read('js/time.js'), html = read('index.html');
  for (const m of src.matchAll(/\bt\(([^;]*?)(?:\)|, \{)/g)) for (const q of m[1].matchAll(/'([^']+)'/g)) used.add(q[1]);
  for (const m of html.matchAll(/data-t>([^<]+)</g)) used.add(m[1]);
  for (const m of html.matchAll(/data-tl="([^"]+)"/g)) used.add(m[1]);
  ['Home', 'Work', 'KLIA trains'].forEach((x) => used.add(x)); for (const x of ['now', 'down', 'arrive', 'depart', 'BRT']) used.delete(x);
  assert.ok(used.size > 120, String(used.size)); assert.deepEqual([...used].filter((k) => !(k in TEXT)), []);
});
test('fallback', () => { setLang('zh'); assert.equal(t('Home'), '家'); assert.equal(t('Not a phrase {x}', { x: 1 }), 'Not a phrase 1'); setLang('xx'); assert.equal(t('Home'), 'Home'); assert.equal(t('{a} to {b} (places)', { a: 1, b: 2 }), '1 to 2'); });
