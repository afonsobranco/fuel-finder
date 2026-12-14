/* Fuel Finder: pure logic (no DOM), shared by app.js and the tests. */

export const API = 'https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb';
export const SOURCE_URL = 'https://precoscombustiveis.dgeg.gov.pt/';

export const FRESH_MS = 15 * 60 * 1000;   // reuse a DGEG answer for 15 minutes before asking again
export const REFRESH_GAP_MS = 60 * 1000;  // a manual refresh never asks for the same thing twice within a minute
export const STALE_DAYS = 3;              // a price older than this many calendar days (but still current) is dimmed and tagged "Stale"
export const OLD_DAYS = 7;                // prices the station hasn't updated for this long are flagged and hidden by default
export const RADII = [2, 5, 10, 25];
export const MAX_FAVS = 20;

/* Road fuels as DGEG names them (GetTiposCombustiveis), in the order the picker shows them.
   `en` is a short English gloss; the DGEG name is always shown first. Used until the live list loads. */
export const FUELS = [
  { id: 2101, name: 'Gasóleo simples', en: 'diesel', unit: 'litro' },
  { id: 2105, name: 'Gasóleo especial', en: 'premium diesel', unit: 'litro' },
  { id: 3201, name: 'Gasolina simples 95', en: 'petrol 95', unit: 'litro' },
  { id: 3205, name: 'Gasolina especial 95', en: 'premium petrol 95', unit: 'litro' },
  { id: 3400, name: 'Gasolina 98', en: 'petrol 98', unit: 'litro' },
  { id: 3405, name: 'Gasolina especial 98', en: 'premium petrol 98', unit: 'litro' },
  { id: 1120, name: 'GPL Auto', en: 'LPG', unit: 'litro' },
  { id: 2115, name: 'Biodiesel B15', en: 'biodiesel', unit: 'litro' },
  { id: 3210, name: 'Gasolina de mistura (motores a 2 tempos)', en: 'two-stroke mix', unit: 'litro' },
  { id: 2150, name: 'Gasóleo colorido', en: 'coloured diesel, farm use', unit: 'litro' },
  { id: 1143, name: 'GNC (gás natural comprimido) - €/kg', en: 'CNG', unit: 'kg' },
  { id: 1141, name: 'GNC (gás natural comprimido) - €/m3', en: 'CNG', unit: 'm3' },
  { id: 1142, name: 'GNL (gás natural liquefeito) - €/kg', en: 'LNG', unit: 'kg' },
];
export const DEFAULT_FUEL = 2101;
const ORDER = FUELS.map(f => f.id);

/* Turns DGEG's fuel list into picker entries: road fuels shown on their site, known ones first. */
export function fuelsFromApi(list) {
  if (!Array.isArray(list)) return null;
  const known = new Map(FUELS.map(f => [f.id, f]));
  const out = list
    .filter(f => f && Number.isInteger(f.Id) && f.Descritivo && f.fl_rodoviario !== false && f.fl_ViewWebSite !== false && f.fl_ativo !== false)
    .map(f => ({ id: f.Id, name: String(f.Descritivo), en: known.get(f.Id)?.en || '', unit: String(f.UnidadeMedida || known.get(f.Id)?.unit || 'litro') }));
  if (!out.length) return null;
  const rank = f => { const i = ORDER.indexOf(f.id); return i < 0 ? 999 : i; };
  return out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'pt'));
}

export const unitLabel = unit => ({ litro: 'L', l: 'L', kg: 'kg', m3: 'm³' }[String(unit).toLowerCase()] || String(unit));

/* ---------- Numbers ---------- */

/* "1,889 €" or "1,889 €/litro" → 1.889. Returns null for anything that isn't a plausible price. */
export function parsePrice(s) {
  const m = /(\d+)[,.](\d+)/.exec(String(s ?? ''));
  const n = m ? Number(m[1] + '.' + m[2]) : NaN;
  return Number.isFinite(n) && n > 0 && n < 20 ? n : null;
}

export function fmt(n, min = 0, max = min) {
  return Number(n).toLocaleString('pt-PT', { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: true });
}
export const fmtPrice = n => fmt(n, 3, 3);
export function fmtDiff(d) { return (d >= 0 ? '+' : '−') + fmt(Math.abs(d), 3, 3); }
export function fmtKm(km) {
  if (km < 1) return `${Math.max(10, Math.round(km * 100) * 10)} m`;
  if (km < 10) return `${fmt(km, 1, 1)} km`;
  return `${Math.round(km)} km`;
}

