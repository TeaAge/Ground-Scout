// What the public land register shows for an auction lot: its parcels, how they are used, whether a
// road or track touches them, and in Brandenburg which protected areas apply.
import { extractParcelClaims } from './parcels.mjs';

export const CADASTRE = {
  br: {
    parcels: 'https://isk.geobasis-bb.de/ows/alkis_vereinf_wfs',
    picture: ['https://isk.geobasis-bb.de/mapproxy/dop20c/service/wms', 'bebb_dop20c'],
  },
  // The Hessian ALKIS WFS closes itself to programs; the INSPIRE service of the same survey
  // office is open. Its parcels carry only codes (the names come from its zoning layer, see
  // hesse-zoning.mjs) and nothing says what the land is used for.
  he: {
    parcels:
      'https://inspire-hessen.de/ows/services/org.2.07247d95-adc7-4c7d-9c7a-ed17af855317_wfs',
    inspire: true,
    picture: [
      'https://www.gds-srv.hessen.de/cgi-bin/lika-services/ogc-free-images.ows',
      'he_dop20_rgb',
    ],
    zone: 32,
  },
  mv: {
    parcels: 'https://www.geodaten-mv.de/dienste/alkis_wfs_einfach',
    picture: ['https://www.geodaten-mv.de/dienste/adv_dop', 'mv_dop'],
  },
  ni: {
    parcels: 'https://opendata.lgln.niedersachsen.de/doorman/noauth/alkis_wfs_einfach',
    picture: ['https://opendata.lgln.niedersachsen.de/doorman/noauth/dop_wms', 'ni_dop20'],
    zone: 32,
  },
  // North Rhine-Westphalia answers in GeoJSON instead of WFS.
  nw: {
    parcels: 'https://ogc-api.nrw.de/lika/v1/collections/flurstueck/items',
    picture: ['https://www.wms.nrw.de/geobasis/wms_nw_dop', 'nw_dop_rgb'],
    zone: 32,
    json: true,
  },
  rp: {
    parcels: 'https://geo5.service24.rlp.de/wfs/alkis_rp.fcgi',
    picture: ['https://geo4.service24.rlp.de/wms/rp_dop20.fcgi', 'rp_dop20'],
    zone: 32,
  },
  sn: {
    parcels: 'https://geodienste.sachsen.de/aaa/public_alkis/vereinf/wfs',
    picture: ['https://geodienste.sachsen.de/wms_geosn_dop-rgb/guest', 'sn_dop_020'],
  },
  th: {
    parcels: 'https://www.geoproxy.geoportal-th.de/geoproxy/services/adv_alkis_wfs',
    picture: ['https://www.geoproxy.geoportal-th.de/geoproxy/services/DOP', 'th_dop'],
    zone: 32,
  },
};
const LAND = {
  he: 'Hessen',
  ni: 'Niedersachsen',
  nw: 'Nordrhein-Westfalen',
  rp: 'Rheinland-Pfalz',
};
// The note for a service that closes itself to programs; null for any other fault.
export const closedNote = (error, what, state) =>
  error?.code === 'BLOCKED'
    ? `${what} in ${LAND[state] ?? state.toUpperCase()} nicht abrufbar (Dienst sperrt automatische Abrufe).`
    : null;
export const zoneOf = (state) => CADASTRE[state]?.zone ?? 33;
const PROTECTED = {
  nsg: 'Naturschutzgebiet',
  ffh: 'FFH-Gebiet',
  spa: 'Vogelschutzgebiet',
  lsg: 'Landschaftsschutzgebiet',
};

// ETRS89 / UTM, the grid of the services: zone 33 in the east, 32 in Thuringia and the west.
export function toUTM({ lat, lon }, zone = 33) {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const k = 0.9996;
  const e2 = f * (2 - f);
  const ep = e2 / (1 - e2);
  const la = (lat * Math.PI) / 180;
  const n = a / Math.sqrt(1 - e2 * Math.sin(la) ** 2);
  const t = Math.tan(la) ** 2;
  const c = ep * Math.cos(la) ** 2;
  const x = (((lon - (zone * 6 - 183)) * Math.PI) / 180) * Math.cos(la);
  const m =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * la -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * la) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * la) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * la));
  return [
    k * n * (x + ((1 - t + c) * x ** 3) / 6) + 500000,
    k * (m + n * Math.tan(la) * (x ** 2 / 2 + ((5 - t + 9 * c + 4 * c * c) * x ** 4) / 24)),
  ];
}

