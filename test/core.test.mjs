// Run: node test/core.test.mjs  (no dependencies)
import assert from 'node:assert/strict';
import * as C from '../core.js';
import { DISTRICTS, PLACES } from '../places.js';

let n = 0;
const t = (name, fn) => { try { fn(); n++; } catch (e) { console.error(`✗ ${name}`); throw e; } };
const L = (y, m, d, h = 0, mi = 0) => C.fromLisbon(y, m - 1, d, h, mi);

// A real row from PesquisarPostos (8 Dec 2026)
const ROW = { Id: 94435, Nome: 'GALP Amadora - Posição 11538', TipoPosto: 'Outro', Municipio: 'Amadora', Preco: '1,889 €', Marca: 'GALP', Combustivel: 'Gasóleo simples', DataAtualizacao: '2026-12-02 09:20', Distrito: 'Lisboa', Morada: 'E.N.117 Km 249 - Modelo Continente - Venteira', Localidade: 'Amadora', CodPostal: '2724-510', Latitude: 38.743584, Longitude: -9.234634, Quantidade: 359 };

t('prices', () => {
  assert.equal(C.parsePrice('1,889 €'), 1.889);
  assert.equal(C.parsePrice('1,939 €/litro'), 1.939);
  assert.equal(C.parsePrice('0.948 €'), 0.948);
  assert.equal(C.parsePrice(''), null);
  assert.equal(C.parsePrice('-'), null);
  assert.equal(C.parsePrice('0,000 €'), null);
  assert.equal(C.parsePrice(null), null);
  assert.equal(C.fmtPrice(1.889), '1,889');
  assert.equal(C.fmtPrice(1.8), '1,800');
  assert.equal(C.fmtDiff(0.04), '+0,040');
  assert.equal(C.fmtDiff(-0.012), '−0,012');
});

t('distances', () => {
  assert.equal(C.fmtKm(0.004), '10 m');
  assert.equal(C.fmtKm(0.456), '460 m');
  assert.equal(C.fmtKm(1.25), '1,3 km');
  assert.equal(C.fmtKm(9.94), '9,9 km');
  assert.equal(C.fmtKm(12.4), '12 km');
  // Rossio → Porto (São Bento) ≈ 274 km in a straight line
  const d = C.distanceKm(38.7139, -9.1394, 41.1456, -8.6107);
  assert.ok(d > 268 && d < 280, String(d));
  assert.equal(C.distanceKm(38.7, -9.1, 38.7, -9.1), 0);
});

t('Lisbon times and DST', () => {
  assert.equal(C.lisbonOffset(Date.UTC(2026, 2, 29, 0, 59)), 0);
  assert.equal(C.lisbonOffset(Date.UTC(2026, 2, 29, 1, 0)), 60);
  assert.equal(C.lisbonOffset(Date.UTC(2026, 9, 25, 0, 59)), 60);
  assert.equal(C.lisbonOffset(Date.UTC(2026, 9, 25, 1, 0)), 0);
  assert.equal(C.parseLisbon('2026-12-02 09:20'), Date.UTC(2026, 11, 2, 9, 20)); // winter: UTC+0
  assert.equal(C.parseLisbon('2026-07-02 09:20'), Date.UTC(2026, 6, 2, 8, 20)); // summer: UTC+1
  assert.equal(C.parseLisbon('02-12-2026 09:20'), Date.UTC(2026, 11, 2, 9, 20));
  assert.equal(C.parseLisbon('nonsense'), null);
  assert.equal(C.parseLisbon(null), null);
  assert.equal(C.hhmm(Date.UTC(2026, 6, 15, 9, 30)), '10:30');
  assert.equal(C.fmtWhen(L(2026, 12, 7, 12, 10), L(2026, 12, 8, 10)), '7 Dec, 12:10');
  assert.equal(C.fmtWhen(L(2025, 12, 30, 8, 5), L(2026, 1, 2, 10)), '30 Dec 2025, 08:05');
});

t('ages', () => {
  const now = L(2026, 12, 8, 10, 0);
  assert.equal(C.ago(now - 20e3, now), 'just now');
  assert.equal(C.ago(now - 12 * 60e3, now), '12 min ago');
  assert.equal(C.ago(now - 3 * 3600e3, now), '3 h ago');
  assert.equal(C.ago(L(2026, 12, 7, 23, 30), L(2026, 12, 8, 0, 40)), '1 h ago');
  assert.equal(C.ago(L(2026, 12, 7, 9, 0), now), 'yesterday');
  assert.equal(C.ago(L(2026, 12, 2, 9, 20), now), '6 days ago');
  assert.equal(C.daysBetween(L(2026, 12, 1, 23, 59), now), 7);
  assert.deepEqual(C.priceAge(L(2026, 12, 2, 9, 20), now), { level: 'ok', days: 6 });
  assert.deepEqual(C.priceAge(L(2026, 12, 1, 23, 59), now), { level: 'old', days: 7 });
  assert.deepEqual(C.priceAge(null, now), { level: 'unknown', days: null });
});

