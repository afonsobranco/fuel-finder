import * as C from './core.js';

/* ---------- Storage (prefixed keys: the origin is shared with other tools) ---------- */
const K = {
  prefs: 'fuel-finder-prefs', favs: 'fuel-finder-favs', place: 'fuel-finder-place',
  last: 'fuel-finder-last', theme: 'fuel-finder-theme', fuels: 'fuel-finder-fuels', osm: 'fuel-finder-osm',
};
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
};
const readJSON = k => { try { const s = store.get(k); return s ? JSON.parse(s) : null; } catch (e) { return null; } };
const writeJSON = (k, v) => store.set(k, JSON.stringify(v));

let fuels = C.FUELS;
const cachedFuels = readJSON(K.fuels);
if (cachedFuels && Array.isArray(cachedFuels.list)) fuels = C.fuelsFromApi(cachedFuels.list) || fuels;

const prefs = Object.assign({ fuel: C.DEFAULT_FUEL, radius: 5, sort: 'price', showOld: false, view: 'list' }, readJSON(K.prefs) || {});
if (!C.RADII.includes(prefs.radius)) prefs.radius = 5;
if (prefs.sort !== 'distance') prefs.sort = 'price';
if (prefs.view !== 'map') prefs.view = 'list';
let favs = C.normaliseFavs(readJSON(K.favs));
let place = readJSON(K.place);
if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) place = null;
const savePrefs = () => writeJSON(K.prefs, { fuel: prefs.fuel, radius: prefs.radius, sort: prefs.sort, showOld: prefs.showOld, view: prefs.view });
const saveFavs = () => writeJSON(K.favs, favs);
const savePlace = () => (place ? writeJSON(K.place, place) : store.del(K.place));