export const toUTM33 = (point) => toUTM(point);
export function fromUTM([x, y], zone = 33) {
  let lat = y / 111200;
  let lon = zone * 6 - 183 + (x - 500000) / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i < 6; i++) {
    const p = toUTM({ lat, lon }, zone);
    lat += (y - p[1]) / 111230;
    lon += (x - p[0]) / (111320 * Math.cos((lat * Math.PI) / 180));
  }
  return { lat, lon };
}

const usesOf = (text) =>
  String(text ?? '')
    .split('|')
    .filter(Boolean)
    .map((x) => ({ use: x.split(';')[0], area_m2: Number(x.split(';')[1]) || 0 }));

function readGeoJSON(text) {
  const { features } = JSON.parse(text);
  if (!Array.isArray(features)) throw new Error('Kataster nicht lesbar');
  return features.map(({ properties: p, geometry }) => ({
    number: String(p.flstnrzae) + (p.flstnrnen ? `/${p.flstnrnen}` : ''),
    district: p.gemarkung ?? '',
    municipality: p.gemeinde ?? '',
    section: String(p.flur ?? '').replace(/^0*(?=\d)/, ''),
    area_m2: Math.round(Number(p.flaeche)) || 0,
    name: p.lagebeztxt ?? '',
    uses: usesOf(p.tntxt),
    rings: (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates)
      .flat()
      .map((ring) => ring.map(([lon, lat]) => toUTM({ lat, lon }, 32))),
  }));
}

const rings = (part) =>
  [...part.matchAll(/<(?:\w+:)?posList[^>]*>([^<]+)/g)].map((m) => {
    const v = m[1].trim().split(/\s+/).map(Number);
    return v.flatMap((_, i) => (i % 2 ? [] : [[v[i], v[i + 1]]]));
  });

// The reference reads state, district, section, number: 06 0464 125 00030 0002.
function readInspire(xml) {
  return xml
    .split(/<cp:CadastralParcel /)
    .slice(1)
    .map((part) => {
      const get = (name) =>
        new RegExp(`<cp:${name}(?: [^>]*)?>([^<]*)`).exec(part)?.[1].trim() ?? '';
      const reference = get('nationalCadastralReference');
      return {
        number: get('label'),
        district: `Gemarkung ${reference.slice(2, 6)}`,
        // State, district and Flur, the key of the zoning layer.
        flur_ref: reference.slice(0, 9),
        municipality: '',
        section: reference.slice(6, 9).replace(/^0*(?=\d)/, ''),
        area_m2: Math.round(Number(get('areaValue'))) || 0,
        name: '',
        uses: [],
        rings: rings(part),
      };
    });
}

export function readParcels(xml) {
  if (String(xml ?? '').startsWith('{')) return readGeoJSON(xml);
  if (/<cp:CadastralParcel /.test(xml ?? '')) return readInspire(xml);
  return String(xml ?? '')
    .split(/<(?:\w+:)?Flurstueck /)
    .slice(1)
    .map((part) => {
      const get = (name) => new RegExp(`<(?:\\w+:)?${name}>([^<]*)`).exec(part)?.[1].trim() ?? '';
      const below = get('flstnrnen');
      // Saxony has no field for the section and writes "Knappenrode Flur 2".
      const [, district, inName] = /^(.*?)(?:\s+Flur\s+0*(\d+))?$/s.exec(get('gemarkung'));
      return {
        // Thuringia gives the number in one piece and calls the section "Flur 1".
        number: get('flurstnr') || get('flstnrzae') + (below ? `/${below}` : ''),
        district,
        municipality: get('gemeinde'),
        section: get('flur').replace(/^(?:Flur )?0*(?=\d)/, '') || (inName ?? ''),
        area_m2: Number(get('flaeche')) || 0,
        name: get('lagebeztxt'),
        uses: usesOf(get('tntxt')),
        rings: rings(part),
      };
    });
}

