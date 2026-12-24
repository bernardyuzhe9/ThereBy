// Rapid KL's own rail alerts, from the notices it posts on myrapid.com.my.
// Browsers can't read that site directly, so a public page reader (r.jina.ai) fetches the page. Everything it
// returns is treated as untrusted text: it can add a warning to a line, never mark one as stopped.
const SITE = 'https://myrapid.com.my/', READER = 'https://r.jina.ai/', STORE = 'thereby.alerts';
const LINES = [['KGL', /kajang/i], ['PYL', /putrajaya/i], ['KJL', /kelana[ -]jaya/i], ['AGL', /ampang/i], ['SPL', /sri[ -]petaling/i], ['MRL', /monorel|monorail/i], ['SAL', /shah[ -]alam/i], ['BRT', /\bbrt\b/i]];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const plain = (html) => html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<[^>]*>/g, ' ')
  .replace(/&#(\d+);/g, (m, n) => (n < 0x110000 ? String.fromCodePoint(n) : ' ')).replace(/&(nbsp|amp|lt|gt|quot|hellip);/g, (m, k) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', hellip: '…' })[k])
  .replace(/[ \t\r]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n').trim();
/** delay: trains affected. restored: back to normal. info: anything else about the line. */
export function kindOf(title) {
  if (/pulih|restored|kembali (normal|beroperasi)/i.test(title)) return 'restored';
  if (/kekerapan|frequency/i.test(title)) return 'frequency';
  return /kelewatan|gangguan|delay|disruption|tergendala/i.test(title) ? 'delay' : 'info';
}
export function parseAlerts(html) {
  const out = [];
  for (const [a] of String(html).matchAll(/<article\b[\s\S]*?<\/article>/g)) {
    const head = a.slice(0, a.indexOf('>')), h = a.match(/<h\d[^>]*>\s*<a[^>]+href="(https:\/\/myrapid\.com\.my\/[\w%/-]+)"[^>]*>([\s\S]*?)<\/a>/), d = a.match(/([A-Z][a-z]+) (\d{1,2}), (\d{4})/);
    if (!h || !d || MONTHS.indexOf(d[1].toLowerCase()) < 0 || /\btag-bus\b/.test(head)) continue;
    const title = plain(h[2]).slice(0, 160), tags = (head.match(/\btag-[\w-]+/g) ?? []).join(' ');
    let lines = LINES.filter(([, re]) => re.test(title)).map(([id]) => id);
    if (!lines.length) lines = LINES.filter(([, re]) => re.test(tags)).map(([id]) => id);
    out.push({ id: +(head.match(/\bpost-(\d+)/)?.[1] ?? 0), url: h[1], title, kind: kindOf(title), lines, date: `${d[3]}-${String(MONTHS.indexOf(d[1].toLowerCase()) + 1).padStart(2, '0')}-${d[2].padStart(2, '0')}`, ms: plain(a.match(/excerpt[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '').slice(0, 400), en: '' });
  }
  return out;
}
/** Notices are in Malay, often followed by ** and the same in English. */
export function parseBody(html) {
  const tidy = (s) => (s ?? '').split('\n').map((x) => x.trim()).filter((x) => x && !/^(terima kasih.*|thank you.*|\**)$/i.test(x) && !/https?:|REG\. ?NO|⏩/i.test(x)).join(' ').slice(0, 420).trim();
  const [ms, ...en] = plain(String(html)).split(/\n?\s*\*{2,}\s*\n?/), english = en.join('\n').split('\n').filter(Boolean);
  if (english.length > 1 && english[0].length < 90 && !/\.$/.test(english[0])) english.shift(); // its title
  return { ms: tidy(ms), en: tidy(english.join('\n')) };
}
/** What matters for one line now. `days`: the dates that still count. A delay stands until a newer "restored" notice. */
export function noticeFor(list, line, days) {
  const mine = list.filter((a) => a.lines.includes(line) && days.includes(a.date) && a.kind !== 'frequency').sort((a, b) => b.id - a.id);
  const main = mine.find((a) => a.kind !== 'info');
  return main?.kind === 'delay' ? main : mine.find((a) => a.kind === 'info' && a.id > (main?.id ?? 0)) ?? null;
}
/** The best notice to read in a language: several often describe one delay, and only some are in English. */
export function wordsFor(list, line, days, english) {
  const main = noticeFor(list, line, days);
  if (!main || !english || main.en || main.kind !== 'delay') return main;
  const same = list.filter((a) => a.lines.includes(line) && days.includes(a.date)).sort((a, b) => b.id - a.id), end = same.findIndex((a) => a.kind === 'restored');
  return same.slice(0, end < 0 ? undefined : end).find((a) => a.kind === 'delay' && a.en) ?? main;
}
/** The first sentences that fit; the link has the rest. */
export function brief(s, max = 230) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max), stop = cut.lastIndexOf('. ');
  return stop > 60 ? cut.slice(0, stop + 1) : cut.slice(0, cut.lastIndexOf(' ')) + '…';
}
const store = { read: () => { try { const v = JSON.parse(localStorage.getItem(STORE)); return Array.isArray(v) ? v.filter((a) => a && typeof a.id === 'number' && Array.isArray(a.lines) && String(a.url).startsWith(SITE)) : []; } catch { return []; } }, write: (v) => { try { localStorage.setItem(STORE, JSON.stringify(v)); } catch { /* kept for this visit only */ } } };
async function reader(path, selector) {
  const r = await fetch(READER + path, { headers: { 'X-Return-Format': 'html', 'X-Target-Selector': selector, 'X-Cache-Tolerance': '60' }, signal: AbortSignal.timeout(20000), credentials: 'omit' });
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  return r.text();
}
let known = null, last = null, pausedUntil = 0;
/** The latest rail notices. `days` as above; older ones are dropped. */
export async function fetchAlerts(days) {
  if (last && Date.now() - last.at < 45e3) return last;
  if (Date.now() < pausedUntil) throw new Error('Paused');
  const start = !known;
  known ??= store.read();
  try {
    // A page holds only the newest few, so look one page further back the first time and remember the rest.
    const pages = await Promise.all([reader(`${SITE}tag/rail/`, 'article'), start ? reader(`${SITE}tag/rail/page/2/`, 'article').catch(() => '') : '']);
    const fresh = parseAlerts(pages[0]);
    if (!fresh.length) throw new Error('No notices found');
    const all = new Map(known.map((a) => [a.id, a]));
    for (const a of [...fresh, ...parseAlerts(pages[1])]) if (!all.has(a.id)) all.set(a.id, a);
    known = [...all.values()].filter((a) => days.includes(a.date)).sort((a, b) => b.id - a.id);
    // The list cuts each notice short: get the full text of the ones on show, a few at a time.
    const wanted = LINES.flatMap(([id]) => { const main = noticeFor(known, id, days); return main?.kind === 'delay' && main.full && !wordsFor(known, id, days, true).en ? [main, ...known.filter((a) => a.kind === 'delay' && a.lines.includes(id) && !a.full).slice(0, 1)] : [main]; });
    const show = [...new Set(wanted.filter((a) => a && !a.full))].slice(0, 3);
    await Promise.all(show.map(async (a) => { try { const b = parseBody(await reader(a.url, '.elementor-widget-theme-post-content')); if (b.ms) Object.assign(a, b, { full: true }); } catch { /* the short version will do */ } }));
    store.write(known);
    return (last = { list: known, at: Date.now() });
  } catch (e) { if (e.status === 429) pausedUntil = Date.now() + 5 * 60e3; throw e; }
}
