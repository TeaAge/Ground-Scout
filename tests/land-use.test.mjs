import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCourtLot } from '../src/court-flats.mjs';
import { parsePlotLot } from '../src/court-plots.mjs';
import {
  evaluateYard,
  parseYardLot,
  requiredRent,
  yardRentYear,
  yardRents,
} from '../src/court-yards.mjs';
import { evaluateHarvestGarden, harvestField } from '../src/harvest-garden.mjs';
import {
  cardArea,
  fieldPages,
  findLandUse,
  judgeField,
  landUseMarkdown,
  nearestTown,
} from '../src/land-use.mjs';

const item = (over = {}) => ({
  id: 'a',
  slug: '0001K0001-2026-amtsgericht-beispiel',
  aktenzeichen: '0001 K 0001/ 2026',
  gericht: 'Amtsgericht Beispiel',
  bundesland: 'hessen',
  termin: '2027-03-24T09:00:00.000Z',
  objektart: 'land- und forstwirtschaftlich genutztes Grundstück',
  titel: 'Ackerland',
  detaillierteBeschreibung: 'Ackerland, 3.000 qm',
  plz: '34117',
  ort: 'Kassel',
  location: { x: 9.55, y: 51.3 },
  verkehrswertCent: 700000,
  grundstueckQm: '3000.00',
  fotoUrls: [],
  ...over,
});

test('a pick-your-own garden earns little by the hour, and an empty one loses money', () => {
  const m = evaluateHarvestGarden({ price_eur: 7000, area_m2: 3000, state: 'he' });
  assert.equal(m.base.plots, 40);
  assert.equal(evaluateHarvestGarden({ price_eur: 7000, area_m2: 9000 }).base.plots, 40);
  // 40 plots of 45 m², 55 % let: 990 m² * 3.75 = 3,713; less 792 and 1,700 = 1,221 in 206 hours.
  assert.equal(m.base.capital_eur, 7000 + 660 + 4500);
  assert.equal(m.base.income_eur_year, 3713);
  assert.equal(m.base.surplus_eur_year, 1221);
  assert.equal(m.base.hours_year, 206);
  assert.equal(m.base.eur_per_hour, 5.92);
  // 45 % let: 3,038 - 648 - 1,700; (140 + 3 * 18) * 1.2 hours.
  assert.equal(m.stress.surplus_eur_year, 690);
  assert.equal(m.stress.hours_year, 233);
  // 15 % let: 1,013 - 216 - 1,700. The loss exceeds the money planned, as the setup runs over.
  assert.equal(m.severe.surplus_eur_year, -903);
  assert.equal(m.worst_loss_eur, 12862);
  // Paid at 25 EUR an hour, nothing is left for the capital: the report must not call it passive.
  assert.equal(m.verdict, 'REJECT');
  const dear = evaluateHarvestGarden({ price_eur: 24000, area_m2: 3000, budget_eur: 25000 });
  assert.match(dear.reasons.join(' '), /über Budget/);
});

test('the model stays below the measured farm near Kassel', () => {
  // 78 plots of 80 m² earned 18,720 EUR with 192 hours; a beginner must not beat that.
  const m = evaluateHarvestGarden({ price_eur: 10000, area_m2: 9600, season_price_m2: 3 });
  const farm = (18720 - 4174 - 371) / 192;
  assert.ok(m.base.eur_per_hour < farm);
  assert.ok(m.base.income_eur_year < 18720);
});

