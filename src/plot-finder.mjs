// Building plots sold against a minimum bid or for little money. The advert rarely says more than
// a size and a village. The size to the square metre finds the parcel in the land register, and at
// that spot the state's own services tell the land value, the slope and the flood zone.
import { errorLines } from './run-report.mjs';
import { feeOf, lessFee } from './commission.mjs';
import { OUTSIDE, brandenburgValue, saxonyValue, saxonyZonesAround } from './auction-land.mjs';
import { plotWarnings, valueJump } from './plot-warnings.mjs';
import {
  CADASTRE,
  centre,
  fromUTM,
  describeLot,
  geoJSONParcelsURL,
  parcelsURL,
  pictureURL,
  readParcels,
  toUTM,
  touches,
  zoneOf,
  closedNote,
} from './cadastre.mjs';
import { deNumber as number } from './core.mjs';
import { evaluatePlot, notForBuilding, plotFaults, officialLandValue } from './court-plots.mjs';
import {
  classifiedCards,
  classifiedOffer,
  portalCards,
  portalURL,
  readPages,
  noCards,
} from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import { withAge, youngerThan } from './offer-age.mjs';
import { homeValue, pointAt } from './point-facts.mjs';
import { nameDistricts, zoningStore } from './hesse-zoning.mjs';
import { villageMatch, villageOf, villageParcels } from './village-parcels.mjs';

export const PLOT_FINDER = {
  // Auctions in the east bring 47 to 80 % of the official value; a private seller does no better.
  resale_share: 0.65,
  // One percent of slope is nothing; from here on a house needs walls, piles or a basement.
  steep_pct: 15,
  narrow_m: 12,
  // Three metres to each boundary are kept free, so less than this leaves only a slim house.
  tight_m: 15,
  sloping_pct: 8,
  radius_m: 4000,
  // From this size on, water and woodland in the parcel are not worth the building land value.
  split_area_m2: 1500,
  // Half width of the square searched for the lowest value around a parcel found by size only.
  floor_radius_m: 1000,
  // With more places than this, their flood areas are not asked one by one.
  flood_places: 6,
};
const STATES = {
  he: ['hessen', 4279],
  sn: ['sachsen', 3799],
  br: ['brandenburg', 7711],
  th: ['thueringen', 3548],
  mv: ['mecklenburg-vorpommern', 61],
  ni: ['niedersachsen', 2428],
  rp: ['rheinland-pfalz', 4938],
  nw: ['nordrhein-westfalen', 928],
};
// Said in the text of vineyards, gardens and rock faces that are listed as building plots.
const NOT_BUILDABLE =
  /gartenland|weinbergsbrache|ohne klassische bau|§ ?35 (abs|bau)|laut flächennutzungsplan grünfläche/i;
const NO_SALE = /erbbau|erbpacht|vermiet|verpacht|zur miete|zu pachten|pacht\b|suche /i;
// The words of sellers who take bids: the price shown is only the lower limit.
const BIDDING = [
  'mindestgebot',
  'gegen-gebot',
  'bieterverfahren',
  'gebotsverfahren',
  'nachauktion',
  'auktion',
];
const BY_BID =
  /mindestgebot|gegen gebot|bieterverfahren|gebotsverfahren|marktpreisverfahren|auktion|höchstgebot/i;

export const plotFinderPages = (pages = 3) => {
  const numbers = Array.from({ length: pages }, (_, i) => i + 1);
  const page = (path, term, code) =>
    numbers.map(
      (n) =>
        `https://www.kleinanzeigen.de/s-grundstuecke-garten/${path}${n > 1 ? `seite:${n}/` : ''}${term}/k0c207${code}`,
    );
  return [
    ...BIDDING.flatMap((term) => page('', term, '')),
    ...Object.values(STATES).flatMap(([name, id]) =>
      ['baugrundstueck', 'bauplatz', 'mischgebiet'].flatMap((term) =>
        page(`${name}/`, term, `l${id}`),
      ),
    ),
  ];
};

// Twenty adverts a page; no state had more than 174 in December 2026.
export const portalPages = (budget_eur = 30000, pages = 9) =>
  Object.values(STATES).flatMap(([name]) =>
    Array.from({ length: pages }, (_, i) => portalURL(name, i + 1, budget_eur)),
  );

const AVE = 'http://repository.gdi-de.org/schemas/adv/produkt/alkis-vereinfacht/2.0';
export function parcelsBySizeURL(state, [x, y], area, radius = PLOT_FINDER.radius_m) {
  if (CADASTRE[state].json) return geoJSONParcelsURL(state, [x, y], radius, area);
  // The INSPIRE service takes no size filter, so only the close surroundings are read.
  if (CADASTRE[state].inspire) return parcelsURL(state, [x, y], 700);
  const srs = `urn:ogc:def:crs:EPSG::258${zoneOf(state)}`;
  const literal = (tag, v) => `<fes:${tag}><fes:Literal>${v}</fes:Literal></fes:${tag}>`;
  const corner = (tag, d) => `<gml:${tag}>${Math.round(x + d)} ${Math.round(y + d)}</gml:${tag}>`;
  const filter =
    `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:ave="${AVE}"><fes:And>` +
    `<fes:PropertyIsBetween><fes:ValueReference>ave:flaeche</fes:ValueReference>${literal('LowerBoundary', area - 1)}${literal('UpperBoundary', area + 1)}</fes:PropertyIsBetween>` +
    `<fes:BBOX><fes:ValueReference>ave:geometrie</fes:ValueReference><gml:Envelope srsName="${srs}">${corner('lowerCorner', -radius)}${corner('upperCorner', radius)}</gml:Envelope></fes:BBOX>` +
    '</fes:And></fes:Filter>';
  return `${CADASTRE[state].parcels}?${new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'ave:Flurstueck',
    NAMESPACES: `xmlns(ave,${AVE})`,
    COUNT: '200',
    SRSNAME: srs,
    FILTER: filter,
  })}`;
}

const at = ([x, y], half, extra) =>
  new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.1.1',
    REQUEST: 'GetFeatureInfo',
    STYLES: '',
    BBOX: [x - half, y - half, x + half, y + half].map((n) => n.toFixed(1)).join(','),
    WIDTH: '101',
    HEIGHT: '101',
    X: '50',
    Y: '50',
    FORMAT: 'image/png',
    FEATURE_COUNT: '10',
    ...extra,
  });
const lowest = (zones) =>
  zones
    .filter((z) => z.eur_m2 > 0 && !OUTSIDE.test(z.use ?? ''))
    .sort((a, b) => a.eur_m2 - b.eur_m2)[0] ?? null;

export async function hesseValue(spot, fetcher) {
  const { text } = await fetcher(
    `https://www.gds-srv.hessen.de/cgi-bin/lika-services/ogc-free-maps.ows?${at(spot, 50, {
      LAYERS: 'hboris_feature',
      QUERY_LAYERS: 'hboris_feature',
      SRS: 'EPSG:25832',
      INFO_FORMAT: 'text/plain',
    })}`,
  );
  return lowest(
    String(text ?? '')
      .split(/(?=^\s*Feature \d)/m)
      .map((zone) => {
        const get = (name) => new RegExp(`^\\s*${name} = '([^']*)'`, 'm').exec(zone)?.[1] || null;
        return {
          eur_m2: /^Baureifes/.test(get('ENTW_KLART') ?? '') ? number(get('BRW')) : null,
          date: get('STAG'),
          use: get('NUTA_KLART'),
          serviced: get('BEIT_KLART'),
        };
      }),
  );
}

export async function thuringiaValue(spot, fetcher, year = 2026) {
  const layer = `BODENRICHTWERTZONE_${year}0101`;
  const { text } = await fetcher(
    `https://www.geoproxy.geoportal-th.de/geoproxy/services/boris/boris_wms?${at(spot, 50, {
      LAYERS: layer,
      QUERY_LAYERS: layer,
      SRS: 'EPSG:25832',
      INFO_FORMAT: 'text/xml',
    })}`,
  );
  return lowest(
    String(text ?? '')
      .split(/<boris:bodenrichtwertzone /)
      .slice(1)
      .map((zone) => {
        const get = (name) => new RegExp(`<boris:${name}>([^<]*)`).exec(zone)?.[1] || null;
        return {
          eur_m2: /^Baureifes/.test(get('ENTWICKLUNGSZUSTAND') ?? '')
            ? Number(get('BODENRICHTWERT'))
            : null,
          date: get('STICHTAG'),
          use: get('NUTZUNG_ART'),
          serviced: get('BEITRAGSRECHTLICHER_ZUSTAND'),
        };
      }),
  );
}

