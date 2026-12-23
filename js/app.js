import { Planner, metres, walkTime, key } from './planner.js';
import { Fares, rm } from './fares.js';
import { fetchStatus, fetchTrains, locate } from './live.js';
import { myNow, addDays, clock, span, dayLabel } from './time.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const VALLEY = ['KJL', 'AGL', 'SPL', 'SAL', 'KGL', 'PYL', 'MRL', 'BRT', 'KTA', 'KTC', 'EKS', 'TRN'];
const WALK_LIMIT = 2000; // metres in a straight line

let net, planner, fares, trips = {}, live = null, liveError = false, trains = null, trainsError = false;
const ends = { from: null, to: null };
let result = null, open = 0, fitted = '', included = new Set(), skipped = new Set(), map, layers = {};

const ink = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#1b1f24' : '#fff'; };
const paint = (l) => `background:${net.lines[l].color};color:${ink(net.lines[l].color)}`;
const short = (l) => net.lines[l].name.replace(/^KTM | Line$/g, '');
const stopName = (id) => net.stops[id].n;
const pattern = (r) => net.patterns[r.pattern];

// ---------- Live state ----------
function lineState(id) {
  const now = myNow(), h = planner.hours(id, now.date, now.sec), feed = live?.lines[id];
  const seen = trains?.filter((t) => trips[t.trip]?.p.line === id).length ?? 0;
  const base = { ...h, seen, remark: feed?.remark ?? '' };
  if (feed && (feed.state === 'warn' || feed.state === 'down')) return { ...base, state: feed.state, text: feed.text };
  if (!h.running && !seen) return { ...base, state: 'closed', text: 'Not in service hours' };
  if (feed) return { ...base, state: feed.state, text: feed.state === 'ok' ? 'Running normally' : feed.text || 'No report' };
  if (seen) return { ...base, state: 'ok', text: 'Trains moving' };
  return { ...base, state: 'unknown', text: VALLEY.includes(id) && id !== 'BRT' && liveError ? 'Live status unavailable' : 'No live report' };
}
const ICON = {
  ok: '<path d="M4 9.5l3.5 3.5L14 5.5" fill="none" stroke="currentColor" stroke-width="2.6"/>',
  warn: '<path d="M9 2l8 14H1z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 7v4M9 12.5v1.8" stroke="currentColor" stroke-width="2"/>',
  down: '<path d="M4 4l10 10M14 4L4 14" stroke="currentColor" stroke-width="2.6"/>',
  closed: '<path d="M14.5 11A6.5 6.5 0 0 1 7 3.5 6.5 6.5 0 1 0 14.5 11z" fill="currentColor"/>',
  unknown: '<path d="M4 9h10" stroke="currentColor" stroke-width="2.6"/>',
};
function statusRow(id) {
  const l = net.lines[id], s = lineState(id), info = [];
  if (s.running && s.headway) info.push(`Train about every ${Math.round(s.headway / 60)} min`.replace('Train', l.mode === 'BRT' ? 'Bus' : 'Train'));
  if (trains && l.op === 'KTM') info.push(s.seen ? `${s.seen} train${s.seen > 1 ? 's' : ''} on live GPS` : 'no GPS reports right now');
  if (s.first < Infinity) info.push(`${clock(s.first)} to ${clock(s.last)}`);
  if (id === 'BRT') info.push('no live feed exists for this line');
  return `<li style="--c:${l.color}"><i></i><b>${esc(l.name)}</b><span class="state s-${s.state}"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">${ICON[s.state]}</svg>${esc(s.text)}</span>${s.remark ? `<p class="remark">${esc(s.remark)}</p>` : ''}<p class="info">${esc(info.join(' · '))}</p></li>`;
}
function renderStatus() {
  const bad = VALLEY.map((id) => [id, lineState(id)]).filter(([, s]) => s.state === 'warn' || s.state === 'down');
  const order = { down: 0, warn: 1 };
  const rows = [...VALLEY].sort((a, b) => (order[lineState(a).state] ?? 2) - (order[lineState(b).state] ?? 2));
  const rest = Object.keys(net.lines).filter((l) => !VALLEY.includes(l));
  const stamp = liveError ? (live ? `Can't reach the live feed. Last report: ${clock(myNow(live.at).sec)}.` : "Can't reach the live feed. Showing timetable hours only.")
    : live ? `Updated ${clock(myNow(live.at).sec)}. Refreshes every minute.` : 'Loading live status…';
  const wasOpen = $('#status details')?.open;
  $('#status').innerHTML = `<h2>Klang Valley</h2><p class="stamp">${stamp}</p><ul class="board">${rows.map(statusRow).join('')}</ul>
    <details${wasOpen ? ' open' : ''}><summary>KTM in the rest of Malaysia</summary>${trainsError ? '<p class="stamp">KTM train positions are unavailable right now.</p>' : ''}<ul class="board">${rest.map(statusRow).join('')}</ul></details>
    <p class="fine">Line status comes from <a href="https://mtrec.name.my">MTREC</a>, a community service, so it can lag behind official news on <a href="https://myrapid.com.my">MyRapid</a>. KTM train positions come from <a href="https://developer.data.gov.my">data.gov.my</a>. MRT and LRT times are averages based on how often trains run, with Putrajaya and Sri Petaling Line times adjusted to published journey times. Fares are from Rapid KL, KTM and ERL tables. KTM${net.ktmUntil ? ` (timetable to ${esc(net.ktmUntil.replace(/(\d{4})(\d\d)(\d\d)/, '$3/$2/$1'))})` : ''} and KLIA trains use their timetables. Place search and map by <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>.</p>`;
  const worst = bad.some(([, s]) => s.state === 'down') ? 'down' : bad.length ? 'warn' : live && !liveError ? 'ok' : '';
  const say = bad.length === 1 ? `${short(bad[0][0])}: ${bad[0][1].text.toLowerCase()}` : bad.length ? `${bad.length} lines have issues` : live && !liveError ? 'No issues reported' : liveError ? 'Live status unavailable' : 'Checking lines…';
  $('#summary').innerHTML = `<i class="dot ${worst}"></i><span>${esc(say)}</span>`;
}

