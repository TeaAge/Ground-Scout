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
// "Herzberg (Elster)" and "Falkenberg/Elster": the name and what tells it from its namesakes.
const QUALIFIER = /\s*\((.*?)\)|\/([^,]+)/;
export const qualifier = (name) => {
  const found = QUALIFIER.exec(norm(name));
  return (found?.[1] ?? found?.[2] ?? '').trim();
};
export const bare = (name) => short(norm(name).replace(/\(.*?\)/g, ' '));
// Different qualifiers are different places; a missing one fits any.
export const fitsQualifier = (a, b) =>
  !qualifier(a) || !qualifier(b) || qualifier(a) === qualifier(b);
const COMMON = /^(?:nord|süd|ost|west|mitte|zentrum|stadt|dorf|siedlung|neustadt)$/;

// The municipality of the text behind the postcode; a village name only if one place has it.
export function placeOf(offer, list = LIST) {
  const state = list[offer.state];
  const after = /\b\d{5}\s+(.+)$/.exec(offer.location ?? '')?.[1];
  // A town the court's state does not fit is no place to take a value from.
  if (!state || !after || offer.place_conflict) return null;
  const town = norm(after.split(/,| OT\b| Ortsteil\b| - /)[0]);
  const whole = state.bau.filter((row) => !row[2]);
  let hits = whole.filter((row) => norm(row[0]) === town);
  if (!hits.length)
    hits = whole.filter((row) => bare(row[0]) === bare(town) && fitsQualifier(row[0], town));
  if (!hits.length) {
    // "Falkenhagen (Mark)" is not the village Falkenhagen of some other municipality.
    const villages = state.bau.filter(
      (row) =>
        row[2] &&
        bare(row[2]) === bare(town) &&
        (!qualifier(town) ||
          qualifier(row[2]) === qualifier(town) ||
          bare(row[0]) === qualifier(town)),
    );
    hits = whole.filter((w) => villages.some((v) => v[0] === w[0] && v[1] === w[1]));
  }
  // The district key of the postcode decides between namesakes.
  if (hits.length > 1 && offer.district)
    hits = hits.filter((row) => row[1].startsWith(offer.district));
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

// The value of a village holds for the strip along the road, not for the land behind it.
export const BUILDING_LAND_M2 = 2000;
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
  const value = low ? low[3] : place.row[3];
  const name = low ? `Ortsteil ${low[2]}` : `Gemeinde ${place.name}`;
  const area = offer.area_m2;
  if (!(area > BUILDING_LAND_M2)) return { eur_m2: value, place: name };
  const rest = Math.min(value, farmPlaceValue(offer, 'gruen', list)?.eur_m2 ?? 0);
  const mean = (value * BUILDING_LAND_M2 + rest * (area - BUILDING_LAND_M2)) / area;
  return {
    eur_m2: Math.round(mean * 10) / 10,
    place: `${name}: ${value} €/m² für ${BUILDING_LAND_M2.toLocaleString('de-DE')} m², der Rest als Grünland`,
  };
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
