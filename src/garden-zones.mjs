// Cheap garden plots in Baden-Württemberg that lie in an area where a garden house is allowed.
// The same slope sells for 1 to 3 €/m² as a meadow and for 12 to 30 €/m² as a garden, but adverts
// rarely say which of the two it is. The parcel comes from the open land register, the use from
// the zoning plans the state publishes for every municipality.
import { toUTM, fromUTM } from './cadastre.mjs';
import { clean } from './core.mjs';

const PARCELS = 'https://owsproxy.lgl-bw.de/owsproxy/wfs/WFS_LGL-BW_ALKIS';
const PLANS = 'https://www.geoportal-raumordnung-bw.de/ows/services/';
// One service for each government district; the second digit of the municipality number names it.
const DISTRICTS = {
  1: 'org.7.5edeeb6d-5161-406c-869d-1dcc127af2e8_wfs',
  2: 'org.19.7c453105-1761-4298-8992-9839f678b97f_wfs',
  3: 'org.8.5cf01bf0-e047-4706-ab7b-0c5280d13df0_wfs',
  4: 'org.20.de27bd91-c653-4081-a94c-ce68d1970b33_wfs',
};
const NAMESPACE = 'https://www.geoportal-raumordnung-bw.de/arok-fnp';

// "Flurstück Ellenrain 6721", "Flurstücke: 1587, 1589", "Flst. 4458/2 und 4459"; never an area.
export function parcelNumbers(text) {
  const found = new Set();
  const named =
    /(?:flurst(?:ü|ue)c?k\w*|flst\w*|flurnummern?|parzellen?)\.?\s*(?:nr\.|nummer)?[^0-9€.]{0,30}((?:\d{1,5}(?:\/\d{1,3})?(?:\s*(?:,|;|&|\+|und|sowie)\s*(?=\d))?)+)(?!\s*(?:m²|m2|qm|ar\b|m\b|meter|€|euro|[.,]\d|\d))/giu;
  for (const m of clean(text).matchAll(named))
    for (const n of m[1].match(/\d+(?:\/\d+)?/g) || []) if (n.length > 2) found.add(n);
  return [...found].slice(0, 8);
}

const ring = (geometry) =>
  geometry?.type === 'Polygon' ? geometry.coordinates[0] : geometry?.coordinates?.[0]?.[0];

export function readLand(text) {
  const body = JSON.parse(text);
  if (!Array.isArray(body.features)) throw Error('Kataster: unerwartete Antwort');
  return body.features.flatMap(({ properties: p, geometry }) => {
    const r = ring(geometry);
    return r
      ? [
          {
            number: p.flurstueckstext,
            district: p.gemarkung_name,
            municipality: p.gemeinde_name,
            municipality_id: String(p.gemeinde_id),
            area_m2: Number(p.amtliche_flaeche),
            ring: r,
          },
        ]
      : [];
  });
}

export function landURL(filter, count = 60, layer = 'nora:v_al_flurstueck') {
  const query = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: layer,
    SRSNAME: 'urn:ogc:def:crs:EPSG::25832',
    OUTPUTFORMAT: 'application/json',
    COUNT: String(count),
    CQL_FILTER: filter,
  });
  return `${PARCELS}?${query}`;
}

