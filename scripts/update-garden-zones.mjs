// Writes src/garden-zone-list.json and src/land-values.json from the official downloads; run once a year:
// node scripts/update-garden-zones.mjs <empty folder for the downloads> [year]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchPublic } from '../src/network.mjs';

const [dir, year = '2026'] = process.argv.slice(2);
if (!dir) throw Error('Ordner für die Downloads fehlt.');

async function load(file, url) {
  const path = join(dir, file);
  if (!existsSync(path)) {
    const { text } = await fetchPublic(url, {
      robots_policy: 'respect',
      max_bytes: 40_000_000,
      timeout_ms: 300_000,
    });
    writeFileSync(path, text);
    await new Promise((r) => setTimeout(r, 1000));
  }
  return readFileSync(path, 'utf8');
}

const wfs = (base, params) =>
  `${base}?${new URLSearchParams({ SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', ...params })}`;
const equals = (name, value) =>
  `<fes:PropertyIsEqualTo><fes:ValueReference>${name}</fes:ValueReference><fes:Literal>${value}</fes:Literal></fes:PropertyIsEqualTo>`;
const filter = (ns, rule) =>
  `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" ${ns}>${rule}</fes:Filter>`;

const TH = 'http://www.geoproxy.geoportal-th.de/boris';
const BR = 'http://www.adv-online.de/namespaces/adv/br/3.0';
const BB = 'https://isk.geobasis-bb.de/ows/boris_wfs';