t('stale prices', () => {
  const now = L(2026, 12, 8, 10, 0);
  assert.equal(C.STALE_DAYS, 3);
  assert.equal(C.isStale(L(2026, 12, 8, 7, 0), now), false);   // today
  assert.equal(C.isStale(L(2026, 12, 5, 9, 0), now), false);   // 3 days: still fresh enough
  assert.equal(C.isStale(L(2026, 12, 4, 23, 0), now), true);   // 4 days
  assert.equal(C.isStale(L(2026, 12, 2, 9, 20), now), true);   // 6 days
  assert.equal(C.isStale(L(2026, 12, 1, 23, 59), now), false); // 7 days is "old" (hidden), not "stale"
  assert.equal(C.isStale(null, now), false);                   // unknown time has its own flag
});

t('stations from DGEG rows', () => {
  const s = C.normaliseStation(ROW);
  assert.equal(s.id, 94435);
  assert.equal(s.price, 1.889);
  assert.equal(s.brand, 'GALP');
  assert.equal(s.updated, Date.UTC(2026, 11, 2, 9, 20));
  assert.equal(C.normaliseStation({ ...ROW, Preco: '' }), null);
  assert.equal(C.normaliseStation({ ...ROW, Latitude: null }), null);
  assert.equal(C.normaliseStation({ ...ROW, Latitude: 0, Longitude: 0 }), null);
  assert.equal(C.normaliseStation(null), null);
  assert.throws(() => C.unwrap({ status: false, mensagem: 'erro' }), /DGEG: erro/);
  assert.throws(() => C.unwrap('x'));
  assert.deepEqual(C.unwrap({ status: true, resultado: [1] }), [1]);
});

t('nearby, sorting, old prices, summary', () => {
  const base = C.normaliseStation(ROW);
  const mk = (id, price, lat, lon, updated) => ({ ...base, id, price, lat, lon, updated });
  const now = L(2026, 12, 8, 10);
  const here = [38.7436, -9.2346];
  const list = [
    mk(1, 1.859, 38.7436, -9.2346, L(2026, 12, 7, 12)),     // 0 km
    mk(2, 1.799, 38.7700, -9.2346, L(2026, 12, 6, 8)),      // ~2,9 km
    mk(3, 1.749, 38.7436, -9.1900, L(2026, 11, 20, 8)),     // ~3,9 km, 18 days old
    mk(4, 1.700, 38.9000, -9.2346, L(2026, 12, 8, 8)),      // ~17 km, outside 5 km
    mk(2, 1.799, 38.7700, -9.2346, L(2026, 12, 6, 8)),      // duplicate id
  ];
  const near = C.nearby(list, ...here, 5);
  assert.deepEqual(near.map(s => s.id), [1, 2, 3]);
  assert.deepEqual(C.sortStations(near, 'price').map(s => s.id), [3, 2, 1]);
  assert.deepEqual(C.sortStations(near, 'distance').map(s => s.id), [1, 2, 3]);
  const { current, old } = C.splitByAge(near, now);
  assert.deepEqual(current.map(s => s.id), [1, 2]);
  assert.deepEqual(old.map(s => s.id), [3]);
  const sum = C.summary(current);
  assert.equal(sum.min, 1.799); assert.equal(sum.max, 1.859); assert.equal(sum.count, 2);
  assert.ok(Math.abs(sum.median - 1.829) < 1e-9);
  assert.equal(C.summary([]), null);
  // Same price: nearer first
  const tie = C.sortStations([{ id: 1, price: 1.8, dist: 3 }, { id: 2, price: 1.8, dist: 1 }], 'price');
  assert.deepEqual(tie.map(s => s.id), [2, 1]);
});

t('districts for a point and radius', () => {
  assert.equal(DISTRICTS.length, 18);
  const name = ids => ids.map(id => DISTRICTS.find(d => d.id === id).name);
  const baixa = name(C.districtsFor(38.7105, -9.1366, 2, DISTRICTS));
  assert.ok(baixa.includes('Lisboa') && baixa.includes('Setúbal'), baixa.join()); // Almada's stations are 2 km away across the river
  assert.ok(!baixa.includes('Porto'));
  const porto = name(C.districtsFor(41.1579, -8.6291, 5, DISTRICTS));
  assert.ok(porto.includes('Porto') && !porto.includes('Lisboa'), porto.join());
  assert.deepEqual(name(C.districtsFor(37.0194, -7.9304, 5, DISTRICTS)), ['Faro']);
  assert.deepEqual(C.districtsFor(32.65, -16.9, 25, DISTRICTS), []); // Funchal: not covered
  // Every station of a district lies inside its own box, so a point at a box corner finds that district
  for (const d of DISTRICTS) assert.ok(C.districtsFor(d.box[0], d.box[2], 2, DISTRICTS).includes(d.id), d.name);
  assert.equal(C.inMainland(38.72, -9.14), true);
  assert.equal(C.inMainland(37.74, -25.67), false); // Ponta Delgada
});

