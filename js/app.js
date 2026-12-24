import { Planner, metres, walkTime, key, stationsRidden } from './planner.js';
import { planTrip, moment, daysApart, detour } from './trip.js';
import { t, lang, setLang, LANGS, LOCALE } from './i18n.js';
import { fetchAlerts, noticeFor, wordsFor, brief } from './alerts.js';
import { drawCard } from './card.js';
import * as saved from './saved.js';
import { Fares, rm } from './fares.js';
import { fetchStatus, fetchTrains, locate, delays } from './live.js';
import { myNow, addDays, clock, span, dayLabel } from './time.js';

const BUILD = ''; // filled in by scripts/stamp.mjs when published
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const VALLEY = ['KJL', 'AGL', 'SPL', 'SAL', 'KGL', 'PYL', 'MRL', 'BRT', 'KTA', 'KTC', 'EKS', 'TRN'];
const WALK_LIMIT = 2000; // metres in a straight line

let net, planner, fares, trips = {}, live = null, liveError = false, trains = null, trainsError = false;
const ends = { from: null, to: null }; // plus one entry per stop
const MAX_STOPS = 4, STAYS = [0, 15, 30, 45, 60, 90, 120, 180, 240, 360, 480], stayText = (m) => m ? span(m * 60) : t('No stay');
let stops = [], stopNo = 0; // stops: { id, stay (minutes), off() }
const order = () => ['from', ...stops.map((x) => x.id), 'to'];
let result = null, picks = [], expanded = new Set(), fresh = false, fitted = '', included = new Set(), skipped = new Set(), map, layers = {};

const ink = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#1b1f24' : '#fff'; };
const paint = (l) => `background:${net.lines[l].color};color:${ink(net.lines[l].color)}`;
const short = (l) => net.lines[l].name.replace(/^KTM | Line$/g, '');
const lineName = (l) => { const n = net.lines[l].name; return / Line$/.test(n) ? t('{x} Line', { x: n.slice(0, -5) }) : n; };
const lineText = (feed) => lang === 'en' && feed.text ? feed.text : t(feed.state === 'down' ? 'Not running' : 'Reduced service');
const stopName = (id) => net.stops[id].n;
const pattern = (r) => net.patterns[r.pattern];

