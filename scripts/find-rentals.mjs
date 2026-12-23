// npm run rental [-- --year 2026 --dir ergebnis/vermieten]
// Counts bookings in public calendars of renters and values the idea (about 4 min).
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
    year: { type: 'string', default: String(new Date().getUTCFullYear() - 1) },
    dir: { type: 'string', default: join('ergebnis', 'vermieten') },
  },
});
const { findRentals, rentalMarkdown } = await import('../src/rental-assets.mjs');
const found = await findRentals({ year: Number(values.year) });
const report = rentalMarkdown(found);
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(found, null, 2));
console.log(report);
