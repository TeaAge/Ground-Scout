// Writes src/garden-zone-list.json from the official downloads; run once a year:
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
