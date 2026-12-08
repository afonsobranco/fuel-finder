/* Fuel Finder map view. Loaded only when the Map view is opened, together with MapLibre GL (vendored).
   Tiles: OpenFreeMap's public instance (no key, no limits; attribution shown by MapLibre).
   Only the tiles of the visible area are requested; nothing is prefetched or saved for offline use. */

const LIB = new URL('./vendor/maplibre/maplibre-gl.mjs', import.meta.url).href;
const CSS = new URL('./vendor/maplibre/maplibre-gl.css', import.meta.url).href;
const STYLE = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};
const PAL = {
  light: { cheap: '#15803d', mid: '#ca8a04', dear: '#dc2626', old: '#9a9087', text: '#1c1714', halo: '#ffffff', ring: '#ffffff', me: '#2563eb', accent: '#ea580c', fav: '#d97706', sel: '#1c1714' },
  dark: { cheap: '#4ade80', mid: '#fbbf24', dear: '#f87171', old: '#857b72', text: '#f3eee9', halo: '#101010', ring: '#101010', me: '#60a5fa', accent: '#fb923c', fav: '#fbbf24', sel: '#f3eee9' },
};
export const legendColours = dark => PAL[dark ? 'dark' : 'light'];

let libPromise = null;
function loadLib() {
  if (!document.querySelector('link[data-maplibre]')) {
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = CSS; l.dataset.maplibre = '';
    document.head.append(l);
  }
  if (!libPromise) libPromise = import(LIB).catch(err => { libPromise = null; throw err; });
  return libPromise;
}

const EMPTY = { type: 'FeatureCollection', features: [] };
/* A circle of `km` around a point, as a polygon (good enough for a few tens of km). */
function circle(lat, lon, km, n = 96) {
  const ring = [];
  const kLat = km / 111.2, kLon = km / (111.32 * Math.cos(lat * Math.PI / 180));
  for (let i = 0; i <= n; i++) { const a = (i / n) * 2 * Math.PI; ring.push([lon + kLon * Math.sin(a), lat + kLat * Math.cos(a)]); }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}

/**
 * Creates the map inside `el`. Resolves once MapLibre is loaded (the style keeps loading after that).
 * opts: { dark, onSelect(id|null), onProblem(kind), onReady() } where kind is 'style' (map couldn't load) or 'webgl'.
 */
