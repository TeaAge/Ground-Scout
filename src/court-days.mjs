// Court days with several fitting lots. A bid near 5/10 rarely wins, but costs only the trip: the
// trip pays off sooner where one court calls more than one such lot on the same or the next day.
// No combined chance is worked out.
import { proceedingOf } from './court-copies.mjs';
import { allSharesSold, shareOnly } from './court-details.mjs';
import { halfFits, neededAt, useOf } from './lapsed-lots.mjs';
import { turnedDown } from './lot-reviews.mjs';
import { steep } from './coarse-slope.mjs';
import { comparisonOf } from './market-compare.mjs';
import { isHouse, noAccess, WET } from './market-scan.mjs';
import { PLOT_FINDER } from './plot-finder.mjs';
import { germanDay } from './point-facts.mjs';
import { documentBlocks } from './court-documents.mjs';

export const COURT_DAYS = { groups: 10, lots: 6, short: 5 };
export const COURT_DAYS_HEAD = 'Gerichtstage mit mehreren passenden Losen';
export const COURT_DAYS_NOTE =
  'Gleiches Gericht, gleicher Tag oder zwei Tage nacheinander: Die Fahrt lohnt eher. Vergleichswerte sind grob: keine Empfehlung und kein Höchstgebot außer wo genannt. Ein Gebot bindet, darum nur so viele Lose gleichzeitig bieten, wie das Budget trägt. Sicherheit je Los: 10 % des Verkehrswerts. „Verhältnis“: Vergleichswert geteilt durch den für das 5/10-Gebot nötigen Bodenwert.';

const DWELLING = /bebaut mit [^.]{0,60}(?:wohn|familien)haus/i;
const DEAD_END =
  /Miteigentumsanteil|Verkehrsfläche|Aneignungsrecht|herrenlos|Überschwemmungsgebiet oder Bauverbot|Kein gesicherter Zugang/i;

// Something that ends the interest whatever the price.
function ruledOut(o) {
  const said = `${o.title} ${o.text ?? ''}`;
  const flaws = [...(o.faults ?? []), ...(o.court?.warnings ?? [])];
  return (
    o.status === 'abgelehnt' ||
    documentBlocks(o) ||
    o.kind === 'garage' ||
    isHouse(o) ||
    DWELLING.test(said) ||
    shareOnly(o) ||
    flaws.some((f) => DEAD_END.test(f) && !(/Miteigentum/.test(f) && allSharesSold(o))) ||
    noAccess({ title: o.title, text: o.text ?? '' }) ||
    Boolean(o.court?.ko?.length) ||
    (o.court?.unbuildable && useOf(o) === 'bau') ||
    o.point_facts?.flood === 'rot' ||
    Boolean(o.parcel_check?.facts?.flood?.hits?.length) ||
    [...flaws, ...(o.reasons ?? [])].some((r) => WET.test(r)) ||
    steep(o.slope_coarse_pct) ||
    o.slope_pct >= PLOT_FINDER.steep_pct
  );
}

const capital = (s) => s.replace(/(^|[- ])\p{Ll}/gu, (c) => c.toUpperCase());
const courtName = (o) =>
  o.notice?.court?.replace(/^\s*Amtsgericht\s+/i, '') ??
  capital(/-(?:amts|land)gericht-([a-z0-9-]+)/.exec(o.url)?.[1] ?? '');

// A lot that fits, or null.
function fitting(o, budget_eur, today) {
  const day = o.deadline?.slice(0, 10);
  const proceeding = proceedingOf(o);
  if (
    !['zvg-pilot', 'zvnow'].includes(o.source) ||
    o.price_kind !== 'verkehrswert' ||
    !(o.price_eur > 0 && o.area_m2 > 0) ||
    o.area_odd ||
    !(day >= today) ||
    !proceeding ||
    turnedDown(o) ||
    ruledOut(o) ||
    !halfFits(o, budget_eur)
  )
    return null;
  const half_eur = o.price_eur / 2;
  const needed = neededAt(o, half_eur, budget_eur, useOf(o));
  // The value at a checked parcel before the rough yardstick of district or state.
  const parcel = o.parcel_check?.parcels?.length ? o.parcel_check.value_eur_m2 : null;
  const compare = parcel ? null : (o.compare ?? comparisonOf(o));
  const value = parcel ?? compare?.value ?? null;
  const ratio = needed && value ? Math.round((value / needed) * 100) / 100 : null;
  const max =
    ['nur bis Höchstgebot', 'knapp'].includes(o.status) && o.parcel_check?.max_bid_eur >= half_eur
      ? o.parcel_check.max_bid_eur
      : null;
  if (!(ratio >= 1) && !max) return null;
  return {
    court: courtName(o),
    court_key: proceeding.split(' ')[0],
    proceeding: proceeding.split(' ')[1],
    day,
    url: o.url,
    location: o.location ?? null,
    area_m2: o.area_m2,
    valuation_eur: o.price_eur,
    half_eur,
    needed_eur_m2: needed,
    value_eur_m2: value,
    value_basis: parcel ? 'Richtwert am Flurstück' : (compare?.basis ?? null),
    ratio,
    max_bid_eur: max,
    hints: [
      o.status === 'knapp' && max && 'knapp.',
      o.area_unsure && 'Fläche unsicher.',
      o.parcel_check?.unsure && 'Flurstück unsicher.',
      o.place_conflict && 'Ort unsicher.',
      /Wertgrenzen laut Quelle weggefallen/.test(o.note ?? '') && 'Wertgrenzen weggefallen.',
      o.court?.partition && 'Teilungsversteigerung.',
    ].filter(Boolean),
  };
}

