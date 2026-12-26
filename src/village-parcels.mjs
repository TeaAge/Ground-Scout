// Thuringia: the register cannot be asked by size and adverts give only the middle of a postcode.
// The official value zones know where a village lies, so the parcels there are read and compared.
import { parcelsURL, readParcels, centre, touches } from './cadastre.mjs';
import LIST from './land-values.json' with { type: 'json' };
import { bare, placeOf } from './land-values.mjs';

export const VILLAGE_PARCELS = { tile_m: 1000, tiles: 6, max_bytes: 15_000_000 };
const NS = 'http://www.geoproxy.geoportal-th.de/boris';
const VILLAGE_USE = /^(?:W|WS|WR|WA|WB|M|MD|MDW|MI|MK|MU)$/;

const escaped = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The one village the advert names. In a municipality of several villages a missing name is no hint.
export function villageOf(offer, list = LIST) {
  const place = offer.state === 'th' ? placeOf(offer, list) : null;
  if (!place) return null;
  const rows = list.th.bau.filter(
    ([town, district, village]) => town === place.name && district === place.district && village,
  );
  const said = `${offer.title} ${offer.text ?? ''} ${offer.location ?? ''}`;
  const named = rows.filter(
    ([, , village]) =>
      bare(village) !== bare(place.name) &&
      village.length > 3 &&
      new RegExp(`(?<![\\p{L}])${escaped(village)}(?![\\p{L}])`, 'iu').test(said),
  );
  // "Neundorf" is part of the name "Neundorf bei Lobenstein": the longest name counts.
  const longest = named.filter(
    ([, , v]) => !named.some(([, , w]) => w !== v && w.toLowerCase().includes(v.toLowerCase())),
  );
  const hits = longest.length ? longest : rows.length === 1 ? rows : [];
  return hits.length === 1 ? { town: place.name, village: hits[0][2] } : null;
}

const same = (name, value) =>
  `<fes:PropertyIsEqualTo><fes:ValueReference>boris:${name}</fes:ValueReference><fes:Literal>${value.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</fes:Literal></fes:PropertyIsEqualTo>`;
export const villageURL = ({ town, village }, date = LIST.date) =>
  `https://www.geoproxy.geoportal-th.de/geoproxy/services/boris/boris_wfs?${new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'boris:bodenrichtwertzone',
    NAMESPACES: `xmlns(boris,${NS})`,
    FILTER: `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:boris="${NS}"><fes:And>${same('STICHTAG', date)}${town ? same('GEMEINDENAME', town) : ''}${same('GEMARKUNGSNAME', village)}${same('ENTWICKLUNGSZUSTAND', 'Baureifes Land (B)')}</fes:And></fes:Filter>`,
  })}`;

// The boxes around the zones for homes and mixed use, without holiday parks and works outside.
export function readVillage(xml) {
  if (!/FeatureCollection/.test(xml ?? '')) throw new Error('Richtwertzonen nicht lesbar');
  return xml
    .split('<wfs:member>')
    .slice(1)
    .filter((part) => VILLAGE_USE.test(/<boris:NUTZUNGSART>([^<]*)/.exec(part)?.[1] ?? ''))
    .flatMap((part) => {
      const v = [...part.matchAll(/<gml:posList[^>]*>([^<]+)/g)].flatMap((m) =>
        m[1].trim().split(/\s+/).map(Number),
      );
      const xs = v.filter((_, i) => i % 2 === 0);
      const ys = v.filter((_, i) => i % 2 === 1);
      return xs.length
        ? [xs, ys].map((n) => [
            n.reduce((a, b) => Math.min(a, b)),
            n.reduce((a, b) => Math.max(a, b)),
          ])
        : [];
    })
    .reduce((boxes, range, i, all) => (i % 2 ? [...boxes, [all[i - 1], range]] : boxes), []);
}