export async function createMap(el, { dark, onSelect, onProblem, onReady }) {
  const ml = await loadLib();
  let theme = dark ? 'dark' : 'light';
  let map;
  try {
    map = new ml.Map({
      container: el, style: STYLE[theme], center: [-9.14, 38.72], zoom: 11,
      attributionControl: { compact: false }, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: 0,
      fadeDuration: 120,
    });
  } catch (e) {
    onProblem('webgl');
    return null;
  }
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');

  let data = null, selected = null, lastFit = null, styleReady = false;
  // If the style never arrives (offline, provider down), say so instead of showing an empty box.
  let styleTimer = setTimeout(() => { if (!styleReady) onProblem('style'); }, 15000);
  map.on('error', e => {
    if (!styleReady) { clearTimeout(styleTimer); onProblem('style', e && e.error); }
  });

  const pal = () => PAL[theme];
  function addOverlay() {
    const p = pal();
    map.addSource('radius', { type: 'geojson', data: EMPTY });
    map.addSource('me', { type: 'geojson', data: EMPTY });
    map.addSource('st', { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'radius-fill', type: 'fill', source: 'radius', paint: { 'fill-color': p.accent, 'fill-opacity': 0.07 } });
    map.addLayer({ id: 'radius-line', type: 'line', source: 'radius', paint: { 'line-color': p.accent, 'line-width': 2, 'line-dasharray': [2, 1.5], 'line-opacity': 0.85 } });
    map.addLayer({ id: 'st-hit', type: 'circle', source: 'st', paint: { 'circle-radius': 18, 'circle-opacity': 0 } });
    map.addLayer({ id: 'st-sel', type: 'circle', source: 'st', filter: ['==', ['get', 'id'], -1],
      paint: { 'circle-radius': 15, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': p.sel, 'circle-stroke-width': 3 } });
    map.addLayer({ id: 'st-dot', type: 'circle', source: 'st', layout: { 'circle-sort-key': ['-', 0, ['get', 'rank']] }, paint: {
      'circle-radius': ['case', ['get', 'cheapest'], 10, ['get', 'fav'], 8, 6.5],
      'circle-color': ['case', ['get', 'old'], p.old, ['interpolate', ['linear'], ['get', 't'], 0, p.cheap, 0.5, p.mid, 1, p.dear]],
      'circle-stroke-color': ['case', ['get', 'fav'], p.fav, p.ring],
      'circle-stroke-width': ['case', ['get', 'fav'], 3.5, ['get', 'cheapest'], 3, 1.5],
    } });
    map.addLayer({ id: 'st-label', type: 'symbol', source: 'st', filter: ['!', ['get', 'cheapest']], layout: {
      'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 12.5,
      'text-anchor': 'bottom', 'text-offset': [0, -0.75], 'symbol-sort-key': ['get', 'rank'], 'text-padding': 3,
    }, paint: { 'text-color': ['case', ['get', 'old'], p.old, p.text], 'text-halo-color': p.halo, 'text-halo-width': 2 } });
    // The cheapest station always shows its label. It sits above st-label, so it is placed
    // first; other labels then keep clear of it (ignore-placement stays false).
    map.addLayer({ id: 'st-best', type: 'symbol', source: 'st', filter: ['get', 'cheapest'], layout: {
      'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 15,
      'text-anchor': 'bottom', 'text-offset': [0, -0.85], 'text-allow-overlap': true, 'text-padding': 3,
    }, paint: { 'text-color': p.cheap, 'text-halo-color': p.halo, 'text-halo-width': 2.5 } });
    map.addLayer({ id: 'me', type: 'circle', source: 'me', paint: {
      'circle-radius': 7.5, 'circle-color': ['case', ['get', 'gps'], p.me, p.accent], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3,
    } });
  }

  function apply() {
    if (!styleReady || !data) return;
    const { stations, place, radius, cheapestId, min, max, favIds, labelFor } = data;
    const span = max > min ? max - min : 0;
    const sorted = [...stations].sort((a, b) => a.price - b.price);
    const rank = new Map(sorted.map((s, i) => [s.id, i]));
    map.getSource('st').setData({ type: 'FeatureCollection', features: stations.map(s => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      properties: {
        id: s.id, label: labelFor(s), cheapest: s.id === cheapestId, fav: favIds.has(s.id), old: !!s.old,
        t: span ? Math.min(1, Math.max(0, (s.price - min) / span)) : 0,
        rank: s.id === cheapestId ? -1 : (s.old ? 100000 : 0) + (favIds.has(s.id) ? 0 : 1000) + rank.get(s.id),
      },
    })) });
    map.getSource('radius').setData(circle(place.lat, place.lon, radius));
    map.getSource('me').setData({ type: 'Feature', properties: { gps: place.kind === 'gps' }, geometry: { type: 'Point', coordinates: [place.lon, place.lat] } });
    map.setFilter('st-sel', ['==', ['get', 'id'], selected ?? -1]);
    if (data.fitKey !== lastFit) { lastFit = data.fitKey; fit(false); }
  }

  function fit(animate = true) {
    if (!data) return;
    const { stations, place, radius } = data;
    const b = new ml.LngLatBounds();
    if (stations.length) { for (const s of stations) b.extend([s.lon, s.lat]); b.extend([place.lon, place.lat]); }
    else for (const c of circle(place.lat, place.lon, radius, 24).geometry.coordinates[0]) b.extend(c);
    map.fitBounds(b, { padding: { top: 64, bottom: 44, left: 34, right: 54 }, maxZoom: 15, duration: animate ? 400 : 0 });
  }

  map.on('style.load', () => {
    styleReady = true; clearTimeout(styleTimer);
    addOverlay();
    apply();
    onReady();
  });

  function stationAt(point) {
    const box = [[point.x - 16, point.y - 16], [point.x + 16, point.y + 16]];
    const hits = map.queryRenderedFeatures(box, { layers: ['st-hit', 'st-best', 'st-label'].filter(id => map.getLayer(id)) });
    if (!hits.length) return null;
    let best = null, bd = Infinity;
    for (const f of hits) {
      const p = map.project(f.geometry.coordinates);
      const d = (p.x - point.x) ** 2 + (p.y - point.y) ** 2;
      if (d < bd) { bd = d; best = f; }
    }
    return best ? best.properties.id : null;
  }
  map.on('click', e => {
    const id = stationAt(e.point);
    selected = id;
    if (styleReady) map.setFilter('st-sel', ['==', ['get', 'id'], id ?? -1]);
    onSelect(id);
  });
  map.on('mousemove', e => { map.getCanvas().style.cursor = stationAt(e.point) ? 'pointer' : ''; });

  return {
    update(d) { data = d; if (d.selected !== undefined) selected = d.selected; apply(); },
    select(id) { selected = id; if (styleReady) map.setFilter('st-sel', ['==', ['get', 'id'], id ?? -1]); },
    // Pan just enough that the station stays visible above the details sheet (bottom px).
    reveal(id, bottom) {
      const s = data && data.stations.find(x => x.id === id);
      if (!s) return;
      const c = map.getContainer(), w = c.clientWidth, h = c.clientHeight;
      const p = map.project([s.lon, s.lat]);
      const minY = 56, maxY = Math.max(minY, h - bottom - 28);
      if (p.y >= minY && p.y <= maxY && p.x >= 28 && p.x <= w - 28) return;
      map.panBy([p.x - w / 2, p.y - (minY + maxY) / 2], { duration: 350 });
    },
    fit() { fit(true); },
    resize() { map.resize(); },
    setDark(d) {
      const t = d ? 'dark' : 'light';
      if (t === theme) return;
      theme = t; styleReady = false;
      map.setStyle(STYLE[t], { diff: false });
    },
    remove() { clearTimeout(styleTimer); map.remove(); },
    get ready() { return styleReady; },
  };
}