t('place search', () => {
  const first = q => C.matchPlaces(q, PLACES, 6)[0];
  assert.equal(first('Lisboa').label, 'Lisboa');
  assert.equal(first('lisboa').kind, 'm');
  assert.equal(first('Amadora').kind, 'm');
  assert.equal(first('evora').name, 'Évora');
  assert.equal(first('Porto').name, 'Porto');
  const cp = first('1000-001');
  assert.equal(cp.kind, 'p'); assert.equal(cp.name, '1000'); assert.equal(cp.muni, 'Lisboa');
  assert.equal(first('2724').kind, 'p');
  assert.equal(C.postcode4('1000 001'), '1000');
  assert.equal(C.postcode4('10000'), null);
  assert.equal(C.matchPlaces('x', PLACES).length, 0);
  assert.equal(C.matchPlaces('zzzzqqq', PLACES).length, 0);
  for (const p of C.matchPlaces('ben', PLACES)) assert.match(C.normText(p.name + ' ' + p.muni), /ben/);
  for (const p of PLACES) { assert.ok(C.inMainland(p[3], p[4]), p[1]); }
});

t('fuel list', () => {
  const api = [
    { Descritivo: 'Gasolina 98', UnidadeMedida: 'litro', fl_ViewWebSite: true, fl_rodoviario: true, fl_ativo: true, Id: 3400 },
    { Descritivo: 'Gasóleo de aquecimento', UnidadeMedida: 'litro', fl_ViewWebSite: true, fl_rodoviario: false, fl_ativo: true, Id: 2155 },
    { Descritivo: 'Gasóleo simples', UnidadeMedida: 'litro', fl_ViewWebSite: true, fl_rodoviario: true, fl_ativo: true, Id: 2101 },
    { Descritivo: 'Novo combustível', UnidadeMedida: 'kg', fl_ViewWebSite: true, fl_rodoviario: true, fl_ativo: true, Id: 9999 },
  ];
  const f = C.fuelsFromApi(api);
  assert.deepEqual(f.map(x => x.id), [2101, 3400, 9999]);
  assert.equal(f[0].en, 'diesel');
  assert.equal(f[2].unit, 'kg');
  assert.equal(C.fuelsFromApi([]), null);
  assert.equal(C.fuelsFromApi(null), null);
  assert.equal(C.unitLabel('litro'), 'L');
  assert.equal(C.unitLabel('m3'), 'm³');
  assert.ok(C.FUELS.some(x => x.name === 'GPL Auto'));
});

t('station detail and favourites', () => {
  const detail = { Combustiveis: [{ TipoCombustivel: 'Gasóleo simples', Preco: '1,889 €/litro', DataAtualizacao: '2026-12-02 09:20' }] };
  assert.deepEqual(C.stationFuel(detail, 'Gasóleo simples'), { price: 1.889, updated: Date.UTC(2026, 11, 2, 9, 20), updatedText: '2026-12-02 09:20' });
  assert.equal(C.stationFuel(detail, 'GPL Auto'), null);
  assert.equal(C.stationFuel(null, 'GPL Auto'), null);
  const s = C.normaliseStation(ROW);
  const f = C.favFromStation(s);
  assert.deepEqual(Object.keys(f).sort(), ['address', 'brand', 'id', 'lat', 'locality', 'lon', 'municipality', 'name']);
  assert.deepEqual(C.normaliseFavs([f, f, { id: 'x' }, null, { ...f, id: 2, lat: 'a' }]), [f]);
  assert.deepEqual(C.normaliseFavs('nope'), []);
  assert.equal(C.normaliseFavs(Array.from({ length: 30 }, (_, i) => ({ ...f, id: i }))).length, C.MAX_FAVS);
});

t('urls', () => {
  assert.equal(C.searchUrl(2101, 11), 'https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/PesquisarPostos?idsTiposComb=2101&idMarca=&idTipoPosto=&idDistrito=11&idsMunicipios=&qtdPorPagina=5000&pagina=1');
  assert.equal(C.stationUrl(5), 'https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/GetDadosPosto?id=5');
  const s = { lat: 38.743584, lon: -9.234634 };
  assert.equal(C.directionsUrl(s), 'https://www.google.com/maps/dir/?api=1&destination=38.743584,-9.234634&travelmode=driving');
  assert.equal(C.directionsUrl(s, true), 'https://maps.apple.com/?daddr=38.743584,-9.234634&dirflg=d');
});

console.log(`${n} test groups passed`);