/* ---------- Helpers ---------- */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = id => `<svg class="i" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const fuelById = id => fuels.find(f => f.id === id) || C.FUELS.find(f => f.id === id) || fuels[0];
const curFuel = () => fuelById(prefs.fuel);
const unit = () => C.unitLabel(curFuel().unit);
const isFav = id => favs.some(f => f.id === id);

/* ---------- Toast ---------- */
let toastTimer;
function toast(msg, action, label = 'Undo') {
  const el = $('#toast'), btn = $('#toast-act');
  $('#toast-msg').textContent = msg;
  btn.hidden = !action; btn.textContent = label;
  btn.onclick = () => { el.hidden = true; action && action(); };
  const top = [...document.querySelectorAll('dialog[open]')].pop();
  (top || document.body).appendChild(el);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, action ? 5000 : 4000);
}
function hideToast() { clearTimeout(toastTimer); $('#toast').hidden = true; }

/* ---------- Theme ---------- */
function themeChoice() { const t = store.get(K.theme); return t === 'light' || t === 'dark' ? t : 'system'; }
function effectiveDark() { const c = themeChoice(); return c === 'dark' || (c === 'system' && matchMedia('(prefers-color-scheme: dark)').matches); }
function applyTheme(choice) {
  if (choice === 'system') { store.del(K.theme); delete document.documentElement.dataset.theme; }
  else { store.set(K.theme, choice); document.documentElement.dataset.theme = choice; }
  renderThemeUi();
}
function renderThemeUi() {
  const dark = effectiveDark(), b = $('#theme-btn');
  b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  b.title = b.getAttribute('aria-label');
  b.innerHTML = icon(dark ? 'sun' : 'moon');
  const c = themeChoice();
  $$('#theme-seg button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.themeChoice === c)));
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => {
    if (c === 'system') m.content = m.media.includes('dark') ? '#14110f' : '#f7f5f2';
    else m.content = c === 'dark' ? '#14110f' : '#f7f5f2';
  });
  if (mapCtl) mapCtl.setDark(dark);
}
$('#theme-btn').addEventListener('click', () => applyTheme(effectiveDark() ? 'light' : 'dark'));
$$('#theme-seg button').forEach(b => b.addEventListener('click', () => applyTheme(b.dataset.themeChoice)));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', renderThemeUi);

/* ---------- DGEG requests, cached ----------
   Answers are kept in Cache Storage with the time they were fetched. A fresh one (under 15 min)
   is reused without asking DGEG; an older one is only used when DGEG can't be reached. */
const DATA_CACHE = 'fuel-finder-data';
const mem = new Map();
const lastAsked = new Map();

async function readCached(url) {
  if (mem.has(url)) return mem.get(url);
  try {
    const c = await caches.open(DATA_CACHE);
    const r = await c.match(url);
    if (!r) return null;
    const v = await r.json();
    if (v && Number.isFinite(v.at)) { mem.set(url, v); return v; }
  } catch (e) { /* no Cache Storage (private mode): memory only */ }
  return null;
}
async function writeCached(url, v) {
  mem.set(url, v);
  try { const c = await caches.open(DATA_CACHE); await c.put(url, new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })); } catch (e) { /* ignore */ }
}
function fetchJSON(url, ms = 20000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return fetch(url, { signal: ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'strict-origin' })
    .then(r => { if (!r.ok) throw new Error(`DGEG answered ${r.status}`); return r.json(); })
    .finally(() => clearTimeout(timer));
}
/* Returns { data, at, stale, error }. Simultaneous calls for the same URL share one request. */
const inFlight = new Map();
function getDGEG(url, opts = {}) {
  if (inFlight.has(url)) return inFlight.get(url);
  const p = getDGEGOnce(url, opts).finally(() => inFlight.delete(url));
  inFlight.set(url, p);
  return p;
}
async function getDGEGOnce(url, { force = false } = {}) {
  const cached = await readCached(url);
  const now = Date.now();
  const recentlyAsked = now - (lastAsked.get(url) || 0) < C.REFRESH_GAP_MS;
  if (cached && (now - cached.at < C.FRESH_MS) && (!force || recentlyAsked)) return { data: cached.data, at: cached.at, stale: false };
  if (!navigator.onLine && cached) return { data: cached.data, at: cached.at, stale: true, error: 'offline' };
  try {
    lastAsked.set(url, now);
    const body = await fetchJSON(url);
    const data = C.unwrap(body);
    const v = { at: Date.now(), data };
    await writeCached(url, v);
    return { data, at: v.at, stale: false };
  } catch (err) {
    if (cached) return { data: cached.data, at: cached.at, stale: true, error: navigator.onLine ? 'unreachable' : 'offline' };
    throw err;
  }
}

/* District list (station bounding boxes) and the offline place list, loaded on first use. */
let placesMod = null;
const loadPlaces = () => placesMod || (placesMod = import('./places.js'));

/* ---------- Fuel picker ---------- */
function renderFuelSelect() {
  const sel = $('#fuel');
  if (!fuels.some(f => f.id === prefs.fuel)) prefs.fuel = fuels[0].id;
  sel.innerHTML = fuels.map(f => `<option value="${f.id}">${esc(f.name)}${f.en ? ` (${esc(f.en)})` : ''}</option>`).join('');
  sel.value = String(prefs.fuel);
}
$('#fuel').addEventListener('change', e => {
  prefs.fuel = Number(e.target.value); savePrefs();
  runSearch(); renderFavs();
});
async function refreshFuelList() {
  const c = readJSON(K.fuels);
  if (c && Date.now() - c.at < 7 * 864e5) return;
  try {
    const list = C.unwrap(await fetchJSON(C.fuelsUrl()));
    const parsed = C.fuelsFromApi(list);
    if (!parsed) return;
    writeJSON(K.fuels, { at: Date.now(), list });
    fuels = parsed;
    renderFuelSelect();
  } catch (e) { /* keep the built-in list */ }
}

/* ---------- Radius and sort ---------- */
function renderSegs() {
  $('#radius-seg').innerHTML = C.RADII.map(r => `<button type="button" data-r="${r}" aria-pressed="${r === prefs.radius}">${r} km</button>`).join('');
  $$('#sort-seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sort === prefs.sort)));
}
$('#radius-seg').addEventListener('click', e => {
  const b = e.target.closest('button[data-r]'); if (!b) return;
  prefs.radius = Number(b.dataset.r); savePrefs(); renderSegs(); runSearch();
});
$('#sort-seg').addEventListener('click', e => {
  const b = e.target.closest('button[data-sort]'); if (!b) return;
  prefs.sort = b.dataset.sort; savePrefs(); renderSegs(); renderResults();
});

/* ---------- Location ---------- */
function renderWhere() {
  const el = $('#where');
  if (!place) { el.innerHTML = ''; return; }
  let txt;
  if (place.kind === 'gps') txt = `<b>Your location</b> <span>· ${place.acc ? `±${place.acc < 1000 ? Math.round(place.acc) + ' m' : C.fmtKm(place.acc / 1000)} · ` : ''}${C.hhmm(place.at)}${C.daysBetween(place.at) ? ', ' + C.fmtWhen(place.at).split(',')[0] : ''}</span>`;
  else txt = `<b>${esc(place.label)}</b>${place.approx ? ' <span>· approximate centre</span>' : ''}`;
  el.innerHTML = `${icon(place.kind === 'gps' ? 'locate' : 'pin')}<span>${txt}</span>`;
}
function setPlace(p, { search = true } = {}) {
  place = p; savePlace(); renderWhere();
  if (search) formOpen = false; // got a place: fold the form away so the results are in view
  renderFormSum();
  if (search) runSearch();
}
function placeError(msg) {
  const e = $('#place-err');
  e.textContent = msg || '';
  $('#place').setAttribute('aria-invalid', msg ? 'true' : 'false');
  if (msg) setFormOpen(true);
}

/* ---------- Search form: a one-line summary once there is a place (tap to edit) ---------- */
let formOpen = false;
function setFormOpen(v) {
  formOpen = v;
  renderFormSum();
}
function renderFormSum() {
  const card = $('#search-card'), b = $('#form-sum');
  const has = !!place;
  card.classList.toggle('has-sum', has);
  card.classList.toggle('open', has && formOpen);
  b.hidden = !has;
  b.setAttribute('aria-expanded', String(has && formOpen));
  if (!has) return;
  const where = place.kind === 'gps' ? 'Your location' : place.label;
  const text = `${curFuel().name} · ${where} · ${prefs.radius} km · ${prefs.sort === 'price' ? 'by price' : 'by distance'}`;
  $('#form-sum-text').textContent = text;
  $('#form-sum-edit').textContent = formOpen ? 'Done' : 'Edit';
  b.setAttribute('aria-label', `${formOpen ? 'Hide' : 'Edit'} search: ${text}`);
}
$('#form-sum').addEventListener('click', () => setFormOpen(!formOpen));

let locating = false;
function locate({ quiet = false } = {}) {
  if (!('geolocation' in navigator)) { if (!quiet) placeError('This browser cannot share your location. Type a place instead.'); return; }
  if (locating) return;
  locating = true;
  const btn = $('#gps-btn'); btn.disabled = true;
  if (!quiet) $('#where').innerHTML = `${icon('locate')}<span>Finding your location…</span>`;
  navigator.geolocation.getCurrentPosition(pos => {
    locating = false; btn.disabled = false; placeError('');
    const { latitude: lat, longitude: lon, accuracy } = pos.coords;
    const moved = !place || place.kind !== 'gps' || C.distanceKm(place.lat, place.lon, lat, lon) > 0.15;
    $('#place').value = '';
    setPlace({ kind: 'gps', lat, lon, acc: Math.round(accuracy), at: Date.now(), label: 'Your location' }, { search: moved || !lastResults });
  }, err => {
    locating = false; btn.disabled = false;
    renderWhere();
    if (quiet) return;
    placeError(err.code === 1 ? 'Location permission is off for this site. Allow it in the browser settings, or type a place.'
      : 'Couldn\'t get your location just now. Try again, or type a place.');
  }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
}
$('#gps-btn').addEventListener('click', () => locate());

/* Place search: offline list first; OpenStreetMap only when the user asks for it. */
let suggItems = [];
let suggSel = -1;
const placeInput = $('#place');
function closeSugg() { $('#sugg').hidden = true; placeInput.setAttribute('aria-expanded', 'false'); placeInput.removeAttribute('aria-activedescendant'); suggSel = -1; }
async function updateSugg() {
  const q = placeInput.value.trim();
  placeError('');
  if (q.length < 2 && !C.postcode4(q)) { closeSugg(); suggItems = []; return; }
  const { PLACES } = await loadPlaces();
  if (placeInput.value.trim() !== q) return;
  const matches = C.matchPlaces(q, PLACES, 6);
  suggItems = matches.map(m => ({ type: 'place', place: m }));
  if (q.length >= 3) suggItems.push({ type: 'osm', q });
  renderSugg();
}
function renderSugg() {
  const ul = $('#sugg');
  if (!suggItems.length) { closeSugg(); return; }
  ul.innerHTML = suggItems.map((it, i) => it.type === 'osm'
    ? `<li role="option" id="sg-${i}" class="osm" data-i="${i}" aria-selected="${i === suggSel}">${icon('search')}<span style="flex:1">Search OpenStreetMap for “${esc(it.q)}”</span></li>`
    : `<li role="option" id="sg-${i}" data-i="${i}" aria-selected="${i === suggSel}"><span>${esc(it.place.name)}</span><small>${esc(it.place.kind === 'm' ? 'municipality' : it.place.kind === 'p' ? 'postcode · ' + it.place.muni : it.place.muni)}</small></li>`).join('');
  ul.hidden = false;
  placeInput.setAttribute('aria-expanded', 'true');
  if (suggSel >= 0) placeInput.setAttribute('aria-activedescendant', 'sg-' + suggSel); else placeInput.removeAttribute('aria-activedescendant');
}
function pickSugg(i) {
  const it = suggItems[i]; if (!it) return;
  closeSugg();
  if (it.type === 'osm') { osmSearch(it.q); return; }
  const p = it.place;
  placeInput.value = p.name;
  placeInput.blur();
  setPlace({ kind: 'place', lat: p.lat, lon: p.lon, label: p.label, approx: true, at: Date.now() });
}
async function submitPlace() {
  const q = placeInput.value.trim();
  if (!q) { placeError('Type a place or a postcode, or use your location.'); return; }
  if (suggSel >= 0) { pickSugg(suggSel); return; }
  // The dropdown shows only "Search OpenStreetMap for …": Enter chooses it.
  if (!$('#sugg').hidden && suggItems.length === 1 && suggItems[0].type === 'osm' && suggItems[0].q === q) { pickSugg(0); return; }
  const { PLACES } = await loadPlaces();
  const m = C.matchPlaces(q, PLACES, 1)[0];
  if (m) { suggItems = [{ type: 'place', place: m }]; pickSugg(0); return; }
  if (C.postcode4(q)) { placeError(`No stations are listed in postcode area ${C.postcode4(q)}. Try a nearby town, or search OpenStreetMap.`); suggItems = [{ type: 'osm', q }]; renderSugg(); return; }
  suggItems = [{ type: 'osm', q }]; suggSel = 0; renderSugg();
  placeError('Not in the built-in list of towns. Search OpenStreetMap instead?');
}
let suggTimer;
placeInput.addEventListener('input', () => { clearTimeout(suggTimer); suggSel = -1; suggTimer = setTimeout(updateSugg, 120); });
placeInput.addEventListener('focus', () => { loadPlaces(); if (placeInput.value.trim()) updateSugg(); });
placeInput.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if ($('#sugg').hidden || !suggItems.length) return;
    e.preventDefault();
    suggSel = (suggSel + (e.key === 'ArrowDown' ? 1 : -1) + suggItems.length) % suggItems.length;
    renderSugg();
  } else if (e.key === 'Enter') { e.preventDefault(); submitPlace(); }
  else if (e.key === 'Escape') closeSugg();
});
$('#sugg').addEventListener('mousedown', e => e.preventDefault()); // keep focus in the field
$('#sugg').addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li) pickSugg(Number(li.dataset.i)); });
$('#place-go').addEventListener('click', submitPlace);
document.addEventListener('click', e => { if (!e.target.closest('.search')) closeSugg(); });

/* OpenStreetMap Nominatim: one request per explicit search, at most one per second, answers cached on the device.
   Usage policy: https://operations.osmfoundation.org/policies/nominatim/ */
let lastOsm = 0;
async function osmSearch(q) {
  const key = C.normText(q);
  const cache = readJSON(K.osm) || {};
  let hit = cache[key];
  if (!hit) {
    if (!navigator.onLine) { placeError('You\'re offline. Use a town from the built-in list or your location.'); return; }
    const wait = 1100 - (Date.now() - lastOsm);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastOsm = Date.now();
    $('#where').innerHTML = `${icon('search')}<span>Searching OpenStreetMap…</span>`;
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=pt&accept-language=pt-PT&q=${encodeURIComponent(q)}`;
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
      const res = await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin' }).finally(() => clearTimeout(t));
      if (!res.ok) throw new Error(String(res.status));
      const list = await res.json();
      const r = Array.isArray(list) && list[0];
      hit = r ? { lat: Number(r.lat), lon: Number(r.lon), label: String(r.display_name || q).split(',').slice(0, 2).join(',').trim() } : { none: true };
      const keys = Object.keys(cache);
      if (keys.length >= 40) delete cache[keys[0]];
      cache[key] = hit; writeJSON(K.osm, cache);
    } catch (e) {
      renderWhere();
      placeError('OpenStreetMap search didn\'t answer. Try again, use a town name, or your location.');
      return;
    }
  }
  if (hit.none || !Number.isFinite(hit.lat)) { renderWhere(); placeError(`OpenStreetMap found nothing in Portugal for “${q}”.`); return; }
  if (!C.inMainland(hit.lat, hit.lon)) { renderWhere(); placeError(`“${hit.label}” is outside mainland Portugal, which is all DGEG covers.`); return; }
  placeError('');
  placeInput.blur();
  setPlace({ kind: 'osm', lat: hit.lat, lon: hit.lon, label: hit.label, at: Date.now() });
}

