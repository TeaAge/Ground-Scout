// Reads many plot sources in one run, merges the offers and checks what the data allows.
// A start price or a court value is never treated as a price one can buy at.
import SALES from './auction-sales.json' with { type: 'json' };
import {
  AFTER_SALE,
  afterSaleOpen,
  collect,
  measuredFor,
  repeatNote,
  runningLot,
} from './diia-sales.mjs';
import { centre, fromUTM, zoneOf } from './cadastre.mjs';
import { COARSE, coarseNote, coarseSlopes, steep } from './coarse-slope.mjs';
import { feeOf, lessFee } from './commission.mjs';
import { courtDaysSection } from './court-days.mjs';
import { exactPoint } from './zone-gardens.mjs';
import { neighbourPostcode, postalLocation } from './geography.mjs';
import {
  addCourtDetails,
  applyCourt,
  courtHints,
  isParkingLot,
  judgeCourtPackages,
  judgeCourtParking,
  PACKAGE,
  shareOnly,
  UNREAD_COURT,
  unreadCourt,
} from './court-details.mjs';
import {
  addCourtDocuments,
  applyDocument,
  documentBlocks,
  documentCautions,
  documentDenies,
  documentWarnings,
} from './court-documents.mjs';
import {
  bidWithin,
  COURT_FEES_MIN_EUR,
  evaluateLand,
  leaseDeal,
  thinLease,
  leaseLines,
} from './auction-land.mjs';
import { halfFits, lapsedSection, neededAt } from './lapsed-lots.mjs';
import { applyReviews, reviewLine, turnedDown } from './lot-reviews.mjs';
import { buildingPlaceValue, PLACE_SOURCE } from './land-values.mjs';
import { notForBuilding, plotFaults } from './court-plots.mjs';
import {
  isLapsedLot,
  SOURCES,
  reader,
  withoutStores,
  zvnowDetail,
  otherIsLand,
} from './market-sources.mjs';
import { withoutDenied } from './town-pages.mjs';
import { account, accountTable } from './market-account.mjs';
import { fetchPublic } from './network.mjs';
import {
  comparisonOf,
  firstLook,
  firstLookList,
  forestChecks,
  gardenChecks,
  judgeGarage,
  localValues,
  districtsOf,
  worthALook,
} from './market-compare.mjs';
import {
  AUCTION_PARCELS,
  auctionParcelChecks,
  withCheckedAbove,
  checkedLots,
  checkedSection,
  openZoneSection,
  fillPointValue,
  saysBuildable,
  UNPROVEN,
  statedParcels,
} from './auction-parcels.mjs';
import {
  neighbourHints,
  noteCopy,
  proceedingOf,
  sameValue,
  settleCopies,
  takeNotice,
  takePlace,
} from './court-copies.mjs';
import {
  checkPlots,
  exactSize,
  namedParcels,
  saleFaults,
  textFaults,
  hedgeLimit,
  IF_PARCEL,
  PLOT_FINDER,
  SLOPE_STATES,
} from './plot-finder.mjs';
import {
  DEFERRED,
  EXHAUSTED,
  FLOOD_NOTE,
  germanDay,
  homeValue,
  keptPoint,
  pointAt,
  pointsDeferred,
  sizeFits,
} from './point-facts.mjs';
import { errorLines } from './run-report.mjs';
import { indexCopies, proceedingSingles } from './court-index.mjs';
import { quantile } from './live-offers.mjs';

import { investSection, nearMisses, nearMissLines } from './near-miss.mjs';

export const MARKET = {
  hammer_far: 2,
  // Plots with a parcel search; each asks several state services.
  check_limit: 60,
  // Upper bound for every official service (they are run by the states) and run.
  checks_per_state: 20,
  values_per_state: 40,
  garden_checks: 20,
  district_lookups: 200,
  // Below the yardstick by this much, or the advert is not worth a first look.
  clear_gap_pct: 20,
  forest_checks: 5,
  reuse_days: 30,
  zvnow_details: 80,
  // Of these, kept back for lots that another source lists without naming their parcel.
  zvnow_copies: 30,
  // "Lohnt eine Rückfrage": price at most this share of value times size.
  ask_share: 0.6,
  ask_shown: 15,
  per_kind: 10,
  dates: 25,
  // Court values above the budget that a bid within it can still win.
  court_above_eur: [25_000, 50_000],
  court_shown: 60,
  // Parcel search and official values exist in these states (see plot-finder).
  value_states: ['he', 'sn', 'br', 'th', 'mv', 'ni', 'rp', 'nw'],
};

const PLOT_WORD = /grundst|bauplatz|bauland|baugrund|acker|wiese|wald|garten|fläche|land\b/i;
const BUILT =
  /\bmit\s+(?:[\p{L}-]+\s+){0,3}(?:(?:wohn|einfamilien|zweifamilien|mehrfamilien|reihen)?haus)(?![\p{L}])|(?<!un)(?<!nicht )\bbebaut(?!\s+werden)|abrisshaus|gehöft|resthof|bauernhaus/iu;
const HOUSE =
  /(?:haus|häuser|ruine)(?![\p{L}])|wohnung|\bzimmer|apartment|villa|bungalow|(?<!lager)gebäude|hofstelle|datsche|ferienheim|mobilheim|wohnwagen|bauwagen|container/iu;
// "mit Baugenehmigung für ein Einfamilienhaus": the house is only allowed, not there.
const ONLY_PLANNED =
  /\bmit\s+(?:[\p{L}-]+\s+){0,2}(?:bau(?:genehmigung|vorbescheid|recht|antrag)|planung|genehmigung)\b[^,;]{0,40}?haus/giu;
// "ist mit einer Doppelhaushälfte ... bebaut": the text says so although the title does not.
const BUILT_SAYS =
  /(?:grundstück|fläche|es)\b[^.!?]{0,60}\bist mit (?:einem|einer)\s[^.!?]{0,40}?(?:haus|häuser|haushälfte|gebäude|halle)[^.!?]{0,60}\bbebaut/iu;
// The text sells a built plot or speaks of the house that stands there.
const HOME_WORD = String.raw`(?:(?:wohn|einfamilien|zweifamilien|mehrfamilien)?haus(?:es)?|wohngebäudes?|bungalows?)(?!\p{L})`;
const STANDS = new RegExp(
  String.raw`(?<!\p{L})(?:verkauf|angeboten wird|zum verkauf steht)[^.!?]{0,30}(?<!\p{L})bebaute[ns]? grundstück|(?:abriss|abbruch|sanierung) (?:des|der) (?:bestehenden|vorhandenen) (?:[\p{L}-]+ )?${HOME_WORD}|(?:bestehende|vorhandene)[ns]? ${HOME_WORD}[^.!?]{0,60}(?<!\p{L})(?:abgerissen werden|abreißen|saniert werden|sanieren)`,
  'iu',
);
// Gone already: then it is a building plot again. "kann abgerissen werden" is not gone.
const PULLED_DOWN =
  /(?<!\p{L})(?:wurde|wurden|ist|sind)(?!\p{L})(?:(?!\bnicht\b|\bnoch\b)[^.!?]){0,40}(?<!\p{L})(?:abgerissen|abgebrochen|zurückgebaut)(?!\s+werden)|bereits (?:abgerissen|abgebrochen|zurückgebaut)(?!\s+werden)|(?:abriss|abbruch)[^.!?]{0,40}(?:ist|wurde) (?:bereits )?(?:erfolgt|durchgeführt|abgeschlossen)/iu;
export const houseStands = (text) => STANDS.test(text ?? '') && !PULLED_DOWN.test(text ?? '');
const houseLot = (o) =>
  !(o.category === 'garage' && /garage|stellpl|carport|parker/i.test(o.title)) && isHouse(o);
export function isHouse({ title: full, text: whole }) {
  // The dot in "1.250 m²" ends no sentence.
  const text = String(whole ?? '').replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1');
  if (houseStands(text)) return true;
  if (BUILT_SAYS.test(withoutStores(text)) || /mietwohngrundst/i.test(full ?? '')) return true;
  const title = withoutStores(String(full ?? '').replace(ONLY_PLANNED, ' '));
  if (BUILT.test(title)) return true;
  if (/wohnung(?![\p{L}])/iu.test(title) && !/grundst|bauplatz|bauland/i.test(title)) return true;
  return !PLOT_WORD.test(title) && HOUSE.test(title);
}

export const WANTED = /^\s*suche\b|gesucht|\bgesuch\b|zu mieten|zur miete|mietgesuch/i;

// These words in a title say a house may be built, whatever else the title praises.
// "ohne Baugenehmigung" says the opposite.
const PLOT_SAID =
  /bauplatz|baugrundst|(?<!miet)wohngrundst|baulandgrundst|bauplanung|(?<!(?:ohne|keine[r]?|fehlende[rn]?)\s+(?:(?:eine[r]?|jede)\s+)?)baugenehmigung|zur wohnbebauung/i;
