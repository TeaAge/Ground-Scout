// npm run parking [-- --budget 25000 --pages 3 --dir ergebnis/stellplaetze]
// Garages and parking spaces for sale whose advert names the rent, with the price that pays.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
    pages: { type: 'string', default: '3' },
    dir: { type: 'string', default: join('ergebnis', 'stellplaetze') },
  },
});
const { findParking, parkingMarkdown, sparkasseParking } =
  await import('../src/parking-finder.mjs');
const data = join(values.dir, 'daten.json');
const earlier = existsSync(data)
  ? {
      ...JSON.parse(readFileSync(data, 'utf8')),
      at: statSync(data).mtime.toISOString().slice(0, 10),
    }
  : null;
const found = await findParking({
  budget_eur: Number(values.budget),
  pages: Number(values.pages),
  earlier,
  sparkasse: sparkasseParking,
});
const { readReviews, reviewedSection, splitReviewed } = await import('../src/lot-reviews.mjs');
const { open, down } = splitReviewed(
  found.offers,
  readReviews(join(values.dir, '..', 'pruefungen.json')),
);
const report = [parkingMarkdown({ ...found, offers: open }), ...reviewedSection(down)].join('\n\n');
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(data, JSON.stringify(found, null, 2));
console.log(report);
