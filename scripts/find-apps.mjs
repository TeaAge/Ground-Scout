// npm run apps [-- --budget 20000 --dir ergebnis/programme]
// Judges small online programs for sale whose revenue is read from the payment provider.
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
    dir: { type: 'string', default: join('ergebnis', 'programme') },
  },
});
const { fetchPublic } = await import('../src/network.mjs');
const { appsMarkdown, findApps } = await import('../src/app-offers.mjs');

const rates = (await fetchPublic('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'))
  .text;
const usd = Number(/currency='USD' rate='([\d.]+)'/.exec(rates)?.[1]);
if (!usd) throw new Error('Der Dollarkurs der EZB war nicht lesbar.');
const result = await findApps({ budget_eur: Number(values.budget), usd_eur: 1 / usd });
const report = appsMarkdown(result);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(result, null, 2));
console.log(report);
if (!result.read) process.exitCode = 1;
