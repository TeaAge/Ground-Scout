// npm run parking [-- --budget 20000 --pages 3 --share 0.5 --dir ergebnis/stellplaetze]
// Empty ground paired with what places for caravans and motorhomes cost nearby (about 2 min).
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
    budget: { type: 'string', default: '20000' },
    pages: { type: 'string', default: '3' },
    dir: { type: 'string', default: join('ergebnis', 'stellplaetze') },
    share: { type: 'string', default: '0.5' },
  },
});
const { findParking, parkingMarkdown } = await import('../src/vehicle-yard.mjs');
const budget_eur = Number(values.budget);
const found = await findParking({
  pages: Number(values.pages),
  owner_share: Number(values.share),
  budget_eur,
});
const report = parkingMarkdown(found, { budget_eur });
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(found, null, 2));
console.log(report);