// ---------- Live state ----------
/** How late this line's trains are now, from GPS. Trains waiting at either end are left out: they aren't late, just parked. */
function lineDelays(id) {
  const list = [];
  for (const v of trains ?? []) {
    const run = trips[v.trip];
    if (run?.p.line !== id) continue;
    const pos = locate(v, run.p.stops.map((s) => net.stops[s].c), run.t, serviceSec(v.at, run.t));
    if (pos && pos.late !== null && pos.near > 0 && pos.near < run.p.stops.length - 1) list.push(pos.late);
  }
  return delays(list);
}
// Where riders say what is happening. ThereBy links to these; it doesn't copy them.
const RIDERS = { AGL: 'agl', SPL: 'spl', KJL: 'kjl', MRL: 'mrl', KGL: 'sbk', PYL: 'pyl', SAL: 'sal', BRT: 'swl', EKS: 'klx', TRN: 'erl' };
const riderLink = (id, label) => {
  const url = RIDERS[id] ? `https://lrtdown.my${lang === 'ms' ? '/ms' : ''}/line/${RIDERS[id]}` : `https://x.com/search?${new URLSearchParams({ q: id === 'ETS' ? 'KTM ETS' : VALLEY.includes(id) ? 'KTM Komuter' : 'KTM', f: 'live' })}`;
  return `<a href="${esc(url)}" target="_blank" rel="noopener">${label ?? (RIDERS[id] ? t('Rider reports') : t('Latest posts on X'))}</a>`;
};
// Rapid KL's own notices. Before 4 am the service day is still yesterday's.
let alerts = null, alertsError = false;
// Peak-hour train frequencies: Rapid KL's most recent weekday ones, then whatever it has announced for today.
let usual = [], inUse = '';
function useFrequencies() {
  if (!planner) return;
  const old = addDays(myNow().date, -30), list = [...usual.filter((f) => f.seen > old).map(({ from, to, lines }) => ({ from, to, lines })), ...(alerts?.list ?? []).filter((a) => a.freq).reverse().map((a) => ({ ...a.freq, date: a.date }))];
  if (JSON.stringify(list) === inUse) return;
  inUse = JSON.stringify(list);
  planner.announce(list); boundsSeen.clear(); renderStatus();
  if (result) replan();
}
const alertDays = () => { const n = myNow(); return n.sec < 4 * 3600 ? [n.date, addDays(n.date, -1)] : [n.date]; };
const noticeText = (a) => brief((lang === 'ms' ? a.ms : a.en || a.ms) || a.title);
const noticeHtml = (a) => a ? `<p class="remark"><b>Rapid KL:</b> ${esc(noticeText(a))} <a href="${esc(a.url)}" target="_blank" rel="noopener">${t('Read notice')}</a></p>` : '';
function lineState(id) {
  const now = myNow(), h = planner.hours(id, now.date, now.sec), feed = live?.lines[id];
  const seen = trains?.filter((t) => trips[t.trip]?.p.line === id).length ?? 0;
  const notice = alerts ? noticeFor(alerts.list, id, alertDays()) : null, base = { ...h, seen, remark: feed?.remark ?? '', notice: notice && wordsFor(alerts.list, id, alertDays(), lang !== 'ms') };
  if (feed && (feed.state === 'warn' || feed.state === 'down')) return { ...base, state: feed.state, text: lineText(feed) };
  if (notice?.kind === 'delay' && h.running) return { ...base, state: 'warn', text: t('Delay announced') };
  const gps = net.lines[id].op === 'KTM' ? lineDelays(id) : null;
  if (gps) base.gps = gps;
  if (gps?.delayed) return { ...base, state: 'warn', text: t('Trains about {n} min late', { n: gps.typical }) };
  if (!h.running && !seen) return { ...base, state: 'closed', text: t('Not in service hours') };
  if (feed) return { ...base, state: feed.state, text: feed.state === 'ok' ? t(notice ? 'Running, see notice' : 'No problems reported') : (lang === 'en' && feed.text) || t('No report') };
  if (seen) return { ...base, state: 'ok', text: t('Trains moving') };
  return { ...base, state: 'unknown', text: VALLEY.includes(id) && id !== 'BRT' && liveError ? t('Live status unavailable') : t('No live report') };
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
  if (s.running && s.headway) info.push(t(l.mode === 'BRT' ? 'Bus about every {n} min' : 'Train about every {n} min', { n: Math.round(s.headway / 60) }));
  if (trains && l.op === 'KTM') info.push(s.seen ? t(s.seen > 1 ? '{n} trains on live GPS' : '1 train on live GPS', { n: s.seen }) : t('no GPS reports right now'));
  if (s.gps?.late && s.state !== 'closed') info.push(t(s.gps.late > 1 ? '{n} of {m} running late, up to {x} min' : '{n} of {m} running late, by {x} min', { n: s.gps.late, m: s.gps.measured, x: s.gps.most }));
  if (s.first < Infinity) info.push(t('{a} to {b}', { a: clock(s.first), b: clock(s.last) }));
  if (id === 'BRT') info.push(t('no live feed exists for this line'));
  return `<li style="--c:${l.color}"><i></i><b>${esc(lineName(id))}</b><span class="state s-${s.state}"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">${ICON[s.state]}</svg>${esc(s.text)}</span>${s.remark ? `<p class="remark">${esc(s.remark)}</p>` : ''}${noticeHtml(s.notice)}<p class="info">${esc(info.join(' · '))}</p><p class="riders">${riderLink(id)}</p></li>`;
}
const officialLinks = () => `<div class="official"><a href="https://myrapid.com.my/tag/rail/" target="_blank" rel="noopener"><b>${t('Rapid KL alerts')}</b><span>${alertsError ? t('Can’t check right now') : alerts ? t('Checked {t}', { t: clock(myNow(alerts.at).sec) }) : t('Official website')}</span></a><a href="https://lrtdown.my/${lang === 'ms' ? 'ms/insiden' : 'incidents'}" target="_blank" rel="noopener"><b>${t('Latest notices')}</b><span>${t('Listed by LRTDown.my')}</span></a></div>`;
function renderStatus() {
  const bad = VALLEY.map((id) => [id, lineState(id)]).filter(([, s]) => s.state === 'warn' || s.state === 'down');
  const order = { down: 0, warn: 1 };
  const rows = [...VALLEY].sort((a, b) => (order[lineState(a).state] ?? 2) - (order[lineState(b).state] ?? 2));
  const rest = Object.keys(net.lines).filter((l) => !VALLEY.includes(l));
  const stamp = liveError ? (live ? t('Can’t reach the live feed. Last report: {t}.', { t: clock(myNow(live.at).sec) }) : t('Can’t reach the live feed. Showing timetable hours only.'))
    : live ? t('Updated {t}. Refreshes every minute.', { t: clock(myNow(live.at).sec) }) : t('Loading live status…');
  const wasOpen = $('#status details')?.open;
  $('#status').innerHTML = `<h2>${t('Klang Valley')}</h2><p class="stamp">${stamp}</p>${officialLinks()}<ul class="board">${rows.map(statusRow).join('')}</ul>
    <details${wasOpen ? ' open' : ''}><summary>${t('KTM in the rest of Malaysia')}</summary>${trainsError ? `<p class="stamp">${t('KTM train positions are unavailable right now.')}</p>` : ''}<ul class="board">${rest.map(statusRow).join('')}</ul></details>
    <p class="fine">${[t('Line status comes from {a}, a community service, so it can lag behind official news on {b}.', { a: '<a href="https://mtrec.name.my">MTREC</a>', b: '<a href="https://myrapid.com.my">MyRapid</a>' }), t('Rapid KL alerts come from its own notices on {a}. They have no posting time, and a delay stays here until Rapid KL says it is over or the day ends.', { a: '<a href="https://myrapid.com.my/tag/rail/">MyRapid</a>' }), t('Rider reports open {a}, an independent site where commuters report problems. They may not be confirmed.', { a: '<a href="https://lrtdown.my">LRTDown.my</a>' }), t('KTM train positions come from {a}.', { a: '<a href="https://developer.data.gov.my">data.gov.my</a>' }), t('MRT and LRT times are averages based on how often trains run, with Putrajaya and Sri Petaling Line times adjusted to published journey times.'), t('Peak-hour train frequencies follow Rapid KL’s latest notices.'), t('Fares are from Rapid KL, KTM and ERL tables.'), t('KTM and KLIA trains use their timetables.'), net.ktmUntil ? t('The KTM timetable runs to {d}.', { d: esc(net.ktmUntil.replace(/(\d{4})(\d\d)(\d\d)/, '$3/$2/$1')) }) : '', t('Place search and map by {a}.', { a: '<a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' })].join(' ')}</p>`;
  const worst = bad.some(([, s]) => s.state === 'down') ? 'down' : bad.length ? 'warn' : live && !liveError ? 'ok' : '';
  const say = bad.length === 1 ? `${short(bad[0][0])}: ${bad[0][1].text.toLowerCase()}` : bad.length ? t('{n} lines have issues', { n: bad.length }) : live && !liveError ? t('No issues reported') : liveError ? t('Live status unavailable') : t('Checking lines…');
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
const unpack = (p) => { if (p?.id) { const s = net.stations.find((x) => x.ids.includes(p.id)); return s ? onLine(stationPlace(s), p.line) : null; } return p ? streetPlace(p.n, p.c) : null; };
// ---------- Your location ----------
let locating = 0, hereAt = 0;
const herePref = (v) => { try { if (v) localStorage.setItem('thereby.here', v); return localStorage.getItem('thereby.here'); } catch { return null; } };
/** `quiet`: nobody tapped for this, so never interrupt, and never replace a place chosen meanwhile. */
function useHere(which, quiet) {
  if (!navigator.geolocation) return quiet || locateHelp();
  const turn = ++locating;
  if (!quiet) say(t('Finding you…'));
  navigator.geolocation.getCurrentPosition((p) => {
    herePref('yes');
    if (turn !== locating) return;
    const input = $('#' + which);
    if (!input || (quiet && (ends[which] ? !ends[which].here : input.value.trim()))) return;
    const c = [p.coords.latitude, p.coords.longitude], old = ends[which];
    hereAt = Date.now();
    if (quiet && old?.here && metres(old.c, c) < 150) return;
    const place = { ...streetPlace(t('My location'), c), here: true };
    setEnd(which, place);
    if (p.coords.accuracy > 1000) toast(t('Your phone gave only a rough location. Check the starting station.'));
    else if (!place.far) toast(t('Found you near {x}.', { x: stopName(place.stops[0].id) }));
  }, (e) => {
    if (turn !== locating) return;
    if (!quiet) say('');
    if (e.code === 1) { herePref('no'); if (!quiet) locateHelp(); }
    else if (!quiet) say(t('Couldn’t find you. Check that location is on, then try again, or type a station.'));
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}
/** On opening: use the location if it is already allowed, otherwise ask once. */
async function offerHere() {
  try { if (sessionStorage.getItem('thereby.retry')) { sessionStorage.removeItem('thereby.retry'); return useHere('from'); } } catch { /* carry on */ }
  if (!navigator.geolocation || ends.from) return;
  let state = 'prompt';
  try { state = (await navigator.permissions.query({ name: 'geolocation' })).state; } catch { /* older browsers: ask */ }
  if (ends.from || $('#from').value.trim()) return;
  if (state === 'granted') { if (herePref() !== 'no') useHere('from', true); }
  else if (state === 'prompt') { if (herePref() === 'yes') useHere('from', true); else if (!herePref() && !document.querySelector('dialog[open]') && !document.activeElement?.matches('input')) $('#locate').showModal(); }
}
/** Websites aren't allowed to open a phone's Settings, so show the steps for this device and carry on by ourselves once location is on. */
function locateHelp() {
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  $('#help-ios').hidden = !ios; $('#help-android').hidden = !android; $('#help-other').hidden = ios || android;
  if (!$('#locate-help').open) $('#locate-help').showModal();
  navigator.permissions?.query({ name: 'geolocation' }).then((s) => { s.onchange = helpDone; }).catch(() => {});
}
async function helpDone() {
  if (!$('#locate-help').open) return;
  try { if ((await navigator.permissions.query({ name: 'geolocation' })).state === 'denied') return; } catch { return; }
  if (!$('#locate-help').open) return;
  $('#locate-help').close(); useHere('from');
}
function retryHere() {
  $('#locate-help').close();
  // Safari only asks again after the page reloads. Skip that if it would lose something the link doesn't keep.
  const keep = Object.values(ends).some((p) => p?.street) || !$('input[name=mode][value=now]').checked;
  if (!keep) try { sessionStorage.setItem('thereby.retry', '1'); return location.reload(); } catch { /* ask without reloading */ }
  useHere('from');
}
function setEnd(which, place) {
  if (which === 'spot-place') return setSpot(place);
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
    const label = k === 'from' ? t('Start on') : k === 'to' ? t('Arrive on') : t('Leave on'), shown = choosing === k, dot = (l) => `<i style="background:${net.lines[l].color}"></i>`;
    box.innerHTML = `<button class="which" type="button" data-choose="${k}" aria-expanded="${shown}"><span>${label}</span>${p.line ? `${dot(p.line)}<b>${esc(short(p.line))}</b>` : `<b>${t('any line')}</b><span class="dots">${ids.map(dot).join('')}</span>`}<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2.5 4.500L6 8l3.500-3.500"/></svg></button>
      ${shown ? `<div class="colours" role="group" aria-label="${label}">${['', ...ids].map((l) => { const on = (p.line ?? '') === l; return `<button type="button" data-end="${k}" data-line="${l}" aria-pressed="${on}"${on && l ? ` style="${paint(l)}"` : ''}>${l ? dot(l) + esc(short(l)) : t('Any line')}</button>`; }).join('')}</div>` : ''}`;
  }
  if (back) (choosing && $('.colours [aria-pressed=true]') || $(`[data-choose="${back.end ?? choosing}"]`) || at)?.focus?.({ preventScroll: true });
}
/** Something about the trip changed: forget earlier route choices and plan again. */
function edited(keep = []) {
  picks = keep; expanded.clear(); fresh = true; plan();
  const trip = currentTrip();
  if (trip && result?.parts.length && !result.failed) saved.write(saved.remember(saved.read(), trip));
}
/** The trip on screen in the form it is stored. Your live location is never stored. */
function currentTrip() {
  const ids = order().filter((k) => ends[k]);
  if (!ends.from || !ends.to || ids.some((k) => ends[k].here)) return null;
  return { p: ids.map((k) => saved.pack(ends[k])), s: stops.filter((x) => ends[x.id]).map((x) => x.stay) };
}
function openTrip(places, stays) {
  if (places.some((p) => !p)) return;
  while (stops.length) stops.pop().off();
  for (const [k, v] of [['from', places[0]], ['to', places.at(-1)]]) { ends[k] = v; $('#' + k).value = v.name; }
  places.slice(1, -1).forEach((v, i) => addStop(v, STAYS.includes(stays[i]) ? stays[i] : 60, true));
  nameStops(); showLines(); edited(); scrollTo(0, 0);
}
function newTrip() {
  while (stops.length) stops.pop().off();
  for (const k of ['from', 'to']) { ends[k] = null; $('#' + k).value = ''; }
  included.clear(); skipped.clear(); nameStops(); showLines(); edited(); scrollTo(0, 0);
  if (herePref() === 'yes') useHere('from', true);
}
// Home and Work
let spot = 'home';
const SPOT = { home: 'Home', work: 'Work' };
function editSpot(which) {
  spot = which;
  const p = unpack(saved.read()[which]);
  $('#spot-title').textContent = t(SPOT[which]); $('#spot-place').value = p?.name ?? ''; ends['spot-place'] = p;
  $('#spot-remove').hidden = !p; $('#spot').showModal();
}
function setSpot(place) {
  if (!place) return;
  saved.write({ ...saved.read(), [spot]: saved.pack(place) }) || say(t('Couldn’t save on this browser.'));
  $('#spot').close(); render();
}
function addStop(place = null, stay = 60, quiet = false) {
  if (stops.length >= MAX_STOPS) return;
  const id = `stop${++stopNo}`, off = new AbortController(), el = document.createElement('div');
  el.className = 'field via';
  el.innerHTML = `<label class="cap" for="${id}"></label>
    <input id="${id}" type="text" role="combobox" aria-expanded="false" aria-controls="${id}-list" aria-autocomplete="list" placeholder="${t('Station or place')}" enterkeyhint="search">
    <button class="drop" type="button" data-drop="${id}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    <label class="stay"><span>${t('Stay for')}</span><select data-stay="${id}">${STAYS.map((m) => `<option value="${m}"${m === stay ? ' selected' : ''}>${stayText(m)}</option>`).join('')}</select></label>
    <ul id="${id}-list" role="listbox" aria-label="${t('Suggestions')}" hidden></ul>`;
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
  stops.forEach(({ id }, i) => { const n = stops.length > 1 ? t('Stop {n}', { n: i + 1 }) : t('Stop'); $(`label.cap[for=${id}]`).textContent = n; $(`[data-drop=${id}]`).setAttribute('aria-label', t('Remove {x}', { x: n.toLowerCase() })); });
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
    if (!q) return quick();
    items = matches(q).map((s) => ({ pick: () => setEnd(which, stationPlace(s)), s }));
    if (q.length > 2) items.push({ search: q });
    show(items.map((it, i) => it.s ? option(i, it.s.name, [...new Set(linesOf(it.s).map((l) => net.lines[l].mode))].join(', '), `<span class="chips">${linesOf(it.s).map((l) => `<i class="chip mini" style="background:${net.lines[l].color}"></i>`).join('')}</span>`)
      : option(i, t('Search places for “{q}”', { q }), t('Malls, offices, streets, landmarks'))).join('') || `<li role="option" aria-disabled="true">${t('Keep typing…')}</li>`);
    if (items.at(-1)?.search && items.length > 1) list.lastElementChild.classList.add('more');
    fit();
  };
  /** Before typing: your location, Home, Work and recent places. */
  const quick = () => {
    const d = saved.read(), used = new Set(Object.values(ends).filter(Boolean).map((p) => p.name)), dialog = which === 'spot-place';
    items = [];
    if (!dialog && which !== 'to' && navigator.geolocation && !Object.values(ends).some((p) => p?.here)) items.push({ name: t('My location'), sub: '', pick: () => { input.blur(); useHere(which); } });
    if (!dialog) for (const k of ['home', 'work']) { const p = unpack(d[k]); if (p && !used.has(p.name)) items.push({ name: t(SPOT[k]), sub: p.name, pick: () => setEnd(which, p) }); }
    for (const x of saved.places(d)) { const p = unpack(x); if (p && !used.has(p.name)) items.push({ name: p.name, sub: '', pick: () => setEnd(which, p) }); }
    if (!items.length) return close();
    show(items.map((it, i) => option(i, it.name, it.sub)).join('')); mark(-1); fit();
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
    show(`<li role="option" aria-disabled="true">${t('Searching…')}</li>`);
    try {
      const look = async () => {
        const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q, format: 'jsonv2', countrycodes: 'my', limit: 6, viewbox: '101.2,3.5,102,2.6' }), { signal: AbortSignal.timeout(7000) });
        if (!r.ok) throw new Error(r.status);
        return r.json();
      };
      // One lost request shouldn't fail the search: try once more, no faster than the service allows.
      const found = await look().catch(async () => { await new Promise((done) => setTimeout(done, 1200)); if (mine !== req) return []; return look(); });
      if (mine !== req) return;
      items = found.map((f) => { const name = f.name || f.display_name.split(',')[0]; return { name, sub: f.display_name, pick: () => setEnd(which, streetPlace(name, [+f.lat, +f.lon])) }; });
      show(items.map((it, i) => option(i, it.name, it.sub)).join('') || `<li role="option" aria-disabled="true">${t('No place found for “{q}”. Try a nearby station or landmark.', { q: esc(q) })}</li>`);
    } catch { if (mine === req) show(`<li role="option" aria-disabled="true">${t('Place search is not responding. Try a station name instead.')}</li>`); }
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
    else say(t('Pick “{q}” from the list, or tap “Search places”.', { q }));
  };
  input.addEventListener('input', suggest);
  input.addEventListener('focus', () => { input.select(); if (!input.value && net) quick(); });
  input.addEventListener('blur', () => { if (!placing) settle(); });
  document.addEventListener('pointerdown', (e) => { if (placing && !input.parentElement.contains(e.target)) settle(); }, { signal });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden && at >= 0) choose(at); }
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
  if (f) say(`${one ? '' : `${t('{a} to {b} (places)', { a: f.from.name, b: f.to.name })}: `}${places.some((p) => p.line) ? t('No route found with the line you chose.') : down.size || skipped.size ? t('No route without the lines being avoided.') : result.mode === 'arrive' ? t('No train gets you there in time. Try a later time.') : t('No trains found for this trip on that day.')}`);
  else if (one && only.same) say(only.end > only.start ? t('Both are next to the same station. Walking takes about {t}.', { t: span(only.end - only.start) }) : t('You’re already there: both are the same station.'));
  else if (late) say(t('That time has already passed. This is the soonest trip from now.'));
  else if (r.tooLate) say(t('You can’t get there by {t} any more. This is the soonest you can arrive.', { t: clock(sec) }));
  render();
}
function trainNote(r) {
  if (!r.trip || !trains) return '';
  const v = trains.find((v) => v.trip === r.trip), run = trips[r.trip];
  if (!v || !run) return '';
  const p = run.p, pos = locate(v, p.stops.map((s) => net.stops[s].c), run.t, serviceSec(v.at, run.t));
  if (!pos || pos.near > r.i) return '';
  const x = esc(stopName(p.stops[pos.near])), known = pos.near > 0 && pos.late !== null, late = known && pos.late >= 4;
  return `<p class="${late ? 'late' : 'live'}">${late ? t('Live: train is near {x}, about {n} min late', { x, n: pos.late }) : known ? t('Live: train is near {x}, on time', { x }) : t('Live: train is near {x}', { x })}</p>`;
}
const serviceSec = (ms, t) => { const s = myNow(ms).sec; return t.dep[0] - s > 43200 ? s + 86400 : s; };
function steps(j, { from, to }) {
  const li = (cls, color, name, time, body) => `<li class="${cls}"${color ? ` style="--c:${color}"` : ''}><div class="row"><b>${esc(name)}</b><time>${time}</time></div>${body}</li>`;
  let html = '', at = j.start;
  if (from.street && !from.far) html += li('foot', '', from.name, clock(at), `<p>${t('Walk about {t} to {x}', { t: span(j.access), x: esc(stopName(first(j))) })}</p>`);
  at += j.access;
  const today = j.date === result.now.date;
  j.legs.forEach((l) => {
    if (l.type === 'walk') { html += li('foot', '', stopName(l.from), clock(at), `<p>${stopName(l.from) === stopName(l.to) ? t('Change platforms, about {t}', { t: span(l.t) }) : t('Walk about {t} to {x} station', { t: span(l.t), x: esc(stopName(l.to)) })}</p>`); at += l.t; return; }
    const p = pattern(l), line = net.lines[l.line], mid = p.stops.slice(l.i + 1, l.j), ride = span(l.arr - l.dep), wait = l.dep - l.ready;
    const when = l.headway ? `${l.last ? `${t('Last trains of the night.')} ` : ''}${t('Every {n} min, so allow about {t} wait', { n: Math.round(l.headway / 60), t: span(wait) })}` : t('Timetabled {t}', { t: clock(l.dep) }) + (wait >= 60 ? ` · ${t('{t} wait', { t: span(wait) })}` : '');
    const tag = line.book ? `<p class="late">${t('Buy a ticket ahead: seats can sell out')}</p>` : line.premium ? `<p>${t('Airport fare applies')}</p>` : '';
    html += li('', line.color, stopName(p.stops[l.i]), clock(l.dep),
      `<p><span class="chip" style="${paint(l.line)}">${esc(lineName(l.line))}</span> ${t('towards {x}', { x: esc(stopName(p.stops.at(-1))) })}</p><p>${when}</p>${tag}${today ? trainNote(l) : ''}
       ${mid.length ? `<details><summary>${t('Ride {n} stations, {t}', { n: mid.length + 1, t: ride })}</summary><ol>${mid.map((x) => `<li>${esc(stopName(x))}</li>`).join('')}</ol></details>` : `<p class="ride">${t('Ride 1 station, {t}', { t: ride })}</p>`}`);
    at = l.arr;
  });
  if (to.street && !to.far) html += li('foot', '', stopName(lastStop(j)), clock(at), `<p>${t('Walk about {t}', { t: span(j.egress) })}</p>`);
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
const stationsText = (n) => t(n > 1 ? '{n} stations' : '1 station', { n });
const changesText = (n) => n ? t(n > 1 ? '{n} changes' : '1 change', { n }) : t('direct');
const facts = (list) => `<span class="facts">${list.map(([k, v]) => `<span><small>${k}</small><b>${v}</b></span>`).join('')}</span>`;

const thereBy = (day) => day ? t('There {d} by', { d: esc(day) }) : t('There by');
function hero(j, p, i, k) {
  const day = dayOf(p.date, j.end), about = Math.round(j.spread / 60) >= 1 ? t('usually {a} to {b}', { a: clock(j.end - j.spread), b: clock(j.end + j.spread) }) : t('fixed timetable');
  return `<article class="trip open"><button type="button" data-trip="${i}:${k}" aria-expanded="true">
    <span class="lead">${thereBy(day)}</span><span class="eta">${bigTime(j.end)}</span>
    <span class="lead">${t('Leave {t}', { t: clock(j.start) })} · ${about}</span>${bar(j)}
    ${facts([[t('Journey'), span(j.end - j.start)], [t('Stations'), stationsRidden(j)], [t('Changes'), j.changes || t('Direct')], [t('Cost'), fareText(j.fare)]])}</button>
    <div class="body">${detail(j, p)}</div></article>`;
}
const detail = (j, p) => `${trouble(j, p)}${ridersSay(j)}${lastCall(j, p)}${noRush(j)}<ol class="steps">${steps(j, p)}</ol>${fareTable(j)}`;
/** First and last trips of the service day this journey belongs to. */
const boundsSeen = new Map();
function bounds(j, p) {
  const day = j.start < 4 * 3600 ? addDays(p.date, -1) : p.date, last = p === result.parts.at(-1);
  const from = p.from.stops.map((x) => ({ ...x, line: p.from.line })), to = last ? p.to.stops.map((x) => ({ ...x, line: p.to.line })) : p.to.stops;
  const avoid = new Set([...result.down, ...skipped]), id = [p.from.key, p.from.line, p.to.key, last && p.to.line, day, ...avoid].join();
  if (!boundsSeen.has(id)) { if (boundsSeen.size > 60) boundsSeen.clear(); boundsSeen.set(id, planner.bounds(from, to, day, avoid)); }
  const b = boundsSeen.get(id);
  return b && { ...b, left: b.last - j.start - (day === p.date ? 0 : 86400) };
}
function lastWarning(j, p) {
  const b = bounds(j, p);
  if (!b || b.left > 2700) return '';
  const v = { t: clock(b.last) };
  return `<div class="note last"><p>${b.left >= 0 ? `<b>${t('Last trip soon.')}</b> ${t('Leave by {t} to be sure of getting there.', v)}` : `<b>${t('You could miss the last train.')}</b> ${t('The safe time to leave was {t}. Check another way home before you go.', v)}`}</p></div>`;
}
function lastCall(j, p) {
  const b = bounds(j, p);
  return b ? `<p class="bounds"><span>${t('First trip: leave {a}', { a: clock(b.first) })}</span><span>${t('Last trip: leave by {b}', { b: clock(b.last) })}</span></p>` : '';
}
function row(j, p, i, k, tags) {
  const many = result.parts.length > 1, on = many && k === p.open, shown = on && expanded.has(i);
  return `<article class="trip${on ? ' on' : ''}"><button type="button" data-trip="${i}:${k}" aria-expanded="${shown}">
    <span class="head"><span>${tags.length ? `<span class="tag">${esc(tags.join(' · '))}</span>` : ''}<span class="lead">${t('There by')}</span><span class="eta">${clock(j.end)}</span></span>
    <span class="dur"><b>${span(j.end - j.start)}</b><span class="sub">${stationsText(stationsRidden(j))} · ${changesText(j.changes)}</span><span class="cost">${fareText(j.fare)}</span></span></span>${bar(j)}
    ${on ? `<span class="more-info">${shown ? t('Hide steps') : t('Show steps')}</span>` : ''}</button>${shown ? `<div class="body">${detail(j, p)}</div>` : ''}</article>`;
}
function part(p, i) {
  const js = p.journeys, many = result.parts.length > 1;
  let html = '';
  if (p.nextDay) html += `<p class="msg">${t(result.mode === 'now' && !i ? 'No more trains for this trip tonight. Here’s the first one {d}.' : 'No more trains for this trip that day. Here’s the first one {d}.', { d: dayLabel(p.date, result.now.date) })}</p>`;
  for (const k of ['from', 'to']) if (p[k].far) html += `<p class="msg">${t('The nearest station to {p} is {s}, {n} km away. Travel between them isn’t included in the time.', { p: esc(p[k].name), s: esc(p[k].far.name), n: p[k].far.km.toFixed(1) })}</p>`;
  if (!js.length) return html + (p.same ? `<p class="msg">${p.end > p.start ? t('Walk about {t}. No train needed.', { t: span(p.end - p.start) }) : t('Same station. No train needed.')}</p>` : '');
  if (p.direct && p.direct < (js[0].end - js[0].start) * 1.15) html += `<p class="msg">${t('Walking the whole way takes about {t}.', { t: span(p.direct) })}</p>`;
  html += lastWarning(js[p.open], p);
  const quick = Math.min(...js.map((j) => j.end - j.start)), few = Math.min(...js.map((j) => j.changes));
  const cost = (j) => j.fare.partial ? Infinity : j.fare.total, cheap = Math.min(...js.map(cost));
  const card = (j, k) => {
    if (!many && k === p.open) return hero(j, p, i, k);
    const tags = [k === 0 && js.length > 1 && t('Best choice'), k && j.end - j.start === quick && js[0].end - js[0].start - quick >= 60 && t('Fastest'), k && j.changes === few && js[0].changes > few && t('Fewest changes'), k && k === js.findIndex((x) => cost(x) === cheap) && cost(js[0]) > cheap && t('Cheapest')].filter(Boolean);
    return row(j, p, i, k, tags);
  };
  if (!many) return html + js.map(card).join('');
  // With stops, show the chosen route and tuck the others away.
  const rest = js.map((j, k) => k === p.open ? '' : card(j, k)).join('');
  return html + card(js[p.open], p.open) + (rest ? `<details class="others"><summary>${t(js.length > 2 ? '{n} other routes' : '1 other route', { n: js.length - 1 })}</summary>${rest}</details>` : '');
}
/** The whole trip added up. */
function totals() {
  const ps = result.parts, a = ps[0], z = ps.at(-1), rides = ps.filter((p) => p.journeys.length).map((p) => p.journeys[p.open]), sum = rides.map((j) => j.fare);
  const fare = { total: sum.reduce((n, f) => n + f.total, 0), approx: sum.some((f) => f.approx), partial: sum.some((f) => f.partial), parts: sum.flatMap((f) => f.parts) };
  return { ps, a, z, rides, fare, time: daysApart(z.date, a.date) * 86400 + z.end - a.start, travelling: ps.reduce((n, p) => n + p.end - p.start, 0), stations: rides.reduce((n, j) => n + stationsRidden(j), 0) };
}
function whole() {
  const { ps, a, z, fare, ...sum } = totals(), day = dayOf(z.date, z.end);
  return `<article class="trip open whole"><div class="top-card"><span class="lead">${thereBy(day)}</span><span class="eta">${bigTime(z.end)}</span>
    <span class="lead">${t('Leave {t}', { t: clock(a.start) })}${dayOf(a.date, a.start) ? ` (${esc(dayOf(a.date, a.start))})` : ''} · ${t(ps.length > 2 ? '{n} stops on the way' : '1 stop on the way', { n: ps.length - 1 })}</span>
    ${facts([[t('Whole trip'), span(sum.time)], [t('Travelling'), span(sum.travelling)], [t('Stations'), sum.stations], [t('Total cost'), fareText(fare)]])}</div></article>`;
}
const tripName = (names) => t('{a} to {b} (places)', { a: names[0], b: names.at(-1) });
const ICONS = {
  home: '<path d="M4 11l8-7 8 7v9h-5.500v-6h-5v6H4z"/>', work: '<path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16"/>', edit: '<path d="M5 19l1-4L16 5l3 3L9 18z"/>',
  star: '<path d="M12 4l2.500 5.200 5.700.8-4.100 4 1 5.600-5.100-2.700-5.100 2.700 1-5.600-4.100-4 5.700-.8z"/>', share: '<path d="M12 15V4M8 7.500L12 3.500l4 4M5 12v8h14v-8"/>', fresh: '<path d="M12 5v14M5 12h14"/>', cross: '<path d="M7 7l10 10M17 7L7 17"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${ICONS[n]}</svg>`;
function welcome() {
  const d = saved.read(), spots = ['home', 'work'].map((k) => {
    const p = unpack(d[k]);
    return `<div class="spot"><button type="button" ${p ? 'data-go-spot' : 'data-edit-spot'}="${k}">${icon(k)}<span><b>${t(SPOT[k])}</b><small>${p ? esc(p.name) : t('Add')}</small></span></button>${p ? `<button type="button" class="tiny" data-edit-spot="${k}" aria-label="${t('Change {x}', { x: t(SPOT[k]) })}">${icon('edit')}</button>` : ''}</div>`;
  }).join('');
  const list = (kind) => d[kind].map((x, i) => {
    const names = x.p.map((p) => unpack(p)?.name);
    if (names.some((n) => !n)) return '';
    return `<div class="entry"><button type="button" data-open="${kind}:${i}"><b>${esc(tripName(names))}</b>${names.length > 2 ? `<span>${t('via {x}', { x: esc(names.slice(1, -1).join(', ')) })}</span>` : ''}</button><button type="button" class="tiny" data-forget="${kind}:${i}" aria-label="${esc(t('Remove {x}', { x: tripName(names) }))}">${icon('cross')}</button></div>`;
  }).join('');
  const mine = list('trips'), recent = list('recent');
  let html = `<div class="spots">${spots}</div>`;
  if (mine) html += `<section class="ideas"><h2>${t('Saved trips')}</h2>${mine}</section>`;
  if (recent) html += `<section class="ideas"><div class="ideas-head"><h2>${t('Recent')}</h2><button class="link" type="button" data-clear>${t('Clear recent')}</button></div>${recent}</section>`;
  if (mine || recent) return html;
  const examples = [['19100 ERL6', () => t('to the airport')], ['KJ10 50600', () => t('temple caves')], ['19100 50600 KJ10', (n) => t('with an hour at {x}', { x: esc(n[1]) })]];
  return `${html}<section class="ideas"><h2>${t('Try one')}</h2>${examples.map(([ids, note]) => { const n = ids.split(' ').map((id) => unpack({ id })?.name); return n.some((x) => !x) ? '' : `<div class="entry"><button type="button" data-idea="${ids}"><b>${esc(tripName(n))}</b><span>${note(n)}</span></button></div>`; }).join('')}</section>`;
}
function actions() {
  const trip = currentTrip(), on = trip && saved.read().trips.some((x) => saved.tripKey(x) === saved.tripKey(trip));
  return `<div class="actions">${trip ? `<button type="button" data-save aria-pressed="${on}">${icon('star')}${on ? t('Saved') : t('Save trip')}</button>` : ''}<button type="button" data-share>${icon('share')}${t('Share')}</button><button type="button" data-new>${icon('fresh')}${t('New trip')}</button></div>`;
}
/** What sharing sends: words, a link and a picture. A street address you start from is replaced by its station. */
let sharing = null;
function shareWords() {
  const ps = result.parts, a = ps[0], z = ps.at(-1), day = dayOf(z.date, z.end), rides = ps.flatMap((p) => p.journeys[p.open] ?? []);
  const from = rides[0] ? first(rides[0]) : a.from.stops[0].id, to = rides.length ? lastStop(rides.at(-1)) : z.to.stops[0].id;
  const v = { a: a.from.street ? stopName(from) : a.from.name, b: z.to.here ? stopName(to) : z.to.name, v: ps.slice(1).map((p) => p.from.here ? stopName(p.from.stops[0].id) : p.from.name).join(', '), l: clock(a.start), t: clock(z.end) + (day ? ` (${day})` : '') };
  const q = new URLSearchParams(location.search);
  if (a.from.street) q.set('from', from);
  if (z.to.street) q.set('to', to);
  if (result.mode !== 'now') q.set('when', `${result.mode}.${chosen.date}.${chosen.time.replace(':', '')}`);
  return { v, text: t(v.v ? 'I’m going from {a} to {b} via {v}. I leave at {l} and get there by {t}.' : 'I’m going from {a} to {b}. I leave at {l} and get there by {t}.', v), url: `${location.origin}${location.pathname}?${q}` };
}
/** The picture is often read later, so it carries real dates instead of "today". */
function cardData({ v }) {
  const { ps, a, z, rides, fare, ...sum } = totals(), date = (d, o) => new Date(`${d}T00:00:00Z`).toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', day: 'numeric', month: 'short', ...o });
  const go = moment(a.date, a.start).date, arrive = moment(z.date, z.end).date, [time, ampm] = clock(z.end).split(' '), many = ps.length > 1;
  const bar = [], legs = rides.flatMap((j) => j.rides);
  for (const j of rides) { let at = j.start; for (const r of j.rides) { if (r.dep > at) bar.push({ size: r.dep - at }); bar.push({ color: net.lines[r.line].color, size: r.arr - r.dep }); at = r.arr; } if (j.end > at) bar.push({ size: j.end - at }); }
  return {
    date: date(go, { weekday: 'short' }), from: v.a, to: v.b, lead: arrive === go ? t('There by') : t('There {d} by', { d: date(arrive) }), time, ampm,
    leave: t('Leave {t}', { t: v.l }) + (many ? ` · ${t('via {x}', { x: v.v })}` : ''), bar,
    facts: [[many ? t('Whole trip') : t('Journey'), span(sum.time)], ...(rides.length ? [[t('Stations'), String(sum.stations)], [t('Changes'), String(rides.reduce((n, j) => n + j.changes, 0) || t('Direct'))], [t('Cost'), fareText(fare)]] : [])],
    rides: legs.map((r, i) => { const p = pattern(r), l = net.lines[r.line], off = stopName(p.stops[r.j]), next = legs[i + 1], walk = next && stopName(pattern(next).stops[next.i]) !== off; return { color: l.color, ink: ink(l.color), at: stopName(p.stops[r.i]), time: clock(r.dep), line: lineName(r.line), info: `${stationsText(r.j - r.i)} · ${walk ? t('get off at {x}', { x: off }) : span(r.arr - r.dep)}` }; }),
    end: legs.length ? { at: stopName(pattern(legs.at(-1)).stops[legs.at(-1).j]), time: clock(legs.at(-1).arr) } : null,
    foot: [t('Estimated at {t}', { t: clock(result.now.sec) }), `${location.host}${location.pathname}`.replace(/\/(index\.html)?$/, '')],
  };
}
async function share() {
  const words = shareWords();
  sharing = { ...words };
  try {
    const blob = await drawCard(cardData(words)), file = new File([blob], 'ThereBy.png', { type: 'image/png' });
    sharing = { ...words, file, src: URL.createObjectURL(blob) };
  } catch { return sendText(); }
  $('#card-img').src = sharing.src; $('#card-img').alt = words.text;
  $('#card-send').hidden = !navigator.share;
  $('#card-copy').textContent = t('Copy link'); $('#card').showModal(); $('#card').scrollTop = 0;
}
async function sendCard() {
  const { file, text, url } = sharing, both = { files: [file], text: `${text} ${url}` };
  if (!navigator.canShare?.(both)) return sendText();
  try { await navigator.share(both); $('#card').close(); } catch (e) { if (e.name !== 'AbortError') sendText(); }
}
async function sendText() {
  const { text, url } = sharing;
  if (navigator.share) { try { await navigator.share({ title: 'ThereBy', text, url }); $('#card').close(); return; } catch (e) { if (e.name === 'AbortError') return; } }
  copyLink();
}
async function copyLink() {
  let done = true;
  try { await navigator.clipboard.writeText(`${sharing.text} ${sharing.url}`); } catch { done = false; }
  if ($('#card').open && done) { $('#card-copy').textContent = t('Copied'); return; }
  $('#card').close(); toast(done ? t('Copied. Paste it into WhatsApp or any chat.') : t('Couldn’t copy. Share the address of this page instead.'));
}
function saveCard() { const a = document.createElement('a'); a.href = sharing.src; a.download = 'ThereBy.png'; document.body.append(a); a.click(); a.remove(); }
let toasting;
function toast(text) { const el = $('#toast'); el.textContent = text; el.hidden = false; clearTimeout(toasting); toasting = setTimeout(() => { el.hidden = true; }, 4000); }
function render() {
  const box = $('#results'), ps = result?.parts ?? [], many = ps.length > 1 || (result?.failed && order().filter((k) => ends[k]).length > 2);
  let html = navigator.onLine ? '' : `<div class="note" id="offline"><p>${t('You’re offline. Trips use the saved timetable, and delays can’t be checked.')}</p></div>`;
  if (result?.down?.length) html += downNote();
  if (skipped.size) html += `<div class="note"><p>${t('Avoiding {x}.', { x: esc([...skipped].map(short).join(', ')) })}</p><button class="link" type="button" data-reset>${t('Use all lines again')}</button></div>`;
  if (result?.failed && order().some((k) => ends[k]?.line)) html += `<div class="note"><p>${t('Try a different colour, or let ThereBy choose.')}</p><button class="link" type="button" data-anyline>${t('Use any line')}</button></div>`;
  if (!result && net && !ends.to) html += welcome();
  if (ps.length && !result.failed) html += actions();
  if (many && !result.failed) html += whole();
  ps.forEach((p, i) => {
    if (!many) { html += part(p, i); return; }
    html += `<section class="part"><h2>${esc(t('{a} to {b} (places)', { a: p.from.name, b: p.to.name }))}</h2>${p.start !== undefined ? `<p class="lead">${t('Leave {t}', { t: clock(p.start) })}${dayOf(p.date, p.start) ? ` (${esc(dayOf(p.date, p.start))})` : ''}</p>` : ''}${part(p, i)}</section>`;
    const next = ps[i + 1];
    if (next && p.end !== undefined && next.start !== undefined) {
      const gap = daysApart(next.date, p.date) * 86400 + next.start - p.end;
      html += `<p class="staying">${gap < 60 ? t('Carry on from {x}', { x: esc(p.to.name) }) : t('{t} at {x}', { t: `<b>${span(gap)}</b>`, x: esc(p.to.name) })}</p>`;
    }
  });
  const keep = document.activeElement?.dataset?.trip;
  box.classList.toggle('fresh', fresh); fresh = false;
  box.innerHTML = html;
  if (keep !== undefined) box.querySelector(`[data-trip="${keep}"]`)?.focus({ preventScroll: true });
  drawRoute();
}
function downNote() { return `<div class="note down"><p>${t('{x} reported as not running, so this route avoids it.', { x: `<b>${esc(result.down.map(short).join(', '))}</b>` })}</p><button class="link" type="button" data-include>${t('Plan with it anyway')}</button></div>`; }
function fareText(f) {
  const known = f.parts.some((p) => p.rm !== null);
  if (!known) return t('Check fare');
  const x = f.approx ? t('about {x}', { x: rm(f.total) }) : rm(f.total);
  return f.partial ? t('{x} + ticket', { x }) : x;
}
function fareTable(j) {
  const f = j.fare, notes = [], cash = f.parts.reduce((a, p) => a + (p.op === 'rapid' ? p.cash : 0), 0), card = f.parts.reduce((a, p) => a + (p.op === 'rapid' ? p.rm : 0), 0);
  if (cash > card + 0.01) notes.push(t('Rapid KL costs {x} if you buy tokens with cash.', { x: rm(cash) }));
  if (f.parts.some((p) => p.op === 'erl')) notes.push(t('KLIA tickets are 10% off when you buy online.'));
  if (f.approx) notes.push(t('This station opened after KTM’s fare table was printed, so that fare is an estimate.'));
  if (f.parts.some((p) => p.rm === null)) notes.push(t('Some KTM tickets have no fixed public fare table. See {a} for the price.', { a: '<a href="https://www.ktmb.com.my">ktmb.com.my</a>' }));
  return `<section class="fare"><h3>${t('Cost')}</h3><dl>${f.parts.map((p) => `<div><dt>${esc(p.id ? lineName(p.id) : t(p.label))}<small>${esc(t('{a} to {b} (places)', { a: stopName(p.from), b: stopName(p.to) }))}</small></dt><dd>${p.rm === null ? t('Check KTM') : p.approx ? t('about {x}', { x: rm(p.rm) }) : rm(p.rm)}</dd></div>`).join('')}${f.parts.length > 1 ? `<div class="sum"><dt>${t('Total')}</dt><dd>${fareText(f)}</dd></div>` : ''}</dl><p>${t('One adult, one way, paying by Touch ’n Go or card.')} ${notes.join(' ')}</p></section>`;
}
function noRush(j) {
  const r = j.rides[0], spare = r.dep - r.ready;
  if (r.headway || spare < 600 || j.legs[0] !== r) return '';
  return `<p class="msg calm">${t('No rush: the next train is at {a}. Leave by {b} and you’ll arrive at the same time.', { a: clock(r.dep), b: clock(j.start + spare - 120) })}</p>`;
}
function ridersSay(j) {
  if (j.date !== result.now.date) return '';
  return `<p class="riders say">${t('What riders say now:')} ${[...new Set(j.rides.map((r) => r.line))].map((l) => riderLink(l, esc(short(l)))).join(' · ')}</p>`;
}
const hasProblem = (l) => ['warn', 'down'].includes(lineState(l).state);
let wayRound = {}; // the detour offered for each part, ready to be taken
/** The best way to avoid the lines with problems, compared with this route on a normal day. */
function detourNote(j, p) {
  const i = result.parts.indexOf(p), d = detour(planner, p, j, hasProblem, { avoid: new Set([...result.down, ...skipped]), now: result.now });
  delete wayRound[i];
  if (!d) return `<div class="note calm"><p>${t('There’s no other train route without this line right now.')}</p></div>`;
  wayRound[i] = key(d.j); d.j.fare = fares.price(d.j);
  const back = p.ask.back, diff = Math.round((back ? j.start - d.j.start : d.j.end - j.end) / 60) * 60;
  const time = diff > 0 ? t(back ? 'leave {t} earlier' : '{t} later', { t: span(diff) }) : diff < 0 ? t(back ? 'leave {t} later' : '{t} earlier', { t: span(-diff) }) : t('same time');
  return `<div class="note calm way"><p class="way-top"><b>${t('Without {x}', { x: esc(d.lines.filter((l) => j.rides.some((r) => r.line === l)).map(short).join(', ')) })}</b><b>${clock(d.j.end)}</b></p>
    <p class="sub">${[time, changesText(d.j.changes), fareText(d.j.fare)].join(' · ')}</p>${bar(d.j)}
    <p class="sub">${d.also.length ? t('This way uses {x}, which also has a problem.', { x: esc(d.also.map(short).join(', ')) }) : t('Compared with this route on a normal day. The delay may make this way faster.')}</p>
    <button class="link" type="button" data-skip="${d.lines.join()}" data-part="${i}">${t('Take this route')}</button></div>`;
}
function trouble(j, p) {
  if (j.date !== result.now.date) return '';
  const lines = [...new Set(j.rides.map((r) => r.line))], many = lines.filter(hasProblem).length > 1;
  const notes = lines.map((l) => {
    const s = lineState(l);
    if (!['warn', 'down'].includes(s.state)) return '';
    return `<div class="note ${s.state}" style="margin:0 0 16px"><p><b>${esc(short(l))}: ${esc(s.text)}.</b> ${esc(s.remark || t('Allow extra time.'))}</p>${s.notice?.kind === 'delay' ? noticeHtml(s.notice) : ''}${many ? `<button class="link" type="button" data-skip="${l}">${t('Avoid this line')}</button>` : ''}</div>`;
  }).join('');
  return notes && notes + detourNote(j, p);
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
      d.innerHTML = `<b>${esc(s.name)}</b><br>${linesOf(s).map((l) => esc(lineName(l))).join('<br>')}<br><button class="link" type="button">${t('Go from here')}</button> &nbsp; <button class="link" type="button">${t('Go to here')}</button>${stops.length < MAX_STOPS ? ` &nbsp; <button class="link" type="button">${t('Stop here')}</button>` : ''}`;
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
    const p = trips[v.trip]?.p;
    if (p) L.circleMarker(v.c, { radius: 8, color: '#fff', weight: 3, fillColor: net.lines[p.line].color, fillOpacity: 1 }).bindTooltip(`${t('{v} to {x}', { v: esc(v.label), x: esc(stopName(p.stops.at(-1))) })}<br>${esc(lineName(p.line))}, ${t('seen {t}', { t: clock(myNow(v.at).sec) })}`, { className: 'tip' }).addTo(layers.trains);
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
    if (s) addStop(onLine(stationPlace(s), line), STAYS.includes(+stay) ? +stay : 60, true);
  }
  showLines();
  const [m, date, time] = (q.get('when') ?? '').split('.');
  if (/^(depart|arrive)$/.test(m) && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) && /^([01]\d|2[0-3])[0-5]\d$/.test(time)) {
    Object.assign(chosen, { date, time: `${time.slice(0, 2)}:${time.slice(2)}`, own: true });
    $(`input[name=mode][value=${m}]`).checked = true; $('#pick').hidden = false; showChosen();
  }
}
// ---------- Language ----------
function translate() {
  document.documentElement.lang = { en: 'en', ms: 'ms', zh: 'zh-Hans' }[lang];
  for (const el of document.querySelectorAll('[data-t]')) { el.dataset.t ||= el.textContent.trim(); el.textContent = t(el.dataset.t); }
  for (const el of document.querySelectorAll('[data-tl]')) { el.setAttribute('aria-label', t(el.dataset.tl)); if (el.title) el.title = t(el.dataset.tl); }
  for (const el of document.querySelectorAll('.field input')) el.placeholder = t('Station or place');
  $('#lang').value = lang; $('#lang-now').textContent = { en: 'EN', ms: 'BM', zh: '中' }[lang];
}
function changeLang(l) {
  setLang(l); try { localStorage.setItem('thereby.lang', l); } catch { /* private browsing: applies to this visit */ }
  translate();
  if (!net) return;
  for (const x of stops) { const f = $('#' + x.id).parentElement; f.querySelector('.stay span').textContent = t('Stay for'); f.querySelectorAll('option').forEach((o) => { o.textContent = stayText(+o.value); }); }
  for (const [k, p] of Object.entries(ends)) if (p?.here) $('#' + k).value = p.name = t('My location');
  nameStops(); showLines(); if (chosen.date) showChosen(); renderStatus(); drawTrains(); result ? replan() : render();
}

