// npm run contracts [-- --months 3 --dir ergebnis/auftraege]
// Small public service contracts with few bidders, from official data (about 2 min).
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
    months: { type: 'string', default: '3' },
    dir: { type: 'string', default: join('ergebnis', 'auftraege') },
  },
});
const { findContracts, contractsMarkdown } = await import('../src/public-contracts.mjs');
const found = await findContracts({ count: Number(values.months) });
const report = contractsMarkdown(found);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(found, null, 2));
console.log(report);