/* ---------- Search ---------- */
let lastResults = null;     // { fuelId, lat, lon, radius, at, stale, error, stations }
let searchSeq = 0;
let searching = false;
let slowTimer = null, slow = false, scrollWhenDone = false;
const SLOW_MS = 3000;

function sameQuery(r) {
  return r && place && r.fuelId === prefs.fuel && r.radius === prefs.radius && Math.abs(r.lat - place.lat) < 1e-6 && Math.abs(r.lon - place.lon) < 1e-6;
}

async function runSearch({ force = false } = {}) {
  if (!place) { renderResults(); return; }
  const seq = ++searchSeq;
  const fuel = curFuel();
  const q = { fuelId: fuel.id, lat: place.lat, lon: place.lon, radius: prefs.radius };
  if (!C.inMainland(q.lat, q.lon)) {
    lastResults = { ...q, at: Date.now(), stations: [], outside: true };
    renderResults(); return;
  }
  searching = true;
  clearTimeout(slowTimer); slow = false;
  if (!sameQuery(lastResults)) {
    lastResults = null;
    scrollWhenDone = true;
    slowTimer = setTimeout(() => { if (searching && seq === searchSeq && !lastResults) { slow = true; renderResults(); } }, SLOW_MS);
  }
  renderResults();
  try {
    const { DISTRICTS } = await loadPlaces();
    const ids = C.districtsFor(q.lat, q.lon, q.radius, DISTRICTS);
    let all = [], oldest = Infinity, stale = false, error = null;
    for (const id of ids) {
      const r = await getDGEG(C.searchUrl(fuel.id, id), { force });
      if (!Array.isArray(r.data)) throw new Error('Unexpected answer from DGEG');
      all = all.concat(r.data.map(C.normaliseStation).filter(Boolean));
      oldest = Math.min(oldest, r.at);
      if (r.stale) { stale = true; error = r.error; }
    }
    if (seq !== searchSeq) return;
    const stations = C.nearby(all, q.lat, q.lon, q.radius);
    lastResults = { ...q, at: Number.isFinite(oldest) ? oldest : Date.now(), stale, error, stations };
    // Saved for offline use, with only the fields the list needs (the origin's storage is shared with other tools)
    const keep = ({ id, name, brand, address, locality, municipality, lat, lon, price, updated, updatedText, dist }) =>
      ({ id, name, brand, address, locality, municipality, lat, lon, price, updated, updatedText, dist });
    writeJSON(K.last, { ...lastResults, stations: stations.map(keep) });
  } catch (err) {
    if (seq !== searchSeq) return;
    const saved = readJSON(K.last);
    if (saved && sameQuery(saved)) lastResults = { ...saved, stale: true, error: navigator.onLine ? 'unreachable' : 'offline' };
    else lastResults = { ...q, failed: true, error: navigator.onLine ? 'unreachable' : 'offline', message: String(err && err.message || err) };
  } finally {
    if (seq === searchSeq) {
      searching = false; clearTimeout(slowTimer); slow = false;
      renderResults();
      if (scrollWhenDone) { scrollWhenDone = false; scrollToResults(); }
    }
  }
}
/* On a one-column layout, bring the results into view when they arrive (if they start well below the top). */
function scrollToResults() {
  if (matchMedia('(min-width: 900px)').matches) return;
  const box = $('#results'), r = box.getBoundingClientRect();
  if (r.top > innerHeight * 0.45 || r.top < 0) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('#results-wrap').scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }
}

