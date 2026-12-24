// npm run landuse [-- --budget 25000 --pages 2 --dir ergebnis/landnutzung]
// Fields near towns for a pick-your-own garden, and yards from forced sales to let.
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
    budget: { type: 'string', default: '25000' },
    pages: { type: 'string', default: '2' },
    dir: { type: 'string', default: join('ergebnis', 'landnutzung') },
  },
});
const { findLandUse, landUseMarkdown } = await import('../src/land-use.mjs');
const found = await findLandUse({
  budget_eur: Number(values.budget),
  pages: Number(values.pages),
});
const report = landUseMarkdown(found);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(found, null, 2));
console.log(report);
