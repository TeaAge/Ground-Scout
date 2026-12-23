import assert from 'node:assert/strict';
import test from 'node:test';
import { toUTM33 } from '../src/cadastre.mjs';
import {
  creditsMarkdown,
  developerProjects,
  disturbance,
  evaluateCredits,
  findCredits,
  readRegister,
  saleSpeed,
} from '../src/eco-credits.mjs';

const today = new Date('2026-12-01');
const entry = (id, total, left, year, kontakt = id, status = 'anerkannt') => ({
  properties: {
    oek_reg_nr: id,
    kontakt,
    status,
    genehmigung: `${year}-12-01`,
    fae_gesamt: total,
    fae_verfuegbar: left,
  },
});
const register = (features) => JSON.stringify({ features });

test('an account with several plots counts once and names are dropped', () => {
  const list = readRegister(
    register([
      entry('A-1', 40000, 20000, 2022, 'Erika Muster'),
      entry('A-1', 40000, 20000, 2022, 'Erika Muster'),
      entry('A-2', 40000, 0, 2022, 'x', 'beantragt'),
    ]),
    today,
  );
  assert.equal(list.length, 1);
  assert.equal(list[0].sold, 20000);
  assert.ok(!JSON.stringify(list).includes('Muster'));
});

test('sale speed ignores agencies, new accounts and other sizes', () => {
  const list = readRegister(
    register([
      entry('S-1', 40000, 40000, 2022),
      entry('S-2', 40000, 20000, 2022),
      entry('S-3', 40000, 0, 2022),
      entry('NEW', 40000, 40000, 2026),
      entry('BIG', 900000, 0, 2022),
      ...[1, 2, 3, 4, 5].map((i) => entry(`AG-${i}`, 40000, 0, 2023, 'Agentur')),
    ]),
    today,
  );
  const speed = saleSpeed(list, 40000);
  assert.equal(speed.accounts, 3);
  assert.equal(speed.weak, 0);
  assert.ok(Math.abs(speed.median - 5000) < 10);
  assert.equal(speed.unsold_pct, 33);
});

const box = (x, y, w, h) => [
  [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
    [x, y],
  ],
];
test('a road and a house nearby lower the credits', () => {
  const own = [{ number: '1', section: '1', uses: [], rings: box(0, 0, 100, 400) }];
  const road = {
    number: '2',
    section: '1',
    uses: [{ use: 'Straßenverkehr', area_m2: 900 }],
    rings: box(0, -10, 100, 10),
  };
  const house = { ...road, number: '3', uses: [{ use: 'Wohnbaufläche', area_m2: 900 }] };
  assert.equal(disturbance(own, own), 1);
  const byRoad = disturbance(own, [...own, road]);
  const byHouse = disturbance(own, [...own, house]);
  assert.ok(Math.abs(byRoad - 0.94) < 0.02);
  assert.ok(Math.abs(byHouse - 0.88) < 0.02);
});

test('the highest price satisfies the rule, a hundred euros more does not', () => {
  const plan = { credits: 60000, median_year: 8000, weak_year: 4000, area_m2: 30000 };
  const max = evaluateCredits({ ...plan, price_eur: 1000 }).max_purchase_price_eur;
  assert.equal(evaluateCredits({ ...plan, price_eur: max }).verdict, 'PASS');
  assert.equal(evaluateCredits({ ...plan, price_eur: max + 100 }).verdict, 'REJECT');
  // Without any sale in the bad case nothing may pass.
  assert.equal(
    evaluateCredits({ ...plan, weak_year: 0, price_eur: 1000 }).max_purchase_price_eur,
    null,
  );
});

test('poor fields are valued, good soil is left out, the firm variant loses its costs at worst', async () => {
  const point = { lat: 53.6, lon: 11.6 };
  const [x, y] = toUTM33(point);
  const ring = box(x - 50, y - 100, 100, 200)[0]
    .flat()
    .join(' ');
  const parcel = `<Flurstueck gml:id="x"><gemarkung>Dorf</gemarkung><flur>1</flur><flstnrzae>7</flstnrzae><gml:posList>${ring}</gml:posList><flaeche>20000</flaeche><tntxt>Ackerland;20000</tntxt></Flurstueck>`;
  const accounts = Array.from({ length: 60 }, (_, i) => entry(`K-${i}`, 60000, 10000, 2021));
  const field = {
    title: 'Acker',
    url: 'https://www.bvvg.de/objekte/acker/',
    state: 'mv',
    kind: 'arable',
    area_m2: 20000,
    parcels: ['7'],
    point,
  };
  const found = await findCredits({
    tenders: {
      tenders: [
        { ...field, soil_points: 17 },
        { ...field, soil_points: 48 },
      ],
    },
    fetcher: async (url) => ({
      text: url.includes('kompensationsflaechen') ? register(accounts) : parcel,
    }),
  });
  assert.deepEqual(found.errors, []);
  assert.equal(found.fields.length, 1);
  assert.equal(found.fields[0].disturbance, 1);
  assert.equal(found.fields[0].credits, 40000);
  assert.match(creditsMarkdown(found), /Als Firma/);
  const [small] = developerProjects(readRegister(register(accounts), today), { hectares: [3] });
  assert.equal(small.model.severe.profit_after_labour_eur, -(2600 + 6500 + 140 * 25));
});

test('an unreadable register is an error, not an empty market', async () => {
  await assert.rejects(
    findCredits({ tenders: { tenders: [] }, fetcher: async () => ({ text: register([]) }) }),
    /nicht lesbar/,
  );
});
