import { getDocumentProxy } from 'unpdf';
import { TAX, deNumber as number } from './core.mjs';
import { toUTM33 } from './cadastre.mjs';
import { validate } from './finance.mjs';
import { DECISION_RULE, calculateIRR } from './investment-models.mjs';

// Five German auction houses share one system. Lots that found no bidder stay on sale at the
// reserve price, so the buyer competes with nobody and knows the price in advance.
export const LAND_LIST =
  'https://www.dga-ag.de/immobilie-ersteigern/immobilie-suchen-und-finden.html';
export const landListURL = (status) =>
  `${LAND_LIST}?veranstaltungen=all&status=${status}&limit=ascending`;

const entities = { amp: '&', nbsp: ' ', quot: '"', ndash: '–', shy: '' };
const text = (html) =>
  String(html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(\w+);/g, (m, e) => entities[e] ?? m)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/\s+/g, ' ')
    .trim();

// The list of lots: number, status, reserve price, proceeds and place.
export function parseLandList(html) {
  return String(html ?? '')
    .split('tx_goauktion_block')
    .slice(1)
    .map((block) => {
      const link = block.match(/href="([^"]*objekt\/([DSNWP]\d\d-\d\d-\d{3}\w?)\.html[^"]*)"/);
      if (!link) return null;
      const limit = block.match(/ForSorting">\s*(\d+)/);
      const proceeds = block.match(/Auktionserlös<\/label>([\s\S]*?)<\/div>/);
      const point = block.match(/data-lat="([\d.]+)" data-lon="([\d.]+)"/);
      const title = text(block.match(/addr-list">([\s\S]*?)<\/p>/)?.[1]);
      return {
        id: link[2],
        url: new URL(link[1].replace(/&amp;/g, '&'), 'https://www.dga-ag.de').href,
        status: text(block.match(/verkaufsstatus">[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/)?.[1]),
        page: +(block.match(/katalogseite">[\s\S]*?<p>\s*(\d+)/)?.[1] ?? 0) || null,
        limit_eur: limit ? +limit[1] : null,
        sold_eur: proceeds ? number(text(proceeds[1]).match(/[\d.]+/)?.[0]) : null,
        title,
        postcode: title.match(/\b\d{5}\b/)?.[0] ?? null,
        lat: point ? +point[1] : null,
        lon: point ? +point[2] : null,
      };
    })
    .filter(Boolean);
}

const area = (s, re) => {
  let sum = 0;
  for (const m of s.matchAll(re)) sum += number(m[1]) * (m[2] === 'ha' ? 10000 : 1);
  return sum;
};

// One catalogue. The houses print number, status and address in different places, but every lot
// runs from "Lage:" to "Mindestgebot:"; page and reserve price tie it to the list of lots.
export function parseCatalogue(pages) {
  const lots = [];
  pages.forEach((page, index) => {
    let from = 0;
    for (const m of String(page).matchAll(/Mindestgebot:\s*€\s*([\d.]+)/g)) {
      const start = page.lastIndexOf('Lage:', m.index);
      if (start < from) continue;
      const lead = page.slice(Math.max(from, start - 160), start);
      const tail = page.slice(m.index + m[0].length, m.index + m[0].length + 160);
      from = m.index;
      const body = page
        .slice(start, m.index)
        .replace(/([a-zäöüß])\s*-\s*\n(?=[a-zäöüß])/g, '$1')
        .replace(/\s+/g, ' ');
      const object = body.slice(Math.max(0, body.search(/Objekt(?:beschreibung)?:/)));
      const size = body.match(
        /(?:Grundstücksgröße|Grundstück):\s*(?:insgesamt\s*)?(?:rd\.|ca\.)?\s*([\d.,]+)\s*(m²|ha)/,
      );
      const rent = body.match(/Jahres(?:netto)?(?:miete|pacht)[^€]{0,60}€\s*([\d.]+)/);
      const guide = body.match(
        /(?:Bodenrichtwert|BRW)[^€\d]{0,60}(?:€\s*)?(\d[\d.]*(?:,\d+)?)[,–-]*\s*(?:€|EUR)?\s*\/?\s*m²/,
      );
      const leased = object.match(/([\d.,]+)\s*(m²|ha)[^.]{0,90}verpachtet/);
      const points = body.match(
        /(\d{2})\s*(?:BP|Bodenpunkte)|(?:AZ|GZ|Ackerzahl|Grünlandzahl)\s*(\d{2})/,
      );
      lots.push({
        page: index + 1,
        area_m2: size ? number(size[1]) * (size[2] === 'ha' ? 10000 : 1) : null,
        arable_m2: area(object, /([\d.,]+)\s*(m²|ha)\s*(?:große\s*)?Acker/g),
        grass_m2: area(
          object,
          /([\d.,]+)\s*(m²|ha)\s*(?:große\s*)?(?:Dauer)?(?:[Gg]rünland|Weide|Wiese)/g,
        ),
        forest_m2: area(
          object,
          /([\d.,]+)\s*(m²|ha)\s*(?:große\s*)?(?:Forst|Wald|Holzung|Gehölz)/g,
        ),
        leased_m2: leased ? number(leased[1]) * (leased[2] === 'ha' ? 10000 : 1) : null,
        rent_eur_year: rent ? number(rent[1]) : null,
        guide_eur_m2: guide ? number(guide[1]) : null,
        soil_points: points ? +(points[1] ?? points[2]) : null,
        limit_eur: number(m[1]),
        around: `${lead} ${tail}`.replace(/\s+/g, ' ').trim(),
        description: body.trim(),
      });
    }
  });
  return lots;
}

// The list names the catalogue page; two lots of the same price on one page differ by postcode.
export function joinLots(list, catalogues) {
  return list.map((lot) => {
    const same = (catalogues[lot.id.slice(0, 6)] ?? []).filter(
      (c) => c.page === lot.page && c.limit_eur === lot.limit_eur,
    );
    const facts =
      same.length > 1 ? same.find((c) => lot.postcode && c.around.includes(lot.postcode)) : same[0];
    return { ...facts, ...lot, described: !!facts };
  });
}

const PDF_OPTIONS = {
  isEvalSupported: false,
  disableFontFace: true,
  useSystemFonts: false,
  verbosity: 0,
};
export async function cataloguePages(bytes, numbers) {
  const doc = await getDocumentProxy(new Uint8Array(bytes), PDF_OPTIONS);
  const pages = [];
  try {
    for (const n of numbers.filter((x) => x >= 1 && x <= doc.numPages)) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      pages[n - 1] = items.map((x) => (x.str ?? '') + (x.hasEOL ? '\n' : '')).join('');
    }
  } finally {
    await doc.destroy?.();
  }
  return Array.from(pages, (x) => x ?? '');
}

// Mecklenburg-Vorpommern publishes land values and the cadastre without a login.
const MV = 'https://www.geodaten-mv.de/dienste/';
export async function farmlandValue({ lat, lon }, fetcher, kind = 'ackerland') {
  const d = 0.002;
  const query = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetFeatureInfo',
    LAYERS: kind,
    QUERY_LAYERS: kind,
    STYLES: '',
    CRS: 'EPSG:4326',
    BBOX: [lat - d, lon - d, lat + d, lon + d].map((n) => n.toFixed(6)).join(','),
    WIDTH: '101',
    HEIGHT: '101',
    I: '50',
    J: '50',
    FORMAT: 'image/png',
    INFO_FORMAT: 'text/plain',
  });
  const { text: answer } = await fetcher(`${MV}bodenrichtwerte_wms?${query}`);
  const pick = (name) => new RegExp(`${name} = '([^']*)'`).exec(answer)?.[1].trim() || null;
  const value = number(pick('brwkon'));
  return value > 0
    ? { eur_m2: value, date: pick('stag'), soil_points: number(pick('aza') ?? pick('gza')) }
    : null;
}

const BB_VALUES = 'https://isk.geobasis-bb.de/ows/boris_wms';
const BB_MONUMENTS = 'https://gis-bldam-brandenburg.de/ows/bodendenkmale';

// Brandenburg answers with every land value zone at the point: building land and farmland. The
// lowest value of a kind counts, because the plot may lie in either zone.
export async function brandenburgAnswer({ lat, lon }, fetcher, year = 2026) {
  const d = 0.0008;
  const layer = `brw_${year}`;
  const query = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetFeatureInfo',
    LAYERS: layer,
    QUERY_LAYERS: layer,
    STYLES: '',
    CRS: 'EPSG:4326',
    BBOX: [lat - d, lon - d, lat + d, lon + d].map((n) => n.toFixed(6)).join(','),
    WIDTH: '101',
    HEIGHT: '101',
    I: '50',
    J: '50',
    FORMAT: 'image/png',
    INFO_FORMAT: 'text/html',
    FEATURE_COUNT: '10',
  });
  return (await fetcher(`${BB_VALUES}?${query}`)).text;
}

export async function brandenburgValue(point, fetcher, kind, year = 2026) {
  const answer = await brandenburgAnswer(point, fetcher, year);
  const wanted = kind === 'building' ? /Baureifes Land/ : /Landwirtschaftliche Fläche/i;
  const zones = text(answer)
    .split('Bodenrichtwertanzeige')
    .filter((x) => wanted.test(x) && !(kind === 'building' && OUTSIDE.test(x)))
    .map((x) => ({
      eur_m2: number(/([\d.,]+) €\/m²/.exec(x)?.[1]),
      date: /Stichtag (\d\d\.\d\d\.\d{4})/.exec(x)?.[1] ?? null,
      use: /Art der Nutzung ([^(]+)\(/.exec(x)?.[1].trim() ?? null,
      serviced: /beitragsfrei/.test(x),
    }))
    .filter((x) => x.eur_m2 > 0)
    .sort((a, b) => a.eur_m2 - b.eur_m2);
  return zones[0] ?? null;
}

// Zones for built-up spots outside every settlement (farmsteads) say nothing about open land.
export const OUTSIDE = /(?<!\p{L})ASB(?!\p{L})|(?:Au(?:ß|ss)en)bereich/u;

// Saxony answers per kind of land with plain text, one line per attribute.
const SAXONY_VALUES = 'https://www.landesvermessung.sachsen.de/fp/httpproxy/svcdep/wms/boris_';
export async function saxonyAnswer({ lat, lon }, fetcher, layer, year = 2026) {
  const [x, y] = toUTM33({ lat, lon });
  const query = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetFeatureInfo',
    LAYERS: layer,
    QUERY_LAYERS: layer,
    STYLES: '',
    CRS: 'EPSG:25833',
    BBOX: [x - 50, y - 50, x + 50, y + 50].map((n) => n.toFixed(0)).join(','),
    WIDTH: '101',
    HEIGHT: '101',
    I: '50',
    J: '50',
    FORMAT: 'image/png',
    INFO_FORMAT: 'text/plain',
    FEATURE_COUNT: '10',
  });
  const { text: answer } = await fetcher(`${SAXONY_VALUES}${year}?${query}`);
  return answer;
}

export async function saxonyValue(point, fetcher, kind, year = 2026) {
  const layer = `brw_${kind === 'building' ? 'bauland' : 'land_acker'}_${year}`;
  const zones = saxonyZones(await saxonyAnswer(point, fetcher, layer, year), kind);
  return zones[0] ?? null;
}

// The zones of one answer, cheapest first.
export function saxonyZones(answer, kind) {
  if (/ServiceException/.test(answer ?? '')) throw new Error('Richtwerte nicht lesbar');
  return (
    String(answer ?? '')
      .split(/(?=^\s*Feature \d)/m)
      .map((zone) => {
        const get = (name) => new RegExp(`^\\s*${name} = '([^']*)'`, 'm').exec(zone)?.[1] || null;
        return {
          eur_m2: number(get('BODENRICHTWERT_TEXT') ?? ''),
          date: get('STICHTAG_TXT'),
          use: get('NUTZUNG_TEXT'),
          state: get('ENTWICKLUNGSZUSTAND_TEXT'),
          code: get('NUTZUNG'),
        };
      })
      // Land that is only expected to become a building plot must not count as one.
      .filter(
        (z) =>
          z.eur_m2 > 0 &&
          (kind !== 'building' ||
            (/baureif/i.test(z.state ?? '') && !OUTSIDE.test(`${z.code} ${z.use}`))),
      )
      .map(({ code: _, ...z }) => z)
      .sort((a, b) => a.eur_m2 - b.eur_m2)
  );
}

// All zones for building land that reach into a square of this half width around a spot.
export async function saxonyZonesAround([x, y], fetcher, half = 1000, year = 2026) {
  const layer = `brw_bauland_${year}`;
  // One metre per pixel: the layer is hidden at small scales. RADIUS takes the whole square.
  const pixels = String(half * 2);
  const query = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetFeatureInfo',
    LAYERS: layer,
    QUERY_LAYERS: layer,
    STYLES: '',
    CRS: 'EPSG:25833',
    BBOX: [x - half, y - half, x + half, y + half].map((n) => n.toFixed(0)).join(','),
    WIDTH: pixels,
    HEIGHT: pixels,
    I: String(half),
    J: String(half),
    RADIUS: 'bbox',
    FORMAT: 'image/png',
    INFO_FORMAT: 'text/plain',
    FEATURE_COUNT: '300',
  });
  const { text: answer } = await fetcher(`${SAXONY_VALUES}${year}?${query}`);
  return saxonyZones(answer, 'building');
}

