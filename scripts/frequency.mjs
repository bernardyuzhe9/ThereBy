// Saves Rapid KL's latest announced peak-hour train frequencies to data/frequency.json, so the app has them
// even when it can't check today's notice. Writes nothing unless both peaks are found.
import { writeFileSync } from 'node:fs';
import { parseAlerts, parseFrequency, reader, SITE } from '../js/alerts.js';
const peaks = new Map(), pause = () => new Promise((r) => setTimeout(r, 4000)); // well inside the reader's limit of 20 a minute
for (let page = 1; page <= 12 && peaks.size < 2; page++) {
  if (page > 1) await pause();
  for (const a of parseAlerts(await reader(`${SITE}tag/rail/${page > 1 ? `page/${page}/` : ''}`, 'article'))) {
    if (a.kind !== 'frequency') continue;
    const day = new Date(a.date).getUTCDay(), f = day % 6 ? parseFrequency(a.title, await reader(a.url, '.elementor-widget-theme-post-content')) : null;
    const peak = f && (f.from < 12 * 3600 ? 'morning' : 'evening');
    if (f && !peaks.has(peak)) peaks.set(peak, { ...f, seen: a.date });
  }
}
if (peaks.size < 2) throw new Error(`Found ${peaks.size} of 2 peak-hour notices`);
writeFileSync(new URL('../data/frequency.json', import.meta.url), JSON.stringify([...peaks.values()].sort((a, b) => a.from - b.from), null, 1) + '\n');
console.log([...peaks.values()].map((p) => `${p.seen} ${p.from / 3600}-${p.to / 3600}h ${JSON.stringify(p.lines)}`).join('\n'));