// ---------- Choosing places ----------
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, ' ').trim();
function matches(q) {
  const n = norm(q);
  if (!n) return [];
  return net.stations.map((s) => {
    const name = norm(s.name), alias = s.alias ?? '', code = s.ids.some((i) => i.toLowerCase() === n.replace(' ', ''));
    const score = code || name === n ? 0 : name.startsWith(n) ? 1 : name.includes(' ' + n) ? 2 : ` ${alias}`.includes(' ' + n) ? 3 : name.replaceAll(' ', '').includes(n.replaceAll(' ', '')) ? 4 : 9;
    return { s, score: score - Math.min(s.ids.length, 5) / 10 - (s.ids.some((i) => net.stops[i].l.some((l) => VALLEY.includes(l))) ? 0.3 : 0) };
  }).filter((x) => x.score < 8).sort((a, b) => a.score - b.score || a.s.name.localeCompare(b.s.name)).slice(0, 7).map((x) => x.s);
}
const linesOf = (s) => [...new Set(s.ids.flatMap((i) => net.stops[i].l))];
const stationPlace = (s) => ({ name: s.name, c: s.c, stops: s.ids.map((id) => ({ id, t: 0 })), key: 's:' + s.ids[0] });
function streetPlace(name, c) {
  const near = Object.entries(net.stops).map(([id, s]) => ({ id, d: metres(c, s.c), t: walkTime(c, s.c) })).sort((a, b) => a.d - b.d);
  const walkable = near.filter((x) => x.d <= WALK_LIMIT).slice(0, 10);
  const p = { name, c, street: true, key: `p:${c.map((x) => x.toFixed(5))}:${name}` };
  if (walkable.length) return { ...p, stops: walkable };
  const best = net.stations.find((s) => s.ids.includes(near[0].id));
  return { ...p, far: { name: best.name, km: near[0].d / 1000 }, stops: best.ids.map((id) => ({ id, t: 0 })) };
}
function setEnd(which, place) {
  ends[which] = place;
  const input = $('#' + which), other = which === 'from' ? 'to' : 'from';
  input.value = place?.name ?? '';
  if (document.activeElement === input) { input.blur(); if (place && !ends[other]) $('#' + other).focus(); } // put the phone keyboard away
  open = 0; included.clear(); skipped.clear();
  plan();
}
function combo(which) {
  const input = $('#' + which), list = $(`#${which}-list`);
  let items = [], at = -1, req = 0, placing = false;
  const close = () => { placing = false; list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); at = -1; };
  const show = (html) => { list.innerHTML = html; list.hidden = !html; input.setAttribute('aria-expanded', String(!!html)); mark(items.length ? 0 : -1); };
  const mark = (i) => {
    at = i;
    [...list.querySelectorAll('[role=option]')].forEach((o, k) => { o.setAttribute('aria-selected', String(k === i)); if (k === i) { input.setAttribute('aria-activedescendant', o.id); o.scrollIntoView({ block: 'nearest' }); } });
  };
  const option = (i, name, sub, extra = '') => `<li role="option" id="${which}-o${i}" data-i="${i}"><span>${esc(name)}<small>${esc(sub)}</small></span>${extra}</li>`;
  const suggest = () => {
    const q = input.value.trim();
    req++; placing = false;
    if (!q) { items = []; return close(); }
    items = matches(q).map((s) => ({ pick: () => setEnd(which, stationPlace(s)), s }));
    if (q.length > 2) items.push({ search: q });
    show(items.map((it, i) => it.s ? option(i, it.s.name, [...new Set(linesOf(it.s).map((l) => net.lines[l].mode))].join(', '), `<span class="chips">${linesOf(it.s).map((l) => `<i class="chip mini" style="background:${net.lines[l].color}"></i>`).join('')}</span>`)
      : option(i, `Search places for “${q}”`, 'Malls, offices, streets, landmarks')).join('') || '<li role="option" aria-disabled="true">Keep typing…</li>');
    if (items.at(-1)?.search && items.length > 1) list.lastElementChild.classList.add('more');
    fit();
  };
  // Keep the whole list between the box and the phone keyboard.
  const fit = () => {
    if (list.hidden) return;
    const v = window.visualViewport, bottom = v ? v.offsetTop + v.height : innerHeight;
    const dock = document.querySelector('.dock').offsetHeight;
    list.style.maxHeight = `${Math.max(150, Math.min(360, bottom - dock - list.getBoundingClientRect().top - 8))}px`;
  };
  window.visualViewport?.addEventListener('resize', () => {
    if (document.activeElement !== input) return;
    if (innerWidth <= 860) input.parentElement.scrollIntoView({ block: 'start' });
    fit();
  });
  const find = async (q) => {
    const mine = ++req;
    items = [];
    placing = true; // results stay open even if the keyboard is dismissed
    show('<li role="option" aria-disabled="true">Searching…</li>');
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q, format: 'jsonv2', countrycodes: 'my', limit: 6, viewbox: '101.2,3.5,102,2.6' }), { signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error(r.status);
      const found = await r.json();
      if (mine !== req) return;
      items = found.map((f) => { const name = f.name || f.display_name.split(',')[0]; return { name, sub: f.display_name, pick: () => setEnd(which, streetPlace(name, [+f.lat, +f.lon])) }; });
      show(items.map((it, i) => option(i, it.name, it.sub)).join('') || `<li role="option" aria-disabled="true">No place found for “${esc(q)}”. Try a nearby station or landmark.</li>`);
    } catch { if (mine === req) show('<li role="option" aria-disabled="true">Place search is not responding. Try a station name instead.</li>'); }
  };
  const choose = (i) => { const it = items[i]; if (!it) return; if (it.search) return find(it.search); req++; close(); it.pick(); };
  // Leaving the box never strands half-typed text: use the obvious match, or go back to the last choice.
  const settle = () => {
    req++; close();
    const q = input.value.trim(), now = ends[which];
    if (!q) { if (now) setEnd(which, null); return; }
    if (now?.name === q) return;
    const m = matches(q);
    if (m.length && (m.length === 1 || norm(m[0].name) === norm(q))) setEnd(which, stationPlace(m[0]));
    else if (now) input.value = now.name;
    else say(`Pick “${q}” from the list, or tap “Search places”.`);
  };
  input.addEventListener('input', suggest);
  input.addEventListener('focus', () => input.select());
  input.addEventListener('blur', () => { if (!placing) settle(); });
  document.addEventListener('pointerdown', (e) => { if (placing && !input.parentElement.contains(e.target)) settle(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden) choose(at); }
    else if (e.key === 'Escape') { input.value = ends[which]?.name ?? ''; close(); }
    else if (/^Arrow(Up|Down)$/.test(e.key) && items.length) { e.preventDefault(); mark((at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length); }
  });
  for (const t of ['pointerdown', 'mousedown']) list.addEventListener(t, (e) => e.preventDefault());
  list.addEventListener('click', (e) => { const o = e.target.closest('[data-i]'); if (o) choose(+o.dataset.i); });
}