// Registered archaeological areas in Brandenburg. Digging there needs a permit and the builder
// pays for the excavation; the auction catalogues do not mention it.
export async function monumentAt({ lat, lon }, fetcher) {
  const d = 0.0002;
  const query = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '1.1.0',
    REQUEST: 'GetFeature',
    TYPENAME: 'Bodendenkmal-Flaechen',
    SRSNAME: 'EPSG:4326',
    BBOX: `${[lat - d, lon - d, lat + d, lon + d].map((n) => n.toFixed(6)).join(',')},EPSG:4326`,
  });
  const { text: answer } = await fetcher(`${BB_MONUMENTS}?${query}`);
  if (!/FeatureCollection/.test(answer ?? '')) throw new Error('Bodendenkmale nicht lesbar');
  return /featureMember/.test(answer);
}

// Hammer price divided by the official land value, from the December 2026 results of these houses.
export const SOLD_PLOTS = {
  low: 0.47,
  br: 'Vier Grundstücke in Brandenburg, teils mit Altbestand, brachten in denselben Auktionen im Dezember 2026 zwischen 47 und 80 % des Bodenrichtwerts, ein fünftes nur 18 %. Ein freihändiger Verkauf mit positivem Bauvorbescheid kann mehr bringen, dauert aber länger.',
};

