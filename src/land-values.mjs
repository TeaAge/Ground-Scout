// Official values per village, municipality and district from the stored list (Thuringia and
// Brandenburg). A place is no parcel: these values raise a question, never a verdict.
import LIST from './land-values.json' with { type: 'json' };

export const PLACE_SOURCE = 'Ortswert';
const norm = (name) =>
  String(name ?? '')
    .toLowerCase()
    .replace(/^(?:stadt|gemeinde)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
const short = (name) => norm(name).split(/\/| b\. | bei |, /)[0];
const COMMON = /^(?:nord|süd|ost|west|mitte|zentrum|stadt|dorf|siedlung|neustadt)$/;

// The municipality of the text behind the postcode; a village name only if one place has it.
export function placeOf(offer, list = LIST) {
  const state = list[offer.state];
  const after = /\b\d{5}\s+(.+)$/.exec(offer.location ?? '')?.[1];
  if (!state || !after) return null;
  const town = norm(after.split(/,| OT\b| Ortsteil\b|\(| - /)[0]);
  const whole = state.bau.filter((row) => !row[2]);
  let hits = whole.filter((row) => norm(row[0]) === town);
  if (!hits.length) hits = whole.filter((row) => short(row[0]) === short(town));
  if (!hits.length) {
    const villages = state.bau.filter((row) => row[2] && norm(row[2]) === town);
    hits = whole.filter((w) => villages.some((v) => v[0] === w[0] && v[1] === w[1]));
  }
  // Two municipalities of one name: the advert does not say which.
  if (hits.length !== 1) return null;
  const [name, district] = hits[0];
  return { name, district, row: hits[0] };
}

const wordIn = (said, word) =>
  new RegExp(
    `(?<![\\p{L}-])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}-])`,
    'iu',
  ).test(said);

// Building land: the lowest value of the village the advert names, else of the municipality.
export function buildingPlaceValue(offer, list = LIST) {
  const place = placeOf(offer, list);
  if (!place) return null;
  const said = `${offer.title} ${offer.text ?? ''} ${offer.location ?? ''}`;
  const villages = list[offer.state].bau.filter(
    ([town, district, village]) =>
      town === place.name &&
      district === place.district &&
      village &&
      norm(village) !== norm(place.name) &&
      !COMMON.test(norm(village)) &&
      village.length > 3 &&
      wordIn(said, village),
  );
  const [low] = villages.sort((a, b) => a[3] - b[3]);
  return low
    ? { eur_m2: low[3], place: `Ortsteil ${low[2]}` }
    : { eur_m2: place.row[3], place: `Gemeinde ${place.name}` };
}

const NAMES = { acker: 'Ackerrichtwert', gruen: 'Grünlandrichtwert', wald: 'Waldrichtwert' };
// Farm and forest land: the middle value of the municipality, else of the district.
export function farmPlaceValue(offer, kind, list = LIST) {
  const place = placeOf(offer, list);
  if (!place || !NAMES[kind]) return null;
  const find = (town) =>
    list[offer.state].land.find(
      (row) => row[0] === place.district && row[1] === town && row[2] === kind,
    );
  const own = find(place.name);
  const row = own ?? find('');
  return row
    ? {
        eur_m2: row[4],
        name: `${NAMES[kind]} ${own ? `der Gemeinde ${place.name}` : 'des Kreises'}`,
      }
    : null;
}
