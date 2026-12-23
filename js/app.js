import { Planner, metres, walkTime, key, stationsRidden } from './planner.js';
import { planTrip, moment, daysApart } from './trip.js';
import { Fares, rm } from './fares.js';
import { fetchStatus, fetchTrains, locate } from './live.js';
import { myNow, addDays, clock, span, dayLabel } from './time.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const VALLEY = ['KJL', 'AGL', 'SPL', 'SAL', 'KGL', 'PYL', 'MRL', 'BRT', 'KTA', 'KTC', 'EKS', 'TRN'];
const WALK_LIMIT = 2000; // metres in a straight line

let net, planner, fares, trips = {}, live = null, liveError = false, trains = null, trainsError = false;
const ends = { from: null, to: null }; // plus one entry per stop
const MAX_STOPS = 4, STAYS = [[0, 'No stay'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hr'], [90, '1 hr 30 min'], [120, '2 hr'], [180, '3 hr'], [240, '4 hr'], [360, '6 hr'], [480, '8 hr']];
let stops = [], stopNo = 0; // stops: { id, stay (minutes), off() }
const order = () => ['from', ...stops.map((x) => x.id), 'to'];
let result = null, picks = [], expanded = new Set(), fresh = false, fitted = '', included = new Set(), skipped = new Set(), map, layers = {};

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
  const input = $('#' + which);
  input.value = place?.name ?? ''; if (choosing === which) choosing = null; showLines();
  if (document.activeElement === input) { input.blur(); const next = order().find((k) => !ends[k]); if (place && next) $('#' + next).focus(); } // put the phone keyboard away
  included.clear(); skipped.clear();
  edited();
}
/** Under a station with several lines: one button showing every colour, which opens the full list. */
let choosing = null; // the place whose colour list is open
function showLines() {
  const at = document.activeElement, back = at?.closest?.('.lines') && { end: at.dataset.end, line: at.dataset.line };
  for (const k of order()) {
    const field = $('#' + k).parentElement, p = ends[k], ids = p && !p.street ? [...new Set(p.stops.flatMap((s) => net.stops[s.id].l))].sort((a, b) => !!net.lines[a].book - !!net.lines[b].book) : [];
    let box = field.querySelector('.lines');
    if (ids.length < 2) { box?.remove(); if (choosing === k) choosing = null; continue; }
    if (!box) { box = document.createElement('div'); box.className = 'lines'; $('#' + k).after(box); }
    const label = k === 'from' ? 'Start on' : k === 'to' ? 'Arrive on' : 'Leave on', shown = choosing === k, dot = (l) => `<i style="background:${net.lines[l].color}"></i>`;
    box.innerHTML = `<button class="which" type="button" data-choose="${k}" aria-expanded="${shown}"><span>${label}</span>${p.line ? `${dot(p.line)}<b>${esc(short(p.line))}</b>` : `<b>any line</b><span class="dots">${ids.map(dot).join('')}</span>`}<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2.5 4.500L6 8l3.500-3.500"/></svg></button>
      ${shown ? `<div class="colours" role="group" aria-label="${label} which line">${['', ...ids].map((l) => { const on = (p.line ?? '') === l; return `<button type="button" data-end="${k}" data-line="${l}" aria-pressed="${on}"${on && l ? ` style="${paint(l)}"` : ''}>${l ? dot(l) + esc(short(l)) : 'Any line'}</button>`; }).join('')}</div>` : ''}`;
  }
  if (back) (choosing && $('.colours [aria-pressed=true]') || $(`[data-choose="${back.end ?? choosing}"]`) || at)?.focus?.({ preventScroll: true });
}
/** Something about the trip changed: forget earlier route choices and plan again. */
function edited() { picks = []; expanded.clear(); fresh = true; plan(); }
function addStop(place = null, stay = 60, quiet = false) {
  if (stops.length >= MAX_STOPS) return;
  const id = `stop${++stopNo}`, off = new AbortController(), el = document.createElement('div');
  el.className = 'field via';
  el.innerHTML = `<label class="cap" for="${id}"></label>
    <input id="${id}" type="text" role="combobox" aria-expanded="false" aria-controls="${id}-list" aria-autocomplete="list" placeholder="Station or place" enterkeyhint="search">
    <button class="drop" type="button" data-drop="${id}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    <label class="stay"><span>Stay for</span><select data-stay="${id}">${STAYS.map(([m, t]) => `<option value="${m}"${m === stay ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    <ul id="${id}-list" role="listbox" aria-label="Suggestions" hidden></ul>`;
  $('#to').parentElement.before(el);
  ends[id] = place; $('#' + id).value = place?.name ?? '';
  stops.push({ id, stay, off: () => { off.abort(); el.remove(); delete ends[id]; } });
  combo(id, off.signal); nameStops();
  if (quiet) return;
  if (place) { showLines(); edited(); } else $('#' + id).focus();
}
function dropStop(id) {
  const i = stops.findIndex((x) => x.id === id), had = ends[id];
  stops.splice(i, 1)[0].off(); nameStops();
  if (had) edited();
  $('#add').focus({ preventScroll: true });
}
function nameStops() {
  stops.forEach(({ id }, i) => { const n = stops.length > 1 ? `Stop ${i + 1}` : 'Stop'; $(`label.cap[for=${id}]`).textContent = n; $(`[data-drop=${id}]`).setAttribute('aria-label', `Remove ${n.toLowerCase()}`); });
  $('#add').hidden = stops.length >= MAX_STOPS;
}
/** Turn the whole trip around, stops and stays included. */
function reverse() {
  const ids = order(), places = ids.map((k) => ends[k]).reverse(), stays = stops.map((x) => x.stay).reverse();
  ids.forEach((k, i) => { ends[k] = places[i]; $('#' + k).value = places[i]?.name ?? ''; });
  stops.forEach((x, i) => { if (ends[x.id]) delete ends[x.id].line; x.stay = stays[i]; $(`[data-stay=${x.id}]`).value = x.stay; });
  showLines(); edited();
}
function combo(which, signal) {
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
    const room = () => bottom - list.getBoundingClientRect().top - 8;
    if (room() < 240 && innerWidth <= 860) input.parentElement.scrollIntoView({ block: 'start' });
    list.style.maxHeight = `${Math.max(150, Math.min(360, room()))}px`;
  };
  window.visualViewport?.addEventListener('resize', () => {
    if (document.activeElement !== input) return;
    if (innerWidth <= 860) input.parentElement.scrollIntoView({ block: 'start' });
    fit();
  }, { signal });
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
    if (signal?.aborted) return;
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
  document.addEventListener('pointerdown', (e) => { if (placing && !input.parentElement.contains(e.target)) settle(); }, { signal });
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
  edited();
}
function plan() {
  result = null; say();
  saveUrl();
  const ids = order().filter((k) => ends[k]), ready = ends.from && ends.to;
  $('#intro').hidden = ids.length > 0;
  if (!ready) return render();
  const places = ids.map((k) => ends[k]), stays = stops.filter((x) => ends[x.id]).map((x) => x.stay * 60);
  const now = myNow(), want = mode(), late = want !== 'now' && passed(now), m = late ? 'now' : want;
  const date = m === 'now' ? now.date : chosen.date, sec = m === 'now' ? now.sec : toSec(chosen.time), down = new Set();
  // Route around lines reported as stopped, but only for the parts happening about now.
  const avoid = (t) => {
    const soon = Math.abs(t.sec - now.sec + daysApart(t.date, now.date) * 86400) < 7200;
    const out = soon ? Object.keys(net.lines).filter((l) => live?.lines[l]?.state === 'down' && !included.has(l)) : [];
    out.forEach((l) => down.add(l));
    return new Set([...out, ...skipped]);
  };
  const r = planTrip(planner, places, stays, { mode: m, date, sec, now, avoid, picks });
  result = { ...r, down: [...down], now, mode: r.tooLate ? 'now' : m, stays };
  for (const p of r.parts) for (const j of p.journeys) j.fare = fares.price(j);
  const f = r.failed, one = r.parts.length === 1 && places.length === 2, only = r.parts[0];
  if (f) say(`${one ? '' : `${f.from.name} to ${f.to.name}: `}${places.some((p) => p.line) ? 'No route found with the line you chose.' : down.size || skipped.size ? 'No route without the lines being avoided.' : result.mode === 'arrive' ? 'No train gets you there in time. Try a later time.' : 'No trains found for this trip on that day.'}`);
  else if (one && only.same) say(only.end > only.start ? `Both are next to the same station. Walking takes about ${span(only.end - only.start)}.` : 'You’re already there: both are the same station.');
  else if (late) say('That time has already passed. This is the soonest trip from now.');
  else if (r.tooLate) say(`You can’t get there by ${clock(sec)} any more. This is the soonest you can arrive.`);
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
function steps(j, { from, to }) {
  const li = (cls, color, name, time, body) => `<li class="${cls}"${color ? ` style="--c:${color}"` : ''}><div class="row"><b>${esc(name)}</b><time>${time}</time></div>${body}</li>`;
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
       ${mid.length ? `<details><summary>Ride ${mid.length + 1} stations, ${span(l.arr - l.dep)}</summary><ol>${mid.map((s) => `<li>${esc(stopName(s))}</li>`).join('')}</ol></details>` : `<p class="ride">Ride 1 station, ${span(l.arr - l.dep)}</p>`}`);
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
  return `<div class="bar" aria-hidden="true">${parts.map(([l, d]) => l ? `<span style="flex:${d};${paint(l)}">${d / total > Math.max(0.2, short(l).length * 0.023) ? esc(short(l)) : ''}</span>` : `<span class="idle" style="flex:${d}"></span>`).join('')}</div>`;
}
/** "tomorrow" and so on, for a time counted from midnight on `date`. */
const dayOf = (date, sec) => { const d = moment(date, sec).date; return d === result.now.date ? '' : dayLabel(d, result.now.date); };
const bigTime = (sec) => clock(sec).replace(/ (.M)$/, ' <small>$1</small>');
const stationsText = (n) => `${n} station${n > 1 ? 's' : ''}`;
const changesText = (n) => n ? `${n} change${n > 1 ? 's' : ''}` : 'Direct';
const facts = (list) => `<span class="facts">${list.map(([k, v]) => `<span><small>${k}</small><b>${v}</b></span>`).join('')}</span>`;

function hero(j, p, i, k) {
  const day = dayOf(p.date, j.end), about = Math.round(j.spread / 60) >= 1 ? `usually ${clock(j.end - j.spread)} to ${clock(j.end + j.spread)}` : 'fixed timetable';
  return `<article class="trip open"><button type="button" data-trip="${i}:${k}" aria-expanded="true">
    <span class="lead">There${day ? ` ${esc(day)}` : ''} by</span><span class="eta">${bigTime(j.end)}</span>
    <span class="lead">Leave ${clock(j.start)} · ${about}</span>${bar(j)}
    ${facts([['Journey', span(j.end - j.start)], ['Stations', stationsRidden(j)], ['Changes', j.changes || 'Direct'], ['Cost', fareText(j.fare)]])}</button>
    <div class="body">${detail(j, p)}</div></article>`;
}
const detail = (j, p) => `${trouble(j)}${noRush(j)}<ol class="steps">${steps(j, p)}</ol>${fareTable(j)}`;
function row(j, p, i, k, tags) {
  const many = result.parts.length > 1, on = many && k === p.open, shown = on && expanded.has(i);
  return `<article class="trip${on ? ' on' : ''}"><button type="button" data-trip="${i}:${k}" aria-expanded="${shown}">
    <span class="head"><span>${tags.length ? `<span class="tag">${esc(tags.join(' · '))}</span>` : ''}<span class="lead">There by</span><span class="eta">${clock(j.end)}</span></span>
    <span class="dur"><b>${span(j.end - j.start)}</b><span class="sub">${stationsText(stationsRidden(j))} · ${changesText(j.changes).toLowerCase()}</span><span class="cost">${fareText(j.fare)}</span></span></span>${bar(j)}
    ${on ? `<span class="more-info">${shown ? 'Hide steps' : 'Show steps'}</span>` : ''}</button>${shown ? `<div class="body">${detail(j, p)}</div>` : ''}</article>`;
}
function part(p, i) {
  const js = p.journeys, many = result.parts.length > 1;
  let html = '';
  if (p.nextDay) html += `<p class="msg">No more trains for this trip ${result.mode === 'now' && !i ? 'tonight' : 'that day'}. Here’s the first one ${dayLabel(p.date, result.now.date)}.</p>`;
  for (const [k, w] of [['from', 'starting point'], ['to', 'destination']]) if (p[k].far) html += `<p class="msg">The nearest station to ${many ? esc(p[k].name) : `your ${w}`} is ${esc(p[k].far.name)}, ${p[k].far.km.toFixed(1)} km away. Getting ${k === 'from' ? 'there' : 'from there'} isn’t included in the time.</p>`;
  if (!js.length) return html + (p.same ? `<p class="msg">${p.end > p.start ? `Walk about ${span(p.end - p.start)}. No train needed.` : 'Same station. No train needed.'}</p>` : '');
  if (p.direct && p.direct < (js[0].end - js[0].start) * 1.15) html += `<p class="msg">Walking the whole way takes about ${span(p.direct)}.</p>`;
  const quick = Math.min(...js.map((j) => j.end - j.start)), few = Math.min(...js.map((j) => j.changes));
  const cost = (j) => j.fare.partial ? Infinity : j.fare.total, cheap = Math.min(...js.map(cost));
  const card = (j, k) => {
    if (!many && k === p.open) return hero(j, p, i, k);
    const tags = [k === 0 && js.length > 1 && 'Best choice', k && j.end - j.start === quick && js[0].end - js[0].start - quick >= 60 && 'Fastest', k && j.changes === few && js[0].changes > few && 'Fewest changes', k && k === js.findIndex((x) => cost(x) === cheap) && cost(js[0]) > cheap && 'Cheapest'].filter(Boolean);
    return row(j, p, i, k, tags);
  };
  if (!many) return html + js.map(card).join('');
  // With stops, show the chosen route and tuck the others away.
  const rest = js.map((j, k) => k === p.open ? '' : card(j, k)).join('');
  return html + card(js[p.open], p.open) + (rest ? `<details class="others"><summary>${js.length - 1} other ${js.length > 2 ? 'routes' : 'route'}</summary>${rest}</details>` : '');
}
function whole() {
  const ps = result.parts, a = ps[0], z = ps.at(-1), rides = ps.filter((p) => p.journeys.length).map((p) => p.journeys[p.open]);
  const total = daysApart(z.date, a.date) * 86400 + z.end - a.start, day = dayOf(z.date, z.end), sum = rides.map((j) => j.fare);
  const fare = { total: sum.reduce((n, f) => n + f.total, 0), approx: sum.some((f) => f.approx), partial: sum.some((f) => f.partial), parts: sum.flatMap((f) => f.parts) };
  return `<article class="trip open whole"><div class="top-card"><span class="lead">There${day ? ` ${esc(day)}` : ''} by</span><span class="eta">${bigTime(z.end)}</span>
    <span class="lead">Leave ${clock(a.start)}${dayOf(a.date, a.start) ? ` ${esc(dayOf(a.date, a.start))}` : ''} · ${ps.length - 1} stop${ps.length > 2 ? 's' : ''} on the way</span>
    ${facts([['Whole trip', span(total)], ['Travelling', span(ps.reduce((n, p) => n + p.end - p.start, 0))], ['Stations', rides.reduce((n, j) => n + stationsRidden(j), 0)], ['Total cost', fareText(fare)]])}</div></article>`;
}
function ideas() {
  const list = [['19100', 'ERL6'], ['KJ10', '50600'], ['19100', '50600', 'KJ10']].map((ids) => ids.map((id) => net.stations.find((s) => s.ids.includes(id))?.name)).filter((n) => n.every(Boolean));
  return `<section class="ideas"><h2>Try one</h2>${list.map((n, i) => `<button type="button" data-idea="${['19100 ERL6', 'KJ10 50600', '19100 50600 KJ10'][i]}"><b>${esc(n[0])} to ${esc(n.at(-1))}</b><span>${n.length > 2 ? `with an hour at ${esc(n[1])}` : i ? 'temple caves' : 'to the airport'}</span></button>`).join('')}</section>`;
}
function render() {
  const box = $('#results'), ps = result?.parts ?? [], many = ps.length > 1 || (result?.failed && order().filter((k) => ends[k]).length > 2);
  let html = result?.down?.length ? downNote() : '';
  if (skipped.size) html += `<div class="note"><p>Avoiding ${esc([...skipped].map(short).join(', '))}.</p><button class="link" type="button" data-reset>Use all lines again</button></div>`;
  if (result?.failed && order().some((k) => ends[k]?.line)) html += '<div class="note"><p>Try a different colour, or let ThereBy choose.</p><button class="link" type="button" data-anyline>Use any line</button></div>';
  if (!result && net && !order().some((k) => ends[k])) html += ideas();
  if (many && !result.failed) html += whole();
  ps.forEach((p, i) => {
    if (!many) { html += part(p, i); return; }
    html += `<section class="part"><h2><span>${esc(p.from.name)}</span> to <span>${esc(p.to.name)}</span></h2>${p.start !== undefined ? `<p class="lead">Leave ${clock(p.start)}${dayOf(p.date, p.start) ? ` ${esc(dayOf(p.date, p.start))}` : ''}</p>` : ''}${part(p, i)}</section>`;
    const next = ps[i + 1];
    if (next && p.end !== undefined && next.start !== undefined) {
      const gap = daysApart(next.date, p.date) * 86400 + next.start - p.end;
      html += `<p class="staying">${gap < 60 ? `Carry on from ${esc(p.to.name)}` : `<b>${span(gap)}</b> at ${esc(p.to.name)}`}</p>`;
    }
  });
  const keep = document.activeElement?.dataset?.trip;
  box.classList.toggle('fresh', fresh); fresh = false;
  box.innerHTML = html;
  if (keep !== undefined) box.querySelector(`[data-trip="${keep}"]`)?.focus({ preventScroll: true });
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
      d.innerHTML = `<b>${esc(s.name)}</b><br>${linesOf(s).map((l) => esc(net.lines[l].name)).join('<br>')}<br><button class="link" type="button">Go from here</button> &nbsp; <button class="link" type="button">Go to here</button>${stops.length < MAX_STOPS ? ' &nbsp; <button class="link" type="button">Stop here</button>' : ''}`;
      d.querySelectorAll('button').forEach((b, i) => b.addEventListener('click', () => { map.closePopup(); if (i === 2) addStop(stationPlace(s)); else setEnd(i ? 'to' : 'from', stationPlace(s)); if (matchMedia('(max-width:860px)').matches && ends.from && ends.to) view('plan'); }));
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
  const legs = (result?.parts ?? []).filter((p) => p.journeys.length).map((p) => [p, p.journeys[p.open]]), some = legs.length > 0;
  layers.lines.eachLayer((x) => x.setStyle?.(x instanceof L.CircleMarker ? { opacity: some ? 0.4 : 1, fillOpacity: some ? 0.4 : 1 } : { opacity: some ? 0.2 : 0.75 }));
  if (!some) { layers.fit = null; fitted = ''; return; }
  const all = [], named = new Set();
  const seg = (pts, o) => { L.polyline(pts, o).addTo(layers.route); all.push(...pts); };
  const foot = { color: '#55606b', weight: 5, dashArray: '2 9' };
  const last = lastStop(legs.at(-1)[1]);
  for (const [{ from, to }, j] of legs) {
    if (from.street && !from.far) seg([from.c, net.stops[first(j)].c], foot);
    const tips = [first(j), lastStop(j)];
    for (const l of j.legs) {
      if (l.type === 'walk') { seg([net.stops[l.from].c, net.stops[l.to].c], foot); continue; }
      const ids = pattern(l).stops.slice(l.i, l.j + 1), pts = trace(l.line, ids);
      seg(pts, { color: '#fff', weight: 11, opacity: 0.9 }); seg(pts, { color: net.lines[l.line].color, weight: 7 });
      for (const id of [ids[0], ids.at(-1)]) {
        const name = stopName(id), permanent = tips.includes(id) && !named.has(name);
        if (permanent) named.add(name);
        L.circleMarker(net.stops[id].c, { radius: 7, color: '#14171a', weight: 3, fillColor: '#fff', fillOpacity: 1 }).bindTooltip(esc(name), { permanent, direction: id === last ? 'left' : 'right', className: 'tip' }).addTo(layers.route);
      }
    }
    if (to.street && !to.far) seg([net.stops[lastStop(j)].c, to.c], foot);
  }
  layers.fit = L.latLngBounds(all);
  fitRoute();
}
/** Zoom to the trip once, then leave the map where the person puts it. */
function fitRoute() {
  const id = (result?.parts ?? []).map((p) => p.from.key + p.to.key + (p.journeys[p.open] ? key(p.journeys[p.open]) : '')).join();
  if (!id || !layers.fit || id === fitted || document.body.dataset.view !== 'map') return;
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
  for (const k of ['from', 'to']) if (ends[k]?.key.startsWith('s:')) q.set(k, ends[k].key.slice(2) + (ends[k].line ? `.${ends[k].line}` : '')); // street places stay private
  const via = stops.filter((x) => ends[x.id]?.key.startsWith('s:')).map((x) => `${ends[x.id].key.slice(2)}.${x.stay}${ends[x.id].line ? `.${ends[x.id].line}` : ''}`);
  if (via.length) q.set('via', via.join('_'));
  history.replaceState(null, '', q.size ? '?' + q : location.pathname);
}
const onLine = (p, line) => p.stops.some((s) => net.stops[s.id].l.includes(line)) ? { ...p, line } : p;
function loadUrl() {
  const q = new URLSearchParams(location.search);
  for (const k of ['from', 'to']) { const [id, line] = (q.get(k) ?? '').split('.'), s = net.stations.find((x) => x.ids.includes(id)); if (s) { ends[k] = onLine(stationPlace(s), line); $('#' + k).value = s.name; } }
  for (const v of (q.get('via') ?? '').split('_').slice(0, MAX_STOPS)) {
    const [id, stay, line] = v.split('.'), s = net.stations.find((x) => x.ids.includes(id));
    if (s) addStop(onLine(stationPlace(s), line), STAYS.some(([m]) => m === +stay) ? +stay : 60, true);
  }
  showLines();
}

// ---------- Start ----------
async function refresh() {
  if (document.hidden) return;
  const before = JSON.stringify(live?.lines);
  if (result && Math.abs(myNow().sec - result.now.sec) > 20) replan(); // time has moved on, whatever the feeds say
  // Each source updates the page as soon as it answers; neither waits for the other.
  await Promise.all([
    fetchStatus().then((v) => { live = v; liveError = false; }, () => { liveError = true; }).then(() => { renderStatus(); if (JSON.stringify(live?.lines) !== before) replan(); }),
    fetchTrains().then((v) => { trains = v; trainsError = false; }, () => { trains = null; trainsError = true; }).then(() => { renderStatus(); drawTrains(); }),
  ]);
  replan();
}
/** Recalculate without disturbing what the person has open. */
function replan() {
  if (!result) return;
  const opened = [...document.querySelectorAll('#results details')].map((d) => d.open);
  picks = result.parts.map((p, i) => p.journeys[p.open] ? key(p.journeys[p.open]) : picks[i]);
  plan();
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
    else if (b.dataset.trip) {
      const [i, k] = b.dataset.trip.split(':').map(Number), p = result.parts[i], many = result.parts.length > 1;
      if (many && k === p.open) { expanded.has(i) ? expanded.delete(i) : expanded.add(i); return render(); }
      if (!many && k === p.open) return;
      picks = result.parts.map((x) => x.journeys[x.open] && key(x.journeys[x.open])); picks[i] = key(p.journeys[k]);
      if (many) expanded.add(i);
      plan();
      document.querySelectorAll(many ? '.part' : '.trip.open')[many ? i : 0]?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    else if (b.dataset.end) { ends[b.dataset.end].line = b.dataset.line || undefined; choosing = null; showLines(); edited(); }
    else if (b.dataset.choose) { choosing = choosing === b.dataset.choose ? null : b.dataset.choose; showLines(); }
    else if ('anyline' in b.dataset) { for (const k of order()) if (ends[k]) delete ends[k].line; showLines(); edited(); }
    else if (b.dataset.drop) dropStop(b.dataset.drop);
    else if (b.id === 'add') addStop();
    else if (b.dataset.idea) {
      const [a, ...rest] = b.dataset.idea.split(' ').map((id) => stationPlace(net.stations.find((s) => s.ids.includes(id)))), to = rest.pop();
      while (stops.length) stops.pop().off();
      for (const [k, v] of [['from', a], ['to', to]]) { ends[k] = v; $('#' + k).value = v.name; }
      rest.forEach((v) => addStop(v, 60, true)); nameStops(); showLines(); edited(); scrollTo(0, 0);
    }
    else if (b.dataset.skip) { skipped.add(b.dataset.skip); edited(); }
    else if ('reset' in b.dataset) { skipped.clear(); plan(); }
    else if ('include' in b.dataset) { result.down.forEach((l) => included.add(l)); plan(); }
  });
  $('#form').addEventListener('submit', (e) => e.preventDefault());
  $('#form').addEventListener('change', (e) => { if (e.target.closest('.when, .pick')) whenChanged(e); else if (e.target.dataset.stay) { stops.find((x) => x.id === e.target.dataset.stay).stay = +e.target.value; edited(); } });
  $('#pick').addEventListener('focusout', () => { if (chosen.date) showChosen(); });
  // A tap anywhere on the box opens the picker, not only its small icon.
  for (const id of ['date', 'time']) $('#' + id).addEventListener('click', (e) => { if (matchMedia('(pointer:coarse)').matches) try { e.target.showPicker(); } catch { /* already open, or not supported */ } });
  $('#swap').addEventListener('click', reverse);
  $('#here').addEventListener('click', () => {
    if (!navigator.geolocation) return say('This browser can’t share your location. Type a station instead.');
    say('Finding you…');
    navigator.geolocation.getCurrentPosition((p) => setEnd('from', streetPlace('My location', [p.coords.latitude, p.coords.longitude])),
      () => say('Couldn’t get your location. Allow it in your browser, or type a station.'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
  const typed = ['from', 'to'].filter((k) => $('#' + k).value.trim()); // typed while the timetable was loading
  loadUrl(); nameStops(); view(matchMedia('(max-width:860px)').matches ? 'plan' : 'map'); renderStatus(); fresh = true; plan();
  for (const k of typed) if (!ends[k] && document.activeElement === $('#' + k)) $('#' + k).dispatchEvent(new Event('input'));
  refresh();
  setInterval(refresh, 60e3);
  document.addEventListener('visibilitychange', refresh);
}
start();
