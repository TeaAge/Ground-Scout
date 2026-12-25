// npm run gardens [-- --budget 30000 --pages 2 --dir ergebnis/gaerten --no-kleinanzeigen]
// Cheap garden plots in Baden-Württemberg on which the zoning plan allows a garden house, and in
// Thuringia, Brandenburg, Berlin and Saxony gardens measured against their land value zone.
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
    pages: { type: 'string', default: '2' },
    market: { type: 'string', default: join('ergebnis', 'markt', 'daten.json') },
    'no-kleinanzeigen': { type: 'boolean', default: false },
    // Requests per map service in this run; Saxony has its own lower limit.
    'max-map': { type: 'string', default: '100' },
    dir: { type: 'string', default: join('ergebnis', 'gaerten') },
  },
});
const { findGardens, gardensMarkdown } = await import('../src/garden-finder.mjs');
const { ZONE_LIMITS, ZONE_STATES } = await import('../src/zone-gardens.mjs');
const found = await findGardens({
  offers: existsSync(values.market) ? JSON.parse(readFileSync(values.market, 'utf8')).offers : [],
  states: ZONE_STATES,
  classified: !values['no-kleinanzeigen'],
  limits: { ...ZONE_LIMITS, per_host: Number(values['max-map']) },
  budget_eur: Number(values.budget),
  pages: Number(values.pages),
});
const { failedRun } = await import('../src/run-report.mjs');
if (!failedRun(found.cards || found.candidates.length || found.zones?.length, found.errors)) {
  const { readReviews, reviewedSection, splitReviewed } = await import('../src/lot-reviews.mjs');
  const { open, down } = splitReviewed(
    found.candidates,
    readReviews(join(values.dir, '..', 'pruefungen.json')),
    (c) => c.offer,
  );
  const report = [gardensMarkdown({ ...found, candidates: open }), ...reviewedSection(down)].join(
    '\n\n',
  );
  mkdirSync(values.dir, { recursive: true });
  writeFileSync(join(values.dir, 'bericht.md'), report);
  writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(found, null, 2));
  console.log(report);
}