/* ---------- Results ---------- */
function stationRow(s, { best = false, diff = null, fav = isFav(s.id) } = {}) {
  const age = C.priceAge(s.updated);
  const when = s.updated ? `${C.fmtWhen(s.updated)} (${C.ago(s.updated)})` : (s.updatedText || 'unknown');
  const stale = C.isStale(s.updated);
  const staleTxt = stale ? `<span class="pill stale" title="Last updated ${age.days} days ago">Stale</span>` : '';
  const oldTxt = age.level === 'old' ? `<span class="old">${icon('alert')} Not updated for ${age.days} days</span>` : age.level === 'unknown' ? `<span class="old">${icon('alert')} Update time unknown</span>` : '';
  const name = s.brand && !s.name.toLowerCase().includes(s.brand.toLowerCase()) ? `${s.brand} · ${s.name}` : s.name;
  const addr = [s.address, s.locality].filter(Boolean).join(', ');
  return `<li class="st${best ? ' first' : ''}${stale ? ' stale' : ''}" data-id="${s.id}">
    <a class="st-main" href="${esc(C.directionsUrl(s, IOS))}" target="_blank" rel="noopener" aria-label="${esc(`${C.fmtPrice(s.price)} euros per ${unit() === 'L' ? 'litre' : unit()} at ${name}, ${s.dist != null ? C.fmtKm(s.dist) + ' away. ' : ''}${stale ? `Price not updated for ${age.days} days. ` : ''}Opens directions in your maps app.`)}">
      <div class="st-price"><b>${C.fmtPrice(s.price)}</b><small>€/${esc(unit())}</small>${diff != null ? `<span class="diff">${diff === 0 ? '' : C.fmtDiff(diff)}</span>` : ''}</div>
      <div class="st-info">
        <div class="st-name">${esc(name)} ${best ? '<span class="pill best">Cheapest</span>' : ''}</div>
        <div class="st-addr">${esc(addr)}</div>
        <div class="st-meta">${s.dist != null ? `<span class="dist">${icon('nav')} ${C.fmtKm(s.dist)}</span>` : ''}<span>${icon('clock')} Updated ${esc(when)}</span>${staleTxt}${oldTxt}<span class="dir-hint" aria-hidden="true">Directions ↗</span></div>
      </div>
    </a>
    <button type="button" class="star-btn" data-star="${s.id}" aria-pressed="${fav}" aria-label="${fav ? 'Remove from' : 'Add to'} favourites: ${esc(name)}" title="${fav ? 'Remove from favourites' : 'Add to favourites'}">${icon('star')}</button>
  </li>`;
}