const KINDS = [
  // "Gartenhaus und Garage" is land with a garage on it, not a parking offer.
  ['garage', /(?<!(?:und|mit|&)\s+(?:einer\s+)?)(?:garage|carport)|stellpl|parkplatz/i],
  ['gewerbe', /gewerbe|industrie/i],
  [
    'wald',
    // "Steinwald" or "Odenwald" name a region; only these compounds name a forest.
    /(?<!\p{L})(?:misch|laub|nadel|kiefern|fichten|tannen|birken|eichen|buchen|erlen|au|privat|stadt|bauern|hoch|klein)?wald(?!rand|nähe|blick|siedlung|weg)(?=flächen?|grundstücke?|stücke?|parzellen?|ungen|ung|(?!\p{L}))|forst(?!\s*\(?\s*lausitz)|gehölz/iu,
  ],
  ['garten', /garten(?!-?wohnung)|freizeitgrundst|erholung|wochenend|datschen/i],
  ['gruen', /wiese|grünland|weide|streuobst|weinberg|grünfläche/i],
  ['acker', /acker|landwirtschaft|land- und forst|agrar/i],
  [
    'bauplatz',
    /bauplatz|baugrundst|(?<!miet)wohngrundst|bauland|baulücke|baureif|wohnbau|baugebiet|(?<!nicht )bebaubar (?:gemäß|gem\.|nach) §\s?34/i,
  ],
];
// Surroundings, street names and the official phrase for any land outside say nothing about the kind.
export const NO_KIND = [
  /(?:land|forst)-?\s*(?:und|oder|\/|&)\s*(?:forst|land)wirtschaft\p{L}*/giu,
  /(?<!\p{L})(?:(?:wald|feld|wiesen|orts|garten)-?\s*(?:und|&|\/|,)\s*)*(?:wald|feld|wiesen)-?\s?rand\p{L}*/giu,
  /\p{L}*(?:wald|forst|garten|wiesen|acker|weiden)(?:stra(?:ß|ss)e|str\.|weg(?!e?grundst)|gasse|allee|ring|platz|siedlung|viertel|blick|nähe|park|reich)\p{L}*/giu,
  /(?:nah)erholung\p{L}*|erholungsgebiet\p{L}*/giu,
  /(?<!\p{L})(?:am|an|nahe|beim|zum|neben|hinter)\s+(?:(?:dem|der|den|einem?)\s+)?(?:wald|wäldchen|forst|wiesen|feldern)(?![\p{L}-])/giu,
  /umgeben von[^,.;|]{0,40}?(?:wald|wälder|wiesen|feldern)\p{L}*/giu,
  /wald\p{L}*\s+(?:direkt\s+)?(?:vor|von)\s+der\s+(?:haus)?tür/giu,
  // A part of the land does not decide what it is.
  /(?<!\p{L})(?:etwas|teilweise|teils|zum teil)\s+(?:\p{L}*wald\p{L}*|forst\p{L}*)/giu,
];
// What stood there once: "ehemaliges Garagengrundstück" is bare land today.
const FORMER =
  /(?<!\p{L})(?:ehemalig\p{L}*|früher\p{L}*|vormalig\p{L}*)\s+(?:als\s+)?garagen(?:grundst|hof|standort|fläche|anlage)\p{L}*/giu;
// The title decides; the text only if the title says nothing.
export function kindOf({ title: head, text: body, category, location, said_use }) {
  // The court's own words on this very plot.
  if (said_use) return said_use;
  if (category === 'garage') return 'garage';
  // A town called Forst or Waldheim is no forest.
  const town = String(location ?? '')
    .split(/[^\p{L}]+/u)
    .filter((word) => word.length > 3 && /wald|forst|garten|acker|wiese/i.test(word));
  const strip = (said) =>
    [FORMER, ...NO_KIND]
      .reduce((left, pattern) => left.replace(pattern, ' '), String(said ?? ''))
      .replace(new RegExp(`(?<!\\p{L})(?:${town.join('|') || '(?!)'})(?!\\p{L})`, 'giu'), ' ');
  const [title, text] = [strip(head), strip(body)];
  const named = KINDS.find(([, pattern]) => pattern.test(title))?.[0];
  if (['garage', 'gewerbe'].includes(named)) return named;
  if (PLOT_SAID.test(title)) return 'bauplatz';
  if (named) return named;
  if (PLOT_SAID.test(text)) return 'bauplatz';
  // A garage or a trade area mentioned in the text does not make the land one.
  for (const [kind, pattern] of KINDS)
    if (!['garage', 'gewerbe'].includes(kind) && pattern.test(text ?? '')) return kind;
  // The official phrase names no single use: farm or forest land, not "other".
  return LAND_AND_FOREST.test(`${head ?? ''} ${category ?? ''}`) || USED_AS_BOTH.test(body ?? '')
    ? 'landforst'
    : 'sonstiges';
}
const LAND_AND_FOREST = /(?:land|forst)-?\s*(?:und|u\.|oder|\/|&)\s*(?:forst|land)wirtschaft/i;
const USED_AS_BOTH =
  /(?:land|forst)-?\s*(?:und|u\.|\/|&)\s*(?:forst|land)wirtschaftlich(?:e[sn]?)?\s+(?:genutzt|grundstück|fläche)/i;
export const KIND_NAMES = {
  landforst: 'land- und forstwirtschaftlich (Nutzung gemischt oder unklar)',
};
// Offers of earlier runs that the plot check took for "other": they are judged as land again.
export function refitKind(o) {
  if (o.kind !== 'sonstiges' || kindOf(o) !== 'landforst') return o;
  o.kind = 'landforst';
  if (o.status !== 'nicht prüfbar' || o.parcel_check) return o;
  for (const key of ['value_eur_m2', 'value_cautious', 'value_area_m2', 'parcel_doubt', 'spot'])
    delete o[key];
  delete o.checked_at;
  o.reasons = [whyUnchecked(o) ?? o.reasons[0]];
  return o;
}

// Why a planned parcel check brought no result: a closed service or a fault, not the limit.
export function namedFailures(offers, errors) {
  const failed = new Map(
    errors.filter((e) => e.source === 'Richtwertprüfung' && e.url).map((e) => [e.url, e.error]),
  );
  for (const o of offers) {
    const error = !o.checked_at && failed.get(o.url);
    if (!error || !/Prüfumfang je Lauf|nicht erfasst/.test(o.reasons?.[0] ?? '')) continue;
    o.reasons = [
      /verweigert|captcha|HTTP (?:401|403|429)/i.test(error)
        ? `Nicht geprüft: Dienst gesperrt (${error.split(' hat ')[0].slice(0, 80)}).`
        : `Nicht geprüft: technischer Fehler (${error.slice(0, 100)}).`,
    ];
  }
  return offers;
}

// Many adverts carry a rate per square metre in the price field, or only the first of two sums.
const SQM = String.raw`\s*(?:\/|je|pro)\s*(?:m²|m2\b|qm\b|Quadratmeter)`;
// A dot before one or two last digits is a decimal point, before three a thousands mark.
const AMOUNT = String.raw`(?<!\d[.,]?)(\d{1,3}(?:\.\d{3})+|\d+)(?:(?:,|\.(?=\d{1,2}(?!\d)))(\d{1,2}|-))?`;
const RATE = new RegExp(
  String.raw`${AMOUNT}\s*(?:\.\.\.\s*)?(?:€|EUR|Euro)${SQM}|€\s*${AMOUNT}${SQM}`,
  'gi',
);
const TOTAL = new RegExp(
  String.raw`gesamt-?(?:kauf)?preis\w*[^€\d]{0,60}?${AMOUNT}\s*(?:€|EUR)`,
  'i',
);
const PRICE_SAID = new RegExp(
  String.raw`(?:kaufpreis|verkaufspreis|preisvorstellung|festpreis|VB|VHB)[^€\d]{0,20}${AMOUNT}\s*(?:€|EUR)`,
  'gi',
);
// A rate said of something else than the price of this land.
const OTHER_RATE = /richtwert|erschlie|pacht|miete|beitr[aä]g|grundstückswert|abwasser|vermessung/i;
const value = (whole, part) =>
  Number(`${whole.replaceAll('.', '')}.${/\d/.test(part ?? '') ? part : 0}`);
export function priceCheck(o) {
  if (
    !(o.price_eur > 0) ||
    ['erbbau', 'pacht_jahr', 'verkehrswert', 'start'].includes(o.price_kind)
  )
    return o;
  const said = `${o.title} ${o.text}`;
  const rates = new Set();
  const others = new Set();
  let from = false;
  for (const m of said.matchAll(RATE)) {
    const rate = value(m[1] ?? m[3], m[1] ? m[2] : m[4]);
    // Only the words of the same sentence say what the rate belongs to.
    const before = said
      .slice(Math.max(0, m.index - 60), m.index)
      .split(/[.!?;_|]\s/)
      .at(-1);
    const after = said.slice(m.index + m[0].length, m.index + m[0].length + 25);
    if (OTHER_RATE.test(before) || /^\s*(?:pacht|miete|erschlie)/i.test(after)) others.add(rate);
    else if (rate > 0) {
      rates.add(rate);
      from ||= /\bab\s*:?\s*$/i.test(before);
    }
  }
  const t = TOTAL.exec(said);
  const total = t ? value(t[1], t[2]) : 0;
  const size = o.area_m2 ?? 0;
  const far = (sum) => sum > o.price_eur * 1.3;
  const low = rates.size && size ? Math.min(...rates) * size : 0;
  const note = (text) => [o.note, text].filter(Boolean).join(' ');
  const euros = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
  const raised = (sum, why) => ({
    ...o,
    price_eur: Math.round(sum),
    price_kind: o.price_kind === 'unklar' ? 'fest' : o.price_kind,
    note: note(`${why}; im Preisfeld standen ${euros(o.price_eur)}.`),
  });
  const unclear = () => ({
    ...o,
    price_kind: 'unklar',
    note: note('Preis unklar: der Text nennt andere Beträge als das Preisfeld.'),
  });
  // "150 €" in the field and "150.000 €" in the text: the portal read the dot as a decimal point.
  const thousand = o.price_eur < 1000 && Math.round(o.price_eur * 1000);
  if (
    thousand &&
    [...said.matchAll(PRICE_SAID)].some((m) => Math.abs(value(m[1], m[2]) - thousand) < 1)
  )
    return raised(thousand, 'Preis aus dem Text');
  if (far(total))
    return rates.size === 1 && size && Math.abs(low - total) > total * 0.05
      ? unclear()
      : raised(total, `Gesamtpreis laut Text ${euros(total)}`);
  // A field amount the text repeats can be the price of one part.
  const stated =
    o.price_eur >= 1000 && said.includes(Math.floor(o.price_eur).toLocaleString('de-DE'));
  if (far(low))
    return rates.size === 1 && !from && !stated
      ? raised(
          low,
          `Preis aus dem Text: ${[...rates][0].toLocaleString('de-DE')} €/m² mal ${size} m²`,
        )
      : unclear();
  // Without a size, a price field equal to the rate is the rate.
  if (!size && [...rates].some((r) => Math.abs(r - o.price_eur) < 1)) return unclear();
  if (!stated && !rates.size && size && others.size && far(Math.min(...others) * size))
    return unclear();
  return o;
}

// The advert itself rules out a house, so a building-land value must not be applied.
const NO_BUILDING =
  /nicht\s+bebaubar|baulich\s+nicht\s+(?:mehr\s+)?nutzbar|stellplatzbaulast|grünfläche|gartenland|landwirtschaftliche[sn]?\s+(?:grundstück|fläche|nutzfläche)/i;
// What the land looked like or was used as does not undo a right to build that the advert names.
const BEFORE_BUILDING = /gartenland|grünfläche/i;
const LOOKS_ONLY = /früher|bisher|bislang|ehemals|derzeit|zurzeit|aktuell|lageplan/i;
const BUILD_RIGHT =
  /bauvorbescheid(?![^.]{0,60}(?:abgelehnt|negativ|nicht))|§\s?34|(?<!\p{L})(?:darf|kann)(?!\p{L})(?:(?!(?<!\p{L})(?:nicht|kein))[^!?]){0,120}?(?<!\p{L})bebaut/iu;
function saysNoBuilding(said) {
  if (!NO_BUILDING.test(said)) return false;
  if (!BUILD_RIGHT.test(said)) return true;
  const past = said.replace(new RegExp(BEFORE_BUILDING, 'gi'), (word, at) =>
    LOOKS_ONLY.test(said.slice(Math.max(0, at - 90), at)) ? ' ' : word,
  );
  return NO_BUILDING.test(past);
}
const BUILDING_LAND =
  /bauland|bauplatz|baugrundstück|baureif|baugebiet|baulücke|wohnbau|(?<!nicht )bebaubar|baugenehmigung|bauvorbescheid/i;

// Hammer price against the limit, measured on sold unbuilt lots only, so rather too high.
export const AUCTION_RESULTS = {
  source: 'DGA-Ergebnisliste, Dezember 2026',
  all: { median: 1.24, low: 1.0, high: 1.8, cases: 23 },
  small: { limit_eur: 10_000, median: 1.8, low: 1.0, high: 2.67, cases: 12 },
};
// The collection of this machine counts once it knows more than the checked-in summary.
export function salesLots(sales) {
  const own = Object.values(sales?.lots ?? {})
    .filter((l) => l.status && l.status !== 'laufend')
    .map((l) => ({ ...l, kind: saleKind(l) }));
  return own.length > SALES.diia.lots.length ? own : SALES.diia.lots;
}
export const saleKind = (l) => (isHouse(l) ? 'haus' : kindOf(l));

// DIIA lots by their own measured results, the other houses by AUCTION_RESULTS.
function diiaHammer(o, start, lots) {
  const m = measuredFor(o.kind, lots);
  if (!m) return null;
  const at = (factor) => {
    const sum = start * factor;
    const step = sum < 1000 ? 10 : 100;
    return Math.max(Math.round(sum / step) * step, o.bid_eur ?? 0);
  };
  return {
    eur: at(m.median),
    low_eur: at(m.low),
    high_eur: at(m.high),
    cases: m.cases,
    offered: m.offered,
    basis: m.basis,
    ...(start > m.max_start_eur && { beyond_eur: m.max_start_eur }),
    ...(m.eur_m2 && { sold_eur_m2: m.eur_m2 }),
  };
}

export function expectedHammer(o, lots = SALES.diia.lots) {
  const auction = ['diia', 'bima', 'lgsa'].includes(o.source) || /dga-ag\.de/.test(o.url);
  if (!auction || !['start', 'mindest'].includes(o.price_kind) || !(o.price_eur > 0)) return null;
  const { small, all } = AUCTION_RESULTS;
  // The factors were measured against the reserve price, not against a running bid.
  const start = o.start_eur ?? o.price_eur;
  const measured = o.source === 'diia' && diiaHammer(o, start, lots);
  if (measured) return measured;
  const by = start <= small.limit_eur ? small : all;
  // Never below the bid that already stands.
  const at = (factor) => Math.max(Math.round((start * factor) / 100) * 100, o.bid_eur ?? 0);
  return { eur: at(by.median), low_eur: at(by.low), high_eur: at(by.high), cases: by.cases };
}

export const perM2 = (o) =>
  o.price_eur > 0 && o.area_m2 > 0 ? Math.round((o.price_eur / o.area_m2) * 100) / 100 : null;

// Two file numbers of one source are two lots, however alike they look.
// The slugs write one file number with or without zeros and "amtsgericht".
const caseOf = (o) =>
  /zvg-pilot\.de\/objekt\/(.+)$/
    .exec(o.url)?.[1]
    .replace('amtsgericht-', '')
    .replace(/(^|K)0+(?=\d)/g, '$1');
const otherCase = (a, b) =>
  a.source === b.source && caseOf(a) && caseOf(b) && caseOf(a) !== caseOf(b);

const unevenValue = (o) =>
  o.state &&
  o.price_kind === 'verkehrswert' &&
  !o.lot_total_eur &&
  o.price_eur >= 1000 &&
  Math.round(o.price_eur) % 10 !== 0;
const sizesDiffer = (a, b) =>
  a.area_m2 && b.area_m2 && Math.abs(a.area_m2 - b.area_m2) > a.area_m2 * 0.02;

// zvnow often names a wrong town or none, but its address keeps the village of the notice. Same
// day and same value, and the same size or village: one lot, if there is only one such pair.
const longWords = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .match(/[a-z]{5,}/g) ?? [];
function joinCourtTwins(offers) {
  const court = offers.filter(
    (o) => o.price_kind === 'verkehrswert' && o.deadline && o.price_eur >= 300 && !o.lot_total_eur,
  );
  const groups = Map.groupBy(court, (o) => `${o.deadline} ${Math.floor(o.price_eur)}`);
  const gone = new Set();
  for (const group of groups.values()) {
    const pilots = group.filter((o) => o.source === 'zvg-pilot');
    const others = group.filter((o) => o.source === 'zvnow');
    const fits = (a, b) => {
      if (sizesDiffer(a, b)) return false;
      if (a.area_m2 >= 100 && Math.abs(a.area_m2 - (b.area_m2 ?? 0)) <= 1) return true;
      const slug = new Set(longWords(b.url.split('/').at(-1).split('.')[0]));
      return longWords(a.location).some((w) => slug.has(w));
    };
    for (const o of others) {
      const hits = pilots.filter((p) => fits(p, o));
      if (hits.length !== 1 || others.filter((x) => fits(hits[0], x)).length !== 1) continue;
      const [first] = hits;
      (first.also ??= []).push(o.url, ...(o.also ?? []));
      first.also = [...new Set(first.also)];
      noteCopy(first, o);
      if (o.facts) first.facts ??= o.facts;
      first.review ??= o.review;
      if (first.review === undefined) delete first.review;
      if (!first.area_m2 && o.area_m2) {
        first.area_m2 = o.area_m2;
        if (o.area_unsure) first.area_unsure = true;
      }
      gone.add(o);
    }
  }
  return offers.filter((o) => !gone.has(o));
}

// Two single plots of one proceeding are never one lot, however alike they look.
const siblings = (a, b) => {
  const [x, y] = [a.url.split('#'), b.url.split('#')];
  return x[0] === y[0] && x[1] && y[1] && x[1] !== y[1];
};

// Same postcode and size: an exact size is the same land, a round one needs the same price too.
export function mergeOffers(offers) {
  const seen = new Map();
  const kept = [];
  for (const o of offers) {
    const keys = [o.url];
    const place = o.postcode ?? o.location?.toLowerCase();
    // Without a price, equal sizes are often neighbouring plots: only the address counts.
    if (place && o.area_m2 && o.price_kind !== 'anfrage') {
      const size = Math.round(o.area_m2);
      if (o.price_eur) keys.push(`${place} ${size} ${o.price_eur}`);
      if (exactSize(size)) keys.push(`${place} ${size}`);
    }
    // One portal shows a lot from two agencies' feeds, one of them with a rounded size.
    const titled =
      place &&
      o.area_m2 &&
      ['fest', 'start'].includes(o.price_kind) &&
      o.price_eur > 0 &&
      o.title?.length >= 20 &&
      `${place} ${o.price_eur} ${o.title.toLowerCase()}`;
    // Court lists without a size: postcode and court value name the lot. Portals round it or cut
    // the cents off.
    if (place && o.price_eur && o.price_kind === 'verkehrswert')
      for (const value of new Set([Math.round(o.price_eur), Math.floor(o.price_eur)]))
        keys.push(`${place} v${value}`);
    // Portals often give another postcode of the town. A value that is no round sum (24,677 euros)
    // still names one lot of the state, unless the sizes contradict.
    const odd = unevenValue(o) && `${o.state} odd${Math.round(o.price_eur)}`;
    // Court and file number; the single plots of a proceeding are lots of their own.
    const proceeding = COURT_SOURCES.includes(o.source) && !o.lot_total_eur && proceedingOf(o);
    const known = proceeding && seen.get(`az ${proceeding}`);
    if (proceeding) keys.push(`az ${proceeding}`);
    let first = keys
      .map((k) => seen.get(k))
      .find((f) => f && !siblings(f, o) && !otherCase(f, o) && !(f === known && !sameValue(f, o)));
    const twin = !first && odd ? seen.get(odd) : null;
    if (
      twin &&
      !siblings(twin, o) &&
      twin.source !== o.source &&
      !otherCase(twin, o) &&
      !sizesDiffer(twin, o)
    )
      first = twin;
    if (odd) keys.push(odd);
    const same = titled ? seen.get(titled) : null;
    const rounded =
      same && Math.abs(same.area_m2 - o.area_m2) <= 0.01 * Math.max(same.area_m2, o.area_m2);
    if (rounded && !siblings(same, o)) first = same;
    if (titled) keys.push(titled);
    if (!first && known) {
      const hint = (x) => `Gleiches Verfahren (Gericht, Aktenzeichen): ${x.url}`;
      if (!o.note?.includes(hint(known))) o.note = [o.note, hint(known)].filter(Boolean).join(' ');
    }
    // Within one source only the same address or the same price is a repeat.
    const repeat =
      first &&
      !otherCase(first, o) &&
      (first.source !== o.source ||
        first.url === o.url ||
        rounded ||
        (first.price_eur === o.price_eur && first.area_m2 === o.area_m2));
    if (repeat) {
      if (o.url !== first.url && !first.also?.includes(o.url)) (first.also ??= []).push(o.url);
      if (proceeding && first === known) {
        takeNotice(first, o);
        const place = first.postcode ?? first.location?.toLowerCase();
        if (place && first.price_eur) seen.set(`${place} v${Math.round(first.price_eur)}`, first);
      }
      if (o.url !== first.url) noteCopy(first, o);
      if (o.facts) first.facts ??= o.facts;
      if (!first.area_m2 && o.area_m2) {
        first.area_m2 = o.area_m2;
        if (o.area_unsure) first.area_unsure = true;
      }
      continue;
    }
    keys.forEach((k) => seen.set(k, o));
    kept.push(o);
  }
  return joinCourtTwins(kept);
}

const MORE_FAULTS = [
  [/verkehrsfläche|wegegrundstück/i, 'Weg- oder Verkehrsfläche.'],
  [/biotop|naturschutzgebiet|kulturdenkmal|bodendenkmal/i, 'Schutz- oder Denkmalauflage genannt.'],
  [/abriss(?:verfügung)?|rückbau/i, 'Abriss oder Rückbau nötig.'],
  [/bebauung ist nicht möglich|nicht bebaubar/i, 'Laut Text nicht bebaubar.'],
  [/im außenbereich/i, 'Außenbereich.'],
  [/landschaftsschutzgebiet/i, 'Landschaftsschutzgebiet.'],
  [/grunddienstbarkeit/i, 'Grunddienstbarkeit genannt: Inhalt prüfen.'],
  [/miteigentumsanteil/i, 'Miteigentumsanteil genannt: Was gehört allein?'],
  [
    /bau(?:ungs)?verpflichtung|bauzwang|baupflicht|mehrerlös|wiederkaufsrecht/i,
    'Bauverpflichtung, Mehrerlösklausel oder Wiederkaufsrecht: unbebaut weiterverkaufen lohnt nicht.',
  ],
];
// Who buys this gets no land, only the right to claim it.
const CLAIM_ONLY = /aneignungsrecht|herrenlos/i;
const NO_TITLE = 'Nur ein Aneignungsrecht, kein Eigentum.';
// Land without its own way in is of use to its neighbours only.
const NO_ACCESS =
  /(?:\bkein(?:en|e)?|\bohne)\s+(?:(?:eigene|direkte|gesicherte|öffentliche|rechtlich)[nr]?\s+)*(?:zufahrt|zuwegung|straßenanbindung|anbindung an (?:das )?öffentliche|zugang(?!\s+(?:zu[mr]?|ins?)\s+(?:haus|gebäude|keller|garage|see|ufer|wasser|strom|netz|internet)))|gefangene[sn]?\s+(?:grundstück|lage)|(?:wegeerschließung|zuwegung|zufahrt)\s+(?:ist\s+|besteht\s+)?nicht\s+(?:vorhanden|gegeben|gesichert)/i;
// Not so if a driveway may be built, or the land lies on a public road.
const WAY_POSSIBLE = [
  /Herstellung\s+(?:einer\s+|der\s+)?(?:eigenen\s+)?(?:Grundstücks)?(?:zufahrt|zuwegung)\s+(?:ist|wäre)\s+(?:grundsätzlich\s+)?möglich/i,
  /(?:Zufahrt|Zuwegung)[^.]{0,60}\berfolgt\s+(?:direkt\s+)?über\s+(?:die|eine)\s+öffentliche/i,
  /(?:grenzt|liegt)(?:(?!\bnicht\b|\bkein)[^.]){0,80}\ban\s+(?:der|die|einer|eine)\s+öffentlichen?\s+(?:\p{L}+)?straße/iu,
];
export const noAccess = (o) => {
  const said = `${o.title} ${o.text}`;
  if (!NO_ACCESS.test(said)) return false;
  return /gefangene/i.test(said) || !WAY_POSSIBLE.some((p) => p.test(said));
};
export const faultsOf = (o) => {
  const said = `${o.title} ${o.text}`;
  const owed = withoutDenied(said);
  const more = MORE_FAULTS.filter(([pattern]) => pattern.test(owed)).map(([, note]) => note);
  if (o.parcel_conflict) more.push(o.parcel_conflict);
  return [...new Set([...plotFaults(said), ...more])];
};

export function whyUnchecked(o) {
  if (o.price_kind === 'pacht_jahr') return 'Pacht oder Miete, kein Kauf.';
  if (o.price_kind === 'anfrage')
    return o.source === 'zvg-pilot'
      ? 'Verkehrswert fehlt: Gutachten oder Gericht fragen.'
      : 'Kein Preis genannt: Preis erfragen.';
  if (!o.price_eur) return 'Kein Preis genannt.';
  if (o.price_kind === 'erbbau') return 'Erbbaurecht: Preis ist kein Kaufpreis für das Land.';
  if (o.price_kind === 'unklar') {
    // Two euros and more for a plot of known size reads like a price per square metre.
    const whole = o.price_eur >= 2 && o.price_eur <= 1000 && o.area_m2 >= 100;
    return `Preis wohl Platzhalter oder je m²${whole ? ` (dann zusammen rund ${euro(Math.round((o.price_eur * o.area_m2) / 100) * 100)})` : ''}.`;
  }
  if (!o.area_m2) return 'Fläche fehlt.';
  if (!['bauplatz', 'sonstiges'].includes(o.kind))
    return 'Richtwert fehlt: nur Ort bekannt, Lage des Flurstücks offen.';
  if (o.source === 'hlg') return 'Ab-Preis eines Baugebiets, kein bestimmter Platz.';
  if (notForBuilding(o.title)) return 'Laut Titel kein Bauplatz.';
  if (saysNoBuilding(`${o.title} ${o.text}`))
    return 'Laut Text kein Bauland: kein Bauland-Richtwert angesetzt.';
  if (!o.state || !o.latitude) return 'Richtwert fehlt: Ort nicht zugeordnet.';
  if (!MARKET.value_states.includes(o.state))
    return 'Richtwert fehlt: kein automatischer Dienst für dieses Land.';
  if (o.area_m2 < 250 || o.area_m2 > 5000) return 'Fläche außerhalb der Bauplatzprüfung.';
  if (!exactSize(o.area_m2)) return 'Richtwert fehlt: runde Fläche, Flurstück nicht bestimmbar.';
  return null;
}

export const auctionLike = (o) =>
  o.auction || o.price_kind === 'start' || ['diia', 'dga'].some((s) => o.url.includes(`${s}.de`));

const ASK = 'Flurstück erfragen.';
// Reasons that hold for the parcel found, not for the advert.
const PARCEL_GROUND =
  /^(?:Steilhang:|Hochwasserfläche:|Im Flächennutzungsplan keine|Kein Gartenhausgebiet und kein Bauland)|Der Richtwert gilt dann nicht/;
const NO_WAY = 'Kein gesicherter Zugang laut Text.';

// Results of earlier runs are judged again by today's rules.
export function reopen(o) {
  if (o.reasons?.[0] === NO_WAY && !noAccess(o)) {
    Object.assign(o, {
      status: 'nicht prüfbar',
      reasons: [whyUnchecked(o) ?? 'Nicht geprüft: Prüfumfang je Lauf erreicht.'],
    });
    delete o.checked_at;
    return o;
  }
  if (!o.parcel_doubt) return o;
  const unsold = o.reasons.some((r) => /^(?:Anzeige:|Alter Auktions)/.test(r));
  // A garden is not offered as a building plot: its title is no ground.
  const rejected = unsold || (o.kind !== 'garten' && !o.zone_kind && textFaults(o).length > 0);
  const away = o.reasons.find((r) => r.startsWith('Das gefundene Flurstück liegt in '));
  if (away) {
    delete o.value_eur_m2;
    delete o.slope_pct;
    o.parcel_doubt = `${away.split(/ Der Richtwert| Treffer verworfen/)[0]} Treffer verworfen. ${ASK}`;
    Object.assign(o, {
      status: rejected ? 'abgelehnt' : 'nicht prüfbar',
      max_price_eur: null,
      reasons: [o.parcel_doubt, ...(rejected ? textFaults(o) : [])],
    });
  } else if (
    o.status === 'abgelehnt' &&
    !rejected &&
    o.reasons.some((r) => PARCEL_GROUND.test(r))
  ) {
    o.status = 'nicht prüfbar';
    o.reasons = [`${ASK} Der Ablehnungsgrund stammt nur vom ungeprüften Treffer.`, ...o.reasons];
  }
  return o;
}

// Refused at its price, but close to what it could carry if the guessed parcel is the right one.
const nearMissIfParcel = (o) => {
  const line = o.status === 'abgelehnt' && o.reasons.find((r) => r.startsWith(IF_PARCEL));
  const max = line && Number(/höchstens ([\d.]+) €/.exec(line)?.[1].replaceAll('.', ''));
  return Boolean(max) && max >= 0.8 * o.price_eur;
};

// Cheap against the official value, but the parcel is open: one question to the seller settles it.
export const askBack = (offers) => {
  const share = (o) =>
    (o.price_eur + (feeOf(o)?.eur ?? 0)) / (o.value_eur_m2 * (o.value_area_m2 ?? o.area_m2));
  return offers
    .filter(
      (o) =>
        (o.status === 'nicht prüfbar' || nearMissIfParcel(o)) &&
        o.parcel_doubt &&
        o.value_eur_m2 &&
        // An allotment garden is not sold freely.
        o.zone_kind !== 'kleingarten' &&
        o.area_m2 &&
        o.price_eur &&
        ['fest', 'start', 'mindest', 'verkehrswert'].includes(o.price_kind) &&
        share(o) <= MARKET.ask_share &&
        !CLAIM_ONLY.test(`${o.title} ${o.text}`) &&
        // Land in a garden zone is no building plot: that alone is no fault.
        !(o.zone_kind ? o.faults?.length : textFaults(o).length) &&
        !noAccess(o) &&
        !documentBlocks(o) &&
        !documentDenies(o),
    )
    .sort((a, b) => share(a) - share(b))
    .slice(0, MARKET.ask_shown);
};

function askSection(offers) {
  const rows = askBack(offers).map((o) => {
    const grounds = [
      o.parcel_doubt,
      ...o.reasons.filter(
        (r) =>
          r !== o.parcel_doubt &&
          (PARCEL_GROUND.test(r) ||
            /Flurstücke dieser Größe|grenzt keine Straße|Treffern liegen im|nur Gefahrenkarte|^Überschwemmungsgebiet/.test(
              r,
            )),
      ),
      ...(o.point_notes ?? []),
      ...(o.faults ?? []),
    ];
    const value = [
      `${num(o.value_eur_m2)} €/m²`,
      o.value_cautious ? '(vorsichtig: niedrigster Wert im Ort)' : null,
      o.value_area_m2 != null ? `auf ${num(o.value_area_m2)} m² ohne Wasser und Gehölz` : null,
    ]
      .filter(Boolean)
      .join(' ');
    return `| [${safe(o.title).slice(0, 70)}](${o.url}) | ${safe(o.location)} | ${euro(o.price_eur)} ${PRICE[o.price_kind]} | ${feeCell(o)} | ${num(o.area_m2)} | ${value} | ${safe([...new Set(grounds)].join(' '))} |`;
  });
  return [
    '## Lohnt eine Rückfrage',
    `Preis höchstens ${MARKET.ask_share * 100} % von Richtwert × Fläche, aber das Flurstück ist unbestätigt. Kein Urteil: erst die Flurstücksnummer erfragen.`,
    rows.length
      ? [
          '| Angebot | Ort | Preis | Provision | m² | Richtwert | Verdacht |',
          '| --- | --- | --- | --- | --- | --- | --- |',
          ...rows,
        ].join('\n')
      : 'Keine.',
  ];
}

// Turns the parcel check into a statement about this kind of price.
export function assess(o, result) {
  const { verdict, reasons, max_price_eur: max } = result;
  const fee = result.commission_included ? null : feeOf(o);
  const limit =
    max && auctionLike(o)
      ? // Buyer's premium of the DGA auction houses (DIIA among them), by the size of the bid.
        Math.floor(bidWithin(max) / 100) * 100
      : (lessFee(max, fee) ?? null);
  const notPrice = o.price_kind !== 'fest';
  let status = {
    MAX_BID: notPrice ? 'nur bis Höchstgebot' : 'nur bis Höchstpreis',
    MARGINAL: 'knapp',
    UNKNOWN: 'nicht prüfbar',
    REJECT: 'abgelehnt',
  }[verdict];
  const named = namedParcels(`${o.title} ${o.text}`);
  const found = (result.matches ?? []).flatMap((m) =>
    (m.parcels ?? [m.parcel]).map((p) => p.number),
  );
  // Nothing that only an unconfirmed parcel says may reject an offer.
  const ask = !found.some((n) => named.has(n)) && (result.parcel_only || result.wrong_parcel);
  if (ask) status = 'nicht prüfbar';
  const offered = Math.max(o.price_eur ?? 0, o.bid_eur ?? 0);
  if (!ask && notPrice && limit !== null && limit < offered) status = 'abgelehnt';
  // A flaw named in the advert outweighs the value map.
  const flaws = o.faults ?? [];
  if (flaws.length && status !== 'abgelehnt') status = 'nicht prüfbar';
  // A parcel found by its size alone can be a stranger's land.
  const doubt = [];
  if (found.length && !found.some((n) => named.has(n))) {
    if (named.size) {
      doubt.push(
        `Flurstück unsicher: Die Anzeige nennt ${[...named].join(', ')}, gefunden wurde ${found.join(', ')}.`,
      );
      if (status !== 'abgelehnt') status = 'nicht prüfbar';
    } else {
      doubt.push('Flurstück unsicher: nur über die Größe zugeordnet.');
      if (status !== 'abgelehnt' && !BUILDING_LAND.test(`${o.title} ${o.text}`))
        status = 'nicht prüfbar';
    }
  }
  if (ask) doubt.push(`${ASK} Der Ablehnungsgrund stammt nur vom ungeprüften Treffer.`);
  // For auction and court lots no bid figure from building land unless the advert says so.
  const unproven = ['start', 'mindest', 'verkehrswert'].includes(o.price_kind) && !saysBuildable(o);
  if (unproven && status?.startsWith('nur bis')) status = 'nicht prüfbar';
  const closed = status === 'abgelehnt' || status === 'nicht prüfbar';
  return {
    status,
    max_price_eur: closed || unproven ? null : limit,
    // Judged with the commission of the advert.
    commission_applied: true,
    reasons: [
      ...(flaws.length && status === 'nicht prüfbar' ? flaws : []),
      ...doubt,
      ...(unproven && result.matches?.length ? [UNPROVEN] : []),
      ...reasons,
    ],
    ...(doubt.length ? { parcel_doubt: doubt[0] } : {}),
  };
}

// The middle of a matched parcel, where its border was read.
function spotOf(state, { parcel, parcels = [parcel] }) {
  const ringed = parcels.filter((p) => p?.rings?.length);
  return ringed.length ? fromUTM(centre(ringed), zoneOf(state)) : undefined;
}

// Heights for the states without a slope service, only where the result would be shown.
export async function coarseSlopeChecks(offers, { fetcher, pauseMs, errors, log = () => {} }) {
  const open = offers
    .map((o) => ({ o, at: o.spot ?? exactPoint(o) }))
    .filter(
      ({ o, at }) =>
        at?.lat &&
        o.status !== 'abgelehnt' &&
        o.slope_pct == null &&
        o.slope_coarse_pct === undefined &&
        !COARSE.states_with_service.includes(o.state) &&
        (o.max_price_eur || o.parcel_check?.max_bid_eur || o.zone_kind || worthALook(o)),
    );
  log(`Grober Hang für ${open.length} Flächen`);
  const found = await coarseSlopes(
    open.map(({ o, at }) => ({ ...at, area_m2: o.area_m2 })),
    { fetcher, pauseMs, errors },
  );
  open.forEach(({ o }, i) => {
    if (found[i] !== undefined) applyCoarseSlope(o, found[i]);
  });
}

// Steep ground takes the cautious garden value; a coarse figure alone never rejects.
export function applyCoarseSlope(o, pct) {
  o.slope_coarse_pct = pct;
  if (!steep(pct) || o.max_steep_eur === undefined || !o.max_price_eur) return o;
  o.max_price_eur = o.max_steep_eur && Math.min(o.max_price_eur, o.max_steep_eur);
  if (!o.max_price_eur) Object.assign(o, { status: 'nicht prüfbar', max_price_eur: null });
  return o;
}

// Puts the result of a parcel check onto the offer.
export function applyCheck(o, c, today) {
  const m = c.matches.length === 1 ? c.matches[0] : null;
  // The value of the parcel replaces one from the point of the advert.
  if (c.matches.length) {
    delete o.value_source;
    delete o.value_unofficial;
    if (c.matches.some((x) => x.value.source)) o.value_unofficial = true;
  }
  Object.assign(o, assess(o, c), {
    checked_at: today,
    ...(c.matches.length
      ? { value_eur_m2: c.cautious_eur_m2 ?? Math.min(...c.matches.map((x) => x.value.eur_m2)) }
      : {}),
    ...(c.cautious_eur_m2 ? { value_cautious: true } : {}),
    ...(c.value_area_m2 != null ? { value_area_m2: c.value_area_m2 } : {}),
    ...(m?.slope_pct != null ? { slope_pct: m.slope_pct } : {}),
    ...(c.matches.length === 1 ? { spot: spotOf(o.state, c.matches[0]) } : {}),
    ...(c.spot ? { spot: c.spot } : {}),
    ...(c.ground_slope_pct != null ? { slope_pct: c.ground_slope_pct } : {}),
  });
  if (o.reasons.some((r) => CLOSED.test(r))) delete o.checked_at;
  return o;
}

// Portal titles in the wording of court notices.
const COURT_TITLE =
  /^unbebautes grundstück in [^:!|]+$|land- und forstwirtschaftlich genutzte|ihre chance auf .*(?:ohne (?:makler)?provision|provisionsfrei)/i;
export const COURT_GUESS = 'Vermutlich Versteigerung, Preis ist Verkehrswert.';
const COURT_SOURCES = ['zvg-pilot', 'zvnow'];
const placeKey = (o) => o.postcode ?? o.location?.toLowerCase() ?? null;

// Such an advert is the court's lot again if place and value or size agree; else it stays with
// a hint. Its number is never a fixed price.
const slugWords = (said) =>
  String(said ?? '')
    .toLowerCase()
    .replace(/[äöü]/g, (c) => ({ ä: 'a', ö: 'o', ü: 'u' })[c])
    .replace(/[^a-z]+/g, '-');

// Is this entry the whole case whose single plots are listed? Same sum, and the same case
// number, place, size of all plots or town name.
function wholeCase(o, parts) {
  if (o.lot_total_eur) return null;
  const page = (x) => x.url.split('#')[0];
  return parts.find((part) => {
    if (o.source === 'zvg-pilot') return caseOf({ url: page(o) }) === caseOf({ url: page(part) });
    if (o.price_kind !== 'verkehrswert' && !COURT_TITLE.test(o.title)) return false;
    const sums = [part.lot_total_eur, part.lot_source_eur].filter(Boolean).map(Math.round);
    if (!sums.includes(Math.round(o.price_eur))) return false;
    const town = slugWords(part.location?.replace(/^\d{5}\s*/, '').split(/[,(/]| OT /)[0]);
    return (
      (placeKey(o) && placeKey(o) === placeKey(part)) ||
      (o.area_m2 && Math.abs(o.area_m2 - part.lot_area_m2) < 1) ||
      (town.length > 3 && slugWords(`${o.url} ${o.location}`).includes(town))
    );
  });
}

// The whole proceeding listed beside its single plots: same court and file number, and the sum or
// the size of all plots. Each plot is linked to it; nothing of its parcels is put onto one plot.
function linkWhole(o, parts) {
  const key = o.source === 'zvnow' && proceedingOf(o);
  const same = key ? parts.filter((p) => proceedingOf(p) === key) : [];
  const value = o.notice?.value_eur ?? o.price_eur;
  const whole = same.some(
    (p) =>
      [p.lot_total_eur, p.lot_source_eur].some((s) => s && Math.abs(s - value) <= s * 0.01) ||
      (o.area_m2 && Math.abs(o.area_m2 - p.lot_area_m2) <= p.lot_area_m2 * 0.05),
  );
  if (!whole) return false;
  for (const part of same) {
    if (!(part.also ??= []).includes(o.url)) part.also.push(o.url);
    const { partition, let: let_, file_number, court } = o.notice;
    part.notice ??= { partition, let: let_, file_number, court };
    takePlace(part, o);
  }
  return true;
}

export function courtTitles(offers) {
  const lots = offers.filter((o) => COURT_SOURCES.includes(o.source));
  // A copy of the whole case would count its single plots a second time.
  // Plots split off a case that keeps its own entry do not replace it.
  const parts = offers.filter((o) => o.lot_total_eur && !o.single_of);
  return offers.filter((o) => {
    if (linkWhole(o, parts)) return false;
    const split = wholeCase(o, parts);
    if (split) {
      if (!(split.also ??= []).includes(o.url)) split.also.push(o.url);
      return false;
    }
    if (o.source !== 'sueddeutsche' || !COURT_TITLE.test(o.title)) return true;
    const size = (x) => x.area_m2 && o.area_m2 && Math.abs(x.area_m2 - o.area_m2) < 1;
    const same = lots.filter(
      (x) =>
        placeKey(o) &&
        placeKey(x) === placeKey(o) &&
        x.price_eur === o.price_eur &&
        (size(x) || !x.area_m2 || !o.area_m2),
    );
    if (same.length === 1) {
      const [lot] = same;
      if (!(lot.also ??= []).includes(o.url)) lot.also.push(o.url);
      lot.area_m2 ??= o.area_m2;
      return false;
    }
    o.price_kind = 'verkehrswert';
    if (!o.note?.includes(COURT_GUESS)) o.note = [o.note, COURT_GUESS].filter(Boolean).join(' ');
    return true;
  });
}

// Court lots listed twice whose entry names no Flur yet: the other source's page may. Lots in the
// budget come first, then states whose register can be read; a page read is good for 30 days.
export async function copyDetails(
  offers,
  all,
  {
    budget_eur,
    today,
    earlier = [],
    pages = {},
    fetcher,
    pauseMs,
    errors,
    max = MARKET.zvnow_details,
  },
) {
  const entries = new Map(all.map((o) => [o.url, o]));
  const age = (d) => (Date.parse(today) - Date.parse(d)) / 86_400_000;
  const known = new Map(
    earlier
      .filter(
        (o) =>
          o.zvnow_read?.basis &&
          o.zvnow_read.facts &&
          age(o.zvnow_read.read_at) <= MARKET.reuse_days,
      )
      .map((o) => [o.zvnow_read.url, o.zvnow_read]),
  );
  const wanted = [...new Set(offers)]
    // The page of the whole proceeding says nothing about which parcel one single plot is.
    .filter((o) => o.source === 'zvg-pilot' && !o.lot_total_eur)
    .filter((o) => !settleCopies(o).parcel_conflict)
    .filter((o) => ![...statedParcels(o), ...(o.court?.places ?? [])].some((x) => x.section))
    .map((o) => ({
      o,
      copy: (o.also ?? []).map((url) => entries.get(url)).find((c) => c?.source === 'zvnow'),
    }))
    .filter(({ copy }) => copy);
  const rank = ({ o }) =>
    (o.price_eur > 0 && o.price_eur <= budget_eur ? 0 : 2) +
    (AUCTION_PARCELS.states.includes(o.state) ? 0 : 1);
  wanted.sort(
    (a, b) => rank(a) - rank(b) || (a.o.deadline ?? '9999').localeCompare(b.o.deadline ?? '9999'),
  );
  const read = reader('zvnow', { fetcher, pauseMs });
  let left = max;
  let missed = 0;
  for (const { o, copy } of wanted) {
    let found = known.get(copy.url) ?? pages[copy.url];
    if (!found) {
      if (left <= 0) {
        missed++;
        continue;
      }
      left--;
      const detail = await read.get(copy.url, zvnowDetail, { detail: true });
      if (!detail) continue;
      found = { url: copy.url, ...detail, read_at: today };
      pages[copy.url] = found;
    }
    o.zvnow_read = found;
    if (found.notice) o.notice ??= found.notice;
    if (found.facts) o.facts = found.facts;
    copy.text ||= found.text;
    if (!sameLotSize(o, found)) continue;
    o.area_m2 ||= found.area_m2;
    noteCopy(o, { ...copy, area_m2: found.area_m2, text: found.text });
    settleCopies(o);
  }
  errors.push(...read.errors);
  if (missed)
    errors.push({
      source: 'zvnow',
      limit: true,
      error: `Grenze von ${MARKET.zvnow_details} Detailseiten erreicht: Flurstück von ${missed} Losen nicht gelesen.`,
    });
  return max - left;
}
const sameLotSize = (a, b) =>
  !(a.area_m2 && b.area_m2 && Math.abs(a.area_m2 - b.area_m2) > a.area_m2 * 0.05);

// Detail pages of zvnow read within the last 30 days, also of lots that were then left out. A
// page without "basis" took the parcels from the list of the site's AI: it is read again.
export function keptPages(pages, earlier, today, earlier_at) {
  const fresh = (d) => (Date.parse(today) - Date.parse(d)) / 86_400_000 <= MARKET.reuse_days;
  const kept = Object.fromEntries(
    // Without size and facts the court's own notice was not read yet.
    Object.entries(pages).filter(([, p]) => p.basis && p.facts && fresh(p.read_at)),
  );
  for (const o of earlier)
    if (o.source === 'zvnow' && o.area_basis && o.area_m2 && o.facts && fresh(earlier_at)) {
      const { url, text, area_m2, area_basis: basis, notice, facts } = o;
      kept[url] ??= { url, text, area_m2, basis, notice, facts, read_at: earlier_at };
    }
  return kept;
}

export async function addAreas(offers, read, budget_eur, { pages = {}, today } = {}) {
  const wanted = offers.filter(
    (o) => o.source === 'zvnow' && !o.area_m2 && o.price_eur <= budget_eur,
  );
  // The next dates first: the pages of one run are few.
  const unread = wanted
    .filter((o) => !pages[o.url])
    .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'));
  const open = unread.slice(0, MARKET.zvnow_details - MARKET.zvnow_copies);
  if (unread.length > open.length)
    read.limit(
      `Grenze von ${MARKET.zvnow_details - MARKET.zvnow_copies} neuen Detailseiten erreicht: Fläche von ${unread.length - open.length} Losen nicht gelesen.`,
    );
  for (const o of open) {
    const detail = await read.get(o.url, zvnowDetail);
    if (detail) pages[o.url] = { url: o.url, ...detail, read_at: today };
  }
  // The same page names the parcel and what the appraiser says about it.
  for (const o of wanted) {
    const page = pages[o.url];
    o.area_m2 = page?.area_m2 ?? null;
    if (page?.text) o.text = page.text;
    if (page?.basis) o.area_basis = page.basis;
    if (page?.notice) o.notice = page.notice;
    if (page?.facts) o.facts = page.facts;
    o.deadline ??= page?.notice?.deadline ?? null;
  }
  return open.length;
}

export async function scanMarket({
  budget_eur = 25000,
  fetcher = fetchPublic,
  pauseMs = 600,
  sources = SOURCES,
  check = MARKET.check_limit,
  checker = checkPlots,
  // Offers of the last run; results not older than 30 days are taken over.
  // State services for gardens and farmland values; off when other sources are passed in.
  lookups = sources === SOURCES,
  earlier = [],
  earlier_court = [],
  earlier_lapsed = [],
  // Detail pages of zvnow by address, from the last run.
  earlier_pages = {},
  // Districts of postcodes, from the last run.
  postcodes = {},
  earlier_at = null,
  earlier_budget = null,
  today = germanDay(),
  log = () => {},
  // The collection of DIIA results, extended by this run.
  sales = { lots: {} },
  // Checks by hand: a lot turned down stays in the data but uses up none of the scarce lookups.
  reviews = [],
} = {}) {
  collect(sales, earlier.map(runningLot));
  const errors = [];
  const results = await Promise.all(
    Object.entries(sources).map(async ([name, load]) => {
      const read = reader(name, { fetcher, pauseMs });
      let rows = [];
      try {
        rows = await load(read, { budget_eur, fetcher, pauseMs, earlier, today, sales });
      } catch (e) {
        read.errors.push({ source: name, error: String(e.message || e).slice(0, 200) });
      }
      if (!rows.length && !read.errors.length)
        read.errors.push({ source: name, error: 'Keine Angebote erkannt (Seitenaufbau prüfen).' });
      log(`${name}: ${rows.length} gelesen, ${read.errors.length} Fehler`);
      return { name, rows, read };
    }),
  );
  const all = [];
  const stats = {};
  const books = account();
  let zvnowRead = 0;
  const zvnow_pages = keptPages(earlier_pages, earlier, today, earlier_at);
  for (const { name, rows, read } of results) {
    for (const d of read.dropped) books.drop(name, d.stage, d.row, d.reason);
    const land = rows.filter((o) => {
      if (o.land === false || WANTED.test(o.title)) {
        books.drop(name, 'art', o, o.land === false ? 'Keine Fläche zum Kauf.' : 'Gesuch.');
        return false;
      }
      if (houseLot(o)) {
        books.drop(name, 'haus', o, 'Gebäude oder Wohnung laut Titel oder Text.');
        return false;
      }
      return true;
    });
    stats[name] = { read: rows.length + read.dropped.length, land: land.length };
    if (name === 'zvnow') {
      // Sizes are only on the detail pages; lots already listed by zvg-pilot are not asked.
      const known = new Set(all.map((o) => `${o.postcode} v${o.price_eur}`));
      zvnowRead = await addAreas(
        land.filter((o) => !known.has(`${o.postcode} v${o.price_eur}`)),
        read,
        budget_eur,
        { pages: zvnow_pages, today },
      );
      for (const o of land.filter((x) => x.other && !otherIsLand(x.text))) {
        books.drop(name, 'art', o, '„Sonstiges“ ohne Land- oder Lagerwort.');
        land.splice(land.indexOf(o), 1);
      }
      stats[name].land = land.length;
    }
    errors.push(...read.errors);
    all.push(
      ...land.map(({ land: _, other: _other, ...o }) => ({
        ...priceCheck(o),
        kind: kindOf(o),
        seen_at: today,
      })),
    );
  }
  // A source that failed is no empty market: its offers of the last runs stay, marked as old.
  const down = new Set(
    results
      .filter(({ rows, read }) => !rows.length || read.errors.some((e) => !e.limit && !e.detail))
      .map(({ name }) => name),
  );
  const listed = new Set(all.map((o) => o.url));
  const age = (day) => (Date.parse(today) - Date.parse(day)) / 86_400_000;
  for (const old of [...earlier, ...earlier_court, ...earlier_lapsed]) {
    const seen_at = old.seen_at ?? earlier_at;
    if (!down.has(old.source) || listed.has(old.url) || !(age(seen_at) <= MARKET.reuse_days))
      continue;
    listed.add(old.url);
    all.push({ ...old, kind: kindOf(old), seen_at, stale: true });
    stats[old.source].stale = (stats[old.source].stale ?? 0) + 1;
  }
  if (lookups)
    all.push(
      ...(await indexCopies(all, {
        budget_eur,
        today,
        pages: zvnow_pages,
        fetcher,
        pauseMs,
        errors,
      })),
    );
  // Entries of earlier runs are judged by today's house rule too.
  for (const o of all.filter(houseLot))
    books.drop(o.source, 'haus', o, 'Gebäude oder Wohnung laut Titel oder Text.');
  const over = (o) =>
    (/^\d{4}-\d\d-\d\d/.test(o.deadline ?? '') && o.deadline.slice(0, 10) < today) ||
    Boolean(o.aftersale && !afterSaleOpen(o.aftersale, today));
  for (const o of all.filter(over)) books.drop(o.source, 'termin', o, 'Termin vorbei.');
  all.splice(0, all.length, ...all.filter((o) => !over(o) && !houseLot(o)));
  // Fuller sources come first, so their entry is the one that stays.
  const order = Object.keys(SOURCES);
  all.sort(
    (a, b) =>
      Boolean(a.stale) - Boolean(b.stale) || order.indexOf(a.source) - order.indexOf(b.source),
  );
  // Offers without a named price are kept and shown as "Preis erfragen".
  const within = (o) =>
    o.price_kind === 'anfrage' || (o.price_eur > 0 && o.price_eur <= budget_eur);
  const merged = mergeOffers(courtTitles(all));
  const offers = merged.filter(within);
  if (lookups) {
    const plots = await proceedingSingles(all, merged, {
      budget_eur,
      today,
      pages: zvnow_pages,
      fetcher,
      pauseMs,
      errors,
    });
    offers.push(...singleOffers(plots, budget_eur));
  }
  applyReviews([...all, ...merged, ...offers], reviews);
  const worth = (list) => list.filter((o) => !turnedDown(o));
  for (const [name, s] of Object.entries(stats)) {
    s.in_budget = all.filter((o) => o.source === name && within(o)).length;
    s.unique = offers.filter((o) => o.source === name).length;
    s.errors = errors.filter((e) => e.source === name).length;
  }
  const courtLots = worth([
    ...offers,
    ...[...courtAbove(all, budget_eur), ...all.filter(isLapsedLot)].flatMap((a) =>
      all.filter((o) => o.url === a.url),
    ),
  ]);
  if (lookups)
    await addCourtDetails(courtLots, {
      budget_eur,
      earlier: [...earlier, ...earlier_court, ...earlier_lapsed],
      fetcher,
      today,
      errors,
      log,
    });
  if (lookups)
    await addCourtDocuments(worth([...new Set([...offers, ...all])]), {
      budget_eur,
      earlier: [...earlier, ...earlier_court, ...earlier_lapsed],
      fetcher,
      today,
      errors,
      log,
    });
  if (lookups)
    await copyDetails(courtLots, all, {
      budget_eur,
      today,
      earlier: [...earlier, ...earlier_court, ...earlier_lapsed],
      pages: zvnow_pages,
      fetcher,
      pauseMs,
      errors,
      max: MARKET.zvnow_details - zvnowRead,
    });
  for (const o of all) settleCopies(o);
  // The court says only "farm or forest land"; the words of the detail page name the use.
  for (const o of all.filter((x) => x.kind === 'landforst')) {
    const kind = kindOf(o);
    if (['acker', 'gruen', 'wald'].includes(kind)) o.kind = kind;
  }
  for (const o of all) applyCourt(o);
  // The middle price per square metre of every kind, including offers above the budget.
  const medians = {};
  for (const kind of new Set(all.map((o) => o.kind))) {
    const rates = all
      .filter((o) => o.kind === kind && o.price_kind === 'fest')
      .map(perM2)
      .filter(Boolean);
    if (rates.length >= 5) medians[kind] = Math.round(quantile(rates, 0.5) * 100) / 100;
  }
  for (const o of offers) {
    o.eur_m2 = perM2(o);
    const reason = turnedDown(o) ? reviewLine(o) : whyUnchecked(o);
    Object.assign(o, {
      status: 'nicht prüfbar',
      max_price_eur: null,
      reasons: [reason ?? 'Nicht geprüft: Prüfumfang je Lauf erreicht.'],
      faults: faultsOf(o),
    });
  }
  const reused = takeOver(offers, earlier, { earlier_at, today, earlier_budget, budget_eur });
  if (reused) log(`${reused} frühere Prüfergebnisse übernommen`);
  // Lots without value limits: those in the budget are offers already, the others run beside.
  const court_lapsed = courtLapsed(all, offers);
  const beside = court_lapsed.filter((o) => !offers.includes(o));
  applyReviews(beside, reviews);
  takeOver(beside, earlier_lapsed, { earlier_at, today, earlier_budget, budget_eur });
  // Valued above the budget, yet a bid within it may win: the parcel is checked too.
  const court_above = courtAbove(all, budget_eur).map(applyCourt);
  applyReviews(court_above, reviews);
  takeOver(court_above, earlier_court, { earlier_at, today, earlier_budget, budget_eur });
  const later = court_above.filter(
    (o) => o.deadline >= today && !court_lapsed.some((l) => l.url === o.url),
  );
  if (lookups)
    await pointsDeferred(() =>
      auctionParcelChecks(worth([...offers, ...beside, ...later]), {
        budget_eur,
        fetcher,
        errors,
        today,
        log,
        places: all,
        limit: AUCTION_PARCELS.lots,
      }),
    );
  const perState = {};
  const checkable = worth(offers).filter((o) => !o.checked_at && !whyUnchecked(o));
  const todo = checkable
    .sort((a, b) => a.eur_m2 - b.eur_m2)
    .filter((o) => (perState[o.state] = (perState[o.state] ?? 0) + 1) <= MARKET.checks_per_state)
    .slice(0, check);
  if (checkable.length > todo.length)
    errors.push({
      source: 'Richtwertprüfung',
      limit: true,
      error: `Grenze von ${check} je Lauf und ${MARKET.checks_per_state} je Land erreicht: ${checkable.length - todo.length} Angebote nicht geprüft.`,
    });
  log(`Richtwertprüfung für ${todo.length} Angebote`);
  const checked = await pointsDeferred(() =>
    checker(
      todo.map((o) => ({
        ...o,
        // The parcel check needs a price; its limit does not depend on it.
        price_eur: Math.max(o.price_eur, 1000),
        brief: true,
      })),
      { budget_eur, fetcher, pauseMs: 400 },
    ),
  );
  errors.push(...checked.errors.map((e) => ({ source: 'Richtwertprüfung', ...e })));
  const byURL = new Map(offers.map((o) => [o.url, o]));
  for (const c of checked.candidates) applyCheck(byURL.get(c.offer.url), c, today);
  for (const o of todo.map((t) => byURL.get(t.url)))
    if (!o.checked_at && !checked.errors.some((e) => e.url === o.url))
      o.reasons = ['Von der Bauplatzprüfung nicht erfasst (Titel, Größe oder Verkaufsart).'];
  namedFailures(offers, errors);
  for (const o of offers.filter((x) => x.kind === 'garage')) judgeGarage(o, budget_eur);
  if (lookups) {
    await gardenChecks(worth(offers), { budget_eur, fetcher, pauseMs, errors, today, log });
    await localValues(worth(offers), { fetcher, pauseMs, errors, today, log });
    await districtsOf(worth([...offers, ...beside]), {
      fetcher,
      pauseMs: 400,
      errors,
      log,
      postcodes,
    });
    await forestChecks(worth(offers), { budget_eur, fetcher, pauseMs, errors, today, log });
  }
  const court_parking = courtParking(all, offers, budget_eur);
  books.close(stats, {
    all,
    merged,
    offers,
    beside: [...courtAbove(all, budget_eur), ...court_lapsed],
  });
  const court_packages = judgeCourtPackages(court_parking, all, { budget_eur });
  collect(sales, all.map(runningLot));
  const measured = salesLots(sales);
  repeatHints(offers, sales);
  finishOffers(offers, measured);
  finishOffers(beside, measured);
  if (lookups) {
    keptPoints([...offers, ...beside, ...later], today, budget_eur);
    finishOffers(offers, measured);
    finishOffers(beside, measured);
    await pointChecks(worth(offers), {
      beside: worth(beside),
      later: worth(later),
      budget_eur,
      fetcher,
      errors,
      today,
      log,
    });
    finishOffers(offers, measured);
    finishOffers(beside, measured);
  }
  if (lookups) await coarseSlopeChecks(worth(offers), { fetcher, pauseMs, errors, log });
  // Court lots above the budget are not finished like offers.
  court_above.forEach(applyDocument);
  return {
    budget_eur,
    scanned_at: today,
    zvnow_pages,
    postcodes,
    stats,
    medians,
    offers,
    court_above,
    court_lapsed,
    court_parking,
    court_packages,
    errors,
    dropped: books.examples(),
  };
}

// Single plots of a proceeding that a bid within the budget may win.
export function singleOffers(rows, budget_eur) {
  return rows
    .filter((o) => !o.said_built)
    .map((o) => ({ ...priceCheck(o), kind: kindOf(o) }))
    .filter((o) => (o.price_eur <= budget_eur || halfFits(o, budget_eur)) && !houseLot(o));
}

// Every lot without value limits, merged; an entry that is an offer stays that object.
export function courtLapsed(all, offers) {
  const listed = new Map(offers.map((o) => [o.url, o]));
  return mergeOffers(all.filter(isLapsedLot)).map(
    (o) =>
      listed.get(o.url) ??
      applyCourt({
        ...o,
        eur_m2: perM2(o),
        status: 'nicht prüfbar',
        max_price_eur: null,
        reasons: ['Nicht geprüft.'],
        faults: faultsOf(o),
      }),
  );
}

// All court garages, whatever their value: the highest bid is bounded by the budget anyway.
export function courtParking(all, offers, budget_eur) {
  const lots = new Map(
    all.filter((o) => isParkingLot(o) && o.price_eur > 0).map((o) => [caseOf(o) ?? o.url, o]),
  );
  const order = ['nur bis Höchstgebot', 'abgelehnt', 'nicht prüfbar'];
  // Flaws named in the advert count as doubts, like the warnings of the court.
  const rows = [...lots.values()].map((o) => {
    const row = judgeCourtParking(
      { ...o, faults: [...new Set([...(o.faults ?? []), ...faultsOf(o)])] },
      { budget_eur },
    );
    row.notes = [...row.notes, ...documentCautions(o)];
    if (documentBlocks(o)) {
      row.blocked = true;
      row.max_bid_eur = null;
      if (row.verdict !== 'abgelehnt') row.verdict = 'nicht prüfbar';
    }
    return row;
  });
  const byURL = new Map(rows.map((r) => [r.url, r]));
  for (const o of offers) {
    const row = byURL.get(o.url);
    const rent = row?.rent_running_eur_month ?? row?.rent_appraised_eur_month;
    if (!rent) continue;
    Object.assign(o, {
      rent_eur_month: rent,
      status: row.verdict,
      max_price_eur: row.verdict === 'nur bis Höchstgebot' ? row.max_bid_eur : null,
      reasons: row.notes.length ? row.notes : ['Höchstgebot aus der Gutachtenmiete.'],
    });
  }
  const share = (r) => (r.max_bid_eur ?? 0) / r.valuation_eur;
  return rows.sort(
    (a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict) || share(b) - share(a),
  );
}

const rentText = (r) =>
  r.rent_running_eur_month
    ? `${euro(r.rent_running_eur_month)} laufend`
    : r.rent_appraised_eur_month
      ? `${euro(r.rent_appraised_eur_month)} angesetzt`
      : '–';
export const parkingRow = (r) =>
  `| ${r.verdict} | ${safe(r.location)} | ${euro(r.valuation_eur)} | ${rentText(r)} | ${r.gross_yield_pct != null ? `${num(r.gross_yield_pct)} %` : '–'} | ${r.remaining_life_years ? `${r.remaining_life_years} J.` : '–'} | ${r.max_bid_eur ? `${euro(r.max_bid_eur)} (${Math.round((r.max_bid_eur / r.valuation_eur) * 100)} %)` : '–'} | ${r.limits_lapsed ? 'weggefallen' : `${euro(r.limit_5_10_eur)} / ${euro(r.limit_7_10_eur)}`} | ${r.deadline ?? '–'} | [ansehen](${r.url}) | ${safe(r.notes.join(' '))} |`;
export const PARKING_HEAD =
  '| Urteil | Ort | Verkehrswert | Miete je Monat | brutto/Jahr | Restnutzung | Höchstgebot | 5/10 / 7/10 | Termin | Link | Hinweis |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';

export function packageLines(packages) {
  if (!packages.length) return [];
  const rows = packages.map((p) => {
    const lots = p.urls.map((u, i) => `[${i + 1}](${u})`).join(' ');
    return `| ${p.verdict} | ${safe(p.location)} | ${p.units} | ${euro(p.valuation_eur)} | ${p.max_bid_eur ? euro(p.max_bid_eur) : '–'} | ${p.deadline} | ${lots} | ${safe(p.notes.join(' '))} |`;
  });
  return [
    `Zusätzlich als Paket (gleiches Gericht, Ort und Termin; feste Arbeitszeit und Fahrten einmal, je weiterem Los ${num(PACKAGE.extra_lot_hours)} Stunden). Gilt nur, wenn alle Lose zugeschlagen werden.`,
    [
      '| Urteil | Ort | Lose | Verkehrswert zusammen | Höchstgebot zusammen | Termin | Links | Hinweis |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
      ...rows,
    ].join('\n'),
  ];
}

function parkingSection(rows, packages = []) {
  if (!rows.length) return [];
  const priced = rows.filter((r) => r.rent_running_eur_month || r.rent_appraised_eur_month);
  return [
    '## Garagen und Stellplätze vor Gericht',
    `${rows.length} Lose, ${priced.length} mit Miete (${rows.length - priced.length} ohne, in daten.json). Höchstgebot nach der strengen Regel mit der Miete aus dem Gutachten; Hausgeld unbekannt, 20 € im Monat angesetzt. „Angesetzt“ ist keine laufende Miete. Unter 5/10 gibt es im ersten Termin keinen Zuschlag (§ 85a ZVG), unter 7/10 kann ein Gläubiger ihn verhindern (§ 74a ZVG). Gutachten, Grundbuch und Hausgeld vor jedem Gebot lesen. Feste Arbeitszeit und Fahrten frisst bei einer einzelnen Garage einen großen Teil der Miete; mehrere am selben Ort verteilen sie (hier ist jedes Los einzeln gerechnet).`,
    ...(priced.length ? [[PARKING_HEAD, ...priced.map(parkingRow)].join('\n')] : []),
    ...packageLines(packages),
  ];
}

// A plot without a parcel is set against the lowest value of its village or municipality.
export function placeValue(o) {
  if (o.value_source === PLACE_SOURCE) {
    delete o.value_eur_m2;
    delete o.value_source;
    delete o.parcel_doubt;
  }
  const said = `${o.title} ${o.text}`;
  if (
    o.kind !== 'bauplatz' ||
    o.status !== 'nicht prüfbar' ||
    o.value_eur_m2 ||
    o.point_facts?.flood === 'rot' ||
    // A confirmed parcel without a value is not set against the building land of the village.
    o.parcel_check?.parcels.length ||
    o.faults?.length ||
    !PRICED_KINDS.includes(o.price_kind) ||
    !(o.price_eur > 0 && o.area_m2 >= 100) ||
    notForBuilding(o.title) ||
    saysNoBuilding(said) ||
    CLAIM_ONLY.test(said)
  )
    return o;
  const found = buildingPlaceValue(o);
  if (found)
    Object.assign(o, {
      value_eur_m2: found.eur_m2,
      value_source: PLACE_SOURCE,
      parcel_doubt: `Richtwert über den Ort zugeordnet (niedrigster Wert, ${found.place}), Flurstück offen.`,
    });
  return o;
}

// An unbuilt court lot without a parcel is set against the lowest building value of its village.
// Far below it the court itself saw farm land.
const COURT_PLACE = { min_m2: 200, max_m2: 2000, least_share: 0.15 };
const FARMED = /landwirtschaft|grünland|wiese|acker|wald|gehölz|außenbereich|gartenland/i;
export function courtPlaceCompare(o) {
  const said = `${o.title} ${o.text ?? ''} ${o.location ?? ''}`;
  if (
    o.price_kind !== 'verkehrswert' ||
    !['bauplatz', 'sonstiges'].includes(o.kind) ||
    !/unbebaut|baugrund|bauplatz|bauland/i.test(said) ||
    FARMED.test(said) ||
    o.parcel_check?.parcels.length ||
    o.court?.unbuildable ||
    documentDenies(o) ||
    notForBuilding(o.title) ||
    saysNoBuilding(said) ||
    !(o.area_m2 >= COURT_PLACE.min_m2 && o.area_m2 <= COURT_PLACE.max_m2)
  )
    return null;
  const found = buildingPlaceValue(o);
  const share = found && o.price_eur / o.area_m2 / found.eur_m2;
  if (!(share >= COURT_PLACE.least_share)) return null;
  const diff = Math.round((share - 1) * 100);
  const basis = `dem Ortswert ${num(found.eur_m2)} €/m² (${found.place}, Flurstück und Baurecht offen)`;
  return {
    diff_pct: diff,
    value: found.eur_m2,
    basis,
    text: `Verkehrswert liegt ${Math.abs(diff)} % ${diff < 0 ? 'unter' : 'über'} ${basis}, kein Kaufpreis`,
    place: true,
  };
}

// "Festpreis je Grundstück, rund 800 m²\" beside a total of 1600 m²: the size is not the price's.
const PER_PLOT = /(?:preis\s*(?:\/|je|pro)\s*|je\s+)grundstück/i;
function severalPlots(o) {
  const said = `${o.title} ${o.text}`;
  return (
    PER_PLOT.test(said) &&
    [...said.matchAll(/(\d{1,3}(?:\.\d{3})+|\d+)\s*(?:m²|m2|qm)/gi)].some(
      (m) => Number(m[1].replaceAll('.', '')) < o.area_m2 * 0.75,
    )
  );
}

// No court values land this low: the size or the value of the source is wrong or for a share.
const ODD_M2 = 0.15;
const oddValue = (o) =>
  o.price_kind === 'verkehrswert' && o.price_eur > 0 && o.price_eur / o.area_m2 < ODD_M2;

// What follows from the text and the yardsticks alone, without any request.
export function repeatHints(offers, sales) {
  for (const o of offers) {
    const repeat = repeatNote(o, sales);
    delete o.repeat;
    if (repeat) o.repeat = repeat;
  }
}

// Building land may be worth its price whatever the present rent.
function tooLittleRent(o) {
  const thin =
    o.kind !== 'bau' && thinLease({ text: `${o.title} ${o.text}`, limit_eur: o.price_eur });
  return thin
    ? `Boden unter fremden Lauben oder Garagen: nur ${thin.rent_eur_year} € Pacht im Jahr, ${String(thin.share_pct).replace('.', ',')} % des Preises.`
    : null;
}

// Portals show lots a year after the hammer fell, still at their old start price.
const auctionOver = (o) =>
  ['start', 'mindest'].includes(o.price_kind) && !(o.deadline >= germanDay())
    ? (saleFaults(`${o.title} ${o.text}`).find((f) => f.startsWith('Auktion vorbei')) ?? null)
    : null;

export function finishOffers(offers, sales) {
  for (const o of offers) {
    const out = CLAIM_ONLY.test(`${o.title} ${o.text}`)
      ? NO_TITLE
      : noAccess(o)
        ? NO_WAY
        : (auctionOver(o) ?? tooLittleRent(o));
    if (out) Object.assign(o, { status: 'abgelehnt', max_price_eur: null, reasons: [out] });
    applyCourt(o);
    if (o.area_m2 && oddValue(o)) o.area_odd = true;
    if (o.area_m2 && (o.area_odd || severalPlots(o))) {
      o.area_unsure = true;
      if (/Höchst|knapp|besteht/.test(o.status ?? ''))
        Object.assign(o, { status: 'nicht prüfbar', max_price_eur: null });
    }
    if (o.kind === 'garage' && unreadCourt(o) && /Höchst/.test(o.status))
      Object.assign(o, { status: 'nicht prüfbar', max_price_eur: null, reasons: [UNREAD_COURT] });
    const hammer = o.aftersale ? null : expectedHammer(o, sales);
    delete o.compare;
    delete o.hammer_note;
    // A factor on the start price says nothing where the land is worth a multiple of it.
    const worth = (o.value_eur_m2 ?? 0) * (o.area_m2 ?? 0);
    if (hammer && worth >= MARKET.hammer_far * hammer.eur) {
      delete o.expected_hammer;
      o.hammer_note = 'Zuschlag eher deutlich höher als die üblichen Faktoren';
    } else if (hammer) o.expected_hammer = hammer;
    const lease =
      o.price_kind === 'start' &&
      leaseDeal({
        // A correction by the source comes first and overrides the description.
        text: `${o.correction ?? ''} ${o.title} ${o.text}`,
        limit_eur: o.start_eur ?? o.price_eur,
        state: o.state,
      });
    // The multiples measured on leased lots replace the factor from unbuilt lots.
    if (lease) {
      o.lease = lease;
      delete o.expected_hammer;
    }
    const fee = feeOf(o);
    delete o.commission;
    if (fee) o.commission = fee;
    hedgeLimit(o);
    placeValue(o);
    applyPoint(o);
    const compare = comparisonOf(o) ?? courtPlaceCompare(o);
    if (compare) o.compare = compare;
    applyDocument(o);
  }
  return offers;
}

// A smaller budget moves the lower bound of the list down with it.
const courtRange = (budget_eur) => [
  Math.min(MARKET.court_above_eur[0], budget_eur),
  MARKET.court_above_eur[1],
];

export function courtAbove(all, budget_eur) {
  const [from, to] = courtRange(budget_eur);
  const list = all.filter(
    (o) =>
      ['zvg-pilot', 'zvnow'].includes(o.source) &&
      o.price_kind === 'verkehrswert' &&
      o.price_eur > budget_eur &&
      o.price_eur >= from &&
      o.price_eur <= to,
  );
  return mergeOffers(list)
    .map((o) => ({ ...o, eur_m2: perM2(o), faults: faultsOf(o) }))
    .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'));
}

// The land value from which a bid of 5/10 meets the rule; building land only where the advert says so.
function halfWorth(o, budget_eur) {
  if (o.kind === 'garage' || !(o.area_m2 >= 100)) return '–';
  if (!halfFits(o, budget_eur)) return 'über Budget';
  const use = saysBuildable(o) ? 'bau' : 'acker';
  const needed = neededAt(o, o.price_eur / 2, budget_eur, use);
  return needed ? `${num(needed)} €/m²${use === 'bau' ? ' (Bauland)' : ''}` : 'trägt nicht';
}

function courtSection(list, budget_eur) {
  if (!list.length) return [];
  const rows = list.slice(0, MARKET.court_shown).map((o) => {
    const lapsed = /Wertgrenzen laut Quelle weggefallen/.test(o.note ?? '');
    const limit = (share) => (lapsed ? 'entfallen' : euro(o.price_eur * share));
    const hints = [
      ...(o.court?.ko ?? []).map((k) => `K.-o.: ${k}`),
      o.note,
      ...(o.faults ?? []),
      ...courtHints(o),
      ...documentWarnings(o.court_document),
      o.same_place,
    ]
      .filter(Boolean)
      .join(' ');
    return `| ${o.deadline ?? '–'} | [${safe(o.title).slice(0, 80)}](${o.url}) | ${safe(o.location)} | ${euro(o.price_eur)} | ${o.area_m2 ? num(o.area_m2) : '–'} | ${limit(0.5)} | ${lapsed ? '–' : halfWorth(o, budget_eur)} | ${limit(0.7)} | ${safe(hints)} |`;
  });
  return [
    `## Zwangsversteigerungen mit Verkehrswert ${courtRange(budget_eur).map(euro).join(' bis ')}: Zuschlag darunter möglich`,
    `${list.length} Termine${list.length > rows.length ? `, gezeigt ${rows.length} (alle in daten.json)` : ''}. Kein Höchstpreis: Der Wert des Loses ist ungeprüft. Im ersten Termin gibt es unter 5/10 keinen Zuschlag (§ 85a ZVG), unter 7/10 kann ein Gläubiger ihn verhindern (§ 74a ZVG). Gezählt wird das Bargebot samt bestehen bleibender Rechte. Ob es ein wiederholter Termin ohne diese Grenzen ist, steht hier nur, wenn die Quelle es nennt. „Lohnt beim 5/10-Gebot ab Bodenwert“: So viel je m² muss das Land wert sein, damit dieses Gebot die Regel erfüllt; mit geprüftem Flurstück steht das Höchstgebot unter „Auktionen und Gericht mit geprüftem Flurstück“.`,
    [
      '| Termin | Angebot | Ort | Verkehrswert | m² | 5/10 | Lohnt beim 5/10-Gebot ab Bodenwert | 7/10 | Hinweis |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...rows,
    ].join('\n'),
  ];
}

const KEPT = [
  'status',
  'max_price_eur',
  'reasons',
  'value_eur_m2',
  'value_cautious',
  'value_area_m2',
  'slope_pct',
  'slope_coarse_pct',
  'spot',
  'max_steep_eur',
  'parcel_doubt',
  'local_value',
  'forest_max_eur',
  'value_asked_at',
  'value_source',
  'zone_kind',
  'checked_at',
  'commission_applied',
  'parcel_check',
  'value_unofficial',
];
// A closed service or a point still to be read is no result.
const CLOSED = /Dienst sperrt|Punktprüfung|Abruf gescheitert/;
// A map that failed, or a parcel found without its slope where the state measures it: ask again.
export const halfChecked = (o) =>
  [...(o.reasons ?? []), ...(o.parcel_check?.warnings ?? [])].some((r) => /nicht lesbar/.test(r)) ||
  Boolean(o.spot && SLOPE_STATES.includes(o.state) && o.slope_pct == null);
// The same address at the same price and size: its earlier result still holds for a month.
export function takeOver(offers, earlier, { earlier_at, today, earlier_budget, budget_eur }) {
  // Highest prices depend on the budget: under another one everything is judged again.
  const rejudge = Boolean(earlier_budget && budget_eur && earlier_budget !== budget_eur);
  const known = new Map(earlier.map((o) => [o.url, o]));
  // Files of older versions have no date per offer: a result shows by its own reason.
  const undated = !earlier.some((o) => o.checked_at);
  // A value from the place or the point of the advert is no check of a parcel.
  const byReason = (old) =>
    undated &&
    !old.value_source &&
    (old.value_eur_m2 != null ||
      (old.reasons?.[0] &&
        !/^Nicht geprüft|fehlt|^Kein Preis|^Pacht|^Erbbau|^Preis wohl|^Ab-Preis|^Laut|^Fläche außer|^Von der/.test(
          old.reasons[0],
        )));
  let count = 0;
  for (const o of offers) {
    const old = known.get(o.url);
    if (!old || old.area_m2 !== o.area_m2 || old.price_eur !== o.price_eur) continue;
    const checked = old.checked_at ?? (byReason(old) ? earlier_at : null);
    const asked = old.value_asked_at;
    const fresh = (day) =>
      day && (Date.parse(today) - Date.parse(day)) / 86_400_000 <= MARKET.reuse_days;
    if (fresh(asked)) Object.assign(o, { value_asked_at: asked, local_value: old.local_value });
    if (fresh(old.point_asked_at)) Object.assign(o, pointFields(old));
    // A closed service is no result: the next run asks again.
    if (rejudge || !fresh(checked) || old.reasons?.some((r) => CLOSED.test(r)) || halfChecked(old))
      continue;
    for (const key of KEPT) if (old[key] !== undefined) o[key] = old[key];
    o.checked_at = checked;
    // Highest prices of older versions know no commission yet.
    if (o.max_price_eur && !old.commission_applied) {
      o.max_price_eur = lessFee(o.max_price_eur, feeOf(o)) || null;
      o.commission_applied = true;
    }
    reopen(o);
    count++;
  }
  return count;
}

const pointFields = (o) =>
  Object.fromEntries(
    ['point_asked_at', 'point_facts', 'value_eur_m2', 'value_source', 'parcel_doubt']
      .filter((key) => o[key] !== undefined)
      .map((key) => [key, o[key]]),
  );

const PRICED_KINDS = ['fest', 'start', 'mindest', 'verkehrswert'];
export const POINT_DOUBT =
  'Richtwert am Punkt der Anzeige (grundradar.de, nicht amtlich, vor Kauf bestätigen), Flurstück und genaue Lage offen.';
// Exact places only: a confirmed parcel, the pin or coordinates of the advert, or the one plot
// found without doubt. Never a postcode or town centre.
export function exactPlace(o) {
  if (o.parcel_check?.parcels.length && o.spot) return o.spot;
  return o.map_point ?? exactPoint(o) ?? (o.parcel_doubt ? null : (o.spot ?? null));
}

const buildingYardstick = (o) =>
  ['bauplatz', 'sonstiges'].includes(o.kind) &&
  PRICED_KINDS.includes(o.price_kind) &&
  o.price_eur > 0 &&
  o.area_m2 >= 100 &&
  o.status !== 'abgelehnt' &&
  !notForBuilding(o.title) &&
  !saysNoBuilding(`${o.title} ${o.text}`) &&
  !CLAIM_ONLY.test(`${o.title} ${o.text}`);

// What the facts of a point mean for an offer. Unofficial: it warns and lowers, it never passes.
export function applyPoint(o) {
  const f = o.point_facts;
  if (!f) return o;
  const notes = [];
  const confirmed = Boolean(o.parcel_check?.parcels.length);
  const size = o.parcel_check?.area_m2 ?? o.area_m2;
  const fits = f.area_m2 && size ? sizeFits(f.area_m2, size) : null;
  const flooded = f.flood === 'rot';
  if (!confirmed && f.parcel && fits)
    notes.push(
      `Flurstück wahrscheinlich gefunden (grundradar.de, nicht amtlich): Gemarkung ${f.district}${f.section ? `, Flur ${f.section}` : ''}, Flurstück ${f.parcel}.`,
    );
  if (f.parcel && fits === false)
    notes.push(
      `Zweifel: grundradar.de zeigt am Punkt Flurstück ${f.parcel} mit ${num(f.area_m2)} m² statt ${num(size)} m², Richtwert nicht angewendet.`,
    );
  if (flooded) notes.push(FLOOD_NOTE);
  if (f.protected?.length)
    notes.push(`Schutzgebiet laut grundradar.de: ${f.protected.join(', ')}.`);
  if (f.road_m > 30)
    notes.push(`Zufahrt klären: nächste kartierte Straße etwa ${num(f.road_m)} m.`);
  o.point_notes = notes;

  const unofficial = o.value_source === 'grundradar.de';
  if (unofficial && (flooded || fits === false)) {
    delete o.value_eur_m2;
    delete o.value_source;
    delete o.parcel_doubt;
  }
  const building =
    o.kind === 'bauplatz' ||
    unofficial ||
    o.value_unofficial ||
    /^Baulandrichtwert/.test(o.parcel_check?.value_basis ?? '');
  if (flooded && building) {
    if (!confirmed) delete o.value_eur_m2;
    if (/Höchst|knapp|besteht/.test(o.status ?? ''))
      Object.assign(o, { status: 'nicht prüfbar', max_price_eur: null });
  }
  const value = homeValue(f);
  if (value && !flooded && fits !== false && !o.value_eur_m2 && buildingYardstick(o))
    Object.assign(o, {
      value_eur_m2: value.eur_m2,
      value_source: 'grundradar.de',
      parcel_doubt: POINT_DOUBT,
    });
  return o;
}

// The offers one of the lists of the report would show.
export function shownOffers(offers, beside = []) {
  return [
    ...new Set([
      ...offers.filter(passedAtPrice),
      ...firstLookList(offers),
      ...nearMisses(
        offers
          .filter((o) => o.max_price_eur && !passedAtPrice(o))
          .map((o) => ({ ...o, verdict: /Höchst/.test(o.status) ? 'BID_LIMIT' : 'REJECT' })),
      ).map((near) => offers.find((o) => o.url === near.url)),
      ...checkedLots(offers),
      ...offers.filter((o) => o.aftersale && o.status !== 'abgelehnt'),
      ...beside.filter((o) => o.status !== 'abgelehnt'),
      ...askBack(offers),
    ]),
  ].filter(Boolean);
}

// Kept points apply to every offer at no cost.
export function keptPoints(offers, today, budget_eur) {
  for (const o of offers) {
    const at = exactPlace(o) ?? (o.point_asked_at && pinned(o) ? pinned(o) : null);
    const facts = at && keptPoint(at);
    if (facts) takePoint(o, facts, today, budget_eur);
  }
}

function takePoint(o, facts, today, budget_eur) {
  o.point_facts = facts;
  o.point_asked_at = today;
  if (o.parcel_check?.facts?.point_open && budget_eur) fillPointValue(o, facts, { budget_eur });
  applyPoint(o);
}

// A coordinate of the source that is not the middle of its postcode.
const pinned = (o) => {
  const code = /\b\d{5}\b/.exec(o.location ?? '')?.[0];
  const centre = code && (postalLocation(code) ?? neighbourPostcode(code));
  return o.latitude != null && !(centre && Math.abs(centre.latitude - o.latitude) < 1e-4)
    ? { lat: o.latitude, lon: o.longitude }
    : null;
};

// The daily pages of the public value page: first for the offers shown, then, as before, for adverts
// in Hesse and Lower Saxony without a value, at their own coordinates.
export async function pointChecks(
  offers,
  { beside = [], later = [], budget_eur, fetcher, errors, today, log = () => {} },
) {
  const first = shownOffers(offers, beside)
    .map((o) => ({ o, at: exactPlace(o) }))
    .filter(({ at }) => at);
  const rest = offers
    .filter(
      (o) =>
        ['he', 'ni'].includes(o.state) &&
        buildingYardstick(o) &&
        !o.checked_at &&
        !o.value_eur_m2 &&
        o.source !== 'hlg' &&
        !first.some((x) => x.o === o),
    )
    .map((o) => ({ o, at: pinned(o) }))
    .filter(({ at }) => at);
  // Parcel checks that stopped for want of a value: the next run finishes them from the kept point.
  const waiting = [...offers, ...later]
    .filter((o) => o.reasons?.some((r) => r === DEFERRED || r === EXHAUSTED))
    .map((o) => ({ o, at: exactPlace(o) }))
    .filter(({ o, at }) => at && ![...first, ...rest].some((x) => x.o === o));
  const open = [...first, ...rest, ...waiting].filter(({ o }) => !o.point_facts);
  if (open.length) log(`Punktprüfung für ${open.length} Angebote`);
  let missed = 0;
  for (const { o, at } of open) {
    try {
      takePoint(o, await pointAt(at, fetcher), today, budget_eur);
    } catch (e) {
      if (e.code === 'LIMIT') missed++;
      else {
        errors.push({
          source: 'grundradar.de',
          url: o.url,
          error: String(e.message || e).slice(0, 200),
        });
        if (e.code === 'BLOCKED') return;
      }
    }
  }
  if (missed)
    errors.push({
      source: 'grundradar.de',
      limit: true,
      error: `${EXHAUSTED} ${missed} Angebote ohne Punktprüfung.`,
    });
}

export function markNew(offers, earlier) {
  if (!earlier?.length) return offers;
  const known = new Set(earlier.flatMap((o) => [o.url, ...(o.also ?? [])]));
  return offers.map((o) => ({
    ...o,
    is_new: ![o.url, ...(o.also ?? [])].some((url) => known.has(url)),
  }));
}

const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
const num = (n) => n.toLocaleString('de-DE');
const safe = (s) => String(s ?? '').replace(/[|[\]\n]/g, ' ');
const PRICE = {
  fest: '',
  start: 'Startpreis',
  mindest: 'Mindestgebot',
  verkehrswert: 'Verkehrswert',
  unklar: '(Preis unklar)',
  erbbau: '(Erbbaurecht)',
  pacht_jahr: 'Pacht/Miete',
  anfrage: '',
};
const HEAD = `| Stand | Angebot | Ort | Preis | Provision | m² | €/m² | Höchstens | Hinweis |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |`;
export const feeCell = (o) => feeOf(o)?.label ?? '–';
const priceCell = (o) => {
  if (!o.price_eur) return o.source === 'zvg-pilot' ? 'Verkehrswert fehlt' : 'Preis erfragen';
  if (!o.start_eur) return `${euro(o.price_eur)} ${PRICE[o.price_kind]}`;
  const bids = o.bids ? `${o.bids} ${o.bids === 1 ? 'Gebot' : 'Gebote'}, ` : '';
  return `${euro(o.price_eur)} Gebotsstand (${bids}Start ${euro(o.start_eur)})`;
};
const hammerBasis = (h) =>
  h.basis
    ? `mittlere Hälfte; ${h.cases} von ${h.offered} DIIA-Losen verkauft, ${h.basis}${h.sold_eur_m2 ? `, Median ${num(h.sold_eur_m2)} €/m²` : ''}; gilt nur, wenn jemand bietet${h.beyond_eur ? `; verkauft wurde nur bis ${euro(h.beyond_eur)} Startpreis, hier unsicher` : ''}`
    : `${h.cases} Fälle, ${AUCTION_RESULTS.source}; nur verkaufte Lose gezählt, eher zu hoch`;

export function afterSaleSection(offers) {
  const rows = offers.filter((o) => o.aftersale && o.status !== 'abgelehnt');
  if (!rows.length) return [];
  return [
    '## Ohne Gebot geblieben',
    `Startpreis der letzten Auktion, kein Kaufpreis. ${AFTER_SALE.note}`,
    rows
      .map(
        (o) =>
          `- [${safe(o.title).slice(0, 80)}](${o.url}) (${safe(o.location) || '?'}): Startpreis ${euro(o.price_eur)}${o.area_m2 ? `, ${num(o.area_m2)} m²` : ''}. ${[o.note, ...(o.point_notes ?? [])].join(' ')}`,
      )
      .join('\n'),
  ];
}

function row(o, median) {
  const hints = [
    median && o.eur_m2 && o.price_kind === 'fest'
      ? `${Math.round((o.eur_m2 / median) * 100)} % der Mitte`
      : null,
    o.forest_max_eur != null ? `Waldmessung: höchstens ${euro(o.forest_max_eur)}` : null,
    o.value_eur_m2
      ? `Richtwert ${o.value_eur_m2} €/m²${o.value_source === 'grundradar.de' ? ' (grundradar.de)' : ''}`
      : null,
    ...(o.point_notes ?? []),
    o.slope_pct != null ? `Hang ${o.slope_pct} %` : null,
    coarseNote(o.slope_coarse_pct),
    o.deadline ? `Termin ${o.deadline}` : null,
    o.area_odd
      ? 'Fläche oder Wert der Quelle unglaubhaft, Gerichtstext lesen'
      : o.area_unsure
        ? 'Fläche aus dem Text, unsicher'
        : null,
    o.compare?.text,
    o.bid_eur ? `Höchstgebot bisher ${euro(o.bid_eur)}` : null,
    o.expected_hammer
      ? `erwarteter Zuschlag ${euro(o.expected_hammer.eur)} (${euro(o.expected_hammer.low_eur)} bis ${euro(o.expected_hammer.high_eur)}, ${hammerBasis(o.expected_hammer)})`
      : null,
    o.repeat,
    o.same_place,
    o.hammer_note,
    o.note,
    o.stale ? `alter Stand (zuletzt gelesen ${o.seen_at})` : null,
    ...(o.lease ? leaseLines(o.lease) : []),
    o.parcel_doubt,
    ...courtHints(o),
    ...(o.faults ?? []),
    (o.status === 'nicht prüfbar' || o.kind === 'garage') && !o.faults?.includes(o.reasons[0])
      ? o.reasons[0]
      : null,
    ...documentWarnings(o.court_document).filter((w) => w !== o.reasons?.[0]),
  ].filter(Boolean);
  return `| ${o.is_new ? 'NEU, ' : ''}${o.status} | [${safe(o.title).slice(0, 90)}](${o.url}) | ${safe(o.location)} | ${priceCell(o)} | ${feeCell(o)} | ${o.area_m2 ? num(o.area_m2) : '–'} | ${o.eur_m2 != null ? num(o.eur_m2) : '–'} | ${o.max_price_eur ? euro(o.max_price_eur) : '–'} | ${safe(hints.join('; '))} |`;
}
const table = (list, medians) => [HEAD, ...list.map((o) => row(o, medians[o.kind]))].join('\n');

// Meets the rule at the price asked (or the bid standing), not only below it.
export const passedAtPrice = (o) =>
  /^(?:besteht|nur bis Höchst)/.test(o.status ?? '') &&
  // Flood ground and figures that rest on an unofficial value never pass.
  o.point_facts?.flood !== 'rot' &&
  !o.value_unofficial &&
  o.value_source !== 'grundradar.de' &&
  !/grundradar/.test(o.parcel_check?.value_basis ?? '') &&
  o.max_price_eur >= Math.max(o.price_eur ?? 0, o.bid_eur ?? 0);
export const PASSED_NOTE =
  'Erfüllen die Regel zum genannten Preis. Gegenprüfung nötig, vorher keine Empfehlung; ein Start- oder Verkehrswert ist kein Kaufpreis.';
export const passedLine = (o) =>
  `- [${safe(o.title).slice(0, 80)}](${o.url}) (${safe(o.location) || '?'}): ${priceCell(o)}, ${o.status} ${euro(o.max_price_eur)}${o.stale ? `, alter Stand (${o.seen_at})` : ''}. Gegenprüfung nötig.`;

// Court lots within the budget, those furthest below their yardstick first.
export const WET =
  /Hochwasserfläche|Hochwasser:|(?:liegt|ganz|teilweise) im [^.]*Überschwemmungsgebiet|^Überschwemmungsgebiet\b(?! nicht)/i;
export function courtGaps(offers, budget_eur, today = germanDay()) {
  const lots = offers.filter(
    (o) => o.price_kind === 'verkehrswert' && o.price_eur <= budget_eur && o.status !== 'abgelehnt',
  );
  const wet = (o) =>
    o.point_facts?.flood === 'rot' ||
    o.parcel_check?.facts?.flood?.hits?.length ||
    [...(o.faults ?? []), ...(o.court?.ko ?? []), ...(o.reasons ?? [])].some((r) => WET.test(r));
  const gaps = lots
    .filter(
      (o) =>
        o.kind !== 'garage' &&
        !shareOnly(o) &&
        o.deadline >= today &&
        o.compare?.diff_pct < 0 &&
        !o.area_odd &&
        !wet(o) &&
        !steep(o.slope_coarse_pct) &&
        !(o.slope_pct >= PLOT_FINDER.steep_pct),
    )
    .sort((a, b) => a.compare.diff_pct - b.compare.diff_pct);
  const weighed = gaps.map((o) => ({ o, ...bearable(o, budget_eur) }));
  // What the yardstick bears stays below half the court value: no bid there is accepted.
  const under = (x) => x.ceiling != null && !x.lapsed && x.ceiling < x.half;
  const room = (x) => (x.ceiling == null ? -Infinity : x.ceiling - (x.lapsed ? 0 : x.half));
  const list = weighed
    .filter((x) => !under(x))
    .sort((a, b) => (room(a) === room(b) ? 0 : room(b) - room(a)))
    .map((x) => x.o);
  const unknown = lots.filter((o) => !o.compare).length;
  const dearer = lots.filter((o) => o.compare?.diff_pct >= 0).length;
  return { list, total: lots.length, unknown, dearer, below: weighed.filter(under).length };
}

const LIMITS_OFF = /Wertgrenzen laut Quelle weggefallen|§ 85a ZVG versagt/;
const FARM_KINDS = ['acker', 'gruen', 'wald', 'landforst'];
// The most the strict rule bears if the yardstick holds, beside half the court value. Null where
// the model does not fit.
export function bearable(o, budget_eur) {
  const out = {
    half: o.price_eur * 0.5,
    lapsed: LIMITS_OFF.test(o.note ?? ''),
    ceiling: null,
  };
  const known = FARM_KINDS.includes(o.kind) || o.compare?.place;
  if (!known || !(o.compare?.value > 0) || documentBlocks(o)) return out;
  try {
    const found = evaluateLand({
      price_eur: Math.min(Math.max(o.price_eur, 500), 500_000),
      area_m2: o.area_m2,
      value_eur_m2: o.compare.value,
      state: o.state,
      premium_pct: 0,
      fees_min_eur: COURT_FEES_MIN_EUR,
      budget_eur,
    });
    out.ceiling = found.max_purchase_price_eur ?? 0;
  } catch {
    // Size, value or state outside what the model takes.
  }
  return out;
}

const partition = (o) =>
  o.court?.partition ||
  o.notice?.partition ||
  /Aufhebung der Gemeinschaft|Teilungsversteigerung/i.test(`${o.title} ${o.text}`)
    ? 'ja'
    : o.court
      ? 'nein'
      : 'ungelesen';
export function courtGapSection({ offers, budget_eur }, { shown = 25, today } = {}) {
  const { list, total, unknown, dearer, below } = courtGaps(offers, budget_eur, today);
  if (!total) return [];
  const rows = list.slice(0, shown).map((o) => {
    const notes = [
      reviewLine(o),
      o.same_place,
      o.area_unsure ? 'Fläche unsicher.' : null,
      ...(o.court?.ko ?? []).map((k) => `K.-o.: ${k}`),
      ...(o.faults ?? []),
      /Anteil|Bruchteil/.test(o.note ?? '') ? o.note : null,
      o.notice?.let ? 'Laut zvnow vermietet oder verpachtet.' : null,
      /genau die Hälfte/.test(o.note ?? '') ? o.note : null,
      ...documentWarnings(o.court_document),
    ].filter(Boolean);
    const { ceiling, half, lapsed } = bearable(o, budget_eur);
    const bears = ceiling == null ? '–' : ceiling ? euro(ceiling) : 'unter 500 €';
    const place = `${safe(o.location) || '–'}${o.place_conflict ? ' (Ort unsicher)' : ''}`;
    return `| ${o.deadline} | [${safe(o.title).slice(0, 70)}](${o.url}) | ${place} | ${euro(o.price_eur)} | ${o.area_m2 ? num(o.area_m2) : '–'} | ${o.eur_m2 != null ? num(o.eur_m2) : '–'} | ${-o.compare.diff_pct} % unter ${safe(o.compare.basis)} | ${bears} | ${lapsed ? 'entfallen' : euro(half)} | ${partition(o)} | ${safe(notes.join(' ')).slice(0, 200) || '–'} |`;
  });
  return [
    '## Gerichtslose im Budget, nach Abstand zum Vergleichswert',
    'Verkehrswert, kein Kaufpreis. Vergleichswerte ohne Flurstück (Kreis, Land, Zone) sind grob: kein Höchstpreis, keine Empfehlung. „Tragbar, falls der Vergleichswert stimmt“ ist kein Höchstpreis: Ortswerte liegen oft deutlich unter Kreis- und Landeswerten. Liegt es unter der 5/10-Grenze, unter der es im ersten Termin keinen Zuschlag gibt, fehlt das Los hier. Sortiert nach Spielraum zwischen beiden, „–“ (kein passendes Modell) am Ende. Ohne unglaubhafte Flächen, rotes Hochwasser und Steilhang; nur künftige Termine.',
    rows.length
      ? [
          '| Termin | Angebot | Ort | Verkehrswert | m² | €/m² | Vergleichswert | Tragbar, falls der Vergleichswert stimmt | 5/10 | Teilungsversteigerung | Hinweis |',
          '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
          ...rows,
        ].join('\n')
      : 'Keine.',
    `Übrige Gerichtslose im Budget, nicht abgelehnt und nicht in dieser Liste: ${total - rows.length}. Davon ohne Vergleichswert: ${unknown}; kein Abstand (nicht unter dem Vergleichswert): ${dearer}; selbst mit dem groben Vergleichswert unter der 5/10-Grenze: ${below}; unter dem Vergleichswert, aber nicht gezeigt (Termin, Wasser, Hang, Fläche, Anteil, Garage oder Listenlänge): ${total - rows.length - unknown - dearer - below}. Alle mit Daten in daten.json.`,
  ];
}

export function marketMarkdown(
  {
    budget_eur,
    stats,
    medians,
    offers,
    court_above = [],
    court_lapsed,
    court_parking = [],
    court_packages = [],
    errors,
  },
  runs = [],
) {
  neighbourHints([offers, court_above, court_lapsed ?? []]);
  const today = germanDay();
  const invest = investSection(runs, { today, checked: reviewLine });
  const near = [
    ...invest.near,
    ...nearMissLines(
      offers
        .filter((o) => !invest.urls.has(o.url) && o.max_price_eur && !passedAtPrice(o))
        .map((o) => ({
          ...o,
          verdict: /Höchst/.test(o.status) ? 'BID_LIMIT' : 'REJECT',
        })),
    ),
  ];
  const limits = errors.filter((e) => e.limit);
  const failed = errors.filter((e) => !e.limit);
  const passed = offers.filter((o) => /Höchst|knapp/.test(o.status));
  const cheap = (list) =>
    list.sort((a, b) => (a.eur_m2 ?? Infinity) - (b.eur_m2 ?? Infinity)).slice(0, MARKET.per_kind);
  const open = offers.filter((o) => o.status !== 'abgelehnt' && !passed.includes(o));
  const kinds = [...new Set(open.map((o) => o.kind))].sort();
  const sections = kinds.flatMap((kind) => {
    const list = cheap(open.filter((o) => o.kind === kind && o.price_kind === 'fest'));
    if (!list.length) return [];
    return [
      `## ${KIND_NAMES[kind] ?? kind}${medians[kind] ? ` (Mitte aller gelesenen Angebote ${num(medians[kind])} €/m²)` : ''}`,
      table(list, medians),
    ];
  });
  // Bids and court dates: by date, since their number says nothing about what will be paid.
  const soonest = open
    .filter((o) => ['start', 'mindest', 'verkehrswert'].includes(o.price_kind))
    .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'))
    .slice(0, MARKET.dates);
  const lease = cheap(open.filter((o) => o.price_kind === 'pacht_jahr'));
  const unclear = cheap(open.filter((o) => o.note?.includes('Preis unklar')));
  const asking = open
    .filter((o) => o.price_kind === 'anfrage')
    .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'));
  return [
    `# Grundstücksmarkt bis ${euro(budget_eur)}`,
    `${offers.length} Angebote nach Entdoppelung. Ein niedriger Preis je m² ist nur ein Anlass zum Nachsehen: Zufahrt, Baurecht, Zustand und Verkaufsstand sind ungeprüft.`,
    '## Bestanden',
    PASSED_NOTE,
    offers.filter(passedAtPrice).map(passedLine).join('\n') || 'Keines.',
    '## Zuerst ansehen',
    'Nur feste Preise mit sicherer Fläche und ohne bekanntes K.-o., nach Abstand zum Vergleichswert. Keine Empfehlung: Zufahrt, Zustand, Baurecht und Verkaufsstand sind ungeprüft.',
    firstLook(offers.filter((o) => !invest.urls.has(o.url))),
    ...(invest.lines.length
      ? ['## Aus der Investitionssuche (höchstens 7 Tage alt)', invest.lines.join('\n')]
      : []),
    '## Fast bestanden',
    'Scheitern knapp an der Regel; das Urteil bleibt.',
    near.join('\n') || 'Keines.',
    ...openZoneSection(withCheckedAbove({ offers, court_above, court_lapsed })),
    ...checkedSection(withCheckedAbove({ offers, court_above, court_lapsed })),
    ...courtDaysSection({ budget_eur, offers, court_above, court_lapsed }),
    ...courtGapSection({ offers, budget_eur }),
    ...lapsedSection({ budget_eur, offers, court_above, court_lapsed, court_parking }),
    ...askSection(offers),
    ...afterSaleSection(offers),
    ...parkingSection(court_parking, court_packages),
    accountTable(stats),
    '## Mit amtlichem Richtwert bis zu einem Höchstpreis vertretbar',
    passed.length ? table(passed, medians) : 'Keines.',
    ...sections,
    ...(soonest.length
      ? [
          '## Nächste Termine: Gebote und Versteigerungen (Preis ist nicht der Kaufpreis)',
          table(soonest, medians),
        ]
      : []),
    // Lots without value limits stand in their own section.
    ...courtSection(
      court_above.filter((o) => !court_lapsed?.some((l) => l.url === o.url)),
      budget_eur,
    ),
    ...(asking.length ? ['## Preis erfragen', table(asking, medians)] : []),
    ...(unclear.length
      ? ['## Preis unklar (nicht als auffällig gewertet)', table(unclear, medians)]
      : []),
    ...(lease.length ? ['## Pacht und Miete', table(lease, medians)] : []),
    ...(limits.length
      ? [
          '## Erreichte Grenzen (dahinter wurde nicht gelesen oder geprüft)',
          limits.map((e) => `- ${e.source}: ${e.error}`).join('\n'),
        ]
      : []),
    ...(failed.length
      ? [
          '## Fehler (eine nicht gelesene Seite ist kein leerer Markt)',
          errorLines(
            failed.map((e) => ({ ...e, error: `${e.source}: ${e.error}` })),
            { shown: 30 },
          ).join('\n'),
        ]
      : []),
  ].join('\n\n');
}
