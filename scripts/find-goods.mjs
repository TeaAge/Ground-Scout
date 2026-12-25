// npm run goods [-- --budget 25000 --dir ergebnis/sachwerte]
// Used vehicles and machines: VEBEG awards and open lots against advert prices (about 2 min).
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
    dir: { type: 'string', default: join('ergebnis', 'sachwerte') },
  },
});
const { findGoods, goodsMarkdown } = await import('../src/goods-resale.mjs');
const found = await findGoods({ budget_eur: Number(values.budget) });
const { failedRun } = await import('../src/run-report.mjs');
if (!failedRun(found.sales || found.open_lots, found.errors)) {
  const report = goodsMarkdown(found);
  mkdirSync(values.dir, { recursive: true });
  writeFileSync(join(values.dir, 'bericht.md'), report);
  writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(found, null, 2));
  console.log(report);
}