function statusBanner(r) {
  if (!r) return '';
  if (r.stale) {
    const why = r.error === 'offline' ? 'You\'re offline' : 'DGEG couldn\'t be reached';
    return `<div class="banner warn">${icon(r.error === 'offline' ? 'offline' : 'alert')}<div><strong>${why}.</strong> These are the results saved on ${esc(C.fmtWhen(r.at))} (${esc(C.ago(r.at))}). Prices may have changed since.
      <div><button type="button" class="btn small" data-refresh>${icon('refresh')}Try again</button></div></div></div>`;
  }
  return '';
}

function renderResults() {
  const box = $('#results'), st = $('#status');
  renderViewBar();
  renderFormSum();
  unmountMap(); // put back below only if this render shows results in the Map view
  if (!place) {
    st.innerHTML = '';
    box.innerHTML = `<div class="welcome"><div class="big-ic">${icon('pump')}</div><h2>Cheapest fuel near you</h2>
      <p>Official prices that every station in mainland Portugal reports to DGEG. Use your location, or type a town or postcode.</p>
      <div class="btn-row" style="justify-content:center"><button type="button" class="btn primary" data-locate>${icon('locate')}Use my location</button></div></div>`;
    return;
  }
  const r = lastResults;
  if (!r) {
    st.innerHTML = '';
    box.innerHTML = `${slow ? `<div class="slow-note" role="status">${icon('clock')}<span><b>DGEG is slow, still loading…</b> The official price list can take up to 15 seconds. Hang on.</span></div>` : ''}<div class="skeleton" aria-label="Loading prices"><div></div><div></div><div></div></div>`;
    return;
  }
  if (r.outside) {
    st.innerHTML = '';
    box.innerHTML = `<div class="empty"><b>Outside mainland Portugal</b>DGEG only lists stations in mainland Portugal. Pick a place there.</div>`;
    return;
  }
  if (r.failed) {
    st.innerHTML = '';
    box.innerHTML = `<div class="empty"><b>${r.error === 'offline' ? 'You\'re offline' : 'Couldn\'t reach DGEG'}</b>
      ${r.error === 'offline' ? 'There are no saved results for this search yet. Connect and try again.' : 'DGEG\'s price service didn\'t answer. Try again in a moment.'}
      <div class="btn-row" style="justify-content:center;margin-top:12px"><button type="button" class="btn" data-refresh>${icon('refresh')}Try again</button></div></div>`;
    return;
  }
  st.innerHTML = statusBanner(r);
  const fuel = fuelById(r.fuelId);
  const { current, old } = C.splitByAge(r.stations);
  const shown = C.sortStations(prefs.showOld ? r.stations : current, prefs.sort);
  const sum = C.summary(current);
  const cheapestId = sum ? C.sortStations(current, 'price')[0].id : null;
  const checked = `<div class="checked"><span>${icon('clock').replace('class="i"', 'class="i" style="width:15px;height:15px;vertical-align:-3px"')} ${searching ? 'Checking DGEG…' : `Checked ${esc(C.daysBetween(r.at) ? C.fmtWhen(r.at) : C.hhmm(r.at))} · ${esc(C.ago(r.at))}`}</span>
    <button type="button" class="btn ghost" data-refresh ${searching ? 'disabled' : ''}>${icon('refresh')}Refresh</button></div>`;
  const head = `<div class="card-pad" style="padding-bottom:10px"><div class="card-h" style="margin:0"><h2>${esc(fuel.name)}</h2><span class="aside">${current.length} station${current.length === 1 ? '' : 's'} within ${r.radius} km</span></div></div>`;
  const sumHtml = sum ? `<div class="sum" style="border-top:1px solid var(--border)">
      <div class="best"><div class="lbl">Cheapest</div><div class="val">${C.fmtPrice(sum.min)}<small>€/${esc(C.unitLabel(fuel.unit))}</small></div></div>
      <div><div class="lbl">Median</div><div class="val">${C.fmtPrice(sum.median)}</div></div>
      <div><div class="lbl">Dearest</div><div class="val">${C.fmtPrice(sum.max)}</div></div></div>` : '';
  let list;
  if (!r.stations.length) {
    list = `<div class="empty"><b>No stations within ${r.radius} km</b>DGEG lists no station selling ${esc(fuel.name)} this close. ${r.radius < 25 ? 'Try a wider radius.' : 'Try another fuel or place.'}</div>`;
  } else if (!shown.length) {
    list = `<div class="empty"><b>No current prices within ${r.radius} km</b>${old.length} station${old.length === 1 ? ' hasn\'t' : 's haven\'t'} updated ${esc(fuel.name)} for ${C.OLD_DAYS} days or more.</div>`;
  } else {
    const min = sum ? sum.min : null;
    list = `<ul class="st-list">${shown.map(s => stationRow(s, { best: s.id === cheapestId, diff: min != null && C.priceAge(s.updated).level === 'ok' && s.id !== cheapestId ? s.price - min : null })).join('')}</ul>`;
  }
  const foot = old.length ? `<div class="list-foot"><span>${prefs.showOld
      ? `Showing ${old.length} older price${old.length === 1 ? '' : 's'} (not updated for ${C.OLD_DAYS}+ days), flagged. They don't count towards cheapest and median.`
      : `${old.length} station${old.length === 1 ? '' : 's'} hidden: price not updated for ${C.OLD_DAYS} days or more.`}</span>
      <button type="button" class="btn small" data-toggle-old>${prefs.showOld ? 'Hide them' : 'Show them'}</button></div>` : '';
  if (prefs.view === 'map') {
    box.innerHTML = head + sumHtml + checked + (shown.length ? '' : `<div style="border-top:1px solid var(--border)">${list}</div>`) + '<div id="map-slot"></div>' + foot;
    mountMap({ r, shown, cheapestId, sum });
  } else {
    box.innerHTML = head + sumHtml + checked + `<div style="border-top:1px solid var(--border)">${list}</div>` + foot;
  }
}

/* ---------- Map view (MapLibre and map.js load only when it's opened) ---------- */
let mapCtl = null, mapLoading = null, mapProblem = null, mapData = null, selectedId = null;

function renderViewBar() {
  $('#view-bar').hidden = !place;
  $$('#view-seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === prefs.view)));
  $('#view-hint').textContent = prefs.view === 'map' ? 'Tap a station for details' : '';
}
function setView(v) {
  if (v === prefs.view) return;
  prefs.view = v; savePrefs(); hideToast();
  if (v === 'list') selectedId = null;
  renderResults();
}
$('#view-seg').addEventListener('click', e => { const b = e.target.closest('button[data-view]'); if (b) setView(b.dataset.view); });

function unmountMap() {
  const w = $('#map-wrap');
  if (w.parentElement.id !== 'map-home') $('#map-home').append(w);
}
function mountMap(d) {
  const slot = $('#map-slot');
  if (!slot) return;
  slot.append($('#map-wrap'));
  mapData = d;
  if (selectedId != null && !d.shown.some(s => s.id === selectedId)) selectedId = null;
  renderSheet(); renderMapMsg(); renderMapNote();
  ensureMap().then(() => { if (mapCtl && $('#map-slot')) { requestAnimationFrame(() => mapCtl.resize()); pushMapData(); } });
}
function pushMapData() {
  if (!mapCtl || !mapData) return;
  const { r, shown, cheapestId, sum } = mapData;
  const isOld = s => C.priceAge(s.updated).level !== 'ok';
  mapCtl.update({
    stations: shown.map(s => ({ id: s.id, lat: s.lat, lon: s.lon, price: s.price, old: isOld(s) })),
    place: { lat: r.lat, lon: r.lon, kind: place ? place.kind : 'place' }, radius: r.radius,
    cheapestId, min: sum ? sum.min : 0, max: sum ? sum.max : 0,
    favIds: new Set(favs.map(f => f.id)),
    labelFor: s => C.fmtPrice(s.price) + (s.old ? ' (old)' : ''),
    fitKey: [r.fuelId, r.lat, r.lon, r.radius, prefs.showOld].join('|'),
    selected: selectedId,
  });
  // A refit (new fuel, place or radius) can leave the open station under the sheet.
  const sh = $('#map-sheet');
  if (selectedId != null && !sh.hidden) mapCtl.reveal(selectedId, sh.offsetHeight + 30);
}
function ensureMap() {
  if (mapCtl) return Promise.resolve();
  if (mapLoading) return mapLoading;
  if (mapProblem === 'webgl') return Promise.resolve();
  if (!navigator.onLine) { mapProblem = 'offline'; renderMapMsg(); return Promise.resolve(); }
  mapLoading = (async () => {
    try {
      const M = await import('./map.js');
      mapCtl = await M.createMap($('#map'), {
        dark: effectiveDark(),
        onSelect: id => { selectedId = id; renderSheet(); },
        onProblem: kind => { mapProblem = kind === 'webgl' ? 'webgl' : (navigator.onLine ? 'style' : 'offline'); renderMapMsg(); },
        onReady: () => { if (mapProblem && mapProblem !== 'webgl') { mapProblem = null; renderMapMsg(); } renderMapNote(); },
      });
    } catch (e) {
      mapProblem = navigator.onLine ? 'style' : 'offline';
      renderMapMsg();
    } finally { mapLoading = null; }
  })();
  return mapLoading;
}
function retryMap() {
  if (mapCtl && !mapCtl.ready) { mapCtl.remove(); mapCtl = null; }
  mapProblem = null; renderMapMsg();
  ensureMap().then(() => { if (mapCtl && $('#map-slot')) { mapCtl.resize(); pushMapData(); } });
}
function renderMapMsg() {
  const el = $('#map-msg');
  if (!mapProblem) { el.hidden = true; el.innerHTML = ''; return; }
  const [title, body] = {
    offline: ['The map needs a connection', 'You\'re offline. The list still shows the last prices it loaded, with their age.'],
    style: ['The map didn\'t load', 'The map service didn\'t answer. Check your connection and try again, or use the list.'],
    webgl: ['This browser can\'t draw the map', 'The map needs WebGL, which is off or not supported here. The list has the same stations.'],
  }[mapProblem];
  el.innerHTML = `<div><div class="big-ic">${icon(mapProblem === 'offline' ? 'offline' : 'map')}</div><b>${title}</b>${body}
    <div class="btn-row"><button type="button" class="btn primary" data-view-list>${icon('list')}Show the list</button>${mapProblem !== 'webgl' ? `<button type="button" class="btn" data-map-retry>${icon('refresh')}Try again</button>` : ''}</div></div>`;
  el.hidden = false;
}
function renderMapNote() {
  const n = $('#map-note');
  const show = !navigator.onLine && !!mapCtl && mapCtl.ready && !mapProblem;
  n.hidden = !show;
  n.textContent = show ? 'Offline: only parts of the map already loaded can show.' : '';
}
function renderSheet() {
  const el = $('#map-sheet'), d = mapData;
  const s = d && selectedId != null ? d.shown.find(x => x.id === selectedId) : null;
  $('#map-fit').hidden = !!s;
  if (!s) { el.hidden = true; el.innerHTML = ''; return; }
  const min = d.sum ? d.sum.min : null;
  const current = C.priceAge(s.updated).level === 'ok';
  el.innerHTML = `<button type="button" class="sheet-close" data-sheet-close aria-label="Close station details">${icon('x')}</button>
    <ul class="st-list">${stationRow(s, { best: s.id === d.cheapestId, diff: min != null && current && s.id !== d.cheapestId ? s.price - min : null })}</ul>
    <div class="go-dir"><a class="btn primary" href="${esc(C.directionsUrl(s, IOS))}" target="_blank" rel="noopener">${icon('nav')}Directions</a></div>`;
  el.hidden = false;
  if (mapCtl && mapCtl.reveal) mapCtl.reveal(s.id, el.offsetHeight + 30);
}
$('#map-wrap').addEventListener('click', e => {
  if (e.target.closest('[data-sheet-close]')) { selectedId = null; renderSheet(); if (mapCtl) mapCtl.select(null); return; }
  if (e.target.closest('[data-view-list]')) { setView('list'); return; }
  if (e.target.closest('[data-map-retry]')) { retryMap(); return; }
  if (e.target.closest('#map-fit')) { if (mapCtl) mapCtl.fit(); }
});
window.addEventListener('offline', renderMapNote);
window.addEventListener('online', () => {
  renderMapNote();
  if (prefs.view === 'map' && mapProblem && mapProblem !== 'webgl' && $('#map-slot')) retryMap();
});

$('#results-wrap').addEventListener('click', e => {
  if (e.target.closest('[data-refresh]')) { runSearch({ force: true }); return; }
  if (e.target.closest('[data-locate]')) { locate(); return; }
  if (e.target.closest('[data-toggle-old]')) { prefs.showOld = !prefs.showOld; savePrefs(); renderResults(); return; }
});

/* ---------- Favourites ---------- */
function toggleFav(id) {
  const i = favs.findIndex(f => f.id === id);
  if (i >= 0) {
    const removed = favs[i];
    favs.splice(i, 1); saveFavs();
    toast(`Removed ${removed.brand || removed.name} from favourites`, () => { favs.splice(Math.min(i, favs.length), 0, removed); saveFavs(); renderFavs(); renderResults(); });
  } else {
    const s = (lastResults?.stations || []).find(x => x.id === id) || favDetails.get(id)?.station;
    if (!s) return;
    if (favs.length >= C.MAX_FAVS) { toast(`You can keep up to ${C.MAX_FAVS} favourites`); return; }
    favs.push(C.favFromStation(s)); saveFavs();
    toast('Added to favourites');
  }
  renderFavs(); renderResults();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-star]'); if (!b) return;
  toggleFav(Number(b.dataset.star));
});

/* Each favourite's price for the chosen fuel, from DGEG's station page (cached like the rest). */
const favDetails = new Map();
let favSeq = 0;
async function renderFavs() {
  const card = $('#favs-card'), ul = $('#favs-list');
  card.hidden = !favs.length;
  if (!favs.length) { ul.innerHTML = ''; return; }
  const seq = ++favSeq;
  const fuel = curFuel();
  const draw = () => {
    const rows = favs.map(f => {
      const d = favDetails.get(f.id);
      const dist = place ? C.distanceKm(place.lat, place.lon, f.lat, f.lon) : null;
      const base = { ...f, dist };
      if (!d) return { f, html: favRow(base, null, 'Loading…') };
      if (d.error) return { f, html: favRow(base, null, 'Price not available offline') };
      const fp = C.stationFuel(d.data, fuel.name);
      if (!fp) return { f, html: favRow(base, null, `Doesn't list ${fuel.name}`) };
      return { f, html: stationRow({ ...base, ...fp }, { fav: true }), price: fp.price };
    });
    ul.innerHTML = rows.map(r => r.html).join('');
    const ats = favs.map(f => favDetails.get(f.id)).filter(d => d && !d.error);
    const anyStale = ats.some(d => d.stale);
    $('#favs-aside').textContent = ats.length ? `${anyStale ? 'saved' : 'checked'} ${C.ago(Math.min(...ats.map(d => d.at)))}` : '';
  };
  draw();
  for (const f of favs) {
    if (seq !== favSeq) return;
    try {
      const r = await getDGEG(C.stationUrl(f.id));
      favDetails.set(f.id, { data: r.data, at: r.at, stale: r.stale, station: { ...f } });
    } catch (e) { favDetails.set(f.id, { error: true }); }
    if (seq === favSeq) draw();
  }
}
function favRow(f, _x, note) {
  const name = f.brand && !f.name.toLowerCase().includes(f.brand.toLowerCase()) ? `${f.brand} · ${f.name}` : f.name;
  return `<li class="st" data-id="${f.id}">
    <a class="st-main" href="${esc(C.directionsUrl(f, IOS))}" target="_blank" rel="noopener" aria-label="${esc(name)}: directions">
      <div class="st-price"><b style="color:var(--faint)">–</b></div>
      <div class="st-info"><div class="st-name">${esc(name)}</div><div class="st-addr">${esc([f.address, f.locality].filter(Boolean).join(', '))}</div>
      <div class="st-meta">${f.dist != null ? `<span class="dist">${icon('nav')} ${C.fmtKm(f.dist)}</span>` : ''}<span>${esc(note)}</span><span class="dir-hint" aria-hidden="true">Directions ↗</span></div></div>
    </a>
    <button type="button" class="star-btn" data-star="${f.id}" aria-pressed="true" aria-label="Remove from favourites: ${esc(name)}" title="Remove from favourites">${icon('star')}</button>
  </li>`;
}