const decode = (text) =>
  String(text ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const tag = (part, name) => decode(new RegExp(`<${name}(?: [^>]*)?>([^<]*)`).exec(part)?.[1]);
const members = (xml) => {
  const parts = xml.split('<wfs:member>').slice(1);
  if (!parts.length) throw Error('Richtwerte nicht lesbar');
  return parts;
};

const thuringiaURL = (rule, properties) =>
  wfs('https://www.geoproxy.geoportal-th.de/geoproxy/services/boris/boris_wfs', {
    TYPENAMES: 'boris:bodenrichtwertzone',
    NAMESPACES: `xmlns(boris,${TH})`,
    ...(properties && { PROPERTYNAME: properties.map((p) => `boris:${p}`).join(',') }),
    FILTER: filter(`xmlns:boris="${TH}"`, rule),
  });

const thuringia = members(
  await load(
    `th-${year}.xml`,
    wfs('https://www.geoproxy.geoportal-th.de/geoproxy/services/boris/boris_wfs', {
      TYPENAMES: 'boris:bodenrichtwertzone',
      NAMESPACES: `xmlns(boris,${TH})`,
      FILTER: filter(
        `xmlns:boris="${TH}"`,
        `<fes:And>${equals('boris:STICHTAG', `${year}-01-01`)}<fes:Or>${['FGA', 'KGA', 'SE'].map((c) => equals('boris:NUTZUNGSART', c)).join('')}</fes:Or></fes:And>`,
      ),
    }),
  ),
).map((part) => [
  { FGA: 'f', KGA: 'k', SE: 'e' }[tag(part, 'boris:NUTZUNGSART')],
  Number(tag(part, 'boris:BODENRICHTWERT')),
  tag(part, 'boris:BODENRICHTWERTZONENAME'),
  tag(part, 'boris:GEMARKUNGSNAME'),
  tag(part, 'boris:GEMEINDENAME'),
]);

const towns = new Map(
  members(
    await load(
      'bb-gemeinden.xml',
      wfs(BB, {
        TYPENAMES: 'adv:AX_Gemeinde',
        NAMESPACES: 'xmlns(adv,http://www.adv-online.de/namespaces/adv/gid/7.1)',
      }),
    ),
  ).map((part) => [
    tag(part, 'adv:schluesselGesamt'),
    tag(part, 'adv:bezeichnung').replace(/ \[.*\]$/, ''),
  ]),
);
const brandenburg = members(
  await load(
    `bb-${year}.xml`,
    wfs(BB, {
      TYPENAMES: 'br:BR_Bodenrichtwert',
      NAMESPACES: `xmlns(br,${BR})`,
      FILTER: filter(`xmlns:br="${BR}"`, equals('br:stichtag', `${year}-01-01`)),
    }),
  ),
).flatMap((part) => {
  const art = /BR_Art_Nutzung\/(\d+)/.exec(part)?.[1];
  if (!['3020', '3030', '1410'].includes(art)) return [];
  const key = ['land', 'regierungsbezirk', 'kreis', 'gemeinde']
    .map((n) => tag(part, `adv:${n}`))
    .join('');
  const row = [
    { 3020: 'k', 3030: 'f', 1410: 'e' }[art],
    Number(tag(part, 'br:bodenrichtwert')),
    tag(part, 'br:bodenrichtwertzoneName'),
    tag(part, 'br:ortsteilName'),
    towns.get(key) ?? '',
  ];
  // A second value over the same ground that only holds for plots on the water.
  return [part.includes('UG - Ufergrundstück') ? [...row, 1] : row];
});

const berlin = JSON.parse(
  await load(
    `be-${year}.json`,
    wfs(`https://gdi.berlin.de/services/wfs/brw${year}`, {
      TYPENAMES: `brw${year}:brw${year}_vector`,
      OUTPUTFORMAT: 'application/json',
      SRSNAME: 'EPSG:4326',
    }),
  ),
).features.flatMap(({ properties: p }) => {
  const code = /KGA/.test(p.nutzung) ? 'k' : /S-WO/.test(p.nutzung) ? 'w' : null;
  // Berlin zones have no names and a borough is too large to match by: only the range.
  return code ? [[code, Number(p.brw), '', '', 'Berlin']] : [];
});

const state = (source, license, zones) => ({
  source,
  license,
  date: `${year}-01-01`,
  zones: [...new Set(zones.filter((z) => z[0] && z[1] > 0 && z[4]).map((z) => JSON.stringify(z)))]
    .sort()
    .map((z) => JSON.parse(z)),
});
const out = {
  th: state(
    'Bodenrichtwerte Thüringen (boris_wfs), © GDI-Th',
    'CC BY 4.0, Daten gefiltert und gekürzt',
    thuringia,
  ),
  br: state(
    'Bodenrichtwerte Brandenburg (boris_wfs), © GeoBasis-DE/LGB',
    'dl-de/by-2-0, Daten geändert',
    brandenburg,
  ),
  be: state('Bodenrichtwerte Berlin (brw WFS), Geoportal Berlin', 'dl-de/zero-2-0', berlin),
};
const text = Object.entries(out)
  .map(
    ([key, { zones, ...head }]) =>
      `"${key}":{${JSON.stringify(head).slice(1, -1)},"zones":[\n${zones.map((z) => JSON.stringify(z)).join(',\n')}\n]}`,
  )
  .join(',\n');
writeFileSync(new URL('../src/garden-zone-list.json', import.meta.url), `{\n${text}\n}\n`);
for (const [key, { zones }] of Object.entries(out)) console.log(key, zones.length);

// Building land per village and farm and forest land per municipality or district.
const TH_FIELDS = [
  'BODENRICHTWERT',
  'ENTWICKLUNGSZUSTAND',
  'NUTZUNGSART',
  'NUTZUNG_ERGAENZUNG',
  'GEMARKUNGSNAME',
  'GEMEINDENAME',
  'GEMEINDE',
];
const stichtag = equals('boris:STICHTAG', `${year}-01-01`);
const ripe = equals('boris:ENTWICKLUNGSZUSTAND', 'Baureifes Land (B)');
const thZones = async (file, rule) =>
  members(await load(file, thuringiaURL(`<fes:And>${stichtag}${rule}</fes:And>`, TH_FIELDS))).map(
    (part) => Object.fromEntries(TH_FIELDS.map((f) => [f, tag(part, `boris:${f}`)])),
  );
const thBau = (await thZones(`th-bau-${year}.xml`, ripe))
  .filter(
    (z) =>
      /^(?:W|WS|WR|WA|WB|M|MD|MDW|MI|MK|MU)$/.test(z.NUTZUNGSART) &&
      !/ASB/.test(z.NUTZUNG_ERGAENZUNG),
  )
  .map((z) => [z.GEMEINDENAME, z.GEMEINDE.slice(0, 5), z.GEMARKUNGSNAME, +z.BODENRICHTWERT]);
const TH_LAND = { A: 'acker', GR: 'gruen', F: 'wald' };
const thLand = (await thZones(`th-lf-${year}.xml`, `<fes:Not>${ripe}</fes:Not>`))
  .filter((z) => /\(LF\)/.test(z.ENTWICKLUNGSZUSTAND) && TH_LAND[z.NUTZUNGSART])
  .map((z) => [z.GEMEINDE.slice(0, 5), z.GEMEINDENAME, TH_LAND[z.NUTZUNGSART], +z.BODENRICHTWERT]);

const BB_LAND = { 2100: 'acker', 2200: 'gruen', 2800: 'wald' };
const bbBau = [];
const bbLand = [];
for (const part of members(readFileSync(join(dir, `bb-${year}.xml`), 'utf8'))) {
  const art = /BR_Art_Nutzung\/(\d+)/.exec(part)?.[1] ?? '';
  const stage = tag(part, 'br:entwicklungszustand');
  const value = Number(tag(part, 'br:bodenrichtwert'));
  const key = ['land', 'regierungsbezirk', 'kreis', 'gemeinde']
    .map((n) => tag(part, `adv:${n}`))
    .join('');
  if (stage === '4000' && BB_LAND[art]) bbLand.push([key.slice(0, 5), '', BB_LAND[art], value]);
  // Without areas built outside the villages (ASB, code 1022) and plots on the water.
  if (
    stage !== '1000' ||
    !/^1[12]/.test(art) ||
    /Ergaenzung_Nutzung\/1022|ASB|UG - Ufer/.test(part)
  )
    continue;
  if (towns.get(key))
    bbBau.push([towns.get(key), key.slice(0, 5), tag(part, 'br:ortsteilName'), value]);
}

// Lowest, middle and highest value of each group.
function spread(rows) {
  const groups = new Map();
  for (const row of rows) {
    const value = row.at(-1);
    if (!(value > 0)) continue;
    const id = JSON.stringify(row.slice(0, -1));
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(value);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, values]) => {
      values.sort((a, b) => a - b);
      const half = values.length / 2;
      const mid = (values[Math.ceil(half) - 1] + values[Math.floor(half)]) / 2;
      return [...JSON.parse(id), values[0], Math.round(mid * 100) / 100, values.at(-1)];
    });
}
// An empty village or municipality stands for the whole above it.
const places = (bau) =>
  spread([
    ...bau.map(([town, district, , value]) => [town, district, '', value]),
    ...bau.filter((row) => row[2]),
  ]);
const landRows = (land) =>
  spread([
    ...land.map(([district, , kind, value]) => [district, '', kind, value]),
    ...land.filter((row) => row[1]),
  ]);
const values = {
  th: { source: out.th.source, license: out.th.license, bau: thBau, land: thLand },
  br: { source: out.br.source, license: out.br.license, bau: bbBau, land: bbLand },
};
const block = (rows) => `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]`;
const body = Object.entries(values).map(([key, { source, license, bau, land }]) => {
  const rows = { bau: places(bau), land: landRows(land) };
  console.log(key, 'Ortswerte', rows.bau.length, 'Landwerte', rows.land.length);
  return `"${key}":{${JSON.stringify({ source, license }).slice(1, -1)},\n"bau":${block(rows.bau)},\n"land":${block(rows.land)}}`;
});
writeFileSync(
  new URL('../src/land-values.json', import.meta.url),
  `{"date":"${year}-01-01",\n${body.join(',\n')}\n}\n`,
);
