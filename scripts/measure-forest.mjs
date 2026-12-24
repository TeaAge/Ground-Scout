// npm run forest -- --state sn --lat 51.4583 --lon 14.2858 --area 20778 --price 11550
// Finds the parcel in the land register, measures its trees from satellite maps and names the
// highest sensible price. The point may be up to two kilometres off; the area must be exact.
import { parseArgs } from 'node:util';

if (!process.env.NODE_USE_ENV_PROXY && (process.env.HTTPS_PROXY || process.env.https_proxy)) {
  const { spawnSync } = await import('node:child_process');
  const again = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' },
  });
  process.exit(again.status ?? 1);
}
const { values } = parseArgs({
  options: Object.fromEntries(
    ['state', 'lat', 'lon', 'area', 'price', 'number'].map((name) => [name, { type: 'string' }]),
  ),
});
const { CADASTRE, describeLot, lotParcels, parcelsURL, readParcels, toUTM, zoneOf } =
  await import('../src/cadastre.mjs');
const { evaluateForest, readStand } = await import('../src/forest.mjs');
const { fetchPublic } = await import('../src/network.mjs');
const [lat, lon, area, price] = ['lat', 'lon', 'area', 'price'].map((k) => Number(values[k]));
if (!CADASTRE[values.state] || ![lat, lon, area, price].every(Number.isFinite)) {
  console.error(
    `Nötig: --state ${Object.keys(CADASTRE).join('|')} --lat --lon --area (m²) --price (€), dazu möglich --number (Flurstück)`,
  );
  process.exit(1);
}
const zone = zoneOf(values.state);
const [x, y] = toUTM({ lat, lon }, zone);
const found = new Map();
for (const [dx, dy] of [
  [-1000, -1000],
  [1000, -1000],
  [-1000, 1000],
  [1000, 1000],
]) {
  const { text } = await fetchPublic(parcelsURL(values.state, [x + dx, y + dy], 1000), {
    max_bytes: 40000000,
    timeout_ms: 60000,
  });
  if (!/FeatureCollection/.test(text ?? '')) throw new Error('Kataster nicht lesbar');
  for (const p of readParcels(text)) if (p.rings.length) found.set(p.rings[0].join(), p);
}
const parcels = [...found.values()];
const own = lotParcels(parcels, {
  area_m2: area,
  description: values.number ? `Flurstück ${values.number}` : '',
});
if (!own.length) {
  console.error(`Unter ${parcels.length} Flurstücken keines eindeutig mit ${area} m² gefunden.`);
  process.exit(1);
}
const readBytes = async (url) => {
  const answer = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!answer.ok) throw new Error(`Baumkarte: HTTP ${answer.status}`);
  return new Uint8Array(await answer.arrayBuffer());
};
const lot = describeLot(own, parcels);
for (const p of own)
  console.log(
    `${[p.district, p.section && `Flur ${p.section}`].filter(Boolean).join(', ')}, Flurstück ${p.number || '–'}: ${p.area_m2} m², ${p.uses.map((u) => u.use).join(', ')}`,
  );
console.log(`Weg oder Straße grenzt an: ${lot.road_access ? 'ja' : 'nein'}`);
let tonnes = 0;
for (const p of own) {
  const s = await readStand(p.rings, zone, readBytes);
  tonnes += (s.biomass_t_ha * p.area_m2) / 10000;
  console.log(
    `Bestand: ${s.forest_pct} % der Fläche hoher Wald, mittlere Höhe ${s.height_m ?? '–'} m, ${s.biomass_t_ha} t/ha; ${
      s.species
        ?.slice(0, 4)
        .map((k) => `${k.name} ${k.pct} %`)
        .join(', ') ?? 'Baumarten nicht lesbar'
    }`,
  );
}
const r = evaluateForest({
  area_m2: area,
  biomass_t_ha: (tonnes * 10000) / area,
  price_eur: price,
});
const line = (name, s) =>
  console.log(
    `${name}: ${s.wood_m3} fm, Holzerlös ${s.timber_eur} €, Rest ${s.rest_eur} €, Gewinn ${s.profit_eur} €, Rendite ${s.irr_after_labour_pct ?? '–'} %`,
  );
line('Plan', r.base);
line('Schlechter Fall', r.stress);
console.log(
  `Urteil: ${r.verdict === 'PASS' ? 'besteht' : 'abgelehnt'}; Höchstpreis nach der Regel ${r.max_purchase_price_eur ?? 0} €.`,
);
console.log(
  'Karten: DLR (Stand 2022/2023), CC BY 4.0. Spätere Fällungen, Kampfmittel, Schutzgebiete und Holzgüte vor Ort prüfen.',
);
