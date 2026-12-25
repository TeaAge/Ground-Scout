// npm run tenders [-- --budget 30000 --dir ergebnis/bvvg]
// Land the federal agency BVVG sells by sealed bid, with the highest sensible bid (about 3 min).
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
    dir: { type: 'string', default: join('ergebnis', 'bvvg') },
  },
});
const { findTenders, tendersMarkdown } = await import('../src/state-tenders.mjs');
const data = join(values.dir, 'daten.json');
const earlier = existsSync(data)
  ? {
      at: statSync(data).mtime.toISOString().slice(0, 10),
      ...JSON.parse(readFileSync(data, 'utf8')),
    }
  : null;
const found = await findTenders({ budget_eur: Number(values.budget), earlier });
const report = tendersMarkdown(found);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(data, JSON.stringify(found, null, 2));
console.log(report);
