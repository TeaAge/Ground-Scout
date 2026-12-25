// Building plots sold against a minimum bid or for little money. The advert rarely says more than
// a size and a village. The size to the square metre finds the parcel in the land register, and at
// that spot the state's own services tell the land value, the slope and the flood zone.
import { brandenburgValue, saxonyValue } from './auction-land.mjs';
import { plotWarnings, valueJump } from './plot-warnings.mjs';
import {
  CADASTRE,
  centre,
  fromUTM,
  geoJSONParcelsURL,
  parcelsURL,
  pictureURL,
  readParcels,
  toUTM,
  touches,
  zoneOf,
} from './cadastre.mjs';
import { deNumber as number } from './core.mjs';
import { evaluatePlot, notForBuilding, officialLandValue, plotFaults } from './court-plots.mjs';
import {
  classifiedCards,
  classifiedOffer,
  portalCards,
  portalURL,
  readPages,
} from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import { withAge, youngerThan } from './offer-age.mjs';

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
  zones.filter((z) => z.eur_m2 > 0).sort((a, b) => a.eur_m2 - b.eur_m2)[0] ?? null;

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
export async function publishedValue({ lat, lon }, fetcher) {
  const { text } = await fetcher(
    `https://grundradar.de/grundstueck-pruefen/punkt/${lat.toFixed(6)},${lon.toFixed(6)}`,
  );
  const m = /Bodenrichtwert dieser Zone \(([\d.,]+) €\/m², ([^,<)]+), Stand (\d{4})/.exec(
    String(text ?? '').replace(/<[^>]*>/g, ''),
  );
  return m && /Wohn|Misch/.test(m[2]) ? { eur_m2: number(m[1]), date: m[3], use: m[2] } : null;
}

