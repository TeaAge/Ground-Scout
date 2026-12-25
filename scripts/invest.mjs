// npm run invest [-- --budget 30000 --only auction_land,plot_offers --dir ordner]
// One run for agents: searches for land, writes the report, the data and an aerial picture per
// candidate with the parcel outlined, and prints what to do next.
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
    budget: { type: 'string', default: '30000' },
    only: { type: 'string', default: 'auction_land' },
    dir: { type: 'string' },
  },
});
values.dir ??= join('ergebnis', values.only.replaceAll(',', '-'));
const { huntInvestments, huntMarkdown } = await import('../src/investment-hunt.mjs');
const { fetchPublic, fetchData } = await import('../src/network.mjs');
const { CADASTRE, parcelsURL, readParcels } = await import('../src/cadastre.mjs');

const result = await huntInvestments({
  budget_eur: Number(values.budget),
  strategies: values.only.split(','),
});
// Lots turned down by hand leave the report; the data keeps them.
const { readReviews, reviewedSection, splitReviewed } = await import('../src/lot-reviews.mjs');
const { open, down } = splitReviewed(
  result.candidates,
  readReviews(join(values.dir, '..', 'pruefungen.json')),
);
mkdirSync(values.dir, { recursive: true });
writeFileSync(
  join(values.dir, 'bericht.md'),
  [huntMarkdown({ ...result, candidates: open }), ...reviewedSection(down)].join('\n\n'),
);
writeFileSync(join(values.dir, 'daten.json'), JSON.stringify(result, null, 2));

// Numbers repeat in every district.
const id = (p) => `${p.district}|${p.section}|${p.number}`;
const worth = result.candidates.filter((c) =>
  ['PASS', 'AFTER_APPROVAL', 'BID_LIMIT', 'MARGINAL'].includes(c.verdict),
);
for (const c of worth) {
  const cadastre = c.evidence?.cadastre;
  if (!cadastre) continue;
  const state = Object.keys(CADASTRE).find((k) =>
    cadastre.picture.url.startsWith(CADASTRE[k].picture[0]),
  );
  try {
    // The text reader refuses images, so the rule is checked here.
    const picture = await fetchData(cadastre.picture.url, { signal: AbortSignal.timeout(30000) });
    if (!/^image\//.test(picture.headers.get('content-type') ?? ''))
      throw new Error(`HTTP ${picture.status}, kein Bild`);
    const bytes = new Uint8Array(await picture.arrayBuffer());
    const [x0, y0, x1, y1] = cadastre.picture.box;
    const middle = [(x0 + x1) / 2, (y0 + y1) / 2];
    const { text } = await fetchPublic(parcelsURL(state, middle), { max_bytes: 20000000 });
    const scale = cadastre.picture.pixels / (x1 - x0);
    const own = new Set(cadastre.parcels.map(id));
    const lines = readParcels(text)
      .filter((p) => own.has(id(p)))
      .flatMap((p) => p.rings)
      .map(
        (r) =>
          `<polygon points="${r.map(([x, y]) => `${((x - x0) * scale).toFixed(1)},${((y1 - y) * scale).toFixed(1)}`).join(' ')}" fill="none" stroke="red" stroke-width="4"/>`,
      );
    writeFileSync(join(values.dir, `${c.offer.id}.png`), bytes);
    writeFileSync(
      join(values.dir, `${c.offer.id}.svg`),
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cadastre.picture.pixels} ${cadastre.picture.pixels}"><image width="100%" height="100%" href="data:image/png;base64,${Buffer.from(bytes).toString('base64')}"/>${lines.join('')}</svg>`,
    );
  } catch (e) {
    console.error(`Luftbild ${c.offer.id}: ${e.message}`);
  }
}

console.log(`Bericht: ${join(values.dir, 'bericht.md')}`);
for (const c of worth)
  console.log(
    `${c.verdict}: ${c.title}, ${c.location}, Preis ${c.price_eur} €, höchstens ${c.max_price_eur ?? '–'} €\n  ${c.url}`,
  );
if (!worth.length)
  console.log('Kein Angebot erfüllt die Regel. Nichts empfehlen, was abgelehnt wurde.');
for (const [name, s] of Object.entries(result.searched))
  if (s.errors)
    console.log(
      `Achtung: ${name} hatte ${s.errors} Lesefehler. Dort können Angebote fehlen, Lauf später wiederholen.`,
    );
console.log('Nächster Schritt: AGENTS.md, Abschnitt "Gegenprüfung". Ohne sie keine Empfehlung.');