test('fields: whole parcels of the right size, with the usual traps named', () => {
  const field = (over) =>
    harvestField({ title: 'Ackerland', text: '', area_m2: 3000, price_eur: 7000, ...over });
  assert.deepEqual(field({}), { faults: [] });
  assert.equal(field({ area_m2: 900 }), null);
  assert.equal(field({ title: 'Suche Ackerland' }), null);
  assert.equal(field({ title: 'Eigentumswohnung', text: 'Acker' }), null);
  assert.equal(field({ title: 'Waldgrundstück mit Wiese' }), null);
  assert.deepEqual(
    field({ title: 'land- und forstwirtschaftlich genutztes Grundstück' }).faults,
    [],
  );
  assert.match(field({ text: 'Verkaufe mein Erbengemeinschaft 50% Anteil' }).faults[0], /Anteil/);
  assert.match(field({ text: 'Die Fläche ist verpachtet.' }).faults[0], /Verpachtet/);
  assert.deepEqual(field({ text: 'Die Fläche ist nicht verpachtet.' }).faults, []);
  assert.match(field({ title: 'Grünland am Ortsrand' }).faults[0], /Umpflügen/);
  assert.match(field({ price_eur: 850, area_m2: 8000 }).faults[0], /Pacht/);
  assert.match(field({ text: 'Ohne eigene Zuwegung.' }).faults[0], /Zufahrt/);
  const partition = (text) => field({ text }).faults.some((f) => /§ 183 ZVG/.test(f));
  assert.equal(partition('Zur Aufhebung der Gemeinschaft. Die Fläche ist verpachtet.'), true);
  assert.equal(partition('Teilungsversteigerung, ein Pächter nutzt den Acker.'), true);
  assert.equal(partition('Teilungsversteigerung. Die Fläche ist nicht verpachtet.'), false);
  assert.equal(partition('Die Fläche ist verpachtet.'), false);
});

test('towns: only fields within reach of enough people count', () => {
  assert.equal(nearestTown({ latitude: 51.3, longitude: 9.55 }).name, 'Kassel');
  assert.equal(nearestTown({ latitude: 53.3, longitude: 12.2 }), null);
  assert.equal(nearestTown({}), null);
});