export async function buildingValue(state, spot, fetcher) {
  if (state === 'he') return hesseValue(spot, fetcher);
  if (state === 'th') return thuringiaValue(spot, fetcher);
  const point = fromUTM(spot, zoneOf(state));
  if (state === 'ni')
    return officialLandValue({ state, latitude: point.lat, longitude: point.lon }, fetcher);
  if (['rp', 'mv', 'nw'].includes(state)) return publishedValue(point, fetcher);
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

export async function parcelSlope(state, parcel, fetcher) {
  if (!['he', 'sn', 'th'].includes(state)) return null;
  const mid = centre([parcel]);
  const ring = parcel.rings[0].slice(0, -1);
  const step = Math.max(1, Math.floor(ring.length / 8));
  // A little inside the border, so that a wall along the street does not count as slope.
  const spots = [
    mid,
    ...ring
      .filter((_, i) => i % step === 0)
      .map(([x, y]) => [mid[0] + (x - mid[0]) * 0.85, mid[1] + (y - mid[1]) * 0.85]),
  ];
  const points = [];
  for (const s of spots) points.push([...s, await heightAt(state, s, fetcher)]);
  return slopeOf(points);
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

// Each state's flood services with the layers that count. A hazard map alone is not enough: it
// skips small rivers, while building is already banned in the areas fixed by decree.
const FLOOD = {
  he: {
    sr: 25832,
    services: [
      ['https://geodienste-umwelt.hessen.de/arcgis/rest/services/hwrm/gefahrenkarten', 'all'],
      ['https://geodienste-umwelt.hessen.de/arcgis/rest/services/hwrm/hwrm', 'all:1,2,3,25'],
    ],
  },
  // Areas fixed by decree have no complete open service in Saxony.
  sn: {
    sr: 25833,
    services: [
      ['https://luis.sachsen.de/arcgis/rest/services/wasser/hochwassergefaehrdung', 'all'],
    ],
  },
};
// Names of the flood maps that show water at this spot; null where no service is known.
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

export async function floodAt(state, [x, y], fetcher) {
  if (!FLOOD[state]) return null;
  const { sr, services } = FLOOD[state];
  const names = [];
  for (const [service, layers] of services) {
    const { text } = await fetcher(
      `${service}/MapServer/identify?${new URLSearchParams({
        geometry: `${x.toFixed(1)},${y.toFixed(1)}`,
        geometryType: 'esriGeometryPoint',
        sr: String(sr),
        layers,
        tolerance: '2',
        mapExtent: [x - 100, y - 100, x + 100, y + 100].map((n) => n.toFixed(0)).join(','),
        imageDisplay: '800,800,96',
        returnGeometry: 'false',
        f: 'json',
      })}`,
    );
    const answer = JSON.parse(text);
    if (!Array.isArray(answer.results)) throw new Error('Hochwasserkarte nicht lesbar');
    names.push(
      ...answer.results
        .filter((r) => /HQ|überschwemm|^ÜG|abfluss/i.test(r.layerName))
        .filter((r) => !/^NoData$/i.test(Object.values(r.attributes ?? {})[0] ?? ''))
        .map((r) =>
          /^ÜG festgesetzt/i.test(r.layerName)
            ? 'festgesetztes Überschwemmungsgebiet, Bauen verboten (§ 78 WHG)'
            : r.layerName,
        ),
    );
  }
  return [...new Set(names)];
}

const NEVER_BUILT = /wald|laubholz|nadelholz|verkehr|weingarten|gewässer|graben|friedhof/i;
// "ca. 1.000 m²" is a guess and would find a stranger's land.
export const exactSize = (area) => Number.isInteger(area) && area % 50 !== 0;

// "Flurstücke 238/1 und 850/238"; a number followed by a unit is a size or a price.
const NUMBER = String.raw`\d+(?:\/\d+)?(?![\d.,/]*\d)(?!\s*(?:m²|m2|qm|€|euro))`;
const NAMED = new RegExp(
  String.raw`(?:Flurst(?:ück(?:en?|s?nummern?)?|\.)?|Fl(?:st)?\.)[\s:-]*(?:Nrn?\.?[\s:]*)?(${NUMBER}(?:\s*(?:,|\+|&|und)\s*${NUMBER})*)`,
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

export async function findParcels(offer, fetcher) {
  const zone = zoneOf(offer.state);
  const spot = toUTM(offer.point ?? { lat: offer.latitude, lon: offer.longitude }, zone);
  const said = `${offer.title} ${offer.text}`;
  // With a street the advert's point is exact, so the parcels around it come first.
  if (offer.point) {
    const found = await placesAround(offer, spot, said, fetcher);
    if (found.length) return found;
  }
  // Thuringia does not filter by size, so only the surroundings of the village centre are read.
  const url =
    offer.state === 'th'
      ? parcelsURL(offer.state, spot)
      : parcelsBySizeURL(offer.state, spot, offer.area_m2);
  const { text } = await fetcher(url, { maxBytes: 12_000_000 });
  const parcels = readParcels(text);
  const named = parcels.filter((p) => namedBy(said, p) && sameSize([p], offer.area_m2));
  if (named.length) return likelyParcels(named, said).map((p) => [p]);
  const fits = parcels.filter((p) => buildable([p], offer.area_m2));
  return likelyParcels(fits, said).map((p) => [p]);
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
  const town = words(municipality ?? '');
  if (town.length && town.every((w) => places.includes(w))) return null;
  return district && !words(district).some((w) => places.includes(w)) ? district : null;
}

// The size alone can hit a stranger's land. Says why the parcel found is probably not the one offered.
export function wrongParcel(offer, parcels) {
  const said = saidOf(offer);
  const numbers = namedParcels(said);
  if (offer.point || parcels.some((p) => numbers.has(p.number))) return null;
  const [{ name, number }] = parcels;
  if (numbers.size)
    return `Die Anzeige nennt Flurstück ${[...numbers].join(', ')}, gefunden wurde ${number}.`;
  const street = streetOf(name);
  if (street.length > 3 && said.toLowerCase().includes(street.toLowerCase())) return null;
  const district = otherPlace(offer, parcels);
  if (district)
    return `Das gefundene Flurstück liegt in ${district}, die Anzeige nennt ${offer.location}.`;
  return /\d/.test(name)
    ? `Das gefundene Flurstück hat schon eine Hausnummer (${name}) und ist wohl bebaut.`
    : null;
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

export function judgePlot({ offer, matches, budget_eur, income_tax_percent = 35, today }) {
  const said = `${offer.title} ${offer.text}`;
  const stale = oldCatalogue(said, today);
  const sold = stale
    ? [
        `Alter Auktionskatalog vom ${stale}: vermutlich verkauft, Ergebnisliste des Auktionshauses ansehen.`,
      ]
    : [];
  const inText = textFaults(offer);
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
    if (worst.slope_pct >= PLOT_FINDER.steep_pct)
      faults.push(
        `Steilhang: ${worst.slope_pct} % Gefälle. Bauen wird teuer, der Richtwert gilt nicht.`,
      );
    if (worst.zoned === false)
      faults.push('Im Flächennutzungsplan keine Baufläche: Der Richtwert gilt hier nicht.');
    if (worst.flood?.length) faults.push(`Hochwasserfläche: ${worst.flood.join(', ')}.`);
  }
  // What the plot was offered for before, unsold, is the most a resale can bring.
  const resale = (eur_m2) =>
    Math.min(
      Math.round(eur_m2 * offer.area_m2 * PLOT_FINDER.resale_share),
      offer.old_price_eur > offer.price_eur ? offer.old_price_eur : Infinity,
    );
  const model = evaluatePlot({
    price_eur: offer.price_eur,
    resale_eur: resale(worst.value.eur_m2),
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
  const max = model.max_purchase_price_eur;
  const narrow = Math.max(...(worst.parcels ?? [worst.parcel]).map(widthOf));
  const tight = matches.length === 1 && narrow < PLOT_FINDER.tight_m;
  const good = !faults.length && max >= offer.price_eur;
  const wrong = matches.length === 1 ? wrongParcel(offer, worst.parcels ?? [worst.parcel]) : null;
  const top = Math.max(...matches.map((m) => m.value.eur_m2));
  // Several places fit and only the better ones would carry the price: worth a question.
  const open =
    !faults.length &&
    !good &&
    top > worst.value.eur_m2 &&
    evaluatePlot({
      price_eur: offer.price_eur,
      resale_eur: resale(top),
      state: offer.state,
      purchase_fee_pct: 2,
      income_tax_percent,
      budget_eur,
    }).max_purchase_price_eur >= offer.price_eur;
  // A parcel that is probably not the offered one decides nothing.
  const doubted = wrong && !inText.length;
  // Nor may slope, flood or zoning of a parcel that only the size points to reject the offer.
  const suspect =
    !inText.length &&
    faults.length > textCount &&
    !(worst.parcels ?? [worst.parcel]).some((p) => namedBy(said, p));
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
            : matches.length === 1 && !openLand && !tight && !worst.walls?.length && !offer.brief
              ? 'MAX_BID'
              : 'MARGINAL'
          : open
            ? 'UNKNOWN'
            : 'REJECT',
    max_price_eur: max,
    model,
    reasons: [
      ...dropped,
      ...sold,
      ...faults,
      ...(wrong ? [`${wrong} Der Richtwert gilt dann nicht: Flurstück erfragen.`] : []),
      ...(suspect
        ? ['Verdacht am nur nach Größe gefundenen Flurstück, kein Urteil: Flurstück erfragen.']
        : []),
      `Amtlicher Richtwert ${worst.value.eur_m2} €/m² (${worst.value.use ?? 'Bauland'}, ${worst.value.date ?? 'ohne Datum'}), zusammen ${euro(worst.value.eur_m2 * offer.area_m2)}. Geplant wird ein Verkauf für ${Math.round(PLOT_FINDER.resale_share * 100)} % davon.`,
      matches.length > 1
        ? `${matches.length} Flurstücke dieser Größe in Bauland-Zonen (${worst.value.eur_m2} bis ${top} €/m²): Lage beim Verkäufer erfragen. Gerechnet mit dem niedrigsten Richtwert.`
        : `Flurstück ${(worst.parcels ?? [worst.parcel]).map((p) => p.number).join(' und ')}, Gemarkung ${worst.parcel.district}, über die Fläche gefunden: beim Verkäufer bestätigen lassen.`,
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
      max ? `Höchstens ${euro(max)} zahlen.` : 'Kein Preis erfüllt die Regel.',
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
    errors: [...list.errors, ...portal.errors, ...errors],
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
    try {
      for (const parcels of (await findParcels(offer, fetcher)).slice(0, 12)) {
        const [parcel] = parcels;
        const spot = centre([parcel]);
        const value = await buildingValue(offer.state, spot, fetcher);
        if (value) matches.push({ parcel, parcels, spot, value });
      }
      const here = matches.filter((m) => !otherPlace(offer, m.parcels));
      if (here.length === 1) {
        const [m] = here;
        m.slope_pct = await parcelSlope(offer.state, m.parcel, fetcher);
        m.flood = await floodAt(offer.state, m.spot, fetcher);
        m.zoned = await zonedFor(offer.state, m.spot, fetcher);
        m.walls = await housesOnBoundary(offer.state, m.parcels, fetcher);
        m.picture = pictureURL(offer.state, m.parcels).url;
      }
    } catch (e) {
      errors.push({ url, error: String(e.message || e).slice(0, 200) });
      return;
    }
    candidates.push({ offer, matches, ...judgePlot({ offer, matches, budget_eur }) });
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
    const base = c.model?.base;
    const [m] = c.matches;
    return `| ${c.is_new ? 'NEU, ' : ''}${NAMES[c.verdict]} | [${c.offer.title.replace(/[|[\]]/g, ' ')}](${c.offer.url}) | ${c.offer.location} | ${euro(c.offer.price_eur)} | ${m ? `${m.value.eur_m2} €/m²` : '–'} | ${c.matches.length === 1 && m.slope_pct != null ? `${m.slope_pct} %` : '–'} | ${c.max_price_eur ? euro(c.max_price_eur) : '–'} | ${base ? `${base.irr_after_labour_pct} %` : '–'} | ${c.model ? `${c.model.stress.irr_after_labour_pct} %` : '–'} |`;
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
    ...(errors.length
      ? ['', '## Nicht lesbar', '', ...errors.map((e) => `- ${e.url}: ${e.error}`)]
      : []),
    '',
  ].join('\n');
}