const next = (day) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

// Court days with at least two fitting lots, the fullest first.
export function courtDays(
  { budget_eur, offers = [], court_above = [], court_lapsed = [] },
  { today = germanDay() } = {},
) {
  const lots = new Map();
  // One lot counts once, whatever list or source it stands in: the offer itself comes first.
  const seen = new Set();
  for (const o of [...offers, ...court_above, ...court_lapsed]) {
    const urls = [o.url, ...(o.also ?? [])];
    if (urls.some((u) => seen.has(u))) continue;
    urls.forEach((u) => seen.add(u));
    const lot = fitting(o, budget_eur, today);
    const key = lot && `${lot.court_key} ${lot.proceeding}${/#los-\d+$/.exec(o.url)?.[0] ?? ''}`;
    if (lot && !lots.has(key)) lots.set(key, lot);
  }
  const groups = [];
  for (const list of Map.groupBy(lots.values(), (l) => l.court_key).values()) {
    let open = list.sort((a, b) => a.day.localeCompare(b.day) || (b.ratio ?? 0) - (a.ratio ?? 0));
    while (open.length > 1) {
      // The two days that hold the most lots; the earlier ones where equal.
      const within = (d) => open.filter((l) => l.day === d || l.day === next(d));
      const best = open
        .map((l) => within(l.day))
        .reduce((a, b) => (b.length > a.length ? b : a), []);
      if (best.length < 2) break;
      groups.push({
        court: best[0].court,
        days: [...new Set(best.map((l) => l.day))],
        lots: best,
      });
      open = open.filter((l) => !best.includes(l));
    }
  }
  return groups.sort((a, b) => b.lots.length - a.lots.length || a.days[0].localeCompare(b.days[0]));
}

const safe = (s) =>
  String(s ?? '')
    .replace(/[|[\]\r\n]+/g, ' ')
    .trim();
const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
const num = (n) => n.toLocaleString('de-DE');
const germanDate = (iso) => iso.split('-').reverse().join('.');

// Single plots of one proceeding are named as one.
function proceedingCell(lot, lots) {
  const same = lots.filter((l) => l.proceeding === lot.proceeding).length;
  return `${lot.proceeding}${same > 1 ? ` (ein Verfahren, ${same} Einzelgrundstücke)` : ''}`;
}

function groupBlock({ court, days, lots }) {
  const shown = lots.slice(0, COURT_DAYS.lots);
  return [
    `### ${safe(court)}, ${days.map(germanDate).join(' und ')}: ${lots.length} Lose`,
    [
      '| Termin | Verfahren | Ort | m² | Verkehrswert | 5/10 | Nötig €/m² | Vergleich €/m² | Verhältnis | Höchstgebot | Link | Hinweis |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...shown.map(
        (l) =>
          `| ${germanDate(l.day)} | ${proceedingCell(l, lots)} | ${safe(l.location) || '–'} | ${num(l.area_m2)} | ${euro(l.valuation_eur)} | ${euro(l.half_eur)} | ${l.needed_eur_m2 ? num(l.needed_eur_m2) : '–'} | ${l.value_eur_m2 ? `${num(l.value_eur_m2)} (${safe(l.value_basis).slice(0, 80)})` : '–'} | ${l.ratio ? num(l.ratio) : '–'} | ${l.max_bid_eur ? euro(l.max_bid_eur) : '–'} | [ansehen](${l.url}) | ${l.hints.join(' ') || '–'} |`,
      ),
    ].join('\n'),
    ...(lots.length > shown.length ? [`Weitere ${lots.length - shown.length} in daten.json.`] : []),
  ].join('\n\n');
}

export function courtDaysSection(found, { shown = COURT_DAYS.groups, today } = {}) {
  const groups = courtDays(found, { today });
  if (!groups.length) return [];
  return [
    `## ${COURT_DAYS_HEAD}`,
    `${COURT_DAYS_NOTE}${groups.length > shown ? ` Gezeigt ${shown} von ${groups.length} Gerichtstagen, alle in daten.json.` : ''}`,
    ...groups.slice(0, shown).map(groupBlock),
  ];
}