export function inside([x, y], r) {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, ay] = r[i];
    const [bx, by] = r[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

// Points spread over the parcel, so that a plan covering only a corner does not count.
export function samples(r, across = 8) {
  const xs = r.map((p) => p[0]);
  const ys = r.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const out = [];
  for (let i = 0.5; i < across; i++)
    for (let j = 0.5; j < across; j++) {
      const p = [x0 + ((x1 - x0) * i) / across, y0 + ((y1 - y0) * j) / across];
      if (inside(p, r)) out.push(p);
    }
  return out.length ? out : [[(x0 + x1) / 2, (y0 + y1) / 2]];
}

// Several parcels can fit: the exact size decides first, then the village the seller names,
// then the municipality of the advert.
export function narrow(groups, offer) {
  const said = clean(`${offer.title}. ${offer.text}`).toLowerCase();
  const place = String(offer.location || '').toLowerCase();
  const size = (g) => g.reduce((s, p) => s + p.area_m2, 0);
  const named = (name, text) =>
    Boolean(name) &&
    new RegExp(
      `(?<!\\p{L})${name.toLowerCase().replace(/[^\p{L}\d -]/gu, '.')}(?!\\p{L})`,
      'u',
    ).test(text);
  let left = groups;
  for (const fits of [
    (g) => size(g) === Math.round(offer.area_m2),
    (g) => named(g[0].district, said),
    (g) => named(g[0].municipality, place) || named(g[0].municipality, said),
  ]) {
    const next = left.filter(fits);
    if (next.length) left = next;
  }
  return left;
}

// The parcels an advert means. Numbers from the text must add up to the advertised area;
// without a number an odd area often fits only one parcel around the place.
export async function landOf(offer, fetcher) {
  const [x, y] = toUTM({ lat: offer.latitude, lon: offer.longitude }, 32);
  const box = `BBOX(geom,${[x - 7000, y - 7000, x + 7000, y + 7000].map(Math.round).join(',')})`;
  const get = async (filter) => readLand((await fetcher(landURL(filter))).text);
  const area = offer.area_m2;
  const numbers = parcelNumbers(`${offer.title}. ${offer.text}`);
  if (numbers.length) {
    const parts = numbers.map((n) => {
      const [a, b] = n.split('/');
      return `(zaehler=${a} AND nenner=${b || 0})`;
    });
    const all = await get(`(${parts.join(' OR ')}) AND ${box}`);
    const groups = Object.values(Object.groupBy(all, (p) => `${p.municipality}|${p.district}`));
    const fits = groups.flatMap((g) => {
      const sum = g.reduce((s, p) => s + p.area_m2, 0);
      if (Math.abs(sum - area) <= Math.max(5, area * 0.04)) return [g];
      const one = g.find((p) => Math.abs(p.area_m2 - area) <= Math.max(5, area * 0.04));
      return one ? [[one]] : [];
    });
    if (fits.length) return { how: 'Flurstücksnummer', matches: narrow(fits, offer) };
  }
  if (area % 50 === 0) return { how: null, matches: [] };
  const same = await get(`amtliche_flaeche=${Math.round(area)} AND ${box}`);
  return {
    how: 'Fläche',
    matches: narrow(
      same.map((p) => [p]),
      offer,
    ),
  };
}

// Buildings of the land register on a parcel, counted by their centre.
export async function buildingsOn(parcel, fetcher) {
  const xs = parcel.ring.map((p) => p[0]);
  const ys = parcel.ring.map((p) => p[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const url = landURL(`BBOX(geom,${box.map(Math.round).join(',')})`, 60, 'nora:v_al_gebaeude');
  const body = JSON.parse((await fetcher(url)).text);
  if (!Array.isArray(body.features)) throw Error('Kataster: unerwartete Antwort');
  return body.features.filter(({ geometry }) => {
    const r = ring(geometry);
    if (!r) return false;
    const corners = r.slice(0, -1);
    const centre = [0, 1].map((i) => corners.reduce((s, p) => s + p[i], 0) / corners.length);
    return inside(centre, parcel.ring);
  }).length;
}

export function planURL(parcel) {
  const service = DISTRICTS[parcel.municipality_id.replace(/^0/, '')[1]];
  if (!service) return null;
  const xs = parcel.ring.map((p) => p[0]);
  const ys = parcel.ring.map((p) => p[1]);
  const a = fromUTM([Math.min(...xs), Math.min(...ys)], 32);
  const b = fromUTM([Math.max(...xs), Math.max(...ys)], 32);
  const query = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'arok-fnp:fnp0',
    NAMESPACES: `xmlns(arok-fnp,${NAMESPACE})`,
    COUNT: '40',
    OUTPUTFORMAT: 'application/geo+json',
    BBOX: `${[a.lat, a.lon, b.lat, b.lon].map((v) => v.toFixed(6)).join(',')},http://www.opengis.net/def/crs/EPSG/0/4258`,
  });
  return `${PLANS}${service}?${query}`;
}

export function zoneKind(use, detail = '') {
  const text = `${use} ${detail}`;
  if (/geplant|planung/i.test(use) && /wohnbau|gemischte bau|gewerbliche bau/i.test(use))
    return 'Bauland geplant';
  if (/wohnbau|gemischte bau/i.test(use)) return 'Bauland';
  if (/gewerbliche bau/i.test(use)) return 'Gewerbe';
  if (/sonderbau/i.test(use) && /erholung|wochenend|ferien|garten/i.test(text))
    return 'Gartenhausgebiet';
  if (/grünfläche/i.test(use) && /kleing|garten/i.test(detail)) return 'Gartenfläche';
  return null;
}

// What the zoning plan shows for the parcel, with the covered share.
export async function planned(parcel, fetcher) {
  const url = planURL(parcel);
  if (!url) return [];
  const body = JSON.parse((await fetcher(url, { max_bytes: 40000000, timeout_ms: 60000 })).text);
  // Farmland is drawn as one huge area, so an answer can be large. An empty one
  // has no list at all.
  if (body.type !== 'FeatureCollection') throw Error('Flächennutzungsplan: unerwartete Antwort');
  const points = samples(parcel.ring).map((p) => {
    const g = fromUTM(p, 32);
    return [g.lon, g.lat];
  });
  return (body.features || [])
    .flatMap(({ properties: p, geometry: g }) => {
      const polygons = g?.type === 'Polygon' ? [g.coordinates] : g?.coordinates || [];
      const hit = points.filter((q) =>
        polygons.some(([outer, ...holes]) => inside(q, outer) && !holes.some((h) => inside(q, h))),
      ).length;
      const share = Math.round((100 * hit) / points.length);
      return share
        ? [
            {
              use: p.oa_nr_t,
              detail: p.art_t === 'keine Differenzierung' ? null : p.art_t,
              kind: zoneKind(p.oa_nr_t, p.art_t),
              status: p.status_t,
              plan: p.bezeich,
              share_pct: share,
            },
          ]
        : [];
    })
    .sort((a, b) => b.share_pct - a.share_pct);
}
