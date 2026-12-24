// npm run containers [-- --dir ergebnis/container]
// Finds used office and living containers cheap enough to clean up and resell.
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
  options: { dir: { type: 'string', default: join('ergebnis', 'container') } },
});
const { containersMarkdown, findContainers } = await import('../src/office-containers.mjs');

const seenFile = join(values.dir, 'gesehen.json');
const seen = existsSync(seenFile) ? JSON.parse(readFileSync(seenFile, 'utf8')) : [];
const result = await findContainers({ seen });
const report = containersMarkdown(result);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(result, null, 2));
if (result.read)
  writeFileSync(
    seenFile,
    JSON.stringify([...new Set([...seen, ...result.offers.map((o) => o.id)])]),
  );
console.log(report);
if (!result.read) process.exitCode = 1;
