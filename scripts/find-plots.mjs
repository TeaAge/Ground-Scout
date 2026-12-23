// npm run plots [-- --budget 30000 --pages 3 --dir ergebnis/bauplaetze]
// Cheap building plots checked against the official land value, slope and flood maps.
import { mkdirSync, writeFileSync } from 'node:fs';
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
const { findPlots, plotsMarkdown } = await import('../src/plot-finder.mjs');
const found = await findPlots({
  budget_eur: Number(values.budget),
  pages: Number(values.pages),
});
const report = plotsMarkdown(found);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(found, null, 2));
console.log(report);