// What the catalogue says decides which market a lot belongs to.
export function landKind(lot) {
  const s = `${lot.title} ${lot.description ?? ''}`;
  if (/Wohnfläche|Wohn-\/Nutzfläche|Miteigentum|Erbbau|Bungalow|Ruine|Eigentumswohnung/i.test(s))
    return 'other';
  if (/Außenbereich/.test(s))
    return /Acker|[Ll]andwirtschafts?(?:liche )?[Ff]läche|Grünland/.test(s) ? 'farmland' : 'other';
  return /Innenbereich|§ 30 BauGB|Bauvorbescheid|Baugrundstück|reines Wohngebiet/i.test(s)
    ? 'building'
    : 'other';
}

// What farmland of one to two hectares fetched on average, all sales of the year 2024.
export const PAID_FARMLAND = {
  mv: {
    eur_m2: 2.55,
    cases: 72,
    source:
      'https://www.laiv-mv.de/static/LAIV/Statistik/Dateien/Publikationen/M%20I%20Preise%20und%20Preisindizes/M%20173/M173%202024%2000.pdf',
  },
};
// Below this size a sale of farmland needs no permit under the state's law, so nobody can refuse
// a buyer who is not a farmer (§ 2 GrdstVG and the states' implementing acts).
export const PERMIT_FREE_M2 = {
  source:
    'https://www.dnoti.de/fileadmin/user_upload/Arbeitshilfen/Immobilienrecht/Freigrenzen2019_01_01.pdf',
  mv: 20000,
};

