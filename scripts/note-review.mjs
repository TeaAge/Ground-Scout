// npm run reviewed -- <Link> --max 2500 --note "Ortswert nur 0,90 €/m²"
// Keeps the outcome of a check by hand; without a link it lists what is kept.
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { noteReview, readReviews } from '../src/lot-reviews.mjs';
import { germanDay } from '../src/point-facts.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    max: { type: 'string' },
    note: { type: 'string' },
    // Only after an independent check: gut, nicht schlecht or schlecht at the price in --max.
    verdict: { type: 'string' },
    // The checker's estimate in percent that a bid at --max wins.
    chance: { type: 'string' },
    until: { type: 'string' },
    place: { type: 'string' },
    file: { type: 'string', default: join('ergebnis', 'pruefungen.json') },
  },
});
const reviews = positionals.length
  ? noteReview(values.file, {
      url: positionals[0],
      max_eur: values.max == null ? NaN : Number(values.max),
      note: values.note,
      date: germanDay(),
      ...(values.verdict && { verdict: values.verdict }),
      ...(values.chance != null && { chance_pct: Number(values.chance) }),
      ...(values.until && { until: values.until }),
      ...(values.place && { place: values.place }),
    })
  : readReviews(values.file);
for (const r of reviews) console.log(`${r.date}  höchstens ${r.max_eur} €  ${r.url}  ${r.note}`);