// ---------- Planning ----------
const mode = () => $('input[name=mode]:checked').value;
function say(text) { $('#msg').textContent = text ?? ''; $('#msg').hidden = !text; }
// The last complete date and time chosen. A half-typed or cleared box never changes the trip.
const chosen = { date: '', time: '', own: false };
const hhmm = (sec) => `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}`;
const toSec = (t) => { const [h, m] = t.split(':').map(Number); return h * 3600 + m * 60; };
const daysTo = (date, now) => Math.round((Date.parse(date) - Date.parse(now.date)) / 864e5);
const passed = (now) => toSec(chosen.time) - now.sec + daysTo(chosen.date, now) * 86400 < -60;
function showChosen() {
  const day = dayLabel(chosen.date, myNow().date);
  $('#date').value = chosen.date; $('#time').value = chosen.time;
  $('#date-text').textContent = day[0].toUpperCase() + day.slice(1);
  $('#time-text').textContent = clock(toSec(chosen.time));
}
/** Start from a time that is still ahead: the next 5 minutes to leave, or an hour from now to arrive. */
function suggestTime() {
  const now = myNow();
  if (chosen.own && !passed(now)) return;
  const sec = Math.ceil((now.sec + (mode() === 'arrive' ? 3600 : 0)) / 300) * 300;
  chosen.date = addDays(now.date, sec >= 86400 ? 1 : 0); chosen.time = hhmm(sec % 86400); chosen.own = false;
}
function whenChanged(e) {
  if (e.target.name === 'mode') { if (mode() !== 'now') suggestTime(); }
  else {
    if (!e.target.value || (e.target.id === 'date' && e.target.value < '2020')) return; // still typing, or cleared
    chosen[e.target.id] = e.target.value; chosen.own = true;
    const now = myNow();
    // At night, "8:00 AM" means tomorrow morning.
    if (e.target.id === 'time' && chosen.date === now.date && passed(now)) chosen.date = addDays(now.date, 1);
  }
  $('#pick').hidden = mode() === 'now';
  if (mode() !== 'now') showChosen();
  open = 0; plan();
}
function plan(keep) {
  const { from, to } = ends;
  result = null; say();
  saveUrl();
  if (!from || !to) { if (!from && !to) say('Choose where you are and where you’re going. You’ll see the time you arrive.'); return render(); }
  const now = myNow(), want = mode(), late = want !== 'now' && passed(now);
  const m = late ? 'now' : want;
  const date = m === 'now' ? now.date : chosen.date, sec = m === 'now' ? now.sec : toSec(chosen.time);
  // Route around lines reported as stopped, but only for trips happening about now.
  const soon = date === now.date && Math.abs(sec - now.sec) < 7200;
  const down = soon ? Object.keys(net.lines).filter((l) => live?.lines[l]?.state === 'down' && !included.has(l)) : [];
  const avoid = new Set([...down, ...skipped]);
  let r = planner[m === 'arrive' ? 'arrive' : 'depart'](from.stops, to.stops, date, sec, avoid), tooLate = false;
  if (m === 'arrive' && r.journeys.length) { // leave out trips you would already have had to start
    const left = r.journeys.filter((j) => j.start >= now.sec - daysTo(date, now) * 86400 - 60);
    if (left.length) r.journeys = left;
    else { tooLate = true; r = planner.depart(from.stops, to.stops, now.date, now.sec, avoid); }
  }
  const direct = from.street || to.street ? walkTime(from.c, to.c) : planner.neighbours(from.stops, to.stops);
  result = { ...r, down, now, mode: m, asked: sec, direct };
  if (late && r.journeys.length) say('That time has already passed. This is the soonest trip from now.');
  if (tooLate && r.journeys.length) say(`You can’t get there by ${clock(sec)} any more. This is the soonest you can arrive.`);
  if (r.same) say(from.street || to.street ? `Both are next to the same station. Walking takes about ${span(walkTime(from.c, to.c))}.` : 'You’re already there: both are the same station.');
  else if (!r.journeys.length) say(avoid.size ? 'No route without the lines being avoided.' : m === 'arrive' ? 'No train gets you there by then. Try a later time.' : 'No trains found for this trip on that day.');
  for (const j of r.journeys) j.fare = fares.price(j);
  open = Math.max(0, r.journeys.findIndex((j) => key(j) === keep));
  render();
}
function trainNote(r) {
  if (!r.trip || !trains) return '';
  const v = trains.find((t) => t.trip === r.trip), t = trips[r.trip];
  if (!v || !t) return '';
  const p = t.p, pos = locate(v, p.stops.map((s) => net.stops[s].c), t.t, serviceSec(v.at, t.t));
  if (!pos || pos.near > r.i) return '';
  const late = pos.near > 0 && pos.late >= 4 ? `, about ${pos.late} min late` : pos.late !== null && pos.near > 0 && pos.late < 4 ? ', on time' : '';
  return `<p class="${late.includes('late') ? 'late' : 'live'}">Live: train is near ${esc(stopName(p.stops[pos.near]))}${late}</p>`;
}
const serviceSec = (ms, t) => { const s = myNow(ms).sec; return t.dep[0] - s > 43200 ? s + 86400 : s; };
function steps(j) {
  const li = (cls, color, name, time, body) => `<li class="${cls}"${color ? ` style="--c:${color}"` : ''}><div class="row"><b>${esc(name)}</b><time>${time}</time></div>${body}</li>`;
  const { from, to } = ends;
  let html = '', t = j.start;
  if (from.street && !from.far) html += li('foot', '', from.name, clock(t), `<p>Walk about ${span(j.access)} to ${esc(stopName(first(j)))}</p>`);
  t += j.access;
  const today = j.date === result.now.date;
  j.legs.forEach((l) => {
    if (l.type === 'walk') { html += li('foot', '', stopName(l.from), clock(t), `<p>${stopName(l.from) === stopName(l.to) ? `Change platforms, about ${span(l.t)}` : `Walk about ${span(l.t)} to ${esc(stopName(l.to))} station`}</p>`); t += l.t; return; }
    const p = pattern(l), line = net.lines[l.line], mid = p.stops.slice(l.i + 1, l.j), vehicle = line.mode === 'BRT' ? 'bus' : 'train';
    const wait = l.dep - l.ready;
    const when = l.headway ? `${l.last ? `Last ${vehicle}s of the night. ` : ''}Every ${Math.round(l.headway / 60)} min, so allow about ${span(wait)} wait` : `Timetabled ${clock(l.dep)}${wait >= 60 ? `, ${span(wait)} wait` : ''}`;
    const tag = line.book ? '<p class="late">Buy a ticket ahead: seats can sell out</p>' : line.premium ? '<p>Airport fare applies</p>' : '';
    html += li('', line.color, stopName(p.stops[l.i]), clock(l.dep),
      `<p><span class="chip" style="${paint(l.line)}">${esc(line.name)}</span> towards ${esc(stopName(p.stops.at(-1)))}</p><p>${when}</p>${tag}${today ? trainNote(l) : ''}
       ${mid.length ? `<details><summary>${mid.length + 1} stops, ${span(l.arr - l.dep)}</summary><ol>${mid.map((s) => `<li>${esc(stopName(s))}</li>`).join('')}</ol></details>` : `<p>1 stop, ${span(l.arr - l.dep)}</p>`}`);
    t = l.arr;
  });
  if (to.street && !to.far) html += li('foot', '', stopName(lastStop(j)), clock(t), `<p>Walk about ${span(j.egress)}</p>`);
  return html + li('', '', to.street && !to.far ? to.name : stopName(lastStop(j)), clock(j.end), '');
}
const first = (j) => { const l = j.legs[0]; return l.type === 'walk' ? l.from : pattern(l).stops[l.i]; };
const lastStop = (j) => { const l = j.legs.at(-1); return l.type === 'walk' ? l.to : pattern(l).stops[l.j]; };
function bar(j) {
  const parts = [];
  let t = j.start;
  for (const r of j.rides) { if (r.dep > t) parts.push(['', r.dep - t]); parts.push([r.line, r.arr - r.dep]); t = r.arr; }
  if (j.end > t) parts.push(['', j.end - t]);
  const total = j.end - j.start;
  return `<div class="bar" aria-hidden="true">${parts.map(([l, d]) => l ? `<span style="flex:${d};${paint(l)}">${d / total > 0.2 ? esc(short(l)) : ''}</span>` : `<span class="idle" style="flex:${d}"></span>`).join('')}</div>`;
}
function render() {
  const js = result?.journeys ?? [], box = $('#results');
  let html = result?.down?.length ? downNote() : '';
  if (skipped.size) html += `<div class="note"><p>Avoiding ${esc([...skipped].map(short).join(', '))}.</p><button class="link" type="button" data-reset>Use all lines again</button></div>`;
  if (!js.length) { box.innerHTML = html; drawRoute(); return; }
  if (result.nextDay) html += `<p class="msg">No more trains for this trip ${result.mode === 'now' ? 'tonight' : 'that day'}. Here’s the first one ${dayLabel(result.date, result.now.date)}.</p>`;
  for (const [k, w] of [['from', 'starting point'], ['to', 'destination']]) if (ends[k].far) html += `<p class="msg">The nearest station to your ${w} is ${esc(ends[k].far.name)}, ${ends[k].far.km.toFixed(1)} km away. Getting ${k === 'from' ? 'there' : 'from there'} isn’t included in the time.</p>`;
  if (result.direct && result.direct < (js[0].end - js[0].start) * 1.15) html += `<p class="msg">Walking the whole way takes about ${span(result.direct)}.</p>`;
  const quick = Math.min(...js.map((j) => j.end - j.start)), few = Math.min(...js.map((j) => j.changes));
  const cost = (j) => j.fare.partial ? Infinity : j.fare.total, cheap = Math.min(...js.map(cost));
  js.forEach((j, i) => {
    const total = j.end - j.start, isOpen = i === open, day = j.date !== result.now.date || result.nextDay ? ` ${dayLabel(result.date ?? j.date, result.now.date)}` : '';
    const tags = [i === 0 && 'Best choice', i && total === quick && 'Fastest', i && j.changes === few && js[0].changes > few && 'Fewest changes', i && cost(j) === cheap && cost(js[0]) > cheap && 'Cheapest'].filter(Boolean);
    const spread = Math.round(j.spread / 60);
    const range = spread >= 1 ? `${clock(j.end - j.spread)} to ${clock(j.end + j.spread)}` : '';
    html += `<article class="trip${isOpen ? ' open' : ''}"><button type="button" data-trip="${i}" aria-expanded="${isOpen}">
      <span class="head"><span><span class="lead">${tags.length && !isOpen ? esc(tags.join(', ')) + ': there by' : 'There' + esc(day) + ' by'}</span><span class="eta">${clock(j.end)}</span></span>
      <span class="dur"><b>${span(total)}</b>${isOpen ? `${j.changes ? `${j.changes} change${j.changes > 1 ? 's' : ''}` : 'Direct'}` : ` · ${j.changes ? `${j.changes} change${j.changes > 1 ? 's' : ''}` : 'direct'}`}<span class="cost">${fareText(j.fare)}</span></span></span>
      ${isOpen ? `<span class="lead">Leave ${clock(j.start)} · ${range ? `usually ${range}` : 'fixed timetable'}</span>` : ''}${bar(j)}</button>
      ${isOpen ? `<div class="body">${trouble(j)}${noRush(j)}<ol class="steps">${steps(j)}</ol>${fareTable(j)}</div>` : ''}</article>`;
  });
  const keep = document.activeElement?.dataset?.trip;
  box.innerHTML = html;
  if (keep !== undefined) box.querySelector(`[data-trip="${keep}"]`)?.focus();
  drawRoute();
}
function downNote() { return `<div class="note down"><p><b>${esc(result.down.map(short).join(', '))}</b> reported as not running, so this route avoids ${result.down.length > 1 ? 'them' : 'it'}.</p><button class="link" type="button" data-include>Plan with ${result.down.length > 1 ? 'them' : 'it'} anyway</button></div>`; }
function fareText(f) {
  const known = f.parts.some((p) => p.rm !== null);
  if (!known) return 'Check fare';
  return `${f.approx ? 'about ' : ''}${rm(f.total)}${f.partial ? ' + ticket' : ''}`;
}
function fareTable(j) {
  const f = j.fare, notes = [], cash = f.parts.reduce((a, p) => a + (p.op === 'rapid' ? p.cash : 0), 0), card = f.parts.reduce((a, p) => a + (p.op === 'rapid' ? p.rm : 0), 0);
  if (cash > card + 0.01) notes.push(`Rapid KL costs ${rm(cash)} if you buy tokens with cash.`);
  if (f.parts.some((p) => p.op === 'erl')) notes.push('KLIA tickets are 10% off when you buy online.');
  if (f.approx) notes.push('This station opened after KTM’s fare table was printed, so that fare is an estimate.');
  if (f.parts.some((p) => p.rm === null)) notes.push('Some KTM tickets have no fixed public fare table. See <a href="https://www.ktmb.com.my">ktmb.com.my</a> for the price.');
  return `<section class="fare"><h3>Cost</h3><dl>${f.parts.map((p) => `<div><dt>${esc(p.label)}<small>${esc(stopName(p.from))} to ${esc(stopName(p.to))}</small></dt><dd>${p.rm === null ? 'Check KTM' : (p.approx ? 'about ' : '') + rm(p.rm)}</dd></div>`).join('')}${f.parts.length > 1 ? `<div class="sum"><dt>Total</dt><dd>${fareText(f)}</dd></div>` : ''}</dl><p>One adult, one way, paying by Touch ’n Go or card. ${notes.join(' ')}</p></section>`;
}
function noRush(j) {
  const r = j.rides[0], spare = r.dep - r.ready;
  if (r.headway || spare < 600 || j.legs[0] !== r) return '';
  return `<p class="msg calm">No rush: the next train is at ${clock(r.dep)}. Leave by ${clock(j.start + spare - 120)} and you’ll arrive at the same time.</p>`;
}
function trouble(j) {
  if (j.date !== result.now.date) return '';
  return [...new Set(j.rides.map((r) => r.line))].map((l) => {
    const s = live?.lines[l];
    if (!s || !['warn', 'down'].includes(s.state)) return '';
    return `<div class="note ${s.state}" style="margin:0 0 16px"><p><b>${esc(short(l))}: ${esc(s.text)}.</b> ${esc(s.remark || 'Allow extra time.')}</p><button class="link" type="button" data-skip="${l}">Avoid this line</button></div>`;
  }).join('');
}

