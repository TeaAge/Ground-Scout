// npm run auctions [-- --budget 25000 --dir ergebnis/versteigerung]
// Finds goods that authorities sell in series below what used ones are offered for.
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
    dir: { type: 'string', default: join('ergebnis', 'versteigerung') },
    budget: { type: 'string' },
  },
});
const budget_eur = values.budget == null ? Infinity : Number(values.budget);
if (!(budget_eur > 0)) throw new Error('--budget braucht einen Betrag in Euro.');
const { findGoods, goodsMarkdown } = await import('../src/auction-goods.mjs');

const memoryFile = join(values.dir, 'verlauf.json');
const memory = existsSync(memoryFile) ? JSON.parse(readFileSync(memoryFile, 'utf8')) : null;
const { memory: next, ...result } = await findGoods({ memory, budget_eur });
const report = goodsMarkdown(result);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(result, null, 2));
// VEBEG shows awards for ten weeks only: they are kept even when no advert could be read.
if (result.read.awards) writeFileSync(memoryFile, JSON.stringify(next));
console.log(report);
if (!result.read.ads || !result.read.awards) process.exitCode = 1;