// At a court auction there is no notary: award fee and land register only. zvg-pilot names
// costs without transfer tax of 165 € at 6.287 €, 199 € at 8.950 € and 130 € at 4.200 €.
export const COURT_FEES_MIN_EUR = 200;

// Buyer's premium of all five houses, VAT included (conditions of sale, December 2026).
export const premiumPct = (price) =>
  price < 20000 ? 17.85 : price < 50000 ? 11.9 : price < 100000 ? 9.52 : 7.14;

// The highest bid whose total with premium stays within `net`; the rate follows the bid.
export function bidWithin(net, other = 0) {
  for (const [from, rate] of [
    [100000, 7.14],
    [50000, 9.52],
    [20000, 11.9],
  ]) {
    const bid = net / (1 + rate / 100 + other);
    if (bid >= from) return bid;
  }
  return Math.min(net / (1.1785 + other), 19999);
}

// Land with a running lease: foreign garages or huts, allotments, ground leases, masts, adverts.
// Hammer price over annual rent on lots sold by these houses (December 2026).
export const LEASE_SALES = {
  // Land under other people's garages or huts.
  foreign: { median: 50, low: 12, high: 185, cases: 7 },
  // Own garages or parking spaces that are let.
  own: { median: 10, low: 5, high: 11, cases: 6 },
  // Roughly what still bears the 9 % after tax; an approximation, not a calculation per lot.
  bearable: 6,
  min_rent_share: 0.1,
  // Below this the rent does not even pay for keeping the ground safe.
  thin_rent_share: 0.03,
};
const LEASE_WORDS =
  /Garagen|Stellpl|Kleingart|Gartengrundstück|Erholung|Bungalow|Datsche|Lauben|Erbbau|Fremdeigentum|Mobilfunk|Funkmast|Trafo|Werbe(?:tafel|anlage|fläche)/i;