/* ---------- Lisbon time ---------- */
// DGEG times are Europe/Lisbon wall clock. Summer time runs from the last Sunday of March
// to the last Sunday of October, switching at 01:00 UTC.
function lastSunday(y, m) { const d = new Date(Date.UTC(y, m + 1, 0)); return d.getUTCDate() - d.getUTCDay(); }
export function lisbonOffset(t) {
  const y = new Date(t).getUTCFullYear();
  const start = Date.UTC(y, 2, lastSunday(y, 2), 1), end = Date.UTC(y, 9, lastSunday(y, 9), 1);
  return t >= start && t < end ? 60 : 0;
}
export function fromLisbon(y, mo, d, h = 0, mi = 0) {
  const guess = Date.UTC(y, mo, d, h, mi);
  let t = guess - lisbonOffset(guess) * 60000;
  t = guess - lisbonOffset(t) * 60000;
  return t;
}
/* "2026-12-02 09:20" (or "02-12-2026 09:20") → epoch ms, or null. */
export function parseLisbon(s) {
  const str = String(s ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(str);
  if (m) return fromLisbon(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  m = /^(\d{2})-(\d{2})-(\d{4})[ T](\d{2}):(\d{2})/.exec(str);
  if (m) return fromLisbon(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]);
  return null;
}
export function lisbonParts(t) {
  const d = new Date(t + lisbonOffset(t) * 60000);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
}
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = n => String(n).padStart(2, '0');
export const hhmm = t => { const p = lisbonParts(t); return `${pad(p.h)}:${pad(p.mi)}`; };
const dayKey = t => { const p = lisbonParts(t); return Date.UTC(p.y, p.mo, p.d); };
/* "7 Dec, 12:10" (with the year when it isn't this year's). */
export function fmtWhen(t, now = Date.now()) {
  const p = lisbonParts(t), n = lisbonParts(now);
  return `${p.d} ${MO[p.mo]}${p.y !== n.y ? ' ' + p.y : ''}, ${pad(p.h)}:${pad(p.mi)}`;
}
/* Calendar days between two instants, in Lisbon. */
export const daysBetween = (t, now = Date.now()) => Math.round((dayKey(now) - dayKey(t)) / 864e5);
/* "just now", "12 min ago", "3 h ago", "yesterday", "5 days ago" */
export function ago(t, now = Date.now()) {
  const min = Math.floor((now - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const days = daysBetween(t, now);
  if (days === 0 || min < 6 * 60) return `${Math.floor(min / 60)} h ago`;
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}
/* How old a station's price is: 'ok', or 'old' when the station hasn't updated it for OLD_DAYS days. */
export function priceAge(updated, now = Date.now()) {
  if (updated == null) return { level: 'unknown', days: null };
  const days = daysBetween(updated, now);
  return { level: days >= OLD_DAYS ? 'old' : 'ok', days };
}

/* True for a price that still counts as current (under OLD_DAYS) but is more than STALE_DAYS calendar days old. */
export function isStale(updated, now = Date.now()) {
  const a = priceAge(updated, now);
  return a.level === 'ok' && a.days > STALE_DAYS;
}

/* ---------- Geography ---------- */
export function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088, r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
/* Districts whose stations could be within `radiusKm` of the point: the point is inside the
   district's station bounding box grown by the radius (plus a small margin). */
export function districtsFor(lat, lon, radiusKm, districts, marginKm = 2) {
  const grow = radiusKm + marginKm;
  const dLat = grow / 111.2, dLon = grow / (111.32 * Math.cos(lat * Math.PI / 180));
  return districts.filter(d => {
    const [a, b, c, e] = d.box;
    return lat >= a - dLat && lat <= b + dLat && lon >= c - dLon && lon <= e + dLon;
  }).map(d => d.id);
}
/* Rough mainland Portugal check (DGEG covers the mainland only). */
export const inMainland = (lat, lon) => lat > 36.85 && lat < 42.2 && lon > -9.6 && lon < -6.1;

/* ---------- DGEG data ---------- */
export function searchUrl(fuelId, districtId, page = 1) {
  return `${API}/PesquisarPostos?idsTiposComb=${fuelId}&idMarca=&idTipoPosto=&idDistrito=${districtId}&idsMunicipios=&qtdPorPagina=5000&pagina=${page}`;
}
export const stationUrl = id => `${API}/GetDadosPosto?id=${id}`;
export const fuelsUrl = () => `${API}/GetTiposCombustiveis`;

/* Reads a DGEG answer ({status, mensagem, resultado}); throws with DGEG's message if it reports a failure. */
export function unwrap(body) {
  if (!body || typeof body !== 'object') throw new Error('Unexpected answer from DGEG');
  if (body.status !== true) throw new Error(body.mensagem ? `DGEG: ${body.mensagem}` : 'DGEG reported an error');
  return body.resultado;
}

const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
/* One row of PesquisarPostos → a station with a numeric price and update time; null if unusable. */
export function normaliseStation(r) {
  if (!r || !Number.isInteger(r.Id)) return null;
  const lat = r.Latitude == null || r.Latitude === '' ? NaN : Number(r.Latitude);
  const lon = r.Longitude == null || r.Longitude === '' ? NaN : Number(r.Longitude);
  const price = parsePrice(r.Preco);
  // Anything far outside Portugal is a missing or broken position, not a station
  if (!(lat > 30 && lat < 45 && lon > -32 && lon < -5) || price == null) return null;
  return {
    id: r.Id, name: clean(r.Nome), brand: clean(r.Marca), type: clean(r.TipoPosto),
    address: clean(r.Morada), locality: clean(r.Localidade), postcode: clean(r.CodPostal),
    municipality: clean(r.Municipio), district: clean(r.Distrito),
    lat, lon, price, priceText: clean(r.Preco), fuel: clean(r.Combustivel),
    updated: parseLisbon(r.DataAtualizacao), updatedText: clean(r.DataAtualizacao),
  };
}

/* Stations within the radius, each with its distance. Duplicates (same id) are dropped. */
export function nearby(stations, lat, lon, radiusKm) {
  const seen = new Set(), out = [];
  for (const s of stations) {
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    const dist = distanceKm(lat, lon, s.lat, s.lon);
    if (dist <= radiusKm) out.push({ ...s, dist });
  }
  return out;
}

export function sortStations(list, by = 'price') {
  const byPrice = (a, b) => a.price - b.price || a.dist - b.dist || a.id - b.id;
  const byDist = (a, b) => a.dist - b.dist || a.price - b.price || a.id - b.id;
  return [...list].sort(by === 'distance' ? byDist : byPrice);
}

/* Splits stations into current prices and ones the station hasn't updated for OLD_DAYS+ days (or with no date). */
export function splitByAge(list, now = Date.now()) {
  const current = [], old = [];
  for (const s of list) (priceAge(s.updated, now).level === 'ok' ? current : old).push(s);
  return { current, old };
}

export function summary(list) {
  if (!list.length) return null;
  const p = list.map(s => s.price).sort((a, b) => a - b);
  const mid = p.length >> 1;
  const median = p.length % 2 ? p[mid] : (p[mid - 1] + p[mid]) / 2;
  return { count: p.length, min: p[0], max: p[p.length - 1], median };
}

/* GetDadosPosto → the price of one fuel at that station, or null if it doesn't list it. */
export function stationFuel(detail, fuelName) {
  const list = detail && Array.isArray(detail.Combustiveis) ? detail.Combustiveis : [];
  const f = list.find(c => clean(c.TipoCombustivel) === clean(fuelName));
  if (!f) return null;
  const price = parsePrice(f.Preco);
  return price == null ? null : { price, updated: parseLisbon(f.DataAtualizacao), updatedText: clean(f.DataAtualizacao) };
}

/* ---------- Favourites ---------- */
export function favFromStation(s) {
  return { id: s.id, name: s.name, brand: s.brand, address: s.address, locality: s.locality, municipality: s.municipality, lat: s.lat, lon: s.lon };
}
export function normaliseFavs(v) {
  if (!Array.isArray(v)) return [];
  const seen = new Set();
  return v.filter(f => f && Number.isInteger(f.id) && Number.isFinite(f.lat) && Number.isFinite(f.lon) && !seen.has(f.id) && seen.add(f.id))
    .map(f => ({ id: f.id, name: clean(f.name), brand: clean(f.brand), address: clean(f.address), locality: clean(f.locality), municipality: clean(f.municipality), lat: f.lat, lon: f.lon }))
    .slice(0, MAX_FAVS);
}

/* ---------- Places ---------- */
export const normText = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/* "1000-001", "1000 001", "1000" → "1000" */
export function postcode4(q) {
  const m = /^\s*(\d{4})(?:\s*-?\s*\d{3})?\s*$/.exec(String(q ?? ''));
  return m ? m[1] : null;
}
/* Searches the offline place list. Rows are [kind, name, municipality, lat, lon]. Best matches first. */
export function matchPlaces(query, places, limit = 6) {
  const cp = postcode4(query);
  if (cp) return places.filter(p => p[0] === 'p' && p[1] === cp).slice(0, 1).map(toPlace);
  const q = normText(query);
  if (q.length < 2) return [];
  const scored = [];
  for (const p of places) {
    if (p[0] === 'p') continue;
    const n = normText(p[1]), full = normText(p[1] + ' ' + p[2]);
    let s;
    if (n === q) s = 0;
    else if (n.startsWith(q)) s = 2;
    else if (full.startsWith(q) || (' ' + n).includes(' ' + q)) s = 3;
    else if (n.includes(q)) s = 4;
    else continue;
    if (p[0] === 'm') s -= 0.5; // a municipality beats a locality with the same name
    scored.push([s, n.length, p]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2][1].localeCompare(b[2][1], 'pt'));
  return scored.slice(0, limit).map(x => toPlace(x[2]));
}
function toPlace(p) {
  const [kind, name, muni, lat, lon] = p;
  const label = kind === 'p' ? `${name} postcode area${muni ? ', ' + muni : ''}` : kind === 'l' ? `${name}, ${muni}` : name;
  return { kind, name, muni, lat, lon, label };
}

/* ---------- Links ---------- */
export function directionsUrl(s, ios = false) {
  const ll = `${s.lat.toFixed(6)},${s.lon.toFixed(6)}`;
  return ios
    ? `https://maps.apple.com/?daddr=${ll}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=driving`;
}