// ---------- Map ----------
function initMap() {
  if (map || !window.L) return;
  map = L.map('map', { preferCanvas: true }).setView([3.11, 101.65], 11);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
  layers.lines = L.layerGroup().addTo(map); layers.route = L.layerGroup().addTo(map); layers.trains = L.layerGroup().addTo(map);
  for (const [id, l] of Object.entries(net.lines)) if (id !== 'EKS') for (const path of l.path) L.polyline(path, { color: l.color, weight: l.book ? 2 : 4, opacity: 0.75, interactive: false }).addTo(layers.lines);
  for (const s of net.stations) {
    const m = L.circleMarker(s.c, { big: s.ids.length > 1, radius: 4, color: '#1b1f24', weight: 2, fillColor: '#fff', fillOpacity: 1 }).addTo(layers.lines);
    m.bindTooltip(esc(s.name), { className: 'tip' });
    m.bindPopup(() => {
      const d = document.createElement('div');
      d.innerHTML = `<b>${esc(s.name)}</b><br>${linesOf(s).map((l) => esc(net.lines[l].name)).join('<br>')}<br><button class="link" type="button">Go from here</button> &nbsp; <button class="link" type="button">Go to here</button>`;
      d.querySelectorAll('button').forEach((b, i) => b.addEventListener('click', () => { map.closePopup(); setEnd(i ? 'to' : 'from', stationPlace(s)); if (matchMedia('(max-width:860px)').matches && ends.from && ends.to) view('plan'); }));
      return d;
    });
  }
  const size = () => { const z = map.getZoom(); layers.lines.eachLayer((x) => { if (x instanceof L.CircleMarker) x.setRadius(Math.max(2, z - 8 + (x.options.big ? 2 : 0))).setStyle({ weight: z < 12 ? 1.5 : 2 }); }); };
  map.on('zoomend', size); size();
  drawRoute(); drawTrains();
}
function drawRoute() {
  if (!map) return;
  layers.route.clearLayers();
  const j = result?.journeys?.[open];
  layers.lines.eachLayer((x) => x.setStyle?.(x instanceof L.CircleMarker ? { opacity: j ? 0.4 : 1, fillOpacity: j ? 0.4 : 1 } : { opacity: j ? 0.2 : 0.75 }));
  if (!j) { layers.fit = null; fitted = ''; return; }
  const all = [];
  const seg = (pts, o) => { L.polyline(pts, o).addTo(layers.route); all.push(...pts); };
  const foot = { color: '#55606b', weight: 5, dashArray: '2 9' };
  if (ends.from.street && !ends.from.far) seg([ends.from.c, net.stops[first(j)].c], foot);
  const ends2 = [first(j), lastStop(j)];
  for (const l of j.legs) {
    if (l.type === 'walk') { seg([net.stops[l.from].c, net.stops[l.to].c], foot); continue; }
    const ids = pattern(l).stops.slice(l.i, l.j + 1), pts = trace(l.line, ids);
    seg(pts, { color: '#fff', weight: 11, opacity: 0.9 }); seg(pts, { color: net.lines[l.line].color, weight: 7 });
    for (const id of [ids[0], ids.at(-1)]) L.circleMarker(net.stops[id].c, { radius: 7, color: '#1b1f24', weight: 3, fillColor: '#fff', fillOpacity: 1 }).bindTooltip(esc(stopName(id)), { permanent: ends2.includes(id), direction: id === ends2[1] ? 'left' : 'right', className: 'tip' }).addTo(layers.route);
  }
  if (ends.to.street && !ends.to.far) seg([net.stops[lastStop(j)].c, ends.to.c], foot);
  layers.fit = L.latLngBounds(all);
  fitRoute();
}
/** Zoom to the trip once, then leave the map where the person puts it. */
function fitRoute() {
  const j = result?.journeys?.[open], id = j && ends.from.key + ends.to.key + key(j);
  if (!j || !layers.fit || id === fitted || document.body.dataset.view !== 'map') return;
  fitted = id;
  map.fitBounds(layers.fit, { padding: [40, 40], maxZoom: 15, animate: false });
}
/** Follow the drawn track between two stations where the feed has it. */
function trace(line, ids) {
  const pass = (a, b) => { const v = net.via[[a, b].sort().join('|')]; return !v ? [a, b] : v[0] === a ? v : [...v].reverse(); };
  const pts = (net.lines[line].freq ? ids : ids.slice(1).flatMap((x, i) => pass(ids[i], x).slice(i ? 1 : 0))).map((s) => net.stops[s].c);
  if (!net.lines[line].freq) return pts;
  const path = net.lines[line].path[0], near = (c) => path.reduce((b, p, i) => { const d = metres(p, c); return d < b[1] ? [i, d] : b; }, [0, Infinity]);
  const [a, da] = near(pts[0]), [b, db] = near(pts.at(-1));
  if (da > 400 || db > 400 || a === b) return pts;
  return [pts[0], ...(a < b ? path.slice(a, b + 1) : path.slice(b, a + 1).reverse()), pts.at(-1)];
}
function drawTrains() {
  if (!map) return;
  layers.trains.clearLayers();
  for (const v of trains ?? []) {
    const t = trips[v.trip];
    if (!t) continue;
    const to = stopName(t.p.stops.at(-1));
    L.circleMarker(v.c, { radius: 8, color: '#fff', weight: 3, fillColor: net.lines[t.p.line].color, fillOpacity: 1 }).bindTooltip(`${esc(v.label)} to ${esc(to)}<br>${esc(net.lines[t.p.line].name)}, seen ${clock(myNow(v.at).sec)}`, { className: 'tip' }).addTo(layers.trains);
  }
}
function view(v) {
  document.body.dataset.view = v;
  document.querySelectorAll('.tabs [data-go], .dock [data-go]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.go === (v === 'plan' && b.closest('.tabs') ? 'status' : v))));
  if (v === 'map') { initMap(); map?.invalidateSize(); if (map) fitRoute(); }
  if (matchMedia('(max-width:860px)').matches) scrollTo(0, 0);
}

// ---------- Link sharing ----------
function saveUrl() {
  const q = new URLSearchParams();
  for (const k of ['from', 'to']) if (ends[k]?.key.startsWith('s:')) q.set(k, ends[k].key.slice(2)); // street places stay private
  history.replaceState(null, '', q.size ? '?' + q : location.pathname);
}
function loadUrl() {
  const q = new URLSearchParams(location.search);
  for (const k of ['from', 'to']) { const s = net.stations.find((x) => x.ids.includes(q.get(k))); if (s) { ends[k] = stationPlace(s); $('#' + k).value = s.name; } }
}

// ---------- Start ----------
async function refresh() {
  if (document.hidden) return;
  const before = JSON.stringify(live?.lines);
  // Each source updates the page as soon as it answers; neither waits for the other.
  await Promise.all([
    fetchStatus().then((v) => { live = v; liveError = false; }, () => { liveError = true; }).then(() => { renderStatus(); if (JSON.stringify(live?.lines) !== before) replan(); }),
    fetchTrains().then((v) => { trains = v; trainsError = false; }, () => { trains = null; trainsError = true; }).then(() => { renderStatus(); drawTrains(); }),
  ]);
  if (mode() === 'now' || trains) replan();
}
/** Recalculate without disturbing what the person has open. */
function replan() {
  if (!result) return;
  const opened = [...document.querySelectorAll('#results details')].map((d) => d.open);
  plan(result.journeys[open] && key(result.journeys[open]));
  document.querySelectorAll('#results details').forEach((d, i) => { d.open = !!opened[i]; });
}
async function start() {
  const load = async (f) => { const r = await fetch(f); if (!r.ok) throw new Error(r.status); return r.json(); };
  let table;
  try { [net, table] = await Promise.all([load('data/network.json'), load('data/fares.json')]); }
  catch { return say('The timetable didn’t load. Check your connection and reload the page.'); }
  planner = new Planner(net); fares = new Fares(net, table);
  for (const p of net.patterns) for (const t of p.trips ?? []) trips[t.id] = { p, t };
  const now = myNow();
  $('#date').min = now.date;
  // Browsers can bring back an earlier choice when you return to the page; start clean.
  $('input[name=mode][value=now]').checked = true;
  combo('from'); combo('to');
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.go) view(b.dataset.go);
    else if (b.dataset.trip) { open = +b.dataset.trip; render(); $('.trip.open').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
    else if (b.dataset.skip) { skipped.add(b.dataset.skip); open = 0; plan(); }
    else if ('reset' in b.dataset) { skipped.clear(); plan(); }
    else if ('include' in b.dataset) { result.down.forEach((l) => included.add(l)); plan(); }
  });
  $('#form').addEventListener('submit', (e) => e.preventDefault());
  $('#form').addEventListener('change', (e) => { if (e.target.closest('.when, .pick')) whenChanged(e); });
  $('#pick').addEventListener('focusout', () => { if (chosen.date) showChosen(); });
  // A tap anywhere on the box opens the picker, not only its small icon.
  for (const id of ['date', 'time']) $('#' + id).addEventListener('click', (e) => { if (matchMedia('(pointer:coarse)').matches) try { e.target.showPicker(); } catch { /* already open, or not supported */ } });
  $('#swap').addEventListener('click', () => { const { from, to } = ends; [ends.from, ends.to] = [to, from]; $('#from').value = to?.name ?? ''; $('#to').value = from?.name ?? ''; open = 0; plan(); });
  $('#here').addEventListener('click', () => {
    if (!navigator.geolocation) return say('This browser can’t share your location. Type a station instead.');
    say('Finding you…');
    navigator.geolocation.getCurrentPosition((p) => setEnd('from', streetPlace('My location', [p.coords.latitude, p.coords.longitude])),
      () => say('Couldn’t get your location. Allow it in your browser, or type a station.'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
  const typed = ['from', 'to'].filter((k) => $('#' + k).value.trim()); // typed while the timetable was loading
  loadUrl(); view('plan'); renderStatus(); plan();
  for (const k of typed) if (!ends[k] && document.activeElement === $('#' + k)) $('#' + k).dispatchEvent(new Event('input'));
  refresh();
  setInterval(refresh, 60e3);
  document.addEventListener('visibilitychange', refresh);
}
start();
