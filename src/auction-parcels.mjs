// Auction and court lots that name their parcel: find it in the official register and judge a
// highest bid by the rules used elsewhere. A start price or market value is never a purchase price.
import TOWN_OFFERS from './town-offers.json' with { type: 'json' };
import TOWNS from './towns.json' with { type: 'json' };
import { distanceKm, postalLocation } from './geography.mjs';
import {
  brandenburgValue,
  COURT_FEES_MIN_EUR,
  farmlandValue,
  leaseRent,
  monumentAt,
  PAID_FARMLAND,
  bidWithin,
  evaluateLand,
  saxonyValue,
} from './auction-land.mjs';
import {
  CADASTRE,
  centre,
  describeLot,
  fromUTM,
  geoJSONParcelsURL,
  parcelsURL,
  readParcels,
  toUTM,
  zoneOf,
} from './cadastre.mjs';
import { coarseNote } from './coarse-slope.mjs';
import { districtByName, flurOf, zoningStore } from './hesse-zoning.mjs';
import { lessFee, feeOf } from './commission.mjs';
import { halfFits } from './lapsed-lots.mjs';
import { turnedDown } from './lot-reviews.mjs';
import { isLapsedLot } from './market-sources.mjs';
import { allSharesSold, isParkingLot, partOfArea, shareOnly } from './court-details.mjs';
import { documentBlocks, documentCautions, documentDenies } from './court-documents.mjs';
import { farmPlaceValue } from './land-values.mjs';
import { fetchPublic } from './network.mjs';
import {
  buildingValue,
  floodAt,
  judgePlot,
  parcelsBySizeURL,
  parcelSlope,
  PLOT_FINDER,
  widthOf,
  textFaults,
  zonedFor,
} from './plot-finder.mjs';
import { villageMatch, villageOf, villageParcels } from './village-parcels.mjs';
import { DEFERRED, EXHAUSTED, FLOOD_NOTE, germanDay, homeValue, pointAt } from './point-facts.mjs';

export const AUCTION_PARCELS = {
  // Only states whose register may be read; the other services are closed or unknown.
  states: ['br', 'sn', 'mv', 'th', 'he', 'nw'],
  kinds: ['start', 'mindest', 'verkehrswert'],
  lots: 60,
  requests_per_host: 100,
  parcels_per_lot: 16,
  // Pieces of a scattered lot that are looked at one by one.
  pieces_per_lot: 4,
  strip_m: 10,
  // Small woods of one to three hectares changed hands for about this much in the east.
  wood_eur_m2: 0.6,
  reuse_days: 30,
  area_tolerance: 0.05,
  // A district of the same name further away from the postcode is another place.
  near_km: 15,
  // A lot without a number: one parcel of exactly its size this close to the exact point.
  by_size_m: 250,
  // The point of the source is often that of the town. Further out only a size that hardly occurs
  // twice, or the named village, tells the parcel.
  wide_m: 10_000,
  wide_min_m2: 5000,
  wide_states: ['br', 'sn', 'mv'],
  pause_ms: 1000,
};

const NUM = String.raw`\d+(?:\/(?:\d+|[a-z](?!\p{L})))?(?![\d\/])(?!\.\d)(?!\s*(?:m²|m2|qm|€|euro|ha\b))`;
const SIZE = String.raw`(?:\s*\((?:ca\.\s*)?([\d.]+)\s*m²\))?`;
const NUMS = String.raw`${NUM}${SIZE}(?:\s*(?:,|\+|&|und)\s*${NUM}${SIZE})*`;
const PARCEL = String.raw`(?:Flurst(?:ück(?:en?|s?-?nummern?|s?-?nr\.?)?|\.)?|Flst(?:e?n)?\.?)(?![\p{L}])[\s:]*(?:Nrn?\.?[\s:]*)?`;
const FLUR = String.raw`Flur(?![\p{L}])\s*(?:Nr\.?\s*)?(\d{1,3})`;
const NAME = String.raw`\p{Lu}[\p{L}-]+(?:\s(?:\p{Lu}[\p{L}-]+|b\.\s\p{Lu}[\p{L}-]+))?`;
const patterns = () => ({
  // "Göbelnrod, Flur 2 - 36 2.035 m²"
  row: new RegExp(
    String.raw`(${NAME}),\s*Flur\s*(\d{1,3})\s*-\s*(${NUM})\s+([\d.]+)(?:,\d+)?\s*m²`,
    'gu',
  ),
  // "Flurstück 187/51, Flur 1, Heiligenrode."
  lead: new RegExp(String.raw`Flurstück\s+(${NUM}),\s*Flur\s*(\d{1,3}),\s*(${NAME})\s*\.`, 'gu'),
  // "Flur 3, Flurstück 45/2" and "Flur 3 Nr. 45/2"
  before: new RegExp(String.raw`${FLUR}\s*,?\s*(?:${PARCEL}|Nr\.\s*)(${NUMS})`, 'giu'),
  // "Flurstück 130 der Flur 18", "Flurstück 50 Flur 11"
  after: new RegExp(String.raw`${PARCEL}(${NUMS})\s*,?\s*(?:(?:der|in|auf)\s+)?${FLUR}`, 'giu'),
  plain: new RegExp(String.raw`${PARCEL}(${NUMS})`, 'giu'),
});

const sqm = (s) => (s ? Number(s.replaceAll('.', '')) : null);
const numbersIn = (list) =>
  [...list.matchAll(new RegExp(String.raw`(${NUM})${SIZE}`, 'gu'))]
    .map((m) => ({ number: m[1], area_m2: sqm(m[2]) }))
    // "Flurstück 925, 0,4000 ha": the size in hectares is no second parcel.
    .filter((n) => n.number !== '0');

const NOT_A_PLACE =
  /^(?:Der|Die|Das|Flur|Blatt|Grundbuch|Flurstück|Größe|Stadt|Gemeinde|Lage|Bei|Im|In)$/;