const LEASE_RENT =
  /(?:Jahres(?:netto|brutto)?(?:kalt)?(?:pacht|miete)|(?:Pacht|Miet)einnahmen|Erbbauzins)(?!\s*mtl)([^\d€]{0,60}?)(€|EUR)?\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(?:\d\d|[–-]))?\s*(€|EUR)?/gi;
const PER_MONTH = /^\s*(?:netto|brutto|kalt|warm)?\s*(?:\/|pro|je|im)?\s*(?:mtl|monat)/i;
// The yearly rent the text names; monthly amounts and numbers without a currency do not count.
export function leaseRent(text) {
  for (const m of String(text ?? '').matchAll(LEASE_RENT)) {
    const after = m.input.slice(m.index + m[0].length, m.index + m[0].length + 30);
    if ((m[2] || m[4]) && !/mtl|monatlich/i.test(m[1]) && !PER_MONTH.test(after))
      return Number(m[3].replace(/\./g, ''));
  }
  return null;
}
// Ground under other people's huts or garages earns its rent and nothing else. Where the rent
// is far too small for the asked price, the lot says so instead of staying silent.
const USERS_OWN =
  /General(?:pacht|zwischenpacht)|(?:Aufbauten|Lauben|Garagen|Bungalows|Gebäude)[^.]{0,80}(?:Eigentum der (?:Pächter|Nutzer|Mieter)|Fremdeigentum)/i;
export function thinLease({ text, limit_eur }) {
  const said = String(text ?? '').replace(/\s+/g, ' ');
  const rent = LEASE_WORDS.test(said) && USERS_OWN.test(said) ? leaseRent(said) : null;
  if (!rent || !(limit_eur > 0) || rent >= limit_eur * LEASE_SALES.thin_rent_share) return null;
  return { rent_eur_year: rent, share_pct: Math.round((rent / limit_eur) * 1000) / 10 };
}