// ---------- Start ----------
async function refresh() {
  if (document.hidden) return;
  const before = JSON.stringify(live?.lines);
  const told = JSON.stringify(alerts?.list);
  fetchAlerts(alertDays()).then((v) => { alerts = v; alertsError = false; }, () => { alertsError = true; }).then(() => { const changed = JSON.stringify(alerts?.list) !== told; if (changed) useFrequencies(); renderStatus(); if (changed) render(); });
  if (result && Math.abs(myNow().sec - result.now.sec) > 20) replan(); // time has moved on, whatever the feeds say
  // Each source updates the page as soon as it answers; neither waits for the other.
  await Promise.all([
    fetchStatus().then((v) => { live = v; live.got = Date.now(); liveError = false; }, () => { liveError = true; if (live && Date.now() - live.got > 900e3) live = null; }).then(() => { renderStatus(); if (JSON.stringify(live?.lines) !== before) replan(); }),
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
/** Load the newest page, replacing the browser's stored copy. */
async function update() { try { await fetch(location.pathname, { cache: 'reload' }); } catch { return; } location.reload(); }
let checked = 0;
async function checkVersion() {
  if (!BUILD || Date.now() - checked < 300e3) return;
  checked = Date.now();
  try {
    const r = await fetch(`version.txt?t=${checked}`, { cache: 'no-store' }), latest = r.ok ? (await r.text()).trim() : BUILD;
    if (latest === BUILD || !/^[\w-]+$/.test(latest)) return;
    // Nothing on screen to lose: update quietly, once. Otherwise ask.
    if (!Object.values(ends).some((p) => p && !p.here) && !document.querySelector('dialog[open]') && document.activeElement === document.body && sessionStorage.getItem('thereby.updated') !== latest) { sessionStorage.setItem('thereby.updated', latest); update(); }
    else $('#update').hidden = false;
  } catch { /* offline: try again later */ }
}
async function start() {
  // An older stored page with newer code behind it: fetch the matching page, once.
  const page = document.querySelector('meta[name=version]')?.content ?? '';
  if (BUILD && page !== BUILD) { try { if (sessionStorage.getItem('thereby.healed') !== BUILD) { sessionStorage.setItem('thereby.healed', BUILD); return update(); } } catch { /* carry on */ } }
  let known; try { known = localStorage.getItem('thereby.lang'); } catch { /* not allowed */ }
  setLang(known ?? (navigator.language || 'en').slice(0, 2)); translate();
  $('#spot').addEventListener('close', () => { delete ends['spot-place']; });
  $('#card').addEventListener('close', () => { if (sharing?.src) setTimeout(URL.revokeObjectURL, 60e3, sharing.src); });
  $('#lang').addEventListener('change', (e) => changeLang(e.target.value));
  const load = async (f) => { const r = await fetch(f); if (!r.ok) throw new Error(r.status); return r.json(); };
  let table;
  load(`data/frequency.json${BUILD && `?v=${BUILD}`}`).then((v) => { usual = Array.isArray(v) ? v : []; useFrequencies(); }, () => {}); // optional: the timetable has its own
  try { [net, table] = await Promise.all([load(`data/network.json${BUILD && `?v=${BUILD}`}`), load(`data/fares.json${BUILD && `?v=${BUILD}`}`)]); }
  catch { return say(t('The timetable didn’t load. Check your connection and reload the page.')); }
  planner = new Planner(net); useFrequencies(); fares = new Fares(net, table);
  for (const p of net.patterns) for (const t of p.trips ?? []) trips[t.id] = { p, t };
  const now = myNow();
  $('#date').min = now.date;
  // Browsers can bring back an earlier choice when you return to the page; start clean.
  $('input[name=mode][value=now]').checked = true;
  combo('from'); combo('to'); combo('spot-place');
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
    else if (b.dataset.idea) openTrip(b.dataset.idea.split(' ').map((id) => unpack({ id })), [60]);
    else if (b.dataset.open) { const [kind, i] = b.dataset.open.split(':'), x = saved.read()[kind][i]; if (x) openTrip(x.p.map(unpack), x.s); }
    else if (b.dataset.forget) { const [kind, i] = b.dataset.forget.split(':'), d = saved.read(); d[kind].splice(+i, 1); saved.write(d); render(); }
    else if ('clear' in b.dataset) { saved.write({ ...saved.read(), recent: [] }); render(); }
    else if (b.dataset.editSpot) editSpot(b.dataset.editSpot);
    else if (b.dataset.goSpot) { setEnd('to', unpack(saved.read()[b.dataset.goSpot])); if (!ends.from) $('#from').focus(); }
    else if (b.id === 'spot-remove') { saved.write({ ...saved.read(), [spot]: null }); $('#spot').close(); render(); }
    else if (b.id === 'locate-yes') { $('#locate').close(); useHere('from'); }
    else if (b.id === 'locate-no') { herePref('no'); $('#locate').close(); }
    else if (b.id === 'card-send') sendCard();
    else if (b.id === 'card-copy') copyLink();
    else if (b.id === 'card-save') saveCard();
    else if (b.id === 'card-close') $('#card').close();
    else if (b.id === 'locate-retry') retryHere();
    else if (b.id === 'locate-ok') $('#locate-help').close();
    else if (b.id === 'spot-close') $('#spot').close();
    else if ('save' in b.dataset) { const x = currentTrip(); if (x && !saved.write(saved.toggle(saved.read(), x))) toast(t('Couldn’t save on this browser.')); render(); $('[data-save]')?.focus({ preventScroll: true }); }
    else if ('share' in b.dataset) share();
    else if ('new' in b.dataset) newTrip();
    else if (b.dataset.skip) {
      b.dataset.skip.split(',').forEach((l) => skipped.add(l));
      const keep = result.parts.map((p) => p.journeys[p.open] && key(p.journeys[p.open])); if (b.dataset.part) keep[b.dataset.part] = wayRound[b.dataset.part];
      edited(b.dataset.part ? keep : []);
    }
    else if ('reset' in b.dataset) { skipped.clear(); plan(); }
    else if ('include' in b.dataset) { result.down.forEach((l) => included.add(l)); plan(); }
  });
  $('#form').addEventListener('submit', (e) => e.preventDefault());
  $('#form').addEventListener('change', (e) => { if (e.target.closest('.when, .pick')) whenChanged(e); else if (e.target.dataset.stay) { stops.find((x) => x.id === e.target.dataset.stay).stay = +e.target.value; edited(); } });
  $('#pick').addEventListener('focusout', () => { if (chosen.date) showChosen(); });
  // A tap anywhere on the box opens the picker, not only its small icon.
  for (const id of ['date', 'time']) $('#' + id).addEventListener('click', (e) => { if (matchMedia('(pointer:coarse)').matches) try { e.target.showPicker(); } catch { /* already open, or not supported */ } });
  $('#swap').addEventListener('click', reverse);
  $('#here').addEventListener('click', () => useHere('from'));
  const typed = ['from', 'to'].filter((k) => $('#' + k).value.trim()); // typed while the timetable was loading
  loadUrl(); nameStops(); view(matchMedia('(max-width:860px)').matches ? 'plan' : 'map'); renderStatus(); fresh = true; plan();
  for (const k of typed) if (!ends[k] && document.activeElement === $('#' + k)) $('#' + k).dispatchEvent(new Event('input'));
  offerHere();
  refresh(); checkVersion();
  $('#update').addEventListener('click', update);
  for (const e of ['online', 'offline']) addEventListener(e, () => { render(); if (e === 'online') refresh(); });
  // Keep a copy for next time, once everything needed now has loaded.
  if (BUILD && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  setInterval(() => { refresh(); if (!document.hidden) checkVersion(); }, 60e3);
  document.addEventListener('visibilitychange', () => {
    refresh();
    if (document.hidden) return;
    checkVersion(); helpDone();
    // Back after a while: you may have moved.
    if (ends.from?.here && Date.now() - hereAt > 180e3) useHere('from', true);
  });
}
start();