const NEXT_WORD = /\s(?:Gemeinden?|Landkreis|Kreis|Flurstück|Flur|Blatt|Grundbuch|Band)$/;
// "Gemarkung X", else the land register district, else the village of the address.
export function placeOfLot(o) {
  const said = `${o.title} ${o.text}`;
  for (const pattern of [
    String.raw`Gemarkung\s+(?:von\s+)?(${NAME})`,
    String.raw`Grundbuch(?:bezirk)?\s+(?:von\s+|des\s+)?(${NAME})`,
  ])
    for (const m of said.matchAll(new RegExp(pattern, 'gu')))
      if (!NOT_A_PLACE.test(m[1].split(' ')[0])) return m[1].replace(NEXT_WORD, '');
  // A postcode of another state than the court's: the town is not used.
  if (o.place_conflict) return null;
  // Court titles name the village: "Grundstück in Nochten".
  const village = /Grundstück in (\p{Lu}[\p{L}-]+)(?<!lage|gebiet|rand|nähe)/u.exec(said)?.[1];
  if (o.source === 'zvg-pilot' && village) return village;
  const town = String(o.location ?? '')
    .replace(/^.*?\b\d{5}\b\s*/, '')
    .trim();
  const part = /\b(?:OT|Ortsteil)\s+([^,/(]+?)(?=\s+Wohnplatz\b|[,/(]|$)/.exec(town)?.[1];
  const main = town.split(/\s*(?:,|\/|\(| OT\b| - )|\s(?:i\.|b\.|an\s|am\s|im\s)/)[0];
  return (part ?? main).trim() || null;
}

// The parcels the text names: district, Flur (null where none is said), number and size if said.
// Saxony has parcels like "173 d"; the register keeps the letter where others have the lower number.
const LETTERED =
  /(?<=(?<!\p{L})(?:Flurst|Flst)[\p{L}.]*\s*(?:Nrn?\.?\s*)?(?:\d+(?:\/\d+)?\s?\p{Ll}?\s*(?:,|und|\+|&)\s*)*)(\d+)\s?([a-z])(?!\p{L})/gu;
export function statedParcels(o) {
  const flat = `${o.title} ${o.text}`.replace(/\s+/g, ' ');
  const said = o.state === 'sn' ? flat.replace(LETTERED, '$1/$2') : flat;
  const found = new Map();
  const place = placeOfLot(o);
  const add = (district, section, number, area_m2 = null) => {
    const key = `${section ?? ''} ${number}`;
    const old = found.get(key);
    if (old) old.area_m2 ??= area_m2;
    else found.set(key, { district, section, number, area_m2 });
  };
  const p = patterns();
  for (const m of said.matchAll(p.row)) add(m[1], m[2], m[3], sqm(m[4]));
  for (const m of said.matchAll(p.lead)) add(m[3], m[2], m[1]);
  // "Flur 1, Flurstück 10, Flur 2, …": whichever form starts first owns its words.
  const paired = [
    ...[...said.matchAll(p.before)].map((m) => ({ m, list: m[2], section: m[1] })),
    ...[...said.matchAll(p.after)].map((m) => ({ m, list: m[1], section: m.at(-1) })),
  ].sort((a, b) => a.m.index - b.m.index);
  let end = 0;
  for (const { m, list, section } of paired) {
    if (m.index < end) continue;
    end = m.index + m[0].length;
    for (const n of numbersIn(list)) add(place, section, n.number, n.area_m2);
  }
  const numbered = new Set([...found.values()].map((x) => x.number));
  for (const m of said.matchAll(p.plain))
    for (const n of numbersIn(m[1]))
      if (!numbered.has(n.number)) add(place, null, n.number, n.area_m2);
  const all = [...found.values()].filter((x) => x.district);
  // Where Flure are named, a bare number elsewhere in the text is a neighbour.
  const inFlur = all.filter((x) => x.section);
  return inFlur.length ? inFlur : all;
}

const lotStated = (o) => {
  // Sources that contradict each other name no parcel one may look up.
  if (o.parcel_conflict) return [];
  const own = statedParcels(o);
  const court = o.court?.places ?? [];
  // The full text of the court names the Flur more often than the summary does.
  return court.length && !own.some((x) => x.section) ? court : own;
};

// A garage with its own land is worth at least the land; a unit in a shared building is not.
const SHARED =
  /tiefgarage|teileigentum|sondereigentum|miteigentum|gemeinschaftsfläche|wohnungseigentum|aufteilungsplan|garage nr\./i;
const ownLand = (o) => o.area_m2 >= 300 && !SHARED.test(`${o.title} ${o.text}`);
// A town or a public house that sells against bids and names no price.
export const openPrice = (o) =>
  !o.price_eur &&
  o.price_kind === 'anfrage' &&
  ['gemeinde', 'lmbv', 'zfm-sachsen', 'bahn', 'leg-thueringen'].includes(o.source);
export const isCandidate = (o, budget_eur = Infinity) =>
  (openPrice(o) ||
    AUCTION_PARCELS.kinds.includes(o.price_kind) ||
    // A fixed price too, where the other checks came to nothing.
    (o.price_kind === 'fest' && o.status === 'nicht prüfbar')) &&
  // For a court lot the smallest bid counts, not the value the court put on it.
  (openPrice(o) ||
    (o.price_eur > 0 &&
      (o.price_eur <= budget_eur ||
        (o.price_kind === 'verkehrswert' && halfFits(o, budget_eur))))) &&
  AUCTION_PARCELS.states.includes(o.state) &&
  (o.kind !== 'garage' || ownLand(o)) &&
  (!isParkingLot(o) || ownLand(o)) &&
  o.status !== 'abgelehnt' &&
  (lotStated(o).length > 0 || sizedOnly(o));

// A court lot with an exact point and an exact size, but without a parcel number.
const exactly = (degrees) => (String(degrees ?? '').split('.')[1] ?? '').length >= 4;
export const sizedOnly = (o) =>
  court(o) &&
  !o.parcel_conflict &&
  !o.place_conflict &&
  !lotStated(o).length &&
  exactly(o.latitude) &&
  exactly(o.longitude) &&
  Number.isInteger(o.area_m2) &&
  o.area_m2 >= 100 &&
  o.area_m2 % 100 !== 0;

// A parcel of that size used as a road or, for open land, as a building plot is another one.
export function parcelBySize(list, o, spot) {
  const away = (p) => Math.hypot(centre([p])[0] - spot[0], centre([p])[1] - spot[1]);
  const hits = list.filter(
    (p) =>
      p.rings.length &&
      Math.abs(p.area_m2 - o.area_m2) <= 1 &&
      away(p) <= AUCTION_PARCELS.by_size_m &&
      share([p], /verkehr|gewässer|fließ|^(?:weg|platz)/i) <= 0.5 &&
      !(['acker', 'gruen', 'wald'].includes(o.kind) && share([p], /wohn|gewerbe|industrie/i) > 0.5),
  );
  if (hits.length === 1) return { parcel: hits[0], by_size_m: Math.round(away(hits[0])) };
  return {
    parcel: null,
    why: `${hits.length ? `${hits.length} Flurstücke` : 'Kein Flurstück'} mit genau ${num(o.area_m2)} m² im Umkreis von ${AUCTION_PARCELS.by_size_m} m: Nummer beim Gericht erfragen.`,
  };
}

const OPEN_LAND = {
  wald: /wald/i,
  acker: /acker|landwirtschaft/i,
  gruen: /grünland|landwirtschaft|wiese|brach/i,
  landforst: /acker|grünland|landwirtschaft|wald/i,
};
const VILLAGE = /(?<!\p{L})(?:OT|Ortsteil|Gemarkung)\s+(\p{Lu}[\p{L}-]+(?: \p{Lu}[\p{L}-]+)?)/gu;
// The same size to the square metre within ten kilometres.
export function parcelBySizeWide(list, o, spot) {
  const said = `${o.location ?? ''}, ${o.title ?? ''}, ${o.text ?? ''}`;
  const villages = [...said.matchAll(VILLAGE)].flatMap((m) => [
    districtName(m[1]),
    districtName(m[1].split(' ')[0]),
  ]);
  const inVillage = (p) => villages.includes(districtName(p.district));
  const kind = OPEN_LAND[o.kind];
  const fits = list.filter(
    (p) =>
      p.rings.length &&
      p.area_m2 === o.area_m2 &&
      share([p], /verkehr|gewässer|fließ|^(?:weg|platz)/i) <= 0.5 &&
      (kind ? share([p], kind) > 0.5 : !/ \d+(?: ?[a-z])?$/i.test(p.name)),
  );
  const named = fits.filter(inVillage);
  const hits = villages.length
    ? named
    : o.area_m2 >= AUCTION_PARCELS.wide_min_m2 && kind
      ? fits
      : [];
  if (hits.length !== 1) return null;
  const [x, y] = centre(hits);
  return { parcel: hits[0], by_size_m: Math.round(Math.hypot(x - spot[0], y - spot[1])) };
}

const literal = (s) => String(s).replace(/[<>&*]/g, '');
export function lookupURL(state, stated, spot, half = 8000) {
  const [above, below] = stated.number.split('/');
  if (CADASTRE[state].json) {
    const url = geoJSONParcelsURL(state, spot, 6000);
    return `${url}&flstnrzae=${above}`;
  }
  const fes = 'xmlns:fes="http://www.opengis.net/fes/2.0"';
  if (CADASTRE[state].inspire) {
    const cp = 'http://inspire.ec.europa.eu/schemas/cp/4.0';
    const [x, y] = spot;
    const crs = `urn:ogc:def:crs:EPSG::258${zoneOf(state)}`;
    return `${CADASTRE[state].parcels}?${new URLSearchParams({
      SERVICE: 'WFS',
      VERSION: '2.0.0',
      REQUEST: 'GetFeature',
      TYPENAMES: 'cp:CadastralParcel',
      NAMESPACES: `xmlns(cp,${cp})`,
      SRSNAME: crs,
      COUNT: '2000',
      FILTER: `<fes:Filter ${fes} xmlns:cp="${cp}" xmlns:gml="http://www.opengis.net/gml/3.2"><fes:And><fes:PropertyIsEqualTo><fes:ValueReference>cp:label</fes:ValueReference><fes:Literal>${literal(stated.number)}</fes:Literal></fes:PropertyIsEqualTo><fes:BBOX><fes:ValueReference>cp:geometry</fes:ValueReference><gml:Envelope srsName="${crs}"><gml:lowerCorner>${(x - half).toFixed(0)} ${(y - half).toFixed(0)}</gml:lowerCorner><gml:upperCorner>${(x + half).toFixed(0)} ${(y + half).toFixed(0)}</gml:upperCorner></gml:Envelope></fes:BBOX></fes:And></fes:Filter>`,
    })}`;
  }
  const ave = 'http://repository.gdi-de.org/schemas/adv/produkt/alkis-vereinfacht/2.0';
  const is = (name, value) =>
    `<fes:PropertyIsEqualTo><fes:ValueReference>ave:${name}</fes:ValueReference><fes:Literal>${literal(value)}</fes:Literal></fes:PropertyIsEqualTo>`;
  const number = is('flstnrzae', above) + (below ? is('flstnrnen', below) : '');
  return `${CADASTRE[state].parcels}?${new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'ave:Flurstueck',
    NAMESPACES: `xmlns(ave,${ave})`,
    COUNT: '200',
    FILTER: `<fes:Filter ${fes} xmlns:ave="${ave}"><fes:And><fes:PropertyIsLike wildCard="*" singleChar="." escapeChar="!"><fes:ValueReference>ave:gemarkung</fes:ValueReference><fes:Literal>${literal(stated.district)}*</fes:Literal></fes:PropertyIsLike>${number}</fes:And></fes:Filter>`,
  })}`;
}

const near = (a, b) => Math.abs(a - b) <= b * AUCTION_PARCELS.area_tolerance;
const districtName = (s) => s.toLowerCase().replace(/[^\p{L}]/gu, '');

// The one parcel that fits what was said; null with the reason where none or several do.
export function pickParcel(list, stated, { spot }) {
  let left = list.filter((p) => p.number === stated.number && p.rings.length);
  // A register without sections cannot contradict the one the offer names.
  if (stated.section)
    left = left.filter((p) => !p.section || String(p.section) === String(stated.section));
  left = left.filter((p) => {
    const [x, y] = centre([p]);
    return Math.hypot(x - spot[0], y - spot[1]) <= AUCTION_PARCELS.near_km * 1000;
  });
  const exact = left.filter((p) => districtName(p.district) === districtName(stated.district));
  if (exact.length) left = exact;
  if (stated.area_m2) {
    const fitting = left.filter((p) => near(p.area_m2, stated.area_m2));
    // The size of the whole lot only helps to choose; a size said for the parcel must fit.
    if (fitting.length || !stated.soft) left = fitting;
  }
  if (left.length === 1) return { parcel: left[0] };
  const where = `${stated.district}${stated.section ? `, Flur ${stated.section}` : ''}, Flurstück ${stated.number}`;
  return {
    parcel: null,
    why: `${left.length ? `${left.length} Treffer` : 'Kein Treffer'} im Kataster für ${where}.`,
  };
}

const sum = (list) => list.reduce((total, p) => total + p.area_m2, 0);
const share = (parcels, pattern) => {
  const uses = parcels.flatMap((p) => p.uses ?? []);
  const total = uses.reduce((t, u) => t + u.area_m2, 0);
  return total
    ? uses.filter((u) => pattern.test(u.use)).reduce((t, u) => t + u.area_m2, 0) / total
    : 0;
};

// Which value map applies: the register first, the advert where the register says nothing.
export function landUse(o, parcels) {
  const said = `${o.title} ${o.text}`;
  const used = parcels.some((p) => p.uses?.length);
  if (share(parcels, WOOD) > 0.5 || (!used && o.kind === 'wald')) return 'wald';
  if (share(parcels, /garten|erholung|sport|grünanlage/i) > 0.5 || o.kind === 'garten')
    return 'garten';
  if (
    share(parcels, /landwirtschaft|acker|grünland|unland/i) > 0.5 ||
    ['acker', 'gruen', 'wald'].includes(o.kind) ||
    /außenbereich|§ ?35\b|land- und forst|landwirtschaft|acker|wiese/i.test(said)
  )
    return 'acker';
  return 'bau';
}

const BUILDABLE_WORD = /(?<!\p{L})(?:bauland|baugrundstück|bauplatz|baureif|bebaubar)/giu;
// What stands before the word denies it or speaks of the neighbour.
const NEGATED =
  /(?<!\p{L})(?:(?:kein\p{L}*|nicht|ohne)\s+(?:\p{L}+\s+){0,2}|nicht\s+(?:um|als)\s+(?:\p{L}+\s+){0,3}|(?:angrenzend|anschließend|grenzt|direkt)\s+an\s+(?:\p{L}+\s+){0,2}|(?:neben|unweit)\s+(?:ein|dem|das|der)\p{L}*\s+(?:\p{L}+\s+)?)$/iu;
// What follows it in the same clause: "Bauland ist es nicht", "zur Bebaubarkeit keine Angaben".
const DENIED_AFTER =
  /^\p{L}*(?:\s+\p{L}+){0,4}?\s+(?:nicht(?=\s*(?:$|[.,;:!?)]))|keine\s+(?:Angaben|Aussagen|Informationen)|zu\s+(?:erfragen|klären)|ungeklärt|unbekannt)(?!\p{L})/iu;
const NEVER_BUILDABLE =
  /außenbereich|nicht bebaubar|unbebaubar|(?:flächennutzungs|bebauungs)plan[^.]{0,100}(?<!\p{L})wald|(?<!\p{L})wald\p{L}*[^.]{0,60}(?:flächennutzungs|bebauungs)plan/iu;
// The advert itself has to say that one may build: a value zone alone proves nothing.
export function saysBuildable(o) {
  // The court's paper can only take the right to build away.
  if (documentDenies(o)) return false;
  const said = `${o.title} ${o.text}`;
  if (NEVER_BUILDABLE.test(said)) return false;
  return [...said.matchAll(BUILDABLE_WORD)].some(
    (m) =>
      !NEGATED.test(said.slice(0, m.index)) &&
      !DENIED_AFTER.test(said.slice(m.index + m[0].length)),
  );
}
export const UNPROVEN = 'Liegt in Baulandzone, Bebaubarkeit aber nicht belegt.';

// Which value counts for a parcel: building land, open land or none at all.
export function valuation(o, parcels, zone) {
  const use = landUse(o, parcels);
  const open =
    share(parcels, /wald|gehölz|grünanlage|landwirtschaft|acker|grünland|gewässer/i) > 0.5;
  if (use === 'bau' && zone && !open && saysBuildable(o)) return { map: 'bau', use };
  const note = zone
    ? `${UNPROVEN} Baulandwert ${num(zone.eur_m2)} €/m² nicht angesetzt.`
    : use === 'bau'
      ? 'Keine Bauland-Zone am Flurstück: vorsichtig wie Außenbereich gerechnet.'
      : null;
  if (use !== 'bau') return { map: use, use, note };
  // Nothing says what it is instead: no value at all rather than a guess.
  const rural = open || NEVER_BUILDABLE.test(`${o.title} ${o.text}`);
  return { map: zone && !rural ? null : 'acker', use: zone && !rural ? 'bau' : 'acker', note };
}

async function openValue(o, use, spot, fetcher) {
  const point = fromUTM(spot, zoneOf(o.state));
  const meadow = use !== 'acker' || o.kind === 'gruen';
  if (use === 'wald') {
    const value = o.state === 'th' ? farmPlaceValue(o, 'wald') : null;
    return value ? { eur_m2: value.eur_m2, basis: value.name } : roughWood(o.state);
  }
  if (o.state === 'br') {
    const value = await brandenburgValue(point, fetcher, 'farm');
    return value && { eur_m2: value.eur_m2, basis: `Richtwert Landwirtschaft ${value.date ?? ''}` };
  }
  if (o.state === 'sn') {
    const value = await saxonyValue(point, fetcher, 'farm');
    return value && { eur_m2: value.eur_m2, basis: `Ackerrichtwert ${value.date ?? ''}` };
  }
  if (o.state === 'mv') {
    const value = await farmlandValue(point, fetcher, meadow ? 'gruenland' : 'ackerland');
    return value && { eur_m2: value.eur_m2, basis: `Richtwert ${meadow ? 'Grünland' : 'Acker'}` };
  }
  if (o.state === 'th') {
    const value = farmPlaceValue(o, meadow ? 'gruen' : 'acker');
    return value && { eur_m2: value.eur_m2, basis: value.name };
  }
  return null;
}

// Where no state value for woods may be read in the east: what small woods were sold for. A rough
// figure, so a verdict built on it is never better than "knapp".
export const roughWood = (state) =>
  ['br', 'mv', 'sn', 'st'].includes(state)
    ? {
        eur_m2: AUCTION_PARCELS.wood_eur_m2,
        basis: 'Erfahrungswert kleiner Waldstücke, kein amtlicher Wert',
        rough: true,
      }
    : null;
const WOOD = /wald|gehölz|holz|gewässer|moor|sumpf/i;
// Field and wood in one lot: each part at its own value, not all at that of the larger one.
export function mixedValue(value, { use, wood, other }) {
  if (!value || !['acker', 'wald'].includes(use) || wood <= 0.1 || wood >= 0.9) return value;
  const field = use === 'wald' ? other : value;
  // Without a value of its own the wood counts at what woods were sold for, never above the field.
  const trees =
    use === 'wald'
      ? value
      : ((other?.rough ? null : other) ?? {
          eur_m2: Math.min(value.eur_m2, AUCTION_PARCELS.wood_eur_m2),
          basis: 'Erfahrungswert Wald',
        });
  if (!field) return value;
  const part = Math.round(wood * 100);
  return {
    eur_m2: Math.round((wood * trees.eur_m2 + (1 - wood) * field.eur_m2) * 100) / 100,
    ...(trees.rough && { rough: true }),
    basis: `${part} % Wald oder Gehölz: ${trees.basis}, ${num(trees.eur_m2)} €/m²; Rest: ${field.basis}, ${num(field.eur_m2)} €/m²; Mittel`,
  };
}

// Hesse closes its value service to programs: the public page is used there and in the west.
async function zoneValue(state, spot, fetcher) {
  if (['he', 'nw'].includes(state)) {
    let facts;
    try {
      facts = await pointAt(fromUTM(spot, zoneOf(state)), fetcher);
    } catch (e) {
      // The parcel stays confirmed; its value follows when the point is read.
      if (e.point) return { open: e.message };
      throw e;
    }
    if (facts.flood === 'rot') return { flooded: true };
    const value = homeValue(facts);
    return value && { ...value, source: 'grundradar.de' };
  }
  return buildingValue(state, spot, fetcher);
}

const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
const num = (n) => n.toLocaleString('de-DE');
const court = (o) => o.price_kind === 'verkehrswert' || /zvg|zvnow/.test(o.source ?? '');
const BUILT_SAYS =
  /wohnhaus|wohngebäude|bebaut mit|scheune|stallgebäude|\bstall\b|landwirtschaftliche gebäude|gewerbehalle/i;

// The lot is only a part of the ground: "1/2 Miteigentum", "die Hälfte des Grundstücks".
const SHARE =
  /miteigentumsanteil|1\/\d{1,2}[- ]anteil|ideelle[rn]? |(?<![\d/])\d\/\d{1,2}\s*-?\s*(?:mit)?eigentum|hälftige[nrsm]?\s+(?:\p{L}+\s+)?(?:mit)?(?:eigentum|anteil)|hälfte\s+(?:des|eines|an\s+(?:dem|einem))\s+(?:grundstück|flurstück|acker)\p{L}*(?!\s+(?:ist|sind|liegt|besteht|wird\s+als))/iu;

// Reasons against any bid figure that no map can lift.
function blockers(o) {
  const said = `${o.title} ${o.text}`;
  return [
    ...(documentBlocks(o)
      ? documentCautions(o).filter((w) => /Hochwasser|Altlasten|Kampfmittel/.test(w))
      : []),
    ...(o.court?.ko ?? []),
    ...(o.faults ?? []),
    ...(shareOnly(o) ||
    (!allSharesSold(o) &&
      (SHARE.test(said) || o.court?.warnings?.some((w) => /Miteigentum/.test(w))))
      ? ['Womöglich nur ein Anteil.']
      : []),
    ...(o.court?.built || BUILT_SAYS.test(said)
      ? ['Laut Text bebaut: Gebäude nicht bewertet.']
      : []),
  ];
}

// The least one has to bid now: a running bid plus the step of the page, else the price asked.
export const nextBid = (o) => (o.bid_eur ? o.bid_eur + (o.bid_step_eur ?? 0) : (o.price_eur ?? 0));

// The highest bid and the verdict, from facts already gathered.
// Percent of the ground in parcels too narrow to work or fence alone.
export function stripShare(parcels) {
  const thin = parcels.filter(
    (p) => p.rings?.[0]?.length > 3 && widthOf(p) < AUCTION_PARCELS.strip_m,
  );
  return Math.round((sum(thin) / (sum(parcels) || 1)) * 100);
}

export function judgeLot(o, facts, { budget_eur = 30000 } = {}) {
  const { parcels, use, value, zone, road_access, slope_pct, flood, zoned, monument, note } = facts;
  const area = sum(parcels);
  const stated = o.area_m2;
  const guessed = facts.by_size_m != null;
  const warnings = [
    ...(guessed
      ? [
          `Flurstück nur über ${facts.by_size_m > AUCTION_PARCELS.by_size_m ? 'die genaue Größe im weiteren Umkreis' : 'Größe und Lage'} gefunden (${num(facts.by_size_m)} m neben dem Punkt der Quelle): Nummer beim Gericht bestätigen.`,
        ]
      : []),
    ...(note ? [note] : []),
  ];
  const refused = /§ 85a ZVG versagt/.test(o.note ?? '');
  if (refused) warnings.push('Früherer Termin: Zuschlag nach § 85a ZVG versagt.');
  const unsure = stated && !near(area, stated);
  if (unsure)
    warnings.push(`Fläche unsicher: Kataster ${num(area)} m², Angebot ${num(stated)} m².`);
  // For a scattered lot the note already says how many pieces have no way.
  if (road_access === false && !/\d ohne Weg/.test(note ?? ''))
    warnings.push('Laut Kataster grenzt kein Weg an.');
  if (road_access == null) warnings.push('Zufahrt ungeprüft.');
  const strips = stripShare(parcels);
  if (strips >= 25)
    warnings.push(
      `Schmale Streifen: ${num(strips)} % der Fläche liegen in Flurstücken unter ${AUCTION_PARCELS.strip_m} m Breite.`,
    );
  if (slope_pct >= PLOT_FINDER.sloping_pct) warnings.push(`Hang ${num(slope_pct)} %.`);
  if (flood?.length) warnings.push(`Hochwasser: ${flood.join(', ')}.`);
  if (flood?.unread) warnings.push(flood.unread);
  if (flood == null) warnings.push('Hochwasser ungeprüft.');
  if (monument) warnings.push('Bodendenkmal eingetragen.');
  warnings.push(...documentCautions(o));
  const stop = blockers(o);
  const base = {
    parcels: parcels.map(({ district, section, number, area_m2 }) => ({
      district,
      section,
      number,
      area_m2,
    })),
    area_m2: area,
    use,
    road_access,
    ...(slope_pct != null && { slope_pct }),
    ...(value && { value_eur_m2: value.eur_m2, value_basis: value.basis }),
    unsure: Boolean(unsure),
    warnings,
    max_bid_eur: null,
  };
  const result = (status, ...reasons) => ({
    ...base,
    status,
    reasons: [...new Set([...reasons, ...warnings])],
  });
  if (o.court?.ko?.length) return result('abgelehnt', ...stop);
  // What the lot would be worth with a right to build: the reason to ask the town, no bid.
  const net =
    zone?.eur_m2 && !flood?.length && !documentBlocks(o) && area >= 100
      ? judgePlot({
          offer: { ...o, area_m2: area, point: true, price_eur: Math.max(o.price_eur, 1000) },
          matches: [{ parcel: parcels[0], parcels, value: zone, slope_pct, flood, zoned }],
          budget_eur,
        }).max_price_eur
      : null;
  const bid = net && Math.floor((court(o) ? net : bidWithin(net)) / 100) * 100;
  if (bid) base.if_buildable_eur = bid;
  if (!value) {
    return result(
      'nicht prüfbar',
      ...(bid
        ? [
            `Nur falls die Gemeinde Baurecht bestätigt: höchstens ${euro(bid)}, Abriss und Räumung noch abziehen.`,
          ]
        : []),
      zone?.eur_m2 && use === 'bau'
        ? `Flurstück ${guessed ? 'wahrscheinlich' : 'bestätigt'}, Baurecht offen.`
        : `Flurstück ${guessed ? 'wahrscheinlich' : 'bestätigt'}, aber kein erlaubter Richtwert für ${{ bau: 'Bauland', acker: 'Acker', wald: 'Wald', garten: 'Garten' }[use]} in diesem Land.`,
      ...stop,
    );
  }
  if (unsure) return result('nicht prüfbar', ...stop);
  if (stop.length) return result('nicht prüfbar', ...stop);
  if (area < 100) return result('nicht prüfbar', 'Unter 100 m²: keine Rechnung.');
  const fee = feeOf(o);
  // DIIA's conditions of 2023 step the premium by the price like the other houses.
  const premium = court(o) || o.price_kind === 'fest' || openPrice(o) ? 0 : null;
  const floor = nextBid(o);
  let max;
  let status = 'nur bis Höchstgebot';
  if (use === 'bau') {
    const parcel = parcels[0];
    const judged = judgePlot({
      offer: { ...o, area_m2: area, point: true, price_eur: Math.max(o.price_eur, 1000) },
      matches: [{ parcel, parcels, value, slope_pct, flood, zoned }],
      budget_eur,
    });
    const net = judged.max_price_eur;
    max = net && premium !== 0 ? (premium ? net / (1 + premium / 100) : bidWithin(net)) : net;
    max = max ? Math.floor(max / 100) * 100 : null;
    const bad = [
      ...textFaults(o),
      ...judged.reasons.filter((r) => /^(?:Steilhang|Hochwasserfläche|Im Flächen)/.test(r)),
    ];
    if (bad.length) return result('abgelehnt', ...bad);
    if (judged.verdict === 'MARGINAL') status = 'knapp';
    if (monument) status = 'knapp';
  } else {
    const rent = leaseRent(o.text ?? '');
    const paid = PAID_FARMLAND[o.state]?.eur_m2 ?? Infinity;
    const model = evaluateLand({
      price_eur: Math.min(500000, Math.max(500, o.price_eur)),
      area_m2: Math.max(100, area),
      value_eur_m2: Math.min(1000, Math.max(0.05, Math.min(value.eur_m2, paid))),
      rent_eur_year: Math.min(100000, rent ?? 0),
      state: o.state,
      budget_eur,
      ...(premium != null && { premium_pct: premium }),
      ...(court(o) && { fees_min_eur: COURT_FEES_MIN_EUR }),
    });
    max = lessFee(model.max_purchase_price_eur, fee) || null;
  }
  if (!max) return result('abgelehnt', 'Kein Gebot erfüllt die Regel.');
  base.max_bid_eur = max;
  // Municipal codes allow a sale below the full value only as an exception.
  if (openPrice(o) && max < value.eur_m2 * area * 0.7)
    warnings.push(
      'Öffentliche Verkäufer geben Land in der Regel nur zum vollen Wert ab: Ein Gebot in dieser Höhe hat wenig Aussicht.',
    );
  if (value.rough) status = 'knapp';
  if (road_access === false || guessed) status = 'knapp';
  // Slope or flood that could not be read: never a pass.
  if (flood?.unread || /(?:Hang|Hochwasserkarte) nicht lesbar/.test(note ?? '')) status = 'knapp';
  if (o.price_kind !== 'verkehrswert' && max < floor)
    return result(
      'abgelehnt',
      o.price_kind === 'fest'
        ? `Preis zu hoch: ${euro(o.price_eur)}, höchstens ${euro(max)}.`
        : `Stand schon zu hoch: nächstes Gebot ${euro(floor)}, höchstens ${euro(max)}.`,
    );
  if (o.price_kind === 'verkehrswert' && max < o.price_eur / 2 && !isLapsedLot(o)) {
    status = 'knapp';
    warnings.push('Höchstgebot unter 5/10 des Verkehrswerts: im ersten Termin kein Zuschlag.');
  }
  return result(
    status,
    `Höchstens ${euro(max)} bieten (${value.basis}, ${num(value.eur_m2)} €/m²).`,
  );
}

// Some registers take half a minute for one answer.
const REGISTER = { max_bytes: 12_000_000, timeout_ms: 45_000 };

// Requests per host and run are limited.
export function limited(fetcher, { max = AUCTION_PARCELS.requests_per_host, pauseMs = 0 } = {}) {
  const counts = {};
  const last = {};
  const run = async (url, options) => {
    const { hostname } = new URL(url);
    if ((counts[hostname] ?? 0) >= max)
      throw Object.assign(new Error(`Grenze von ${max} Abrufen für ${hostname} erreicht.`), {
        code: 'LIMIT',
      });
    counts[hostname] = (counts[hostname] ?? 0) + 1;
    const wait = (last[hostname] ?? 0) + pauseMs - Date.now();
    last[hostname] = Date.now() + Math.max(0, wait);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    return fetcher(url, options);
  };
  return Object.assign(run, { counts });
}

const townOf = (location) =>
  String(location ?? '')
    .replace(/^.*?\b\d{5}\b\s*/, '')
    .split(/\s*(?:,|\/|\(| OT\b| - )/)[0]
    .trim()
    .toLowerCase();
// A starting point for a lot without coordinates: from its town, where the town list and the
// postcodes of the other offers agree on one place in the state.
export function placeSpot(o, offers = []) {
  const town = townOf(o.location);
  if (!town || !o.state || o.place_conflict) return null;
  const points = [
    ...[...TOWNS, ...TOWN_OFFERS.map((x) => [x.town, x.postcode])]
      .filter(([name]) => name.toLowerCase() === town)
      .map(([, code]) => postalLocation(code))
      .filter((p) => p?.state === o.state),
    ...offers.filter(
      (x) => x.postcode && x.latitude != null && x.state === o.state && townOf(x.location) === town,
    ),
  ];
  const [first] = points;
  return first && points.every((p) => distanceKm(first, p) <= AUCTION_PARCELS.near_km / 2)
    ? { latitude: first.latitude, longitude: first.longitude }
    : null;
}

// Hesse: the district and Flur the text names are looked up first, then the parcel inside them.
async function hessianParcel(asked, spot, fetcher, store) {
  const district = await districtByName(asked.district, spot, fetcher, store);
  if (!district) return { why: `Gemarkung ${asked.district} im Kataster nicht gefunden.` };
  const flur = asked.section ? await flurOf(district, asked.section, fetcher, store) : null;
  if (asked.section && !flur)
    return { why: `Flur ${asked.section} der Gemarkung ${district.name} nicht gefunden.` };
  const at = (flur ?? district).point;
  const { text } = await fetcher(lookupURL('he', asked, at, flur ? 3000 : 5000), REGISTER);
  if (!/FeatureCollection/.test(text ?? '')) throw new Error('Kataster nicht lesbar');
  const list = readParcels(text)
    .filter((p) => p.flur_ref?.startsWith(flur?.ref ?? district.code))
    .map((p) => ({ ...p, district: district.name }));
  return pickParcel(list, { ...asked, district: district.name }, { spot: at });
}

// Thuringia's register allows no filter and stops at 3000 parcels, fewer than one village has
// around it. Squares of a fixed grid are read from the address outwards until the parcel shows up;
// the grid is the same for every lot, so lots of one place share the answers.
const TILE_M = 1200;
export function tilesAround([x, y], rings = 2) {
  const [i, j] = [Math.floor(x / TILE_M), Math.floor(y / TILE_M)];
  const middle = (n) => (n + 0.5) * TILE_M;
  const tiles = [];
  for (let a = -rings; a <= rings; a++)
    for (let b = -rings; b <= rings; b++) tiles.push([middle(i + a), middle(j + b)]);
  const away = ([p, q]) => Math.hypot(p - x, q - y);
  return tiles.sort((p, q) => away(p) - away(q));
}
// A square is asked for once per run; every further parcel of the place finds it here.
const squares = new WeakMap();
async function squareParcels(tile, fetcher) {
  if (!squares.has(fetcher)) squares.set(fetcher, new Map());
  const known = squares.get(fetcher);
  // A little wider than the grid, so that a parcel on the line is whole.
  const url = parcelsURL('th', tile, TILE_M / 2 + 10);
  if (!known.has(url)) {
    const { text } = await fetcher(url, REGISTER);
    if (!/FeatureCollection/.test(text ?? '')) throw new Error('Kataster nicht lesbar');
    known.set(url, readParcels(text));
  }
  return known.get(url);
}
export async function thuringianParcel(asked, spot, fetcher, code) {
  // Number, Flur and size together mean one parcel, so the first hit ends the search. With less,
  // a second parcel of that number may lie further out: the near squares are all read first.
  const certain = asked.section && asked.area_m2 && !asked.soft;
  // A lot of one parcel names that parcel's size: number and size together also mean one.
  const fits = (p) => p && asked.area_m2 && near(p.area_m2, asked.area_m2);
  const found = new Map();
  let last = null;
  for (const tile of tilesAround(spot, asked.area_m2 ? 2 : 1)) {
    for (const p of await squareParcels(tile, fetcher))
      if (p.number === asked.number && (!code || p.district === code))
        found.set(`${p.district}|${p.section}|${p.number}`, p);
    last = pickParcel([...found.values()], asked, { spot });
    if (last.parcel && (certain || fits(last.parcel))) return last;
  }
  return last;
}

// The pieces of a lot whose parcels lie apart, the largest first. The middle of all of them may be
// on other people's land, so each piece is asked about at its own place.
export function piecesOf(parcels, apart_m = 250) {
  const pieces = [];
  for (const p of [...parcels].sort((a, b) => b.area_m2 - a.area_m2)) {
    const [x, y] = centre([p]);
    const near = pieces.find((q) => Math.hypot(q.at[0] - x, q.at[1] - y) <= apart_m);
    if (near) near.parcels.push(p);
    else pieces.push({ at: [x, y], parcels: [p] });
  }
  return pieces.map((q) => {
    const at = centre(q.parcels);
    const reach = Math.max(
      ...q.parcels.flatMap((p) =>
        p.rings.flat().map(([x, y]) => Math.max(Math.abs(x - at[0]), Math.abs(y - at[1]))),
      ),
    );
    // Wide enough that the road at the far end of a long strip is seen too.
    return { at, parcels: q.parcels, half: Math.min(600, Math.max(250, Math.ceil(reach) + 30)) };
  });
}

async function facts(o, stated, fetcher, from = null, districts = null) {
  const state = o.state;
  const at = from ?? o;
  const spot = toUTM({ lat: at.latitude, lon: at.longitude }, zoneOf(state));
  const parcels = [];
  let by_size_m = null;
  if (!stated.length) {
    const { text } = await fetcher(
      parcelsURL(state, spot, AUCTION_PARCELS.by_size_m + 100),
      REGISTER,
    );
    if (!/FeatureCollection/.test(text ?? '')) throw new Error('Kataster nicht lesbar');
    let found = parcelBySize(readParcels(text), o, spot);
    if (!found.parcel && AUCTION_PARCELS.wide_states.includes(state) && !partOfArea(o)) {
      const wide = await fetcher(
        parcelsBySizeURL(state, spot, o.area_m2, AUCTION_PARCELS.wide_m),
        REGISTER,
      );
      found = parcelBySizeWide(readParcels(wide.text ?? ''), o, spot) ?? found;
    }
    // The village search reads building zones only, so it says nothing about fields and woods.
    const village = !found.parcel && !OPEN_LAND[o.kind] && !partOfArea(o) && villageOf(o);
    const there = village && (await villageParcels(village, fetcher));
    const hits = there ? villageMatch(there, o) : [];
    if (hits.length === 1) {
      const [x, y] = centre(hits[0]);
      found = { parcel: hits[0][0], more: hits[0].slice(1) };
      found.by_size_m = Math.round(Math.hypot(x - spot[0], y - spot[1]));
    }
    if (!found.parcel) return { why: found.why };
    parcels.push(found.parcel, ...(found.more ?? []));
    ({ by_size_m } = found);
  }
  // Parcels with a size first: they tell the district code where the service names none.
  const codes = new Map();
  const ordered = [...stated].sort((a, b) => Boolean(b.area_m2) - Boolean(a.area_m2));
  for (const one of ordered) {
    // A lot of one parcel has that parcel's size.
    const s =
      stated.length === 1 && !one.area_m2 ? { ...one, area_m2: o.area_m2, soft: true } : one;
    const lookUp = async (asked) => {
      if (state === 'he') return hessianParcel(asked, spot, fetcher, districts);
      if (state === 'th') {
        // The named village is found by its zones, wherever the point of the source lies; that
        // takes a few requests where the squares around the point take up to 25.
        const there =
          !OPEN_LAND[o.kind] && (await villageParcels({ village: s.district }, fetcher, spot));
        const inVillage = there && pickParcel(there.parcels, asked, { spot });
        if (inVillage?.parcel) return inVillage;
        return thuringianParcel(asked, spot, fetcher, codes.get(s.district));
      }
      const { text } = await fetcher(lookupURL(state, asked, spot), REGISTER);
      if (!/FeatureCollection/.test(text ?? '')) throw new Error('Kataster nicht lesbar');
      const code = codes.get(s.district);
      const list = readParcels(text).filter((p) => !code || p.district === code);
      return pickParcel(list, asked, { spot });
    };
    let { parcel, why } = await lookUp(s);
    // "Schönwalde-Siedlung" is a part of the Gemarkung Schönwalde; the area still has to fit.
    const [base, rest] = s.district.split('-');
    if (!parcel && rest && !['th', 'he'].includes(state))
      ({ parcel = null, why = why } = await lookUp({ ...s, district: base }));
    if (!parcel) return { why };
    // From a mere town the number alone proves nothing: size or district has to agree.
    if (
      from &&
      !(s.area_m2 && near(parcel.area_m2, s.area_m2)) &&
      districtName(parcel.district) !== districtName(s.district)
    )
      return {
        why: `Flurstück ${s.number} nur über den Ort gesucht: weder Fläche noch Gemarkung bestätigt.`,
      };
    if (state !== 'he') codes.set(s.district, parcel.district);
    parcels.push(parcel);
  }
  const pieces = piecesOf(parcels);
  const asked = pieces.slice(0, AUCTION_PARCELS.pieces_per_lot);
  const mid = pieces[0].at;
  const point = fromUTM(mid, zoneOf(state));
  const problems = [];
  const ask = async (name, job) => {
    try {
      return await job();
    } catch (e) {
      if (e.code === 'LIMIT') throw e;
      problems.push(`${name} nicht lesbar.`);
      return null;
    }
  };
  const key = (p) =>
    p.flur_ref ? `${p.flur_ref}|${p.number}` : `${p.district}|${p.section}|${p.number}`;
  const own = new Set(parcels.map(key));
  const roads = [];
  for (const piece of asked) {
    const around = await ask('Umgebung', async () =>
      readParcels((await fetcher(parcelsURL(state, piece.at, piece.half), REGISTER)).text),
    );
    const all = around && [...piece.parcels, ...around.filter((p) => !own.has(key(p)))];
    roads.push(all ? describeLot(piece.parcels, all).road_access : null);
  }
  // One piece without a way is enough for caution; one that could not be read leaves it open.
  const road_access = roads.includes(false) ? false : roads.includes(null) ? null : true;
  const cut = roads.filter((r) => r === false).length;
  if (pieces.length > 1)
    problems.push(
      `Los liegt an ${pieces.length} Stellen${asked.length < pieces.length ? `, ${asked.length} davon geprüft` : ''}${cut ? `, ${cut} ohne Weg` : ''}.`,
    );
  const zone = ['bau', 'garten'].includes(landUse(o, parcels))
    ? await ask('Richtwert', () => zoneValue(state, mid, fetcher))
    : null;
  const unread = zone?.open || zone?.flooded;
  const judged = valuation(o, parcels, unread ? null : zone);
  const { use } = judged;
  // A value still to come or ruled out is not replaced by the value of open land.
  const map = unread ? null : judged.map;
  const note = zone?.open ?? (zone?.flooded ? FLOOD_NOTE : judged.note);
  let value = null;
  if (map === 'bau')
    value = {
      ...zone,
      basis: `Baulandrichtwert${zone.source ? ` (${zone.source}, nicht amtlich)` : ''}`,
    };
  else if (map)
    value = await ask('Richtwert', async () => {
      const main = await openValue(o, map, mid, fetcher);
      const wood = share(parcels, WOOD);
      if (!main || !['acker', 'wald'].includes(map) || wood <= 0.1 || wood >= 0.9) return main;
      // Meadow is the careful value for the open part of a wooded lot.
      const other =
        map === 'wald'
          ? await openValue({ ...o, kind: 'gruen' }, 'acker', mid, fetcher)
          : await openValue(o, 'wald', mid, fetcher);
      return mixedValue(main, { use: map, wood, other });
    });
  // A service that failed is no missing value: the next run asks again.
  if (!value && problems.includes('Richtwert nicht lesbar.'))
    throw new Error('Richtwert nicht lesbar.');
  const slope_pct = await ask('Hang', () => parcelSlope(state, pieces[0].parcels[0], fetcher));
  const flood = await ask('Hochwasserkarte', async () => {
    let all = null;
    for (const piece of asked) {
      const hits = await floodAt(state, piece.at, fetcher);
      if (!hits) continue;
      const unread = all?.unread ?? hits.unread;
      all = [...new Set([...(all ?? []), ...hits])];
      if (unread) all.unread = unread;
    }
    return all;
  });
  const zoned = use === 'bau' ? await ask('FNP', () => zonedFor(state, mid, fetcher)) : null;
  const monument =
    state === 'br' && use === 'bau'
      ? await ask('Denkmalkarte', () => monumentAt(point, fetcher))
      : null;
  return {
    point,
    parcels,
    use,
    value,
    // Kept for a lot in a building zone whose right to build nobody has shown.
    ...(map !== 'bau' && !unread && zone?.eur_m2 && { zone: { eur_m2: zone.eur_m2 } }),
    road_access,
    slope_pct,
    flood,
    zoned,
    monument,
    note: [note, ...problems].filter(Boolean).join(' ') || null,
    point_open: Boolean(zone?.open),
    ...(by_size_m != null && { by_size_m }),
  };
}

const fresh = (o, today) =>
  o.parcel_check &&
  (Date.parse(today) - Date.parse(o.parcel_check.checked_at)) / 86_400_000 <=
    // A parcel that was not found may be found tomorrow: the register or the text has changed.
    // So may a map that could not be read.
    (o.parcel_check.parcels?.length && !o.parcel_check.reasons?.some((r) => /nicht lesbar/.test(r))
      ? AUCTION_PARCELS.reuse_days
      : 0);

export function applyParcelCheck(o, check) {
  o.parcel_check = check;
  Object.assign(o, {
    status: check.status,
    max_price_eur:
      check.status === 'nur bis Höchstgebot' || check.status === 'knapp' ? check.max_bid_eur : null,
    reasons: check.reasons,
    checked_at: check.checked_at,
    commission_applied: true,
  });
  delete o.parcel_doubt;
  if (check.value_eur_m2) {
    o.value_eur_m2 = check.value_eur_m2;
    delete o.value_source;
  }
  if (check.slope_pct != null) o.slope_pct = check.slope_pct;
  if (check.spot) o.spot = check.spot;
  return o;
}

export async function auctionParcelChecks(
  offers,
  {
    budget_eur = 25000,
    fetcher = fetchPublic,
    pauseMs = AUCTION_PARCELS.pause_ms,
    errors = [],
    today = new Date().toISOString().slice(0, 10),
    log = () => {},
    limit = AUCTION_PARCELS.lots,
    places = offers,
    districts = zoningStore(),
  } = {},
) {
  const from = new Map();
  for (const o of offers)
    if (o.latitude == null) {
      const spot = placeSpot(o, places);
      if (spot) from.set(o, spot);
    }
  const read = limited(fetcher, { pauseMs });
  const rate = (o) => (o.area_m2 ? o.price_eur / o.area_m2 : Infinity);
  // Valued above the budget: only a date to come can still be won, and these come last.
  const above = (o) => o.price_eur > budget_eur && !isLapsedLot(o);
  const open = offers
    .filter(
      (o) =>
        // Without value limits a bid within the budget may win whatever the valuation.
        isCandidate(o, isLapsedLot(o) ? Infinity : budget_eur) &&
        !(above(o) && !(o.deadline >= today)) &&
        !fresh(o, today) &&
        (o.latitude != null || from.has(o)),
    )
    .sort(
      (a, b) =>
        // Requests are few: lots in the budget, and of those the ones with a price, come first.
        above(a) - above(b) ||
        openPrice(a) - openPrice(b) ||
        sizedOnly(a) - sizedOnly(b) ||
        isLapsedLot(b) - isLapsedLot(a) ||
        (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') ||
        rate(a) - rate(b),
    );
  log(`Flurstücksprüfung für ${Math.min(open.length, limit)} Auktions- und Gerichtslose`);
  if (open.length > limit)
    errors.push({
      source: 'Flurstücksprüfung',
      limit: true,
      error: `Grenze von ${limit} Losen je Lauf erreicht: ${open.length - limit} nicht geprüft.`,
    });
  const full = new Set();
  for (const o of open.slice(0, limit)) {
    const stated = lotStated(o);
    try {
      const found =
        stated.length > AUCTION_PARCELS.parcels_per_lot
          ? { why: `${stated.length} Flurstücke: Los zu groß für die Prüfung.` }
          : await facts(o, stated, read, from.get(o), districts);
      const check = found.why
        ? { status: 'nicht prüfbar', reasons: [found.why], parcels: [], max_bid_eur: null }
        : judgeLot(o, found, { budget_eur });
      const { value, zone, flood, zoned, monument, note, parcels, point_open, by_size_m } = found;
      applyParcelCheck(o, {
        ...check,
        checked_at: today,
        spot: found.point,
        ...(!found.why && {
          facts: {
            parcels,
            value,
            flood: flood && { hits: [...flood], unread: flood.unread ?? null },
            zoned,
            monument,
            note,
            ...(zone && { zone }),
            ...(point_open && { point_open }),
            ...(by_size_m != null && { by_size_m }),
          },
        }),
      });
    } catch (e) {
      if (e.code === 'LIMIT') {
        if (!full.has(e.message))
          errors.push({ source: 'Flurstücksprüfung', limit: true, error: e.message });
        full.add(e.message);
      } else
        errors.push({
          source: 'Flurstücksprüfung',
          url: o.url,
          error: String(e.message || e).slice(0, 200),
        });
    }
  }
  return read.counts;
}

// Warnings judgeLot writes itself; whatever else stands there is a note from the reading.
const OWN_WARNING =
  /^(?:Gutachten|Flurstück nur über|Früherer Termin|Fläche unsicher|Laut Kataster|Zufahrt ungeprüft|Schmale Streifen|Hang |Hochwasser|Bodendenkmal|Öffentliche Verkäufer|Höchstgebot unter)/;
// Older checks kept no facts: what the warnings and fields still say.
function factsOf(check) {
  if (check.facts) {
    const { flood } = check.facts;
    return {
      ...check.facts,
      flood: flood && Object.assign([...flood.hits], flood.unread && { unread: flood.unread }),
    };
  }
  const said = check.warnings ?? [];
  const flood = said.find((w) => w.startsWith('Hochwasser: '));
  return {
    parcels: check.parcels.map((p) => ({ ...p, rings: [], uses: [] })),
    value: check.value_eur_m2 ? { eur_m2: check.value_eur_m2, basis: check.value_basis } : null,
    flood: said.includes('Hochwasser ungeprüft.')
      ? null
      : flood
        ? flood.slice(12, -1).split(', ')
        : [],
    zoned: check.reasons.some((r) => r.startsWith('Im Flächennutzungsplan')) ? false : null,
    monument: said.includes('Bodendenkmal eingetragen.'),
    note: said.filter((w) => !OWN_WARNING.test(w)).join(' ') || null,
  };
}

// A stored check is judged again by today's rules, without any request.
export function rejudge(o, { budget_eur }) {
  const old = o.parcel_check;
  if (!old?.parcels?.length) return o;
  const stored = factsOf(old);
  const use = old.use;
  if (use === 'wald') stored.value ??= roughWood(o.state);
  let next = judgeLot(
    o,
    { ...stored, use, road_access: old.road_access, slope_pct: old.slope_pct },
    {
      budget_eur,
    },
  );
  // A building value needs the advert's word; open land cannot be valued without a request.
  if (use === 'bau' && !saysBuildable(o) && /^Baulandrichtwert/.test(old.value_basis ?? ''))
    next = {
      ...next,
      status: 'nicht prüfbar',
      max_bid_eur: null,
      reasons: ['Baulandwert nicht mehr ansetzbar: neu prüfen.', ...next.reasons],
    };
  // Without the borders nothing can become better than before.
  else if (!old.facts && use === 'bau' && old.status === 'knapp' && /^nur bis/.test(next.status))
    next.status = 'knapp';
  return applyParcelCheck(o, {
    ...next,
    checked_at: old.checked_at,
    spot: old.spot,
    ...(old.facts && { facts: old.facts }),
  });
}

// A lot whose building value waited for its point gets it now.
export function fillPointValue(o, facts, { budget_eur }) {
  const stored = o.parcel_check.facts;
  const zone = facts.flood === 'rot' ? null : homeValue(facts);
  const judged = zone && valuation(o, stored.parcels, zone);
  if (judged?.map === 'bau')
    stored.value = {
      ...zone,
      source: 'grundradar.de',
      basis: 'Baulandrichtwert (grundradar.de, nicht amtlich)',
    };
  stored.note =
    [facts.flood === 'rot' ? FLOOD_NOTE : judged?.note, stored.note?.replace(DEFERRED, '')]
      .filter((s) => s?.trim() && s !== EXHAUSTED)
      .join(' ') || null;
  delete stored.point_open;
  return rejudge(o, { budget_eur });
}

// Confirmed parcels, the widest gap between highest bid and start or standing bid first.
export function checkedLots(offers) {
  const gap = (o) =>
    o.parcel_check.max_bid_eur && o.status !== 'abgelehnt'
      ? o.parcel_check.max_bid_eur - nextBid(o)
      : -Infinity;
  return offers
    .filter((o) => o.parcel_check?.parcels.length && !shareOnly(o))
    .sort(
      (a, b) =>
        (gap(b) === gap(a) ? 0 : gap(b) - gap(a)) ||
        (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'),
    );
}

const safe = (s) =>
  String(s ?? '')
    .replace(/[|[\]\r\n]+/g, ' ')
    .trim();
const USE = { bau: 'Bauland', acker: 'Acker/Grünland', wald: 'Wald', garten: 'Garten' };
const ASKED = { start: 'Start', mindest: 'Mindestgebot', verkehrswert: 'Verkehrswert' };

// Lots valued above the budget whose parcel was checked belong to the same list.
export function withCheckedAbove({ offers, court_above = [], court_lapsed = [] }) {
  const known = new Set([...offers, ...court_lapsed].map((o) => o.url));
  return [
    ...offers,
    ...court_above.filter((o) => o.parcel_check && !known.has(o.url) && !turnedDown(o)),
  ];
}

// Lots the state's land value map counts as building land while text or register speak against it.
// Whoever gets the right to build confirmed owns a plot for the price of a garden; most do not.
export function openZoneLots(offers, today) {
  return offers
    .map((o) => {
      const c = o.parcel_check;
      const zone = c?.facts?.zone?.eur_m2;
      const least =
        o.price_kind === 'verkehrswert' && !isLapsedLot(o) ? o.price_eur / 2 : nextBid(o);
      return { o, c, zone, least, rate: zone && c.area_m2 ? least / c.area_m2 / zone : null };
    })
    .filter(
      ({ o, c, zone, least }) =>
        zone &&
        c.if_buildable_eur >= least &&
        c.road_access !== false &&
        !c.unsure &&
        !(o.deadline && o.deadline.slice(0, 10) < today) &&
        !turnedDown(o) &&
        !(o.court?.ko ?? []).length,
    )
    .sort((a, b) => a.rate - b.rate);
}

export function openZoneSection(offers, { shown = 15, today = germanDay() } = {}) {
  const lots = openZoneLots(offers, today);
  if (!lots.length) return [];
  return [
    '## Baulandzone, Baurecht ungeklärt',
    `${lots.length} Lose${lots.length > shown ? `, gezeigt ${shown}` : ''}. Die amtliche Richtwertkarte zählt das Flurstück zum Bauland, Text oder Kataster belegen aber kein Baurecht. Die Karte gibt keines: Vor jedem Gebot Bauamt und Gemeinde fragen (§ 34, Satzung, Bebauungsplan, Baulasten). „Mit Baurecht bis“ gilt nur, wenn es bestätigt ist; ohne Baurecht zählt der Preis als Garten oder Wiese.`,
    [
      '| Ort | Fläche | Verlangt | Kleinstes Gebot | Zonenwert | Mit Baurecht bis | Frist | Hinweis |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
      ...lots
        .slice(0, shown)
        .map(
          ({ o, c, zone, least }) =>
            `| [${safe(o.location ?? o.title)}](${o.url}) | ${num(c.area_m2)} m² | ${o.price_eur > 0 ? euro(o.price_eur) : '–'} ${ASKED[o.price_kind] ?? ''} | ${least > 0 ? euro(least) : '–'} | ${num(zone)} €/m² | ${euro(c.if_buildable_eur)} | ${o.deadline ?? '–'} | ${safe(documentCautions(o).join(' ')) || '–'} |`,
        ),
    ].join('\n'),
  ];
}

// With a limit (the short report) turned-down lots are only counted.
export function checkedSection(offers, shown = Infinity) {
  const all = checkedLots(offers);
  if (!all.length) return [];
  const lots = shown === Infinity ? all : all.filter((o) => o.status !== 'abgelehnt');
  const out = all.length - lots.length;
  const more = [
    out && `${out} davon abgelehnt und hier nicht gezeigt, siehe bericht.md.`,
    lots.length > shown && `Gezeigt ${shown}, alle in bericht.md.`,
  ].filter(Boolean);
  const rows = lots.slice(0, shown).map((o) => {
    const c = o.parcel_check;
    const asked = openPrice(o)
      ? 'gegen Gebot, kein Preis genannt'
      : `${euro(o.price_eur)} ${ASKED[o.price_kind] ?? ''}${o.bid_eur ? `, Gebot ${euro(o.bid_eur)}` : ''}`;
    // Hesse: the district of the register, where the parcel service alone gives a code.
    const district = o.state === 'he' ? c.parcels[0].district : null;
    const named =
      district && !/^Gemarkung \d/.test(district) ? ` (Gemarkung ${safe(district)})` : '';
    return `| ${o.status} | [${safe(o.location ?? o.title)}](${o.url})${named} | ${num(c.area_m2)} m² | ${USE[c.use]} | ${c.value_eur_m2 ? `${num(c.value_eur_m2)} €/m²` : '–'} | ${c.max_bid_eur && o.status !== 'abgelehnt' ? euro(c.max_bid_eur) : '–'} | ${asked} | ${o.deadline ?? '–'} | ${safe(
      [...(o.point_notes ?? []), coarseNote(o.slope_coarse_pct), ...c.reasons]
        .filter(Boolean)
        .join(' '),
    ).slice(0, 260)}${o.same_place ? ` ${safe(o.same_place)}` : ''} |`;
  });
  return [
    '## Auktionen und Gericht mit geprüftem Flurstück',
    `${all.length} Lose, Flurstück im Kataster gefunden. Höchstgebot nach der strengen Regel, Gegenprüfung nötig; Start-, Gebots- und Verkehrswert sind keine Kaufpreise.${more.map((s) => ` ${s}`).join('')}`,
    rows.length > 0 &&
      [
        '| Urteil | Ort | Fläche | Art | Richtwert | Höchstgebot | Verlangt | Frist | Warnungen |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
        ...rows,
      ].join('\n'),
  ].filter(Boolean);
}
