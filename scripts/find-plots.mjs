// npm run plots [-- --budget 30000 --pages 3 --dir ergebnis/bauplaetze]
// Cheap building plots checked against the official land value, slope and flood maps.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
    budget: { type: 'string', default: '30000' },
    pages: { type: 'string', default: '3' },
    dir: { type: 'string', default: join('ergebnis', 'bauplaetze') },
  },
});
const { findPlots, markNew, plotsMarkdown } = await import('../src/plot-finder.mjs');
const { configurePoints, POINT } = await import('../src/point-facts.mjs');
configurePoints({ per_day: POINT.others_per_day });
const found = await findPlots({
  budget_eur: Number(values.budget),
  pages: Number(values.pages),
});
const { failedRun } = await import('../src/run-report.mjs');
if (!failedRun(found.cards, found.errors)) {
  const data = join(values.dir, 'daten.json');
  const last = existsSync(data) ? JSON.parse(readFileSync(data, 'utf8')) : { candidates: [] };
  // Also what an earlier run saw: a source missing once must not make its old adverts new again.
  const known = [...new Set([...(last.known ?? []), ...last.candidates.map((c) => c.offer.url)])];
  found.candidates = markNew(
    found.candidates,
    known.map((url) => ({ offer: { url } })),
  );
  found.known = known.slice(-5000);
  const { readReviews, reviewedSection, splitReviewed } = await import('../src/lot-reviews.mjs');
  const { open, down } = splitReviewed(
    found.candidates,
    readReviews(join(values.dir, '..', 'pruefungen.json')),
    (c) => c.offer,
  );
  const report = [plotsMarkdown({ ...found, candidates: open }), ...reviewedSection(down)].join(
    '\n\n',
  );
  mkdirSync(values.dir, { recursive: true });
  writeFileSync(join(values.dir, 'bericht.md'), report);
  writeFileSync(data, JSON.stringify(found, null, 2));
  console.log(report);
}