const EAST = ['be', 'br', 'mv', 'sn', 'st', 'th'];
export function leaseDeal({ text, limit_eur, state }) {
  const said = String(text ?? '').replace(/\s+/g, ' ');
  const rent = LEASE_WORDS.test(said) ? leaseRent(said) : null;
  if (!rent || !(limit_eur > 0) || rent < limit_eur * LEASE_SALES.min_rent_share) return null;
  const foreign =
    /Fremdeigentum|fremde[nr]? (?:Garagen|Gebäude|Lauben)|Gebäudeeigentum|Erbbau|verpachtet|Jahres(?:netto)?pacht/i.test(
      said,
    );
  // Bearable total cost is a multiple of the rent; premium, tax, notary and register come off.
  const all = rent * LEASE_SALES.bearable;
  const max = Math.max(0, Math.floor(bidWithin(all, (TAX[state] ?? 0.065) + 0.02) / 100) * 100);
  const sold = foreign ? LEASE_SALES.foreign : LEASE_SALES.own;
  const at = (factor) => Math.max(limit_eur, Math.round((rent * factor) / 100) * 100);
  const users =
    /\b(\d+|zwei|drei|vier|fünf|sechs)\s+(?:verpachtete[n]?\s+|vermietete[n]?\s+)?(Garagen|Pachtverträge|Pächter|Nutzer|Parzellen|Stellplätze)/i.exec(
      said,
    );
  const hints = [
    foreign &&
      EAST.includes(state) &&
      /Garage|Laube|Bungalow|Datsche|Erholung/i.test(said) &&
      'Bei Altverträgen aus der DDR trägt der Eigentümer seit 2023 die Abbruchkosten fremder Bauten (§ 15 Abs. 3 SchuldRAnpG).',
    foreign &&
      'Pachtverträge können beim Ende Werterstattung an den Nutzer verlangen: Verträge lesen.',
    /(?:Zuwegung|Zufahrt)[^.]{0,30}über Fremd|nicht (?:dinglich )?gesichert|gefangene|(?:ohne|keine)[^.]{0,30}(?:Zufahrt|Zuwegung)/i.test(
      said,
    ) && 'Laut Text kein gesicherter Zugang (gefangenes Grundstück).',
  ].filter(Boolean);
  return {
    rent_eur_year: rent,
    users: users ? `${users[1]} ${users[2]}` : null,
    foreign,
    yield_pct:
      Math.round(
        (rent / (limit_eur * (1 + premiumPct(limit_eur) / 100 + (TAX[state] ?? 0.065) + 0.02))) *
          1000,
      ) / 10,
    max_bid_eur: max,
    hammer: {
      eur: at(sold.median),
      low_eur: at(sold.low),
      high_eur: at(sold.high),
      cases: sold.cases,
    },
    hints,
  };
}
const whole = (n) => `${n.toLocaleString('de-DE', { useGrouping: 'always' })} €`;
export const leaseLines = (d) => [
  `Laufende Pacht oder Miete laut Text ${whole(d.rent_eur_year)} im Jahr${d.users ? ` (${d.users})` : ''}, ${String(d.yield_pct).replace('.', ',')} % der Gesamtkosten zum Limit.`,
  `Näherung: Höchstgebot ${whole(d.max_bid_eur)} (${LEASE_SALES.bearable} Jahresbeträge abzüglich Nebenkosten; ohne Leerstand, Haftung und Arbeit geprüft).`,
  `Erwarteter Zuschlag ${whole(d.hammer.eur)} (${whole(d.hammer.low_eur)} bis ${whole(d.hammer.high_eur)}, ${d.hammer.cases} verkaufte Lose, eher zu hoch).`,
  ...d.hints,
];

const range = (minimum, maximum, value) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value === undefined ? {} : { default: value }),
});
export const LAND_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['price_eur', 'area_m2', 'value_eur_m2', 'state'],
  properties: {
    price_eur: range(500, 500000),
    area_m2: range(100, 5000000),
    value_eur_m2: range(0.05, 1000),
    state: { type: 'string', enum: Object.keys(TAX) },
    rent_eur_year: range(0, 100000, 0),
    // Without an own access only the farmers around it buy, and they know it.
    base_discount_pct: range(0, 90, 15),
    stress_discount_pct: range(0, 95, 35),
    months_to_sale: range(1, 240, 30),
    stress_months: range(1, 360, 60),
    selling_cost_pct: range(0, 20, 3),
    // Land tax and the levy of the water and soil association.
    carrying_eur_ha_year: range(0, 500, 27),
    hours: range(0, 500, 25),
    hourly_rate_eur: range(0, 100, 25),
    income_tax_percent: range(0, 50, 35),
    budget_eur: range(1000, 500000, 30000),
    // Only for sales without the buyer's premium of the auction houses.
    premium_pct: range(0, 30),
    // Least notary and land register cost; court lots pass COURT_FEES_MIN_EUR.
    fees_min_eur: range(0, 5000, 450),
  },
};
const cents = (x) => Math.round(x * 100) / 100;