test('list pages keep to the first pages and read sizes from the text', () => {
  const urls = fieldPages(1);
  assert.ok(urls.length >= 60);
  assert.ok(
    urls.every((u) => /^https:\/\/www\.kleinanzeigen\.de\/s-grundstuecke-garten\//.test(u)),
  );
  assert.ok(urls.every((u) => !u.includes('preis:')));
  assert.equal(cardArea({ text: 'Acker 1,5 ha zu verkaufen' }), 15000);
  assert.equal(cardArea({ text: 'Wiese 2.097 m² bei Hanau' }), 2097);
  assert.equal(cardArea({ text: 'ohne Angabe' }), null);
});

test('yards: own land yes, shares and tainted ground no', () => {
  const read = (over) => parseYardLot(parseCourtLot(item(over)));
  const yard = read({
    objektart: 'gewerblich genutztes Grundstück, Lagerplatz',
    detaillierteBeschreibung: 'Lagerplatz mit baufälligem Schuppen',
    grundstueckQm: '1154.00',
    verkehrswertCent: 1800000,
  });
  assert.equal(yard.kind, 'yard');
  assert.equal(yard.ruin, true);
  assert.deepEqual(yard.faults, []);
  assert.equal(read({ objektart: 'Garage (Teileigentum)' }).kind, null);
  assert.equal(read({ objektart: 'Grundstück mit Doppelgarage' }).kind, 'garage');
  assert.match(
    read({
      objektart: 'Lagerplatz',
      detaillierteBeschreibung: 'ehemaliger Schrottplatz',
    }).faults.join(),
    /Altlasten/,
  );
  assert.equal(read({}).kind, null);
});

test('a yard passes only at a price its rent can carry', () => {
  const input = {
    price_eur: 18000,
    rent_eur_year: yardRentYear(1154),
    resale_eur: 15300,
    state: 'nw',
    setup_eur: 5000,
  };
  const m = evaluateYard(input);
  assert.equal(m.verdict, 'REJECT');
  assert.ok(m.max_purchase_price_eur < 9000);
  assert.ok(m.severe.profit_after_tax_eur < 0);
  const needed = requiredRent(input);
  assert.ok(needed > input.rent_eur_year * 2);
  const paid = evaluateYard({ ...input, rent_eur_year: needed, budget_eur: 40000 });
  assert.equal(paid.verdict, 'PASS');
});

test('yard rents ignore halls, wanted ads and prices per square metre are read as such', () => {
  const r = yardRents([
    { title: 'Lagerplatz zu vermieten', price_eur: 300, area_m2: 300 },
    { title: 'Freifläche als Lager', price_eur: 2, area_m2: 1000 },
    { title: 'Suche Lagerplatz', price_eur: 100, area_m2: 500 },
    { title: 'Halle mit Freifläche', price_eur: 900, area_m2: 500 },
  ]);
  assert.deepEqual(
    r.rents.map((x) => x.eur_m2),
    [1, 2],
  );
});

test('a plot "for a detached house" is land, not a house', () => {
  const read = (text) =>
    parsePlotLot(
      parseCourtLot(item({ objektart: 'unbebautes Grundstück', detaillierteBeschreibung: text })),
    );
  assert.equal(
    read('unbebautes Grundstück / Bauplatz für ein Einfamilienhaus (baureifes Land)').is_plot,
    true,
  );
  assert.equal(read('Bauplatz, daneben Einfamilienhaus mit Anbau').is_plot, false);
  const flood = (text) => read(text).faults.some((f) => /§ 78 WHG/.test(f));
  assert.equal(flood('Bauplatz im Überschwemmungsgebiet der Pfieffe'), true);
  assert.equal(flood('Bauplatz, jegliche Art von Bebauung ist unzulässig'), true);
  assert.equal(flood('Bauplatz, liegt nicht im Überschwemmungsgebiet'), false);
});

test('the whole run works without the internet and writes a readable report', async () => {
  const feed = {
    items: [
      item(),
      item({
        id: 'b',
        slug: '0002K0002-2026-amtsgericht-beispiel',
        objektart: 'Lagerplatz',
        detaillierteBeschreibung: 'Lagerplatz',
        grundstueckQm: '1154.00',
        verkehrswertCent: 1800000,
      }),
    ],
    totalCount: 2,
    hasMore: false,
  };
  const card = {
    id: '3500000000',
    url: 'https://example.org/acker',
    title: 'Ackerland zu verkaufen',
    text: 'Ackerland 4.224 m²',
    price_eur: 8000,
    area_m2: null,
    location: '34117 Kassel',
    state: 'he',
    latitude: 51.31,
    longitude: 9.5,
  };
  const reader = async (urls) =>
    urls.length === 1 && urls[0] === card.url
      ? { pages: [{ url: card.url, value: { text: '50 % Anteil an Ackerland' } }], errors: [] }
      : {
          pages: [{ url: 'liste', value: [card] }],
          errors: [{ url: 'https://example.org/x', error: 'HTTP 500' }],
        };
  const found = await findLandUse({
    fetcher: async () => ({ text: JSON.stringify(feed) }),
    reader,
    pauseMs: 0,
  });
  assert.equal(found.fields.length, 2);
  // Under the cautious assumptions no field reaches 15 EUR an hour.
  assert.equal(found.fields[0].verdict, 'erst klären');
  assert.equal(found.fields[1].verdict, 'abgelehnt');
  assert.equal(found.yards.length, 1);
  const report = landUseMarkdown(found);
  assert.match(report, /keine passive Geldanlage/);
  assert.match(report, /Pachten besser als Kaufen/);
  assert.match(report, /§ 183 ZVG/);
  assert.match(report, /Kassel/);
  assert.match(report, /HTTP 500/);
  assert.doesNotMatch(report, /undefined|NaN/);
});

test('a field too dear for the budget is turned down', () => {
  const f = judgeField({ price_eur: 24000, area_m2: 3000, state: 'he', faults: [] });
  assert.equal(f.verdict, 'abgelehnt');
});

test('a village of the same name near another town is not the lot', async () => {
  const at = (n, plz, ort) =>
    item({
      id: String(n),
      slug: `000${n}K0001-2026-amtsgericht-bayreuth`,
      bundesland: 'bayern',
      plz,
      ort,
      location: null,
    });
  const items = [
    at(1, '95444', 'Bayreuth'),
    at(2, '95445', 'Bayreuth'),
    at(3, '95447', 'Bayreuth'),
    // The site looked "Pettendorf" up by name and found the one near Regensburg.
    { ...at(4, null, 'Pettendorf'), location: { x: 12.0, y: 49.06 } },
    // A postcode in another state than the court.
    at(5, '42399', 'Wuppertal'),
  ];
  const { fields } = await findLandUse({
    fetcher: async () => ({ text: JSON.stringify({ items, totalPages: 1, total: items.length }) }),
    reader: async () => ({ pages: [], errors: [] }),
    pauseMs: 0,
  });
  assert.deepEqual([...new Set(fields.map((f) => f.town.name ?? f.town))], ['Bayreuth']);
  assert.equal(fields.length, 3);
});