// For states whose own service is closed to programs: a public page that repeats the official
// value of the zone at a point, for all of Germany.
export async function publishedValue(point, fetcher) {
  const facts = await pointAt(point, fetcher);
  // Ground in the flood area gets no building value.
  return facts.flood === 'rot' ? null : homeValue(facts);
}

// Mecklenburg-Vorpommern answers every zone at the point. The zones for farmsteads outside the
// villages span whole districts, towns included, so they say nothing and are not asked.
const MV_LAYERS = 'wohnbauflaeche,gemischte_bauflaeche,sanierungsgebiet';
export async function mvValue(spot, fetcher) {
  const { text } = await fetcher(
    `https://www.geodaten-mv.de/dienste/bodenrichtwerte_wms?${at(spot, 20, {
      LAYERS: MV_LAYERS,
      QUERY_LAYERS: MV_LAYERS,
      SRS: 'EPSG:25833',
      INFO_FORMAT: 'text/plain',
    })}`,
  );
  const said = String(text ?? '');
  if (/ServiceException/.test(said) || !/GetFeatureInfo results|Layer '/.test(said))
    throw new Error('Richtwerte nicht lesbar');
  return lowest(
    said
      .split(/(?=^\s*Feature \d)/m)
      .slice(1)
      .map((zone) => {
        const get = (name) => new RegExp(`^\\s*${name} = '([^']*)'`, 'm').exec(zone)?.[1].trim();
        return {
          eur_m2: get('ewzkuerzel') === 'B' ? number(get('brwkon')) : null,
          date: get('stag') || null,
          use: get('class') || null,
          serviced: get('bazkuerzel') || null,
        };
      }),
  );
}

// The lowest value for homes or mixed use around the parcels; null where no service lists zones.
export async function lowestAround(state, spots, fetcher) {
  if (state !== 'sn') return null;
  const asked = [];
  const zones = [];
  for (const spot of spots) {
    if (asked.length >= 3) break;
    if (asked.some(([x, y]) => Math.hypot(spot[0] - x, spot[1] - y) < 500)) continue;
    asked.push(spot);
    zones.push(...(await saxonyZonesAround(spot, fetcher, PLOT_FINDER.floor_radius_m)));
  }
  return lowest(zones.filter((z) => /wohn|misch|dorf/i.test(z.use ?? '')));
}

export async function buildingValue(state, spot, fetcher) {
  if (state === 'th') return thuringiaValue(spot, fetcher);
  const point = fromUTM(spot, zoneOf(state));
  const published = async () => {
    const value = await publishedValue(point, fetcher);
    return value && { ...value, source: 'grundradar.de' };
  };
  // Hesse and Lower Saxony close their own services to programs; the public page is its own offer.
  if (['he', 'ni'].includes(state))
    try {
      return state === 'he'
        ? await hesseValue(spot, fetcher)
        : await officialLandValue({ state, latitude: point.lat, longitude: point.lon }, fetcher);
    } catch (e) {
      if (e.code !== 'BLOCKED') throw e;
      return published();
    }
  if (state === 'mv') return mvValue(spot, fetcher);
  if (['rp', 'nw'].includes(state)) return published();
  return state === 'sn'
    ? saxonyValue(point, fetcher, 'building')
    : brandenburgWithPast(point, fetcher);
}

async function brandenburgWithPast(point, fetcher) {
  const value = await brandenburgValue(point, fetcher, 'building');
  if (!value) return value;
  const before = await brandenburgValue(point, fetcher, 'building', 2021).catch(() => null);
  return before ? { ...value, before } : value;
}

// Height above sea level in metres; Brandenburg offers no open point query.
async function heightAt(state, [x, y], fetcher) {
  if (state === 'he') {
    const e = Math.floor(x);
    const n = Math.floor(y);
    const { text } = await fetcher(
      `https://inspire-hessen.de/raster/dgm1/ows?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=he_dgm1&SUBSET=E(${e},${e + 1})&SUBSET=N(${n},${n + 1})&FORMAT=application/json`,
    );
    return Number(/-?\d+(?:\.\d+)?/.exec(text ?? '')?.[0] ?? NaN);
  }
  if (state === 'sn') {
    const { text } = await fetcher(
      `https://geodienste.sachsen.de/wms_geosn_hoehe/guest?${at([x, y], 10, {
        LAYERS: 'gelaendehoehe',
        QUERY_LAYERS: 'gelaendehoehe',
        SRS: 'EPSG:25833',
        INFO_FORMAT: 'text/plain',
      })}`,
    );
    return Number(/HOEHE DHHN:\s*(-?[\d.,]+)/.exec(text ?? '')?.[1].replace(',', '.') ?? NaN);
  }
  const { text } = await fetcher(
    `https://www.geoproxy.geoportal-th.de/geoproxy/services/ctr/dgm?${at([x, y], 10, {
      LAYERS: 'dgm5_z',
      QUERY_LAYERS: 'dgm5_z',
      SRS: 'EPSG:25832',
      INFO_FORMAT: 'application/vnd.ogc.gml',
    })}`,
  );
  return Number(/<value_0>(-?[\d.]+)/.exec(text ?? '')?.[1] ?? NaN);
}

// The plane that fits the heights best; its steepest fall in percent.
export function slopeOf(points) {
  const p = points.filter((v) => v.every(Number.isFinite));
  if (p.length < 4) return null;
  const mean = (i) => p.reduce((s, v) => s + v[i], 0) / p.length;
  const [mx, my, mz] = [mean(0), mean(1), mean(2)];
  const sum = (f) => p.reduce((s, v) => s + f(v[0] - mx, v[1] - my, v[2] - mz), 0);
  const xx = sum((x) => x * x);
  const yy = sum((_, y) => y * y);
  const xy = sum((x, y) => x * y);
  const xz = sum((x, _, z) => x * z);
  const yz = sum((_, y, z) => y * z);
  const d = xx * yy - xy * xy;
  if (d < 1) return null;
  return Math.round(Math.hypot((xz * yy - yz * xy) / d, (yz * xx - xz * xy) / d) * 1000) / 10;
}

// Mean fall in percent from point to point along a border, weighted by the distance.
export function fallAlong(points) {
  const p = points.filter((v) => v.every(Number.isFinite));
  let rise = 0;
  let way = 0;
  for (let i = 1; i < p.length; i++) {
    const far = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    // Straight across the strip the height model is coarser than the distance.
    if (far < 20) continue;
    rise += Math.abs(p[i][2] - p[i - 1][2]);
    way += far;
  }
  return way ? Math.round((rise / way) * 1000) / 10 : null;
}

// States whose own height service answers for a point.
export const SLOPE_STATES = ['he', 'sn', 'th'];
export async function parcelSlope(state, parcel, fetcher) {
  if (!SLOPE_STATES.includes(state)) return null;
  const mid = centre([parcel]);
  const ring = parcel.rings[0].slice(0, -1);
  const step = Math.max(1, Math.floor(ring.length / 8));
  // A little inside the border, so that a wall along the street does not count as slope. In a bent
  // strip that would lie beside the land, so there the border itself is measured.
  const strip = widthOf(parcel) < 10;
  const inward = strip ? 1 : 0.85;
  const spots = [
    mid,
    ...ring
      .filter((_, i) => i % step === 0)
      .map(([x, y]) => [mid[0] + (x - mid[0]) * inward, mid[1] + (y - mid[1]) * inward]),
  ];
  const points = [];
  for (const s of spots) points.push([...s, await heightAt(state, s, fetcher)]);
  // No plane fits a strip that bends over a hill: there the falls along the border count.
  return strip ? fallAlong(points.slice(1)) : slopeOf(points);
}

// Width of a strip with the same area and outline; a house needs about 12 m.
export function widthOf(parcel) {
  const outline = parcel.rings[0]
    .slice(1)
    .reduce(
      (s, p, i) => s + Math.hypot(p[0] - parcel.rings[0][i][0], p[1] - parcel.rings[0][i][1]),
      0,
    );
  const half = outline / 2;
  const root = half * half - 4 * parcel.area_m2;
  return Math.round(((half - Math.sqrt(Math.max(0, root))) / 2) * 10) / 10;
}

// Each state's flood services. A hazard map alone is not enough: it skips small rivers, while
// building is already banned in the areas fixed by decree.
const BANNED = 'Bauen verboten (§ 78 WHG)';
const DECREE = `festgesetztes Überschwemmungsgebiet, ${BANNED}`;
const FLOOD = {
  he: {
    sr: 25832,
    services: [
      ['https://geodienste-umwelt.hessen.de/arcgis/rest/services/hwrm/gefahrenkarten', 'all'],
      ['https://geodienste-umwelt.hessen.de/arcgis/rest/services/hwrm/hwrm', 'all:1,2,3,25'],
    ],
  },
  sn: {
    sr: 25833,
    services: [
      ['https://luis.sachsen.de/arcgis/rest/services/wasser/hochwassergefaehrdung', 'all'],
    ],
    decree: async (spot, fetcher) => {
      const hits = await identify(
        'https://luis.sachsen.de/arcgis/rest/services/wasser/ueg_uegef',
        'all:1',
        25833,
        spot,
        fetcher,
      );
      return hits.some((r) => /festgesetzt/i.test(r.layerName)) ? DECREE : null;
    },
  },
  br: {
    decree: async (spot, fetcher) => {
      const layer = 'Festgesetzte_Ueberschwemmungsgebiete';
      const { text } = await fetcher(
        `https://maps.brandenburg.de/services/wms/uesg?${new URLSearchParams({
          SERVICE: 'WMS',
          VERSION: '1.3.0',
          REQUEST: 'GetFeatureInfo',
          LAYERS: layer,
          QUERY_LAYERS: layer,
          STYLES: '',
          CRS: 'EPSG:25833',
          BBOX: square(spot, 10),
          WIDTH: '101',
          HEIGHT: '101',
          I: '50',
          J: '50',
          FORMAT: 'image/png',
          INFO_FORMAT: 'text/xml',
        })}`,
      );
      if (!/<FeatureInfoResponse/.test(text ?? ''))
        throw new Error('Überschwemmungsgebiete nicht lesbar');
      return /<FIELDS\b/.test(text) ? DECREE : null;
    },
  },
  mv: {
    decree: async (spot, fetcher) => {
      const { text } = await fetcher(
        `https://umweltkarten.lung-mv.de/dienste/wg_schutzgebiete?${at(spot, 10, {
          LAYERS: 'uesg',
          QUERY_LAYERS: 'uesg',
          SRS: 'EPSG:25833',
          INFO_FORMAT: 'text/plain',
        })}`,
      );
      if (!/GetFeatureInfo results|no results/i.test(text ?? ''))
        throw new Error('Überschwemmungsgebiete nicht lesbar');
      return /Feature \d/.test(text) ? DECREE : null;
    },
  },
  th: {
    // This layer also holds areas that are only secured for the time being; the ban is the same.
    decree: async ([x, y], fetcher) => {
      const { text } = await fetcher(
        `https://www.geoproxy.geoportal-th.de/geoproxy/services/uesg_wfs?${new URLSearchParams({
          SERVICE: 'WFS',
          VERSION: '2.0.0',
          REQUEST: 'GetFeature',
          TYPENAMES: 'tmlnu:UEBERSCHWEMMUNGSGEBIETE',
          NAMESPACES: 'xmlns(tmlnu,http://www.geoproxy.geoportal-th.de/tmlnu)',
          resultType: 'hits',
          BBOX: `${square([x, y], 1)},urn:ogc:def:crs:EPSG::25832`,
        })}`,
      );
      const hits = /numberMatched="(\d+)"/.exec(text ?? '')?.[1];
      if (hits === undefined) throw new Error('Überschwemmungsgebiete nicht lesbar');
      return Number(hits) ? `Überschwemmungsgebiet (festgesetzt oder gesichert), ${BANNED}` : null;
    },
  },
};
const square = ([x, y], half) =>
  [x - half, y - half, x + half, y + half].map((n) => n.toFixed(0)).join(',');

// Effective zoning plan of northern Rhineland-Palatinate: building use such as "M" or "W",
// false outside every settlement area. The value map alone also covers vineyards and meadows.
const ZONING = {
  rp: 'https://rok25online.rlp.de/sgdn_client_suite/apps/service/wms_getmap.php',
};
// The map stops at the districts around Mainz and further south, so an empty answer there says nothing.
const mapped = (x, y) => y > 5560000 || (y > 5520000 && x < 405000);

export async function zonedFor(state, [x, y], fetcher) {
  if (!ZONING[state] || !mapped(x, y)) return null;
  const layer = 'siedlungsflaechen_fnp_wirksam';
  const { text } = await fetcher(
    `${ZONING[state]}?${new URLSearchParams({
      mapfile: layer,
      SERVICE: 'WMS',
      VERSION: '1.1.1',
      REQUEST: 'GetFeatureInfo',
      LAYERS: layer,
      QUERY_LAYERS: layer,
      STYLES: '',
      SRS: 'EPSG:25832',
      BBOX: [x - 10, y - 10, x + 10, y + 10].map((n) => n.toFixed(1)).join(','),
      WIDTH: '101',
      HEIGHT: '101',
      X: '50',
      Y: '50',
      FORMAT: 'image/png',
      INFO_FORMAT: 'text/html',
    })}`,
  );
  const plain = text
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ');
  const use = /allg\. Art der baul\. Nutzung\s+([A-Z]+)/.exec(plain)?.[1];
  if (use) return use;
  if (/Kein Ergebnis/i.test(plain)) return false;
  throw new Error('Flächennutzungsplan nicht lesbar');
}

async function identify(service, layers, sr, [x, y], fetcher) {
  const { text } = await fetcher(
    `${service}/MapServer/identify?${new URLSearchParams({
      geometry: `${x.toFixed(1)},${y.toFixed(1)}`,
      geometryType: 'esriGeometryPoint',
      sr: String(sr),
      layers,
      tolerance: '2',
      mapExtent: square([x, y], 100),
      imageDisplay: '800,800,96',
      returnGeometry: 'false',
      f: 'json',
    })}`,
  );
  const answer = JSON.parse(text);
  if (!Array.isArray(answer.results)) throw new Error('Hochwasserkarte nicht lesbar');
  return answer.results;
}

export const NOT_DECREE = 'Überschwemmungsgebiet nicht geprüft, nur Gefahrenkarte geprüft.';
export const NO_DECREE = 'Überschwemmungsgebiet nicht geprüft: amtlicher Dienst nicht lesbar.';

// Names of the flood maps that show water at this spot; null where no service is known. `unread`
// says that the areas fixed by decree could not be asked.
export async function floodAt(state, spot, fetcher, { decreeOnly = false } = {}) {
  if (!FLOOD[state]) return null;
  const { sr, services = [], decree } = FLOOD[state];
  const names = [];
  for (const [service, layers] of decreeOnly && decree ? [] : services)
    names.push(
      ...(await identify(service, layers, sr, spot, fetcher))
        .filter((r) => /HQ|überschwemm|^ÜG|abfluss/i.test(r.layerName))
        .filter((r) => !/^NoData$/i.test(Object.values(r.attributes ?? {})[0] ?? ''))
        .map((r) => (/^ÜG festgesetzt/i.test(r.layerName) ? DECREE : r.layerName)),
    );
  let unread = null;
  if (decree)
    try {
      const hit = await decree(spot, fetcher);
      if (hit) names.push(hit);
    } catch {
      unread = services.length ? NOT_DECREE : NO_DECREE;
    }
  const found = [...new Set(names)];
  return unread ? Object.assign(found, { unread }) : found;
}

const NEVER_BUILT = /wald|laubholz|nadelholz|verkehr|weingarten|gewässer|graben|friedhof/i;
// "ca. 1.000 m²" is a guess and would find a stranger's land.
export const exactSize = (area) => Number.isInteger(area) && area % 50 !== 0;

// "Flurstücke 238/1 und 850/238"; a number followed by a unit is a size or a price.
const NUMBER = String.raw`\d+(?:\/\d+)?(?![\d.,/]*\d)(?!\s*(?:m²|m2|qm|€|euro))`;
const NAMED = new RegExp(
  String.raw`(?:Flurst(?:ück(?:en?|s?nummern?)?|\.)?|Fl(?:st(?:e?n)?)?\.)[\s:-]*(?:Nrn?\.?[\s:]*)?(${NUMBER}(?:\s*(?:,|\+|&|und)\s*${NUMBER})*)`,
  'gi',
);
export const namedParcels = (said) =>
  new Set([...said.matchAll(NAMED)].flatMap((m) => m[1].match(/\d+(?:\/\d+)?/g)));
// A parcel the seller names is taken even if it looks too narrow to build on.
const namedBy = (said, parcel) => namedParcels(said).has(parcel.number);
const sameSize = (list, area) => Math.abs(list.reduce((sum, p) => sum + p.area_m2, 0) - area) <= 1;
const buildable = (list, area) =>
  sameSize(list, area) &&
  list.some((p) => widthOf(p) >= PLOT_FINDER.narrow_m) &&
  !list.some((p) => p.uses.some((u) => NEVER_BUILT.test(u.use) && u.area_m2 > p.area_m2 / 2));

// Returns places that fit, each a list of one or two parcels.
// A neighbour's house on the boundary often comes with a registered duty to keep this side free.
// Only North Rhine-Westphalia offers its buildings in the same open form as its parcels.
export async function housesOnBoundary(state, parcels, fetcher) {
  if (!CADASTRE[state].json) return null;
  const spot = centre(parcels);
  const { text } = await fetcher(
    geoJSONParcelsURL(state, spot, 60).replace('/flurstueck/', '/gebaeude_bauwerk/'),
    { maxBytes: 12_000_000 },
  );
  const { features } = JSON.parse(text);
  if (!Array.isArray(features)) throw new Error('Gebäude nicht lesbar');
  const own = parcels.flatMap((p) => p.rings);
  const name = parcels[0].name;
  return features
    .filter((f) => f.properties.lagebeztxt && f.properties.lagebeztxt !== name)
    .filter((f) => {
      const polygons =
        f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      const walls = polygons.flat().map((r) => r.map(([lon, lat]) => toUTM({ lat, lon }, 32)));
      return touches({ rings: walls }, { rings: own });
    })
    .map((f) => f.properties.lagebeztxt);
}

// A house number alone can sit on a park; built-up land in the register tells the two apart.
const looksBuilt = (p) =>
  /\d/.test(p.name) &&
  (!p.uses?.length || p.uses.some((u) => /wohnbau|gemischt|industrie|gewerbe/i.test(u.use)));
const builtOn = (said, p) => {
  const street = streetOf(p.name);
  return (
    looksBuilt(p) &&
    !namedBy(said, p) &&
    !(street.length > 3 && said.toLowerCase().includes(street.toLowerCase()))
  );
};

// A street often stands before the postcode of the place.
export function streetOfLocation(location) {
  const before = /^(.+?),?\s*\b\d{5}\b/
    .exec(location ?? '')?.[1]
    .replace(/,\s*$/, '')
    .trim();
  return before &&
    /(?:stra(?:ß|ss)e|str\.|weg|gasse|allee|damm|chaussee|ring)(?![\p{L}])|\s\d+\s?[a-z]?$/iu.test(
      before,
    )
    ? before.split(',').at(-1).trim()
    : null;
}

// Hessian parcels carry a code only: the found ones get their district's name, where it can be read.
export async function findParcels(offer, fetcher, districts = zoningStore()) {
  const found = await parcelsOffered(offer, fetcher);
  if (offer.state === 'he')
    try {
      await nameDistricts(found.flat(), fetcher, districts);
    } catch (e) {
      if (e.code === 'LIMIT') throw e;
    }
  return found;
}

async function parcelsOffered(offer, fetcher) {
  const zone = zoneOf(offer.state);
  const spot = toUTM(offer.point ?? { lat: offer.latitude, lon: offer.longitude }, zone);
  const said = [offer.title, offer.text, streetOfLocation(offer.location)].join(' ');
  // With a street the advert's point is exact, so the parcels around it come first.
  if (offer.point) {
    const found = await placesAround(offer, spot, said, fetcher);
    if (found.length) return found;
  }
  // Thuringia does not filter by size: the village the advert names is read, else only the
  // surroundings of the postcode's middle.
  const village = offer.point ? null : villageOf(offer);
  const there = village && (await villageParcels(village, fetcher));
  if (there) {
    const named = there.parcels.filter((p) => namedBy(said, p) && sameSize([p], offer.area_m2));
    if (named.length) return likelyParcels(named, said).map((p) => [p]);
    const fits = villageMatch(there, offer).filter((list) => buildable(list, offer.area_m2));
    const single = fits.filter((list) => list.length === 1).flat();
    const open = single.filter((p) => !builtOn(said, p));
    return open.length ? likelyParcels(open, said).map((p) => [p]) : fits.filter((l) => l[1]);
  }
  const url =
    offer.state === 'th'
      ? parcelsURL(offer.state, spot)
      : parcelsBySizeURL(offer.state, spot, offer.area_m2);
  const { text } = await fetcher(url, { maxBytes: 12_000_000 });
  const parcels = readParcels(text);
  const named = parcels.filter((p) => namedBy(said, p) && sameSize([p], offer.area_m2));
  if (named.length) return likelyParcels(named, said).map((p) => [p]);
  const fits = parcels.filter((p) => buildable([p], offer.area_m2));
  // A house number in the register means the parcel is built on: not the plot on offer.
  const open = fits.filter((p) => !builtOn(said, p));
  const here = open.filter((p) => offer.point || !otherPlace(offer, [p]));
  return likelyParcels(here.length ? here : open, said).map((p) => [p]);
}

async function placesAround(offer, spot, said, fetcher) {
  const { text } = await fetcher(parcelsURL(offer.state, spot, 150), { maxBytes: 12_000_000 });
  const parcels = readParcels(text);
  const single = parcels.filter(
    (p) => sameSize([p], offer.area_m2) && (namedBy(said, p) || buildable([p], offer.area_m2)),
  );
  if (single.length) return likelyParcels(single, said).map((p) => [p]);
  const pairs = parcels.flatMap((a, i) =>
    parcels
      .slice(i + 1)
      .filter((b) => buildable([a, b], offer.area_m2) && touches(a, b))
      .map((b) => (a.area_m2 >= b.area_m2 ? [a, b] : [b, a])),
  );
  const away = (list) => {
    const [x, y] = centre(list);
    return Math.hypot(x - spot[0], y - spot[1]);
  };
  return pairs.sort((a, b) => away(a) - away(b)).slice(0, 1);
}

// Parcel number, then street, then village as named in the advert; a parcel with a house number is
// already built on, so one without comes first.
export function likelyParcels(parcels, said) {
  const low = said.toLowerCase();
  const says = (word) => word.length > 3 && low.includes(word.toLowerCase());
  const numbers = namedParcels(said);
  const street = (p) => p.name.split(';')[0].replace(/\s*\d.*$/, '');
  const tests = [
    (p) => numbers.has(p.number),
    (p) => says(street(p)) && street(p).toLowerCase() !== p.district.toLowerCase(),
    (p) => says(p.district.replace(/ (?:Flur|b\.|bei|in|am|an der|\/).*$/, '')),
    (p) => !/\d/.test(p.name),
  ];
  let left = parcels;
  for (const test of tests) {
    const hit = left.filter(test);
    if (hit.length) left = hit;
  }
  return left;
}

const streetOf = (name) => name.split(';')[0].replace(/\s*\d.*$/, '');
const words = (text) => text.toLowerCase().match(/\p{L}{4,}/gu) ?? [];
const saidOf = (offer) => `${offer.title} ${offer.text} ${offer.location ?? ''}`;

// The district of a size match that the advert does not mention: land in another place.
export function otherPlace(offer, parcels) {
  const said = saidOf(offer);
  const numbers = namedParcels(said);
  if (offer.point || parcels.some((p) => numbers.has(p.number))) return null;
  const [{ name, district, municipality }] = parcels;
  const street = streetOf(name);
  if (street.length > 3 && said.toLowerCase().includes(street.toLowerCase())) return null;
  const places = words(said);
  // Another part of the named municipality is not another place.
  const town = words(municipality ?? '').filter((w) => !/^(?:stadt|gemeinde|markt)$/.test(w));
  if (town.length && town.every((w) => places.includes(w))) return null;
  return district && !words(district).some((w) => places.includes(w)) ? district : null;
}

// The size alone can hit a stranger's land. Says why the parcel found is probably not the one offered.
export function wrongParcel(offer, parcels) {
  const said = saidOf(offer);
  const numbers = namedParcels(said);
  if (offer.point || parcels.some((p) => numbers.has(p.number))) return null;
  const [parcel] = parcels;
  const { name, number } = parcel;
  if (numbers.size)
    return `Die Anzeige nennt Flurstück ${[...numbers].join(', ')}, gefunden wurde ${number}.`;
  const street = streetOf(name);
  if (street.length > 3 && said.toLowerCase().includes(street.toLowerCase())) return null;
  const district = otherPlace(offer, parcels);
  if (district)
    return `Das gefundene Flurstück liegt in ${district}, die Anzeige nennt ${offer.location}.`;
  return looksBuilt(parcel)
    ? `Das gefundene Flurstück hat schon eine Hausnummer (${name}) und ist wohl bebaut.`
    : null;
}

// The price shown is no purchase price, or the sale is over.
export function saleFaults(said, now = Date.now()) {
  const faults = [];
  if (/erbbau|erbpacht/i.test(said))
    faults.push('Erbbaurecht: Der Preis ist meist nur der Zins für ein Jahr.');
  // Agents repeat court lots under their own title and leave out the burdens the expert found.
  if (/zwangsversteigerung|zuschlag ist (?:gegebenenfalls )?schon ab|amtsgericht/i.test(said))
    faults.push('Zwangsversteigerung: mit `npm run gaps` prüfen, dort stehen Lasten und Termin.');
  const day = ([, d, m, y]) => Date.UTC(Number(y), Number(m) - 1, Number(d) + 1);
  const end =
    /(?:gebotsabgabe|gebotsfrist|gebote?[^.]{0,30}\bbis)[^\d]{0,40}(\d{1,2})\.\s?(\d{1,2})\.\s?(20\d\d)/i.exec(
      said,
    );
  if (end && day(end) < now)
    faults.push(`Frist für Gebote abgelaufen am ${end[1]}.${end[2]}.${end[3]}.`);
  const printed = /auktions-?\s?katalog[^\d]{0,40}(\d{1,2})\.(\d{1,2})\.(20\d\d)/i.exec(said);
  if (printed && day(printed) < now - 120 * 86400000)
    faults.push(`Auktion vorbei: Katalog vom ${printed[1]}.${printed[2]}.${printed[3]}.`);
  return faults;
}

// What the advert itself says against building; this counts whatever parcel was found.
export function textFaults(offer) {
  const said = `${offer.title} ${offer.text}`;
  const faults = plotFaults(said);
  if (notForBuilding(offer.title)) faults.push('Laut Titel kein Bauplatz.');
  if (NOT_BUILDABLE.test(said)) faults.push('Laut Text kein Bauplatz.');
  if (offer.unavailable) faults.push(`Anzeige: ${offer.unavailable}.`);
  return faults;
}

const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;

// Portals keep showing auction lots long after the sale; the catalogue date gives them away.
export function oldCatalogue(said, today = new Date()) {
  const hit = /katalog[\s-]*stand\s*:?\s*(?:vom\s+)?(\d{1,2})\.(\d{1,2})\.(\d{4})/i.exec(said);
  if (!hit) return null;
  const [, day, month, year] = hit.map(Number);
  const age_days = (new Date(today) - Date.UTC(year, month - 1, day)) / 86_400_000;
  return age_days > 120 ? `${hit[1]}.${hit[2]}.${hit[3]}` : null;
}

// Square metres of water and woodland in a large parcel.
export function wetArea(offer, parcels) {
  if (!(offer.area_m2 >= PLOT_FINDER.split_area_m2)) return 0;
  const sum = parcels
    .flatMap((p) => p.uses ?? [])
    .filter((u) => /gewässer|gehölz|wald|sumpf|moor/i.test(u.use))
    .reduce((total, u) => total + u.area_m2, 0);
  return Math.min(sum, offer.area_m2);
}

export function judgePlot({
  offer,
  matches,
  budget_eur,
  income_tax_percent = 35,
  today,
  floor = null,
}) {
  const said = `${offer.title} ${offer.text}`;
  const stale = oldCatalogue(said, today);
  const sold = stale
    ? [
        `Alter Auktionskatalog vom ${stale}: vermutlich verkauft, Ergebnisliste des Auktionshauses ansehen.`,
      ]
    : [];
  // Offers of the market run (with "price_kind") had their price and date checked already.
  const over = offer.price_kind
    ? []
    : saleFaults(said, today ? Date.parse(today) : undefined).filter(
        (f) => !(stale && f.startsWith('Auktion vorbei')),
      );
  const inText = [...textFaults(offer), ...over];
  const faults = [...inText];
  // Hits in another place are dropped with all their facts.
  const places = new Map(matches.map((m) => [m, otherPlace(offer, m.parcels ?? [m.parcel])]));
  const away = [...new Set([...places.values()].filter(Boolean))];
  const here = matches.filter((m) => !places.get(m));
  const dropped = away.length
    ? [
        `Treffer verworfen: Das gefundene Flurstück liegt in ${away.join(', ')}, die Anzeige nennt ${offer.location}. Flurstück erfragen.`,
      ]
    : [];
  if (away.length && !here.length)
    return {
      verdict: inText.length ? 'REJECT' : 'UNKNOWN',
      matches: here,
      ...(stale && { old_catalogue: stale }),
      reasons: [...dropped, ...sold, ...inText],
    };
  matches = here;
  if (!matches.length)
    return {
      verdict: 'UNKNOWN',
      ...(stale && { old_catalogue: stale }),
      reasons: [
        ...sold,
        'Kein Flurstück dieser Größe in einer Bauland-Zone. Vielleicht besteht der Platz aus mehreren Flurstücken: Kartenfotos der Anzeige ansehen.',
      ],
    };
  // With several parcels of that size, the least valuable one counts.
  const worst = [...matches].sort((a, b) => a.value.eur_m2 - b.value.eur_m2)[0];
  const textCount = faults.length;
  if (matches.length === 1) {
    if (worst.slope_pct >= PLOT_FINDER.steep_pct) faults.push(steep(worst.slope_pct));
    if (worst.zoned === false)
      faults.push('Im Flächennutzungsplan keine Baufläche: Der Richtwert gilt hier nicht.');
    if (worst.flood?.length) faults.push(`Hochwasserfläche: ${worst.flood.join(', ')}.`);
  }
  // A parcel found by size alone may be the wrong one: the cheapest zone around counts.
  const named = namedParcels(said);
  const sure =
    Boolean(offer.point) ||
    matches.some((m) => (m.parcels ?? [m.parcel]).some((p) => named.has(p.number)));
  const cautious = !sure && floor && floor.eur_m2 < worst.value.eur_m2 ? floor : null;
  const value = cautious ?? worst.value;
  const wet = wetArea(offer, worst.parcels ?? [worst.parcel]);
  const area = offer.area_m2 - wet;
  if (matches.length === 1 && worst.flood?.unread) faults.unread = worst.flood.unread;
  // What the plot was offered for before, unsold, is the most a resale can bring.
  const resale = (eur_m2) =>
    Math.min(
      Math.round(eur_m2 * area * PLOT_FINDER.resale_share),
      offer.old_price_eur > offer.price_eur ? offer.old_price_eur : Infinity,
    );
  const fee = feeOf(offer);
  const model = evaluatePlot({
    price_eur: offer.price_eur,
    resale_eur: resale(value.eur_m2),
    state: offer.state,
    purchase_fee_pct: 2,
    income_tax_percent,
    budget_eur,
  });
  // The value map also covers meadows at the edge; the land register tells what is there today.
  const openLand =
    worst.parcel.uses?.some((u) =>
      /grünland|landwirtschaft|acker|wiese|gehölz|garten/i.test(u.use),
    ) ?? false;
  const max = lessFee(model.max_purchase_price_eur, fee);
  const narrow = Math.max(...(worst.parcels ?? [worst.parcel]).map(widthOf));
  const tight = matches.length === 1 && narrow < PLOT_FINDER.tight_m;
  const good = !faults.length && max >= offer.price_eur;
  const wrong = matches.length === 1 ? wrongParcel(offer, worst.parcels ?? [worst.parcel]) : null;
  const top = Math.max(...matches.map((m) => m.value.eur_m2));
  const wetPlaces = matches.filter((m) => m.flood?.some((n) => /§ 78/.test(n)));
  if (matches.length > 1 && wetPlaces.length === matches.length)
    faults.push(
      `Hochwasserfläche: alle ${matches.length} Treffer im ${wetPlaces[0].flood.at(-1)}.`,
    );
  // Several places fit and only the better ones would carry the price: worth a question.
  const open =
    !faults.length &&
    !good &&
    !cautious &&
    top > worst.value.eur_m2 &&
    lessFee(
      evaluatePlot({
        price_eur: offer.price_eur,
        resale_eur: resale(top),
        state: offer.state,
        purchase_fee_pct: 2,
        income_tax_percent,
        budget_eur,
      }).max_purchase_price_eur,
      fee,
    ) >= offer.price_eur;
  // Where only the caution about an unconfirmed parcel fails the price, nothing is decided.
  const only_caution =
    !faults.length &&
    !good &&
    !sure &&
    Boolean(cautious || wet) &&
    lessFee(
      evaluatePlot({
        price_eur: offer.price_eur,
        resale_eur: Math.round(worst.value.eur_m2 * offer.area_m2 * PLOT_FINDER.resale_share),
        state: offer.state,
        purchase_fee_pct: 2,
        income_tax_percent,
        budget_eur,
      }).max_purchase_price_eur,
      fee,
    ) >= offer.price_eur;
  // A parcel that is probably not the offered one decides nothing.
  const doubted = wrong && !inText.length;
  // Nor may slope, flood or zoning of a parcel that only the size points to reject the offer.
  const suspect =
    !inText.length &&
    faults.length > textCount &&
    !(worst.parcels ?? [worst.parcel]).some((p) => namedBy(said, p));
  const unchecked = [...new Set(matches.flatMap((m) => m.unchecked ?? []))];
  const judged = {
    ...(away.length && { matches }),
    ...(wrong && { wrong_parcel: true }),
    ...(!inText.length && faults.length > textCount && { parcel_only: true }),
    ...(suspect && { suspicion: faults.slice(textCount) }),
    verdict:
      doubted || suspect
        ? 'UNKNOWN'
        : good
          ? wrong
            ? 'UNKNOWN'
            : matches.length === 1 &&
                !openLand &&
                !tight &&
                !worst.walls?.length &&
                !offer.brief &&
                !unchecked.length &&
                !worst.flood?.unread
              ? 'MAX_BID'
              : 'MARGINAL'
          : open || only_caution
            ? 'UNKNOWN'
            : 'REJECT',
    // On a slope, in the water or on a stranger's land the official value says nothing about a price.
    max_price_eur: suspect || wrong ? null : max,
    commission_included: true,
    model,
    ...(cautious && { cautious_eur_m2: cautious.eur_m2 }),
    ...(wet && { value_area_m2: area }),
    reasons: [
      ...dropped,
      ...sold,
      ...faults,
      ...(wrong ? [`${wrong} Der Richtwert gilt dann nicht: Flurstück erfragen.`] : []),
      ...(suspect
        ? ['Verdacht am nur nach Größe gefundenen Flurstück, kein Urteil: Flurstück erfragen.']
        : []),
      `Amtlicher Richtwert ${worst.value.eur_m2} €/m² (${worst.value.use ?? 'Bauland'}, ${worst.value.date ?? 'ohne Datum'}), zusammen ${euro(value.eur_m2 * area)}. Geplant wird ein Verkauf für ${Math.round(PLOT_FINDER.resale_share * 100)} % davon.`,
      ...(cautious
        ? [
            `Gerechnet vorsichtig: niedrigster Wert im Ort, ${cautious.eur_m2} €/m² (Umkreis ${PLOT_FINDER.floor_radius_m / 1000} km).`,
          ]
        : []),
      ...(wet
        ? [
            `Laut Kataster ${wet.toLocaleString('de-DE')} m² Wasser, Gehölz oder Wald: als Bauland zählen nur ${area.toLocaleString('de-DE')} m².`,
          ]
        : []),
      ...(faults.unread ? [faults.unread] : []),
      ...unchecked.map((name) => `${name} nicht geprüft (Abruf gescheitert).`),
      ...(matches.length > 1 && wetPlaces.length && wetPlaces.length < matches.length
        ? [`${wetPlaces.length} von ${matches.length} Treffern liegen im Überschwemmungsgebiet.`]
        : []),
      matches.length > 1
        ? `${matches.length} Flurstücke dieser Größe in Bauland-Zonen (${worst.value.eur_m2} bis ${top} €/m²): Lage beim Verkäufer erfragen. Gerechnet mit dem niedrigsten Richtwert.`
        : `Flurstück ${(worst.parcels ?? [worst.parcel]).map((p) => p.number).join(' und ')}, Gemarkung ${worst.parcel.district.replace(/^Gemarkung /, '')}, über die Fläche gefunden: beim Verkäufer bestätigen lassen.`,
      ...(openLand
        ? [
            'Laut Kataster heute Grünland oder Garten: Baurecht vor dem Kauf bei der Gemeinde klären.',
          ]
        : []),
      ...(tight
        ? [
            `Schmal: im Mittel ${narrow} m breit, nach den Grenzabständen bleiben etwa ${Math.max(0, Math.round(narrow - 6))} m Hausbreite.`,
          ]
        : []),
      ...[
        valueJump(worst.value.eur_m2, worst.value.before),
        ...plotWarnings({ text: `${offer.title} ${offer.text ?? ''}` }),
      ].filter(Boolean),
      ...(worst.walls?.length
        ? [
            `Nachbarhaus auf der Grenze (${worst.walls.join(', ')}): Baulastauszug holen. Eine Abstandsbaulast kann das Bauen verhindern.`,
          ]
        : []),
      ...(offer.old_price_eur > offer.price_eur
        ? [`Früher für ${euro(offer.old_price_eur)} angeboten und nicht verkauft.`]
        : []),
      ...(worst.zoned
        ? [
            `Im Flächennutzungsplan Baufläche (${worst.zoned}). Das hilft, ersetzt aber keinen Bauvorbescheid.`,
          ]
        : []),
      ...(worst.slope_pct >= PLOT_FINDER.sloping_pct && worst.slope_pct < PLOT_FINDER.steep_pct
        ? [`Hanglage: ${worst.slope_pct} % Gefälle, Mehrkosten beim Bauen.`]
        : []),
      ...(offer.age_days > 60
        ? [`Seit rund ${offer.age_days} Tagen im Netz und nicht verkauft: nach dem Grund fragen.`]
        : []),
      ...(offer.brief
        ? [
            'Nur die Kurzfassung der Anzeige gelesen: Original öffnen, Verkaufsstand und Lage prüfen.',
          ]
        : []),
      ...(BY_BID.test(said)
        ? ['Verkauf gegen Gebot: Der Preis ist nur die Untergrenze. Frist und Stand erfragen.']
        : []),
      ...(fee?.eur ? [`Käuferprovision ${fee.label} eingerechnet.`] : []),
      max
        ? !sure || wrong || suspect
          ? `${IF_PARCEL} höchstens ${euro(max)}.`
          : `Höchstens ${euro(max)} zahlen.`
        : 'Kein Preis erfüllt die Regel.',
    ],
  };
  if (!stale) return judged;
  // A rejected plot stays rejected.
  return {
    ...judged,
    verdict: judged.verdict === 'REJECT' ? 'REJECT' : 'UNKNOWN',
    old_catalogue: stale,
  };
}

export const IF_PARCEL = 'Nur falls das Flurstück stimmt:';
// Results of earlier runs: a price limit on an unconfirmed parcel is no statement.
export function hedgeLimit(o) {
  if (o.parcel_check?.parcels.length) return o;
  const said = o.reasons ?? [];
  const open =
    o.parcel_doubt?.startsWith('Flurstück unsicher') ||
    (said.some((r) => /über die Fläche gefunden|Flurstücke dieser Größe/.test(r)) &&
      !namedParcels(`${o.title} ${o.text}`).size);
  if (open)
    o.reasons = said.map((r) =>
      r.replace(/^Höchstens (.+) zahlen\.$/, `${IF_PARCEL} höchstens $1.`),
    );
  return o;
}

export async function findPlots({
  budget_eur = 30000,
  pages = 3,
  max_age_days = null,
  fetcher = fetchPublic,
  pauseMs = 400,
} = {}) {
  const read = { fetcher, workers: 3, pauseMs };
  const list = await readPages(plotFinderPages(pages), classifiedCards, read);
  const cards = list.pages.flatMap((x) => x.value);
  const portal = await readPages(portalPages(budget_eur), portalCards, read);
  const all = samePlots(withAge([...cards, ...portal.pages.flatMap((x) => x.value)]));
  const { candidates, errors } = await checkPlots(youngerThan(all, max_age_days), {
    budget_eur,
    fetcher,
    pauseMs,
  });
  return {
    cards: all.length,
    candidates,
    errors: [
      ...list.errors,
      ...noCards('Kleinanzeigen', list),
      ...portal.errors,
      ...noCards('immobilo.de', portal),
      ...errors,
    ],
  };
}

// The same size in the same postcode is the same plot on another portal. The cheapest advert stays;
// the dearest price is what nobody has paid so far.
export function samePlots(cards) {
  const plots = new Map();
  for (const c of new Map(cards.map((x) => [x.url, x])).values()) {
    const code = /\b\d{5}\b/.exec(c.location ?? '')?.[0];
    const key = code && exactSize(c.area_m2) ? `${code} ${c.area_m2}` : c.url;
    plots.set(key, [...(plots.get(key) ?? []), c]);
  }
  return [...plots.values()].map((same) => {
    const [best, ...rest] = same.sort(
      (a, b) => a.price_eur - b.price_eur || Boolean(a.brief) - Boolean(b.brief),
    );
    const dearest = Math.max(0, ...rest.map((c) => c.price_eur));
    const ages = same.map((c) => c.age_days).filter((days) => days != null);
    return {
      ...best,
      ...(dearest > best.price_eur ? { old_price_eur: dearest } : {}),
      // A reposted advert is as old as its oldest copy.
      ...(ages.length ? { age_days: Math.max(...ages) } : {}),
    };
  });
}

const steep = (pct) => `Steilhang: ${pct} % Gefälle. Bauen wird teuer, der Richtwert gilt nicht.`;

// What the state's own services say about the one parcel found, even while its value is open.
export async function groundFacts(state, { parcel, spot }, fetcher) {
  const facts = { slope_pct: null, faults: [] };
  const ask = async (job) => {
    try {
      return await job();
    } catch {
      return null;
    }
  };
  facts.slope_pct = (await ask(() => parcelSlope(state, parcel, fetcher))) ?? null;
  const flood = await ask(() => floodAt(state, spot, fetcher));
  if (facts.slope_pct >= PLOT_FINDER.steep_pct) facts.faults.push(steep(facts.slope_pct));
  if (flood?.length) facts.faults.push(`Hochwasserfläche: ${flood.join(', ')}.`);
  return facts;
}

// Registers that name the use of the ground, so that a road beside the plot can be seen.
const ROAD_STATES = new Set(['br', 'mv', 'nw', 'rp', 'sn', 'th']);
export const NO_ROAD =
  'Laut Kataster grenzt keine Straße an: ohne gesichertes Wegerecht kein Bauland.';

// Does a road touch the parcels? Null where the register names no use at all.
export async function roadAt(state, { parcels, spot }, fetcher) {
  const url = state === 'nw' ? geoJSONParcelsURL(state, spot, 120) : parcelsURL(state, spot, 120);
  const around = readParcels((await fetcher(url, { maxBytes: 12_000_000 })).text);
  const id = (p) => `${p.district}|${p.section}|${p.number}`;
  const mine = new Set(parcels.map(id));
  const own = around.filter((p) => mine.has(id(p)));
  return own.length === parcels.length ? describeLot(own, around).road_access : null;
}

// No road at any parcel that may be the one offered: never a plain pass.
export function roadless(judged, offer, matches) {
  const here = matches.filter((m) => !otherPlace(offer, m.parcels ?? [m.parcel]));
  if (!here.length || !here.every((m) => m.road_access === false)) return judged;
  return {
    ...judged,
    verdict: judged.verdict === 'MAX_BID' ? 'MARGINAL' : judged.verdict,
    reasons: [...judged.reasons, NO_ROAD],
  };
}

export async function checkPlots(
  all,
  { budget_eur = 30000, fetcher = fetchPublic, pauseMs = 400 } = {},
) {
  const read = { fetcher, workers: 3, pauseMs };
  const cards = [...new Map(all.map((c) => [c.url, c])).values()];
  const wanted = cards.filter(
    (c) =>
      STATES[c.state] &&
      c.price_eur >= 1000 &&
      c.price_eur <= budget_eur &&
      c.area_m2 >= 250 &&
      c.area_m2 <= 5000 &&
      exactSize(c.area_m2) &&
      !notForBuilding(c.title) &&
      !NO_SALE.test(c.title),
  );
  const details = await readPages(
    wanted.filter((c) => !c.brief).map((c) => c.url),
    classifiedOffer,
    read,
  );
  const errors = [...details.errors];
  details.pages.push(...wanted.filter((c) => c.brief).map((c) => ({ url: c.url, value: c })));
  const byURL = new Map(wanted.map((c) => [c.url, c]));
  const candidates = [];
  const check = async ({ url, value }) => {
    if (!value) return;
    const card = byURL.get(url);
    const place = value.state && value.latitude ? value : card;
    const offer = {
      ...card,
      ...value,
      area_m2: card.area_m2,
      price_eur: card.price_eur,
      state: place.state,
      latitude: place.latitude,
      longitude: place.longitude,
      old_price_eur: Math.max(card.old_price_eur ?? 0, value.old_price_eur ?? 0) || null,
    };
    const matches = [];
    let floor = null;
    // Where the one plot found lies, for a value asked later.
    let single;
    // A side service that fails leaves only its own part open, not the whole check.
    const side = async (m, name, job) => {
      try {
        return await job();
      } catch (e) {
        if (e.point) throw e;
        (m.unchecked ??= []).push(name);
        errors.push({ url, error: `${name}: ${String(e.message || e).slice(0, 180)}` });
        return null;
      }
    };
    try {
      const found = (await findParcels(offer, fetcher)).slice(0, 12);
      if (['he', 'ni'].includes(offer.state)) {
        // One request per advert to the public value page: parcels close together share it.
        const local = found.filter((parcels) => !otherPlace(offer, parcels));
        const near = local.length ? local : found;
        const spots = near.map((parcels) => centre([parcels[0]]));
        if (spots.some(([x, y]) => Math.hypot(x - spots[0][0], y - spots[0][1]) > 500)) {
          const reason =
            'Mehrere Flurstücke dieser Größe an verschiedenen Stellen: Flurstück erfragen.';
          candidates.push({ offer, matches, verdict: 'UNKNOWN', reasons: [reason] });
          return;
        }
        if (near.length === 1) single = { parcel: near[0][0], spot: spots[0] };
        const value = near.length && (await buildingValue(offer.state, spots[0], fetcher));
        if (value)
          matches.push(
            ...near.map((parcels, i) => ({ parcel: parcels[0], parcels, spot: spots[i], value })),
          );
      } else
        for (const parcels of found) {
          const [parcel] = parcels;
          const spot = centre([parcel]);
          if (found.length === 1) single = { parcel, spot };
          const value = await buildingValue(offer.state, spot, fetcher);
          if (value) matches.push({ parcel, parcels, spot, value });
        }
      const here = matches.filter((m) => !otherPlace(offer, m.parcels));
      if (here.length === 1) {
        const [m] = here;
        m.slope_pct = await side(m, 'Hang', () => parcelSlope(offer.state, m.parcel, fetcher));
        m.flood = await side(m, 'Hochwasser', () => floodAt(offer.state, m.spot, fetcher));
        m.zoned = await side(m, 'Flächennutzungsplan', () =>
          zonedFor(offer.state, m.spot, fetcher),
        );
        m.walls = await side(m, 'Nachbargebäude', () =>
          housesOnBoundary(offer.state, m.parcels, fetcher),
        );
        m.picture = pictureURL(offer.state, m.parcels).url;
      } else if (here.length > 1 && here.length <= PLOT_FINDER.flood_places)
        for (const m of here)
          m.flood = await side(m, 'Hochwasser', () =>
            floodAt(offer.state, m.spot, fetcher, { decreeOnly: true }),
          );
      if (here.length && here.length <= 3 && ROAD_STATES.has(offer.state))
        for (const m of here)
          m.road_access = await side(m, 'Zufahrt', () => roadAt(offer.state, m, fetcher));
      const named = namedParcels(saidOf(offer));
      if (
        here.length &&
        !offer.point &&
        !here.some((m) => m.parcels.some((p) => named.has(p.number)))
      )
        floor = await lowestAround(
          offer.state,
          here.map((m) => m.spot),
          fetcher,
        );
    } catch (e) {
      const closed = e.point ? e.message : closedNote(e, 'Kataster/Richtwert', offer.state);
      if (closed) {
        const ground = e.point && single && (await groundFacts(offer.state, single, fetcher));
        const faults = [...textFaults(offer), ...(ground?.faults ?? [])];
        const verdict = faults.length ? 'REJECT' : 'UNKNOWN';
        candidates.push({
          offer,
          matches: [],
          verdict,
          reasons: [closed, ...faults],
          ...(ground && {
            spot: fromUTM(single.spot, zoneOf(offer.state)),
            ground_slope_pct: ground.slope_pct,
          }),
        });
      } else errors.push({ url, error: String(e.message || e).slice(0, 200) });
      return;
    }
    const judged = roadless(judgePlot({ offer, matches, budget_eur, floor }), offer, matches);
    if (matches.some((m) => m.value.source))
      judged.reasons = [
        ...judged.reasons,
        'Richtwert von grundradar.de, nicht amtlich: vor dem Kauf bestätigen.',
      ];
    candidates.push({ offer, matches, ...judged });
  };
  // Three at a time: every plot asks several state services in turn.
  const queue = [...details.pages];
  await Promise.all(
    [1, 2, 3].map(async () => {
      while (queue.length) await check(queue.shift());
    }),
  );
  const rank = { MAX_BID: 0, MARGINAL: 1, UNKNOWN: 2, REJECT: 3 };
  candidates.sort(
    (a, b) =>
      rank[a.verdict] - rank[b.verdict] ||
      (b.max_price_eur ?? 0) / b.offer.price_eur - (a.max_price_eur ?? 0) / a.offer.price_eur,
  );
  return { candidates, errors };
}

// Good plots go within days, those with a flaw stay for years: what is new deserves the first look.
export function markNew(candidates, earlier) {
  if (!earlier?.length) return candidates;
  const known = new Set(earlier.map((c) => c.offer.url));
  return candidates.map((c) => ({ ...c, is_new: !known.has(c.offer.url) }));
}

const NAMES = {
  MAX_BID: 'nur bis Höchstpreis',
  MARGINAL: 'knapp (Lage oder Baurecht unklar)',
  UNKNOWN: 'nicht prüfbar',
  REJECT: 'abgelehnt',
};
export function plotsMarkdown({ cards, candidates, errors }) {
  const line = (c) => {
    // Without a price that holds, a return is no information either.
    const doubtful = c.suspicion || c.wrong_parcel;
    const base = doubtful ? null : c.model?.base;
    const [m] = c.matches;
    return `| ${c.is_new ? 'NEU, ' : ''}${NAMES[c.verdict]} | [${c.offer.title.replace(/[|[\]]/g, ' ')}](${c.offer.url}) | ${c.offer.location} | ${euro(c.offer.price_eur)} | ${m ? `${m.value.eur_m2} €/m²` : '–'} | ${c.matches.length === 1 && m.slope_pct != null ? `${m.slope_pct} %` : '–'} | ${c.max_price_eur ? euro(c.max_price_eur) : '–'} | ${base ? `${base.irr_after_labour_pct} %` : '–'} | ${base ? `${c.model.stress.irr_after_labour_pct} %` : '–'} |`;
  };
  const best = candidates.filter((c) => ['MAX_BID', 'MARGINAL'].includes(c.verdict));
  const compared = candidates.some((c) => c.is_new !== undefined);
  const fresh = candidates.filter((c) => c.is_new);
  return [
    '# Bauplätze unter Richtwert',
    '',
    `${cards} Anzeigen gelesen, ${candidates.length} billige Bauplätze mit genauer Fläche geprüft (Hessen, Niedersachsen, Nordrhein-Westfalen, Rheinland-Pfalz und Ostdeutschland ohne Sachsen-Anhalt).`,
    '',
    ...(compared
      ? [
          `Neu seit dem letzten Lauf: ${fresh.length}, davon zuerst ansehen: ${fresh.filter((c) => c.verdict !== 'REJECT').length}.`,
          '',
        ]
      : []),
    '| Urteil | Anzeige | Ort | Preis | Richtwert | Hang | Höchstpreis | Plan | schlechter Fall |',
    '|---|---|---|---|---|---|---|---|---|',
    ...candidates.map(line),
    '',
    ...candidates
      .filter((c) => c.old_catalogue)
      .flatMap((c) => [`- ${c.offer.url}: ${c.reasons[0]}`, '']),
    ...[
      ...new Set(
        candidates.flatMap((c) =>
          c.reasons.filter((r) => /Dienst sperrt|Punktprüfung heute/.test(r)),
        ),
      ),
    ].map((r) => `- ${r} Diese Anzeigen sind nicht geprüft, nicht abgelehnt.`),
    ...best.flatMap((c) => [
      `## ${c.offer.title}`,
      '',
      ...c.reasons.map((r) => `- ${r}`),
      ...(c.matches[0].picture ? [`- Luftbild: ${c.matches[0].picture}`] : []),
      '- Vor dem Kauf: Bauvoranfrage oder Auskunft der Gemeinde (Bebauungsplan, Bauzwang, Beiträge, Kanal), Baulasten, Grundbuch, Bodendenkmal, Ortstermin.',
      '',
    ]),
    ...candidates
      .filter((c) => c.suspicion)
      .flatMap((c) => [
        `- Verdacht, Flurstück erfragen: ${c.offer.url}: ${c.suspicion.join(' ')}`,
        '',
      ]),
    ...(best.length ? [] : ['Kein Angebot trägt seinen Preis.', '']),
    '- Der Richtwert ist kein Verkaufspreis. Ein billiger Platz hat fast immer einen Grund: ihn vor dem Notar finden.',
    '- Ohne unabhängige Gegenprüfung nach AGENTS.md keine Empfehlung.',
    ...(errors.length ? ['', '## Nicht lesbar', '', ...errorLines(errors)] : []),
    '',
  ].join('\n');
}
