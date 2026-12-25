// npm run services: asks every map service once where the answer is known to exist.
import { spawnSync } from 'node:child_process';

if ((process.env.HTTPS_PROXY || process.env.https_proxy) && !process.env.NODE_USE_ENV_PROXY) {
  // Node reads this switch only at start.
  const again = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' },
  });
  process.exit(again.status ?? 1);
}

const { fetchPublic } = await import('../src/network.mjs');
const { checkServices, servicesText } = await import('../src/service-check.mjs');

const rows = await checkServices(fetchPublic);
console.log(servicesText(rows));
const broken = rows.filter((r) => !r.ok);
console.log(
  broken.length
    ? `\n${broken.length} von ${rows.length} Abfragen ohne Ergebnis: Was sie prüfen, gilt in diesen Ländern als ungeprüft.`
    : '\nAlle Dienste antworten.',
);
process.exit(0);
