// npm run market [-- --budget 25000 --check 60 --dir ergebnis/markt]
// Many plot sources in one run, merged and checked as far as the data allows.
// --stored judges the offers of the last run again, without any request.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

if ((process.env.HTTPS_PROXY || process.env.https_proxy) && !process.env.NODE_USE_ENV_PROXY) {
  // Node reads this switch only at start.
  const again = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' },
  });
  process.exit(again.status ?? 1);
}

const { values } = parseArgs({
  options: {
    budget: { type: 'string', default: '25000' },
    check: { type: 'string', default: '60' },
    dir: { type: 'string', default: join('ergebnis', 'markt') },
    stored: { type: 'boolean', default: false },
  },
});
const {
  applyCoarseSlope,
  finishOffers,
  houseStands,
  keptPoints,
  repeatHints,
  salesLots,
  scanMarket,
  markNew,
  marketMarkdown,
  mergeOffers,
  namedFailures,
  refitKind,
} = await import('../src/market-scan.mjs');
const { applyDocument } = await import('../src/court-documents.mjs');
const { collect, runningLot } = await import('../src/diia-sales.mjs');
const { rejudge } = await import('../src/auction-parcels.mjs');
const {
  applyReviews,
  bearable,
  bearableSection,
  readReviews,
  reviewedSection,
  splitReviewed,
  turnedDown,
} = await import('../src/lot-reviews.mjs');
const { courtDays } = await import('../src/court-days.mjs');
const { marketShort } = await import('../src/market-short.mjs');
const { marketQuestions, readParking } = await import('../src/market-questions.mjs');
const data = join(values.dir, 'daten.json');
const last = existsSync(data) ? JSON.parse(readFileSync(data, 'utf8')) : null;
const earlier = last?.offers ?? [];
const earlierCourt = last?.court_above ?? [];
// Real auction results grow here from run to run.
const salesFile = join(values.dir, '..', 'zuschlaege', 'diia.json');
const sales = existsSync(salesFile) ? JSON.parse(readFileSync(salesFile, 'utf8')) : { lots: {} };
if (values.stored && !last) throw new Error(`Kein früherer Lauf in ${values.dir}.`);
if (values.stored) {
  // Stored parcel checks and offers are judged again by today's rules.
  collect(sales, last.offers.map(runningLot));
  // Lots whose text says a house stands there are no offers any more.
  last.offers = mergeOffers(last.offers.filter((o) => !houseStands(o.text)));
  namedFailures(last.offers, last.errors ?? []);
  // Court lots above the budget: copies are joined and their parcel checks judged again.
  last.court_above = mergeOffers(last.court_above ?? []);
  for (const o of last.court_above) {
    rejudge(o, { budget_eur: last.budget_eur });
    applyDocument(o);
  }
  for (const list of [last.offers, last.court_lapsed ?? []]) {
    for (const o of list) {
      refitKind(o);
      rejudge(o, { budget_eur: last.budget_eur });
      if (o.slope_coarse_pct != null) applyCoarseSlope(o, o.slope_coarse_pct);
    }
    repeatHints(list, sales);
    finishOffers(list, salesLots(sales));
    const day = last.scanned_at ?? new Date().toISOString().slice(0, 10);
    keptPoints(list, day, last.budget_eur);
    finishOffers(list, salesLots(sales));
  }
}
const base = join(values.dir, '..');
const reviews = readReviews(join(base, 'pruefungen.json'));
const found = values.stored
  ? last
  : await scanMarket({
      sales,
      reviews,
      budget_eur: Number(values.budget),
      check: Number(values.check),
      earlier,
      earlier_court: earlierCourt,
      earlier_lapsed: last?.court_lapsed ?? [],
      earlier_pages: last?.zvnow_pages ?? {},
      postcodes: last?.postcodes ?? {},
      earlier_budget: last?.budget_eur,
      earlier_at: last
        ? (last.scanned_at ?? statSync(data).mtime.toISOString().slice(0, 10))
        : null,
      log: (line) => console.error(line),
    });
if (!values.stored) found.offers = markNew(found.offers, earlier);
// Results of the investment searches beside this report (ergebnis/<search>/daten.json).
const runs = readdirSync(existsSync(base) ? base : '.', { withFileTypes: true }).flatMap((dir) => {
  const file = join(base, dir.name, 'daten.json');
  if (!dir.isDirectory() || !existsSync(file)) return [];
  const run = JSON.parse(readFileSync(file, 'utf8'));
  return run.candidates?.some?.((c) => c.strategy)
    ? [{ date: statSync(file).mtime.toISOString(), candidates: run.candidates }]
    : [];
});
// Lots turned down by hand leave the lists; the data keeps them.
for (const list of [found.offers, found.court_lapsed ?? [], found.court_above ?? []])
  applyReviews(list, reviews);
const open = {
  ...found,
  offers: found.offers.filter((o) => !turnedDown(o)),
  court_lapsed: found.court_lapsed?.filter((o) => !turnedDown(o)),
};
// All court days with several fitting lots; the reports show only the first.
found.court_days = courtDays(open);
open.court_days = found.court_days;
const down = [];
const elsewhere = [];
const bvvg = join(base, 'bvvg', 'daten.json');
if (existsSync(bvvg)) {
  const read_at = statSync(bvvg).mtime.toISOString().slice(0, 10);
  for (const { url } of JSON.parse(readFileSync(bvvg, 'utf8')).tenders ?? [])
    elsewhere.push({ url, read_at });
}
for (const run of runs) {
  const split = splitReviewed(run.candidates, reviews);
  elsewhere.push(...run.candidates.map((c) => ({ ...c, read_at: run.date.slice(0, 10) })));
  // What an independent check still supports stands at the top with its price.
  run.candidates = split.open.filter((c) => !bearable(c.review));
  down.push(...split.down);
}
const checked = bearableSection(
  reviews,
  [...found.offers, ...(found.court_lapsed ?? []), ...(found.court_above ?? [])],
  new Date().toISOString().slice(0, 10),
  elsewhere,
);
// Behind the opening lines, before the first list.
const lead = (text) => {
  const at = text.indexOf('\n## ');
  return checked.length && at > 0
    ? `${text.slice(0, at).trimEnd()}\n\n${checked.join('\n\n')}\n${text.slice(at)}`
    : text;
};
const report = [
  lead(marketMarkdown(open, runs)),
  ...reviewedSection([
    ...new Map(
      [...found.offers, ...(found.court_lapsed ?? []), ...down].map((o) => [o.url, o]),
    ).values(),
  ]),
].join('\n\n');
mkdirSync(values.dir, { recursive: true });
mkdirSync(join(salesFile, '..'), { recursive: true });
writeFileSync(salesFile, JSON.stringify(sales, null, 1));
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'kurz.md'), lead(marketShort(open, runs)));
const parking = readParking(join(base, 'stellplaetze', 'daten.json'));
writeFileSync(join(values.dir, 'fragen.md'), marketQuestions(open, { parking }));
// What was left out stands in its own file.
const { dropped, ...kept } = found;
if (dropped) writeFileSync(join(values.dir, 'verworfen.json'), JSON.stringify(dropped, null, 2));
writeFileSync(data, JSON.stringify(kept, null, 2));
console.log(report.split('\n## ')[0]);
console.log(`\nBericht: ${join(values.dir, 'bericht.md')}`);