function landCase(o, { discount, months, resale }) {
  const premium = (o.price_eur * (o.premium_pct ?? premiumPct(o.price_eur))) / 100;
  const transfer = o.price_eur > 2500 ? o.price_eur * (TAX[o.state] ?? 0.065) : 0;
  const notary = Math.max(o.fees_min_eur, o.price_eur * 0.025);
  const capital = o.price_eur + premium + transfer + notary;
  const labour = o.hours * o.hourly_rate_eur;
  const tax = o.income_tax_percent / 100;
  const net_rent = o.rent_eur_year - (o.carrying_eur_ha_year * o.area_m2) / 10000;
  const rent_after_tax = net_rent - Math.max(0, net_rent) * tax;
  const sale =
    (resale ?? o.value_eur_m2 * o.area_m2 * (1 - discount / 100)) * (1 - o.selling_cost_pct / 100);
  // Sold within ten years, the gain is taxed as income (§ 23 EStG).
  const gain_tax = months < 120 ? Math.max(0, sale - capital) * tax : 0;
  const flows = (start) => {
    const rows = [{ t: 0, amount: -start }];
    for (let m = 12; m < months; m += 12) rows.push({ t: m / 12, amount: rent_after_tax });
    const rest = (((months - 1) % 12) + 1) / 12;
    rows.push({ t: months / 12, amount: rent_after_tax * rest + sale - gain_tax });
    return rows;
  };
  const irr = (start) => {
    const r = calculateIRR(flows(start));
    return r == null ? null : cents(r);
  };
  return {
    capital_eur: Math.round(capital),
    sale_eur: Math.round(sale),
    months,
    rent_after_tax_eur: Math.round((rent_after_tax * months) / 12),
    profit_after_tax_eur: Math.round(sale - gain_tax - capital + (rent_after_tax * months) / 12),
    irr_after_labour_pct: irr(capital + labour),
    irr_cash_pct: irr(capital),
  };
}

function landCases(o) {
  return {
    base: landCase(o, { discount: o.base_discount_pct, months: o.months_to_sale }),
    stress: landCase(o, { discount: o.stress_discount_pct, months: o.stress_months }),
    // Nobody pays more than the reserve price that failed at the auction.
    severe: landCase(o, { resale: o.price_eur, months: o.stress_months }),
    // Kept for ten years, the gain is free of tax.
    ten_years: landCase(o, { discount: o.base_discount_pct, months: 120 }),
  };
}
const landPasses = (o, { base, stress }) =>
  base.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct &&
  stress.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct &&
  base.capital_eur <= o.budget_eur;

// Where no official value can be read: the value per square metre from which the reserve price pays.
export function neededValue(input, { up_to_cent = 2000 } = {}) {
  const o = validate(LAND_SCHEMA, { ...input, value_eur_m2: 1 });
  const pays = (cent) => {
    const x = { ...o, value_eur_m2: cent / 100 };
    return landPasses(x, landCases(x));
  };
  let [low, high] = [1, up_to_cent];
  if (!pays(high)) return null;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (pays(middle)) high = middle;
    else low = middle + 1;
  }
  return high / 100;
}

export function evaluateLand(input) {
  const o = validate(LAND_SCHEMA, input);
  const at = (price) => landCases({ ...o, price_eur: price });
  const passes = (cases) => landPasses(o, cases);
  const now = at(o.price_eur);
  let max = null;
  const worth = Math.min(o.value_eur_m2 * o.area_m2, o.budget_eur);
  for (let p = Math.floor(worth / 100) * 100; p >= 500; p -= 100)
    if (passes(at(p))) {
      max = p;
      break;
    }
  const verdict = passes(now)
    ? 'PASS'
    : now.base.irr_after_labour_pct > 6 && now.base.capital_eur <= o.budget_eur
      ? 'MARGINAL'
      : 'REJECT';
  return {
    model: 'auction_land',
    verdict,
    ...now,
    paid_share_of_value_pct: Math.round((o.price_eur / (o.value_eur_m2 * o.area_m2)) * 100),
    max_purchase_price_eur: max,
    assumptions: o,
  };
}
