// npm run meadows [-- --budget 20000 --pages 2 --dir ergebnis/hundewiesen]
// Fenced dog meadows let by the hour: counted bookings and places to lease (about 1 min).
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
    pages: { type: 'string', default: '2' },
    dir: { type: 'string', default: join('ergebnis', 'hundewiesen') },
  },
});
const { COUNTED, countCalendars, findMeadows, meadowMarkdown } =
  await import('../src/dog-meadow.mjs');
const budget_eur = Number(values.budget);
const { counted, errors } = await countCalendars();
const [best, ...small] = counted.map((c) => c.per_month);
const counts = {
  best: best ?? COUNTED.best,
  small: small.every((n) => n != null)
    ? Math.round(small.reduce((a, b) => a + b, 0) / small.length)
    : COUNTED.small,
};
const found = await findMeadows({ pages: Number(values.pages), budget_eur, counts });
const all = [...errors, ...found.errors];
const report = meadowMarkdown({ counted, found, counts, errors: all, budget_eur });
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(
  join(values.dir, 'daten.json'),
  JSON.stringify({ counted, counts, ...found }, null, 2),
);
console.log(report);
