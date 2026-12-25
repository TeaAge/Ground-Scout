// The daily run: only new adverts, only finds worth a look, and one clear line for an agent.
import { findGardens } from './garden-finder.mjs';
import { reviewedSection, reviewLine, splitReviewed } from './lot-reviews.mjs';
import { findPlots } from './plot-finder.mjs';

export const NOTHING_NEW = 'KEINE NEUEN TREFFER';
const NAMES = {
  PASS: 'besteht',
  MAX_BID: 'nur bis Höchstpreis',
  MARGINAL: 'knapp',
  UNKNOWN: 'nicht prüfbar',
};
const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;

export async function watch({
  budget_eur = 30000,
  days = 3,
  known = [],
  reviews = [],
  search = { Bauplatz: findPlots, Garten: findGardens },
} = {}) {
  const seen = new Set(known);
  const finds = [];
  const errors = [];
  let cards = 0;
  for (const [what, run] of Object.entries(search)) {
    const r = await run({ budget_eur, max_age_days: days });
    cards += r.cards;
    errors.push(...r.errors);
    for (const c of r.candidates)
      if (NAMES[c.verdict] && !seen.has(c.offer.url)) finds.push({ what, ...c });
  }
  const rank = Object.keys(NAMES);
  finds.sort((a, b) => rank.indexOf(a.verdict) - rank.indexOf(b.verdict));
  // Lots turned down by hand wake nobody up; one that got cheaper comes back.
  const { open, down } = splitReviewed(finds, reviews, (f) => f.offer);
  return { cards, days, finds: open, turned_down: down, errors };
}

// Worth waking someone up for: the asking price holds, or the plot fits and only a detail is open.
export const strong = (finds) =>
  finds.filter((f) => f.verdict !== 'UNKNOWN' && f.max_price_eur >= f.offer.price_eur);

export function watchMarkdown({ cards, days, finds, turned_down = [], errors }) {
  const best = strong(finds);
  const line = (f) =>
    `| ${NAMES[f.verdict]} | ${f.what} | [${f.offer.title.replace(/[|[\]]/g, ' ')}](${f.offer.url}) | ${f.offer.location} | ${euro(f.offer.price_eur)} | ${f.offer.area_m2} m² | ${f.max_price_eur ? euro(f.max_price_eur) : '–'} |`;
  return [
    '# Neue Angebote',
    '',
    best.length ? `NEUE TREFFER: ${best.length}` : NOTHING_NEW,
    '',
    // An empty market and a closed door must not look the same.
    ...(cards
      ? [
          `${cards} Anzeigen gelesen, davon nur solche geprüft, die höchstens ${days} Tage alt sind.`,
        ]
      : ['Keine einzige Anzeige gelesen: Der Lauf ist fehlgeschlagen und sagt nichts aus.']),
    ...(errors.length ? [`${errors.length} Seiten nicht lesbar.`] : []),
    '',
    ...(finds.length
      ? [
          '| Urteil | Art | Anzeige | Ort | Preis | Fläche | Höchstpreis |',
          '|---|---|---|---|---|---|---|',
          ...finds.map(line),
          '',
        ]
      : []),
    ...best.flatMap((f) => [
      `## ${f.offer.title.replace(/[|[\]]/g, ' ')}`,
      '',
      ...[...f.reasons, reviewLine(f.offer)].filter(Boolean).map((r) => `- ${r}`),
      '',
    ]),
    ...(best.length
      ? ['Vor einer Empfehlung: Prüfliste und unabhängige Gegenprüfung nach AGENTS.md.', '']
      : []),
    ...reviewedSection(turned_down).flatMap((part) => [part, '']),
  ].join('\n');
}