// The squares to read; null for a town too large for a few requests.
export function villageTiles(boxes, { tile_m, tiles } = VILLAGE_PARCELS) {
  if (!boxes.length) return null;
  const ends = [0, 1].map((k) => [
    Math.min(...boxes.map((b) => b[k][0])),
    Math.max(...boxes.map((b) => b[k][1])),
  ]);
  const steps = ends.map(([a, b]) => Math.max(1, Math.ceil((b - a) / tile_m)));
  if (steps[0] * steps[1] > 60) return null;
  const found = [];
  for (let i = 0; i < steps[0]; i++)
    for (let j = 0; j < steps[1]; j++) {
      const [x, y] = [ends[0][0] + i * tile_m, ends[1][0] + j * tile_m];
      const used = boxes.some(
        ([[a, b], [c, d]]) => a < x + tile_m && b > x && c < y + tile_m && d > y,
      );
      if (used) found.push([x + tile_m / 2, y + tile_m / 2]);
    }
  return found.length <= tiles ? found : null;
}

const kept = new WeakMap();
const FAR_M = 15_000;
// All parcels of the village; null where it is too large. Asked for once per run. Without its
// municipality a village of the same name far from the given point is another one.
export async function villageParcels(place, fetcher, spot = null) {
  if (!kept.has(fetcher)) kept.set(fetcher, new Map());
  const known = kept.get(fetcher);
  const id = `${place.town ?? spot}|${place.village}`;
  if (!known.has(id)) {
    const options = { maxBytes: VILLAGE_PARCELS.max_bytes, timeout_ms: 60_000 };
    const boxes = readVillage((await fetcher(villageURL(place), options)).text).filter(
      ([[a, b], [c, d]]) =>
        !spot || Math.hypot((a + b) / 2 - spot[0], (c + d) / 2 - spot[1]) <= FAR_M,
    );
    const tiles = villageTiles(boxes);
    const found = new Map();
    for (const tile of tiles ?? []) {
      const { text } = await fetcher(
        parcelsURL('th', tile, VILLAGE_PARCELS.tile_m / 2 + 10),
        options,
      );
      if (!/FeatureCollection/.test(text ?? '')) throw new Error('Kataster nicht lesbar');
      for (const p of readParcels(text))
        if (bare(p.district) === bare(place.village))
          found.set(`${p.section}|${p.number}|${p.area_m2}`, p);
    }
    known.set(id, tiles && { parcels: [...found.values()], boxes });
  }
  return known.get(id);
}

const TWO = /(?:zwei|2)\s+(?:\p{L}+\s+)?(?:flurst|grundst)|bestehend\s+aus\s+(?:zwei|2)/iu;
const ROAD = /verkehr|gewässer|gewaesser|^(?:weg|platz)/i;
const root = (p) => p.number.split('/')[0];
// One parcel of exactly this size in the village, or two pieces of the same old parcel. A second
// parcel of that size leaves the question open.
export function villageMatch({ parcels, boxes }, offer) {
  const inside = (p) => {
    const [x, y] = centre([p]);
    return boxes.some(([[a, b], [c, d]]) => x >= a && x <= b && y >= c && y <= d);
  };
  const open = parcels.filter(
    (p) =>
      p.rings.length && inside(p) && !(p.uses?.length && p.uses.every((u) => ROAD.test(u.use))),
  );
  const exact = (...list) =>
    Math.abs(list.reduce((sum, p) => sum + p.area_m2, 0) - offer.area_m2) < 0.6;
  const single = open.filter((p) => exact(p)).map((p) => [p]);
  if (!TWO.test(`${offer.title} ${offer.text ?? ''}`)) return single;
  const pairs = open.flatMap((a, i) =>
    open
      .slice(i + 1)
      .filter((b) => a.section === b.section && root(a) === root(b) && exact(a, b))
      .map((b) => (a.area_m2 >= b.area_m2 ? [a, b] : [b, a])),
  );
  return pairs.length
    ? pairs
    : open.flatMap((a, i) =>
        open
          .slice(i + 1)
          .filter((b) => exact(a, b) && touches(a, b))
          .map((b) => (a.area_m2 >= b.area_m2 ? [a, b] : [b, a])),
      );
}
