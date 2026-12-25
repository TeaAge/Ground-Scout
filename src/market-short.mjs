// The three lists worth acting on, on one page.
import { checkedSection, openZoneSection, withCheckedAbove } from './auction-parcels.mjs';
import { feeOf } from './commission.mjs';
import { COURT_DAYS, courtDaysSection } from './court-days.mjs';
import { courtHints } from './court-details.mjs';
import { lapsedSection } from './lapsed-lots.mjs';
import { firstLookList, hintsOf } from './market-compare.mjs';
import {
  afterSaleSection,
  askBack,
  courtGapSection,
  packageLines,
  PARKING_HEAD,
  parkingRow,
  passedAtPrice,
  passedLine,
  PASSED_NOTE,
} from './market-scan.mjs';
import { investSection, nearMisses } from './near-miss.mjs';

const safe = (s) =>
  String(s ?? '')
    .replace(/[|[\]\r\n]+/g, ' ')
    .trim();
const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
const num = (n) => n.toLocaleString('de-DE');
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const value = (o) =>
  o.compare?.text ?? (o.value_eur_m2 ? `Richtwert ${num(o.value_eur_m2)} €/m²` : '–');
// Named behind the price it adds to.
const fee = (o) => (feeOf(o)?.eur ? ` + ${euro(feeOf(o).eur)} Provision` : '');
const row = (o, doubt) =>
  `| ${safe(o.location ?? o.title) || '–'} | ${o.price_eur ? euro(o.price_eur) : '–'}${fee(o)} | ${o.area_m2 ? `${num(o.area_m2)} m²` : '–'} | ${cut(value(o), 70)} | ${cut(safe(doubt.join(' ')), 160) || '–'} | ${o.deadline ?? o.offer?.deadline ?? '–'} | [ansehen](${o.url}) |`;
const table = (title, rows) => [
  `## ${title}`,
  rows.length
    ? [
        '| Ort | Preis | Fläche | Vergleichswert | Verdacht | Frist | Link |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        ...rows,
      ].join('\n')
    : 'Keine.',
];

function parkingShort(rows) {
  const open = rows.filter((r) => r.verdict === 'nur bis Höchstgebot').slice(0, 10);
  if (open.length) return [PARKING_HEAD, ...open.map(parkingRow)].join('\n');
  const priced = rows.filter((r) => r.rent_running_eur_month || r.rent_appraised_eur_month);
  return priced.length
    ? `Keines mit Höchstgebot; ${priced.length} Lose mit Miete stehen in bericht.md.`
    : 'Keine.';
}

export function marketShort(found, runs = []) {
  const { scanned_at, offers, court_parking = [], court_packages = [] } = found;
  const invest = investSection(runs, { today: new Date().toISOString().slice(0, 10) });
  const near = [
    ...invest.near_list,
    ...nearMisses(
      offers
        .filter((o) => !invest.urls.has(o.url) && o.max_price_eur && !passedAtPrice(o))
        .map((o) => ({ ...o, verdict: /Höchst/.test(o.status) ? 'BID_LIMIT' : 'REJECT' })),
    ),
  ].slice(0, 8);
  const first = firstLookList(offers.filter((o) => !invest.urls.has(o.url)));
  return [
    `# Kurzliste${scanned_at ? ` (Stand ${scanned_at})` : ''}`,
    'Keine Empfehlung: Zufahrt, Zustand, Baurecht und Verkaufsstand sind ungeprüft. Verkehrs- und Startwerte sind keine Kaufpreise.',
    'Angebote, bei denen eine Rückfrage viel ändern kann, mit fertigem Fragetext: [fragen.md](fragen.md).',
    '## Bestanden',
    PASSED_NOTE,
    offers.filter(passedAtPrice).map(passedLine).join('\n') || 'Keine.',
    ...table(
      'Zuerst ansehen',
      first.map((o) => row(o, hintsOf(o))),
    ),
    ...table(
      'Fast bestanden',
      near.map((o) => row(o, [o.missing, ...courtHints(o)])),
    ),
    ...openZoneSection(withCheckedAbove(found), { shown: 5 }),
    ...checkedSection(withCheckedAbove(found), 15),
    ...courtDaysSection(found, { shown: COURT_DAYS.short }),
    ...courtGapSection(found, { shown: 8 }),
    ...lapsedSection(found),
    ...table(
      'Lohnt eine Rückfrage',
      askBack(offers)
        .slice(0, 10)
        .map((o) =>
          row(
            o,
            [
              o.value_cautious ? 'Vorsichtig: niedrigster Wert im Ort.' : null,
              o.parcel_doubt,
              ...courtHints(o),
            ].filter(Boolean),
          ),
        ),
    ),
    ...afterSaleSection(offers),
    '## Garagen und Stellplätze vor Gericht',
    parkingShort(court_parking),
    ...packageLines(court_packages),
  ].join('\n\n');
}