// The catalogue names the parcels or at least the total area; without a clear match nothing is said.
export function lotParcels(parcels, { area_m2, description = '' }) {
  const fits = (list) =>
    list.length &&
    Math.abs(list.reduce((sum, p) => sum + p.area_m2, 0) - area_m2) <= Math.max(5, area_m2 * 0.01);
  const named = new Set(extractParcelClaims(description).items.map((c) => c.flurstueck));
  for (const m of description.matchAll(/Flurstücks? (\d+(?:\/\d+)?)/g)) named.add(m[1]);
  const byNumber = parcels.filter((p) => named.has(p.number));
  const groups = Map.groupBy(byNumber, (p) => `${p.district}|${p.section}`);
  for (const list of [byNumber, ...groups.values()]) if (fits(list)) return list;
  for (const gap of [1, area_m2 * 0.01]) {
    const byArea = parcels.filter((p) => Math.abs(p.area_m2 - area_m2) <= gap);
    // A parcel of the right size whose number the catalogue does not name is another one.
    if (byArea.length === 1) return named.size && !named.has(byArea[0].number) ? [] : byArea;
    if (byArea.length) return [];
  }
  // Two neighbouring parcels that add up to the square metre, if there is only one such pair.
  const pairs = parcels.flatMap((a, i) =>
    parcels
      .slice(i + 1)
      .filter((b) => Math.abs(a.area_m2 + b.area_m2 - area_m2) <= 1 && touches(a, b))
      .map((b) => [a, b]),
  );
  return pairs.length === 1 ? pairs[0] : [];
}

const segments = (p) => p.rings.flatMap((r) => r.slice(1).map((b, i) => [r[i], b]));
function pointToSegment([x, y], [[ax, ay], [bx, by]]) {
  const length = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = length
    ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length))
    : 0;
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
}
export function touches(a, b, tolerance = 0.5) {
  const near = (p, q) => {
    const edges = segments(q);
    return p.rings.some((r) => r.some((v) => edges.some((s) => pointToSegment(v, s) <= tolerance)));
  };
  return near(a, b) || near(b, a);
}

const share = (list, pattern) => {
  const uses = list.flatMap((p) => p.uses);
  const total = uses.reduce((sum, u) => sum + u.area_m2, 0);
  const hit = uses.filter((u) => pattern.test(u.use)).reduce((sum, u) => sum + u.area_m2, 0);
  return total ? hit / total : 0;
};
// A village street often shares its parcel with greenery, a track inside a field does not count.
const isRoad = (p) =>
  share([p], /^Stra(?:ß|ss)enverkehr/) > 0 || share([p], /^(?:Fahrweg|Weg|Platz)/) >= 0.5;

export function describeLot(own, parcels) {
  const neighbours = parcels.filter((p) => !own.includes(p) && own.some((o) => touches(o, p)));
  // Without any use in the register, road and forest stay unknown instead of "none".
  const used = parcels.some((p) => p.uses.length);
  return {
    parcels: own,
    neighbours,
    road_access: used ? neighbours.some(isRoad) : null,
    forest_pct: used ? Math.round(share(own, /Wald|Geh(?:ö|oe)lz/) * 100) : null,
  };
}

// Parcels in a square, optionally only those of one exact size.
export function geoJSONParcelsURL(state, [x, y], half, area) {
  const corners = [
    [x - half, y - half],
    [x + half, y + half],
  ].map((c) => fromUTM(c, zoneOf(state)));
  return `${CADASTRE[state].parcels}?${new URLSearchParams({
    f: 'json',
    limit: '1000',
    bbox: corners.map((c) => `${c.lon.toFixed(6)},${c.lat.toFixed(6)}`).join(','),
    ...(area ? { flaeche: String(area) } : {}),
  })}`;
}

export function parcelsURL(state, [x, y], half = 700) {
  if (CADASTRE[state].json) return geoJSONParcelsURL(state, [x, y], half);
  const box = [x - half, y - half, x + half, y + half].map((v) => v.toFixed(0));
  const crs = `urn:ogc:def:crs:EPSG::258${zoneOf(state)}`;
  const inspire = CADASTRE[state].inspire;
  const query = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: inspire ? 'cp:CadastralParcel' : 'ave:Flurstueck',
    ...(inspire && { NAMESPACES: 'xmlns(cp,http://inspire.ec.europa.eu/schemas/cp/4.0)' }),
    SRSNAME: crs,
    BBOX: `${box.join(',')},${crs}`,
    COUNT: '3000',
  });
  return `${CADASTRE[state].parcels}?${query}`;
}