/* ---------- Dialogs ---------- */
$('#info-btn').addEventListener('click', () => { hideToast(); $('#old-days').textContent = C.OLD_DAYS; $('#info-dlg').showModal(); });
$$('dialog').forEach(d => {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  d.addEventListener('close', hideToast);
});

/* ---------- Start ---------- */
renderThemeUi();
renderFuelSelect();
renderSegs();
renderWhere();
const saved = readJSON(K.last);
if (saved && sameQuery(saved) && Array.isArray(saved.stations)) {
  lastResults = saved; // shown with its age until the fresh search below replaces it
}
renderResults();
renderFavs();
if (place) runSearch();
refreshFuelList();
// If location access was already granted, follow the phone to where it is now.
if (place && place.kind === 'gps' && navigator.permissions) {
  navigator.permissions.query({ name: 'geolocation' }).then(p => { if (p.state === 'granted') locate({ quiet: true }); }).catch(() => {});
}
window.addEventListener('online', () => { if (lastResults && lastResults.stale) runSearch(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && place && lastResults && Date.now() - lastResults.at > C.FRESH_MS) runSearch();
});

// Ask the browser to keep this app's saved data (only when installed, to avoid a prompt on first visit).
(async () => {
  try {
    const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (installed && navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch (_) {}
})();
