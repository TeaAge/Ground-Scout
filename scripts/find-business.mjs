// npm run business [-- --budget 20000 --offers --dir ergebnis/firma]
// Compares small firms started with own labour; --offers also lists firms for sale (about 8 min).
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
    offers: { type: 'boolean', default: false },
    dir: { type: 'string', default: join('ergebnis', 'firma') },
  },
});
const { businessMarkdown, rankBusinesses } = await import('../src/service-business.mjs');
const { evaluateGuardian, guardianMarkdown } = await import('../src/legal-guardian.mjs');
const { boardMarkdown } = await import('../src/billboards.mjs');
const { boothMarkdown } = await import('../src/photo-booths.mjs');
const { stopsMarkdown } = await import('../src/motorhome-stops.mjs');
const { podMarkdown } = await import('../src/sleeping-pods.mjs');
const { findFirms, firmsMarkdown } = await import('../src/firm-offers.mjs');

const budget_eur = Number(values.budget);
const ideas = rankBusinesses({ budget_eur });
const data = { ideas, guardian: [1, 2].map((grade) => evaluateGuardian({ budget_eur, grade })) };
let report = `${businessMarkdown(ideas)}\n${boothMarkdown({ budget_eur })}\n\n${stopsMarkdown({ budget_eur })}\n\n${podMarkdown({ budget_eur })}\n\n${boardMarkdown({ budget_eur })}\n\n${guardianMarkdown({ budget_eur })}`;
if (values.offers) {
  data.offers = await findFirms({ budget_eur, classified: true });
  report += `\n${firmsMarkdown(data.offers)}`;
}
mkdirSync(values.dir, { recursive: true });
writeFileSync(join(values.dir, 'bericht.md'), report);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(data, null, 2));
console.log(report);
