// npm run gaps [-- --budget 30000 --dir ergebnis/gerichtslose]
// Finds land in forced sales that is worth more than the court says, and lots without a lowest bid.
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
    dir: { type: 'string', default: join('ergebnis', 'gerichtslose') },
  },
});
const { findGaps, gapsMarkdown } = await import('../src/court-gaps.mjs');
const { configurePoints, POINT } = await import('../src/point-facts.mjs');
const { readReviews, reviewedSection, reviewLine, splitReviewed } =
  await import('../src/lot-reviews.mjs');
configurePoints({ per_day: POINT.others_per_day });

const seenFile = join(values.dir, 'gesehen.json');
const seen = existsSync(seenFile) ? JSON.parse(readFileSync(seenFile, 'utf8')) : [];
const result = await findGaps({ budget_eur: Number(values.budget), seen });
// Lots turned down by hand leave the list, as in the other searches.
for (const { lot } of result.candidates)
  Object.assign(lot, {
    price_eur: lot.valuation_eur,
    price_kind: 'verkehrswert',
    note: lot.limits_lapsed ? 'Wertgrenzen laut Quelle weggefallen.' : '',
  });
const { open, down } = splitReviewed(
  result.candidates,
  readReviews(join('ergebnis', 'pruefungen.json')),
  (c) => c.lot,
);
// A lot without a lowest bid stays open; what the last check found is said with it.
for (const c of open) c.reasons.push(...[reviewLine(c.lot)].filter(Boolean));
const report = [gapsMarkdown({ ...result, candidates: open }), ...reviewedSection(down)].join(
  '\n\n',
);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(result, null, 2));
if (result.read)
  writeFileSync(
    seenFile,
    JSON.stringify([...new Set([...seen, ...result.candidates.map((c) => c.mark)])]),
  );
console.log(report);
if (!result.read) process.exitCode = 1;
