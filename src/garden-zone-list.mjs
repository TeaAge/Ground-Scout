// All official garden zones of a state, read once a year (scripts/update-garden-zones.mjs), so that
// an advert without a parcel can still be matched by the names it gives.
import stored from './garden-zone-list.json' with { type: 'json' };
import values from './land-values.json' with { type: 'json' };
import { bare, fitsQualifier, qualifier } from './land-values.mjs';

export const zoneList = stored;
// Order of the kinds: a garden use goes before allotments and recreation building land.
export const ZONE_CODES = { f: 'freizeit', w: 'wochenend', k: 'kleingarten', e: 'erholung' };

const lower = (text) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/straße|strasse|str\./g, 'str');
const words = (text) =>
  ` ${lower(text)
    .replace(/[^\p{L}]+/gu, ' ')
    .trim()} `;
const flat = (text) => words(text).replaceAll(' ', '');
const place = (name) => flat(String(name ?? '').replace(/\(.*?\)|\[.*?\]|[,/].*$/g, ''));
const says = (said, name, shortest = 5) =>
  flat(name).length >= shortest && said.includes(words(name));

// Words that say what a zone is, not where.
const KIND_WORD =
  /^(?:\d+|fga|kga|sf|se|wo|w|ug|feh|asb|ot|san|entw|brw|gemarkungsweise|stadtgebiet|ortslage|gebiet|zone|siedlung|dörfer|bungalows?(?:siedlung)?|(?:klein)?g(?:a|ä)rten\p{L}*|freizeit\p{L}*|erholung\p{L}*|wochenend\p{L}*|ferienhaus\p{L}*|ferienhäuser)$/iu;
export const zoneCore = (name) =>
  String(name ?? '')
    .split(/[\s_,;()+]+|\//)
    .filter((w) => w && w !== '-' && !KIND_WORD.test(w))
    .join(' ');

const rows = (state) =>
  (zoneList[state]?.zones ?? []).map(([code, eur_m2, name, district, town, water]) => ({
    kind: ZONE_CODES[code],
    eur_m2,
    name,
    district,
    town,
    water: Boolean(water),
  }));
const cache = new Map();
const zonesOf = (state) => {
  if (!cache.has(state)) cache.set(state, rows(state));
  return cache.get(state);
};

const townOf = (offer) =>
  String(offer.location ?? '')
    .replace(/^\s*\d{5}\s+/, '')
    .split(/\s+OT\s+|,|\s+-\s+/)[0]
    .trim();

const main = (name) => String(name ?? '').split(',')[0];
// Towns of one name with different qualifiers: only the district key of the offer can tell.
function namesakes(offer, zones) {
  if (new Set(zones.map((z) => qualifier(main(z.town))).filter(Boolean)).size < 2) return zones;
  const inDistrict = (town) =>
    values[offer.state]?.bau.some(
      (row) =>
        row[1].startsWith(offer.district) &&
        bare(row[0]) === bare(town) &&
        qualifier(row[0]) === qualifier(town),
    );
  const own = offer.district ? zones.filter((z) => inDistrict(main(z.town))) : [];
  return own.length ? own : Object.assign([], { unsure: true });
}

// The municipality of an advert and its garden zones; the town may also be one of its villages.
export function townZones(offer, zones = zonesOf(offer.state)) {
  const town = townOf(offer);
  if (!town) return { town, zones: [] };
  for (const name of [town, town.split('-')[0]]) {
    const hit = namesakes(
      offer,
      zones.filter((z) => place(z.town) === place(name) && fitsQualifier(main(z.town), name)),
    );
    if (hit.length) return { town: hit[0].town, zones: hit };
    if (hit.unsure) return { town, zones: [] };
  }
  const villages = zones.filter(
    (z) =>
      z.district &&
      place(z.district) === place(town) &&
      (!qualifier(town) || bare(main(z.town)) === qualifier(town)),
  );
  if (new Set(villages.map((z) => z.town)).size !== 1) return { town, zones: [] };
  return { town: villages[0].town, zones: zones.filter((z) => z.town === villages[0].town) };
}

// Villages of the municipality that the advert names. The name of the town itself says nothing,
// also where it is made of two villages.
export function namedDistricts(offer, zones, town) {
  const written = [town, townOf(offer)].filter(Boolean);
  const said = words(
    written.reduce(
      (text, name) => text.replaceAll(name, ' | '),
      `${offer.title}. ${offer.text} ${offer.location}`,
    ),
  );
  return zones.filter(
    (z) => z.district && place(z.district) !== place(town) && says(said, z.district, 4),
  );
}

// Zones of the municipality that the advert means: by name of street or field, else by village.
// Without either, all of them. `streets` are the names read from the advert.
export function matchZones(offer, streets = [], zones = zonesOf(offer.state)) {
  const found = townZones(offer, zones);
  const onWater = /ufergrundstück|wassergrundstück|seegrundstück|bootssteg/i.test(
    `${offer.title} ${offer.text}`,
  );
  const pool = found.zones.filter((z) => onWater || !z.water);
  if (!pool.length) return null;
  const said = words(`${offer.title}. ${offer.text}`);
  const named = pool.filter((z) => {
    const core = zoneCore(z.name);
    if (!core || [place(found.town), place(z.district)].includes(flat(core))) return false;
    return says(said, core) || streets.some((s) => s.length >= 6 && flat(core).includes(s));
  });
  const village = named.length ? [] : namedDistricts(offer, pool, found.town);
  const hit = named.length ? named : village;
  return {
    town: found.town,
    basis: named.length ? 'name' : village.length ? 'village' : 'town',
    zones: hit.length ? hit : pool,
  };
}