// A parcel by its official name, for offers that give no position.
export function parcelURL(state, { district, number }) {
  const [above, below] = number.split('/');
  const is = (name, value, tag = 'PropertyIsEqualTo', more = '') =>
    `<fes:${tag}${more}><fes:ValueReference>ave:${name}</fes:ValueReference><fes:Literal>${value.replace(/[<>&*]/g, '')}${more && '*'}</fes:Literal></fes:${tag}>`;
  const parts = [
    is('gemarkung', district, 'PropertyIsLike', ' wildCard="*" singleChar="." escapeChar="!"'),
    is('flstnrzae', above),
    ...(below ? [is('flstnrnen', below)] : []),
  ];
  const query = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'ave:Flurstueck',
    NAMESPACES: 'xmlns(ave,http://repository.gdi-de.org/schemas/adv/produkt/alkis-vereinfacht/2.0)',
    COUNT: '50',
    FILTER: `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:ave="http://repository.gdi-de.org/schemas/adv/produkt/alkis-vereinfacht/2.0"><fes:And>${parts.join('')}</fes:And></fes:Filter>`,
  });
  return `${CADASTRE[state].parcels}?${query}`;
}

// Null means that the lot could not be found on the map, not that everything is fine.
export async function cadastreLot(lot, state, fetcher) {
  if (!CADASTRE[state]) return null;
  const { text } = await fetcher(parcelsURL(state, toUTM(lot, zoneOf(state))), {
    max_bytes: 20000000,
  });
  if (!/FeatureCollection/.test(text ?? '')) throw new Error('Kataster nicht lesbar');
  const parcels = readParcels(text);
  const own = lotParcels(parcels, lot);
  return own.length ? describeLot(own, parcels) : null;
}

export async function protectedAreas([x, y], fetcher) {
  const found = [];
  for (const [layer, name] of Object.entries(PROTECTED)) {
    const query = new URLSearchParams({
      SERVICE: 'WMS',
      VERSION: '1.3.0',
      REQUEST: 'GetFeatureInfo',
      LAYERS: layer,
      QUERY_LAYERS: layer,
      STYLES: '',
      CRS: 'EPSG:25833',
      // The service stays silent when the map section is smaller.
      BBOX: [x - 500, y - 500, x + 500, y + 500].map((v) => v.toFixed(0)).join(','),
      WIDTH: '101',
      HEIGHT: '101',
      I: '50',
      J: '50',
      FORMAT: 'image/png',
      INFO_FORMAT: 'text/plain',
    });
    const { text } = await fetcher(`https://inspire.brandenburg.de/services/schutzg_wms?${query}`);
    if (/ServiceException/.test(text ?? '')) throw new Error('Schutzgebiete nicht lesbar');
    if (/Feature \d/.test(text ?? '')) found.push(name);
  }
  return found;
}

export function centre(own) {
  const points = own.flatMap((p) => p.rings.flat());
  const mid = (i) => {
    const v = points.map((p) => p[i]);
    return (Math.min(...v) + Math.max(...v)) / 2;
  };
  return [mid(0), mid(1)];
}

// The geocoded address can be some hundred metres off; the parcel itself is the better point.
export const lotPoint = (own, state) => fromUTM(centre(own), zoneOf(state));

export function pictureURL(state, own, pixels = 1000) {
  const [x, y] = centre(own);
  const points = own.flatMap((p) => p.rings.flat());
  const half =
    Math.max(80, ...points.map((p) => Math.max(Math.abs(p[0] - x), Math.abs(p[1] - y)))) * 1.4;
  const [base, layer] = CADASTRE[state].picture;
  const query = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetMap',
    LAYERS: layer,
    STYLES: '',
    CRS: `EPSG:258${zoneOf(state)}`,
    BBOX: [x - half, y - half, x + half, y + half].map((v) => v.toFixed(1)).join(','),
    WIDTH: String(pixels),
    HEIGHT: String(pixels),
    FORMAT: 'image/png',
  });
  return { url: `${base}?${query}`, box: [x - half, y - half, x + half, y + half], pixels };
}
