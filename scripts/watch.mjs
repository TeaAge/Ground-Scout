// npm run watch [-- --budget 30000 --days 3 --dir ergebnis/neu]
// Daily look at new plots and gardens. Remembers what it reported if the folder is kept; without
// that memory the age of the adverts decides.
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
    days: { type: 'string', default: '3' },
    dir: { type: 'string', default: join('ergebnis', 'neu') },
  },
});
const { watch, watchMarkdown } = await import('../src/watch.mjs');
const { readReviews } = await import('../src/lot-reviews.mjs');
const { configurePoints, POINT } = await import('../src/point-facts.mjs');
configurePoints({ per_day: POINT.others_per_day });
const memory = join(values.dir, 'gemeldet.json');
const known = existsSync(memory) ? JSON.parse(readFileSync(memory, 'utf8')) : [];
const found = await watch({
  budget_eur: Number(values.budget),
  days: Number(values.days),
  known,
  reviews: readReviews(join('ergebnis', 'pruefungen.json')),
});
const report = watchMarkdown(found);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(found, null, 2));
writeFileSync(
  memory,
  JSON.stringify([...new Set([...known, ...found.finds.map((f) => f.offer.url)])]),
);
console.log(report);
if (!found.cards) process.exitCode = 1;
