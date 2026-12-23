// npm run option [-- --budget 30000 --dir ergebnis/baurecht]
// Cheap gardens and meadows that could become building plots (about 10 min, at most once a day).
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
    dir: { type: 'string', default: join('ergebnis', 'baurecht') },
  },
});
const { findBuildingOptions, optionMarkdown } = await import('../src/building-option.mjs');
const found = await findBuildingOptions({ budget_eur: Number(values.budget) });
const report = optionMarkdown(found);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(found, null, 2));
console.log(report);
