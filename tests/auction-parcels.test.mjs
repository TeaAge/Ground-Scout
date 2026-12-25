import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyParcelCheck,
  auctionParcelChecks,
  checkedSection,
  judgeLot,
  limited,
  isCandidate,
  lookupURL,
  mixedValue,
  openZoneSection,
  parcelBySize,
  parcelBySizeWide,
  piecesOf,
  rejudge,
  saysBuildable,
  sizedOnly,
  valuation,
  pickParcel,
  statedParcels,
  stripShare,
  thuringianParcel,
  tilesAround,
} from '../src/auction-parcels.mjs';
import { readParcels } from '../src/cadastre.mjs';
import { finishOffers } from '../src/market-scan.mjs';
import { diiaDetail, offer, euro } from '../src/market-sources.mjs';

const parse = (text, location = '14621 Schönwalde-Glien OT Schönwalde-Siedlung') =>
  statedParcels({ title: '', text, location }).map(
    (p) => `${p.district}|${p.section ?? ''}|${p.number}|${p.area_m2 ?? ''}`,
  );

test('reads parcel, Flur and district in the usual spellings', () => {
  assert.deepEqual(parse('das Flurstück 130 der Flur 18 mit 844 m²'), [
    'Schönwalde-Siedlung|18|130|',
  ]);
  assert.deepEqual(parse('Gemarkung Mügeln, Flur 3 Nr. 45/2'), ['Mügeln|3|45/2|']);
  assert.deepEqual(parse('Gemarkung Weißen, Flst. 12', '07407 Uhlstädt'), ['Weißen||12|']);
  assert.deepEqual(parse('Flurstücke 30 (1.004 m²) und 31 (1.005 m²) der Flur 13'), [
    'Schönwalde-Siedlung|13|30|1004',
    'Schönwalde-Siedlung|13|31|1005',
  ]);
  assert.deepEqual(
    parse('Flurstück 217, Flur 1, Göbelnrod. Göbelnrod, Flur 2 - 36 2.035 m²', '35305 Grünberg'),
    ['Göbelnrod|2|36|2035', 'Göbelnrod|1|217|'],
  );
});

test('one decimal does not become the price', () => {
  assert.equal(euro('Verkehrswert 5.703,8 €'), 5703);
  assert.equal(euro('5.701,80 €'), 5701);
  assert.equal(euro('2.000,- €'), 2000);
  const symbolic = offer({ source: 'zvg-pilot', price_eur: 1, price_kind: 'verkehrswert' });
  assert.equal(symbolic.price_kind, 'unklar');
});

test('asks each register in its own way', () => {
  const stated = { district: 'Gusow', section: '2', number: '45/2' };
  assert.match(lookupURL('br', stated, [4e5, 5.8e6]), /flstnrzae.*45.*flstnrnen/);
  assert.match(lookupURL('he', stated, [5e5, 5.6e6]), /cp%3Alabel/);
});

const square = (x, y, size = 30) => [
  [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
    [x, y],
  ],
];
const parcel = (over) => ({
  number: '130',
  district: 'Schönwalde',
  section: '18',
  area_m2: 844,
  uses: [],
  name: '',
  rings: square(1000, 1000),
  ...over,
});

test('accepts one parcel near the address only', () => {
  const stated = { district: 'Schönwalde', section: '18', number: '130' };
  const where = { state: 'br', spot: [1000, 1000] };
  assert.ok(pickParcel([parcel()], stated, where).parcel);
  assert.match(pickParcel([parcel(), parcel()], stated, where).why, /2 Treffer/);
  const far = parcel({ rings: square(90000, 1000) });
  assert.match(pickParcel([far], stated, where).why, /Kein Treffer/);
});

const lot = {
  source: 'diia',
  url: 'https://example.invalid/1',
  title: 'Wiese',
  text: 'Flurstück 130 der Flur 18',
  location: '14621 Schönwalde',
  state: 'br',
  kind: 'gruen',
  price_eur: 800,
  price_kind: 'start',
  area_m2: 20000,
  faults: [],
};
const facts = {
  parcels: [parcel({ area_m2: 20000 })],
  use: 'acker',
  value: { eur_m2: 1.5, basis: 'Richtwert' },
  road_access: true,
  flood: [],
};

test('judges a highest bid and never takes the start price as paid', () => {
  const good = judgeLot(lot, facts);
  assert.equal(good.status, 'nur bis Höchstgebot');
  assert.ok(good.max_bid_eur > 800);
  assert.equal(judgeLot({ ...lot, price_eur: 25000 }, facts).status, 'abgelehnt');
  assert.equal(judgeLot({ ...lot, area_m2: 30000 }, facts).status, 'nicht prüfbar');
  // A fixed price carries no premium of an auction house.
  const fixed = judgeLot({ ...lot, price_kind: 'fest' }, facts);
  assert.ok(fixed.max_bid_eur > good.max_bid_eur);
  const dear = judgeLot({ ...lot, price_kind: 'fest', price_eur: 25000 }, facts);
  assert.match(dear.reasons[0], /^Preis zu hoch/);
  assert.equal(judgeLot(lot, { ...facts, value: null }).max_bid_eur, null);
  const court = { ...lot, source: 'zvg-pilot', price_kind: 'verkehrswert', price_eur: 24000 };
  assert.ok(judgeLot(court, { ...facts, road_access: false }).status === 'knapp');
  const offers = [applyParcelCheck({ ...lot }, { ...good, checked_at: '2026-01-01' })];
  assert.match(checkedSection(offers).join('\n'), /geprüftem Flurstück/);
});

test('hides the start price factor where the land is worth much more', () => {
  const [o] = finishOffers([{ ...lot, value_eur_m2: 5, max_price_eur: null, reasons: [] }]);
  assert.equal(o.expected_hammer, undefined);
  assert.match(o.hammer_note, /deutlich höher/);
});

test('limits requests per host and reuses results', async () => {
  const read = limited(async () => ({}), { max: 1 });
  await read('https://a.invalid/1');
  await assert.rejects(read('https://a.invalid/2'), { code: 'LIMIT' });
  let calls = 0;
  const checked = (parcels) => ({
    ...lot,
    latitude: 52,
    longitude: 13,
    parcel_check: { checked_at: '2026-01-01', parcels },
  });
  const run = (o) =>
    auctionParcelChecks([o], { fetcher: async () => calls++, pauseMs: 0, today: '2026-01-20' });
  await run(checked([{ number: '1' }]));
  assert.equal(calls, 0);
  // A parcel that was not found is looked for again.
  await run(checked([]));
  assert.ok(calls > 0);
});

// A garden in a building zone that the zoning plan keeps as forest.
test('a value zone alone never prices a garden plot as building land', () => {
  const garden = {
    ...lot,
    title: 'Grundstück umgeben von Wohnhäusern & Wald, bis 2024 als Garten verpachtet',
    text: 'Flurstück 130 der Flur 18, 844 m². Laut Flächennutzungsplan Wald.',
    kind: 'garten',
    price_eur: 1600,
    bid_eur: 1600,
    bid_step_eur: 200,
    area_m2: 844,
  };
  const found = [parcel({ uses: [{ use: 'Grünanlage', area_m2: 844 }] })];
  assert.equal(saysBuildable(garden), false);
  assert.equal(saysBuildable({ title: '', text: 'Kein Bauland.' }), false);
  assert.equal(saysBuildable({ title: 'Baugrundstück', text: '' }), true);
  const { map, note } = valuation(garden, found, { eur_m2: 280 });
  assert.equal(map, 'garten');
  assert.match(note, /Bebaubarkeit aber nicht belegt/);
  const plain = { ...lot, kind: 'sonstiges', title: 'Grundstück', text: '' };
  assert.equal(valuation(plain, [parcel()], { eur_m2: 280 }).map, null);
  const low = { eur_m2: 2, basis: 'Grünland' };
  const judged = judgeLot(garden, { ...facts, parcels: found, use: 'garten', value: low });
  assert.equal(judged.status, 'abgelehnt');
  assert.equal(judged.max_bid_eur, null);
  const worth = { eur_m2: 20, basis: 'Grünland' };
  const high = judgeLot(
    { ...garden, bid_eur: 14000, price_eur: 14000 },
    { ...facts, parcels: found, use: 'garten', value: worth },
  );
  assert.match(high.reasons[0], /Stand schon zu hoch: nächstes Gebot 14\.200 €/);
});

test('hidden page templates are no facts', () => {
  const page = diiaDetail(
    '<main>Zum Aufruf<div style="display: none" class="alertBox" id="domesticObjectErrorMessage">nur für inländische Händler</div><input id="hiddenObjectBidstep" value="200"></main>',
  );
  assert.equal(page.dealers_only, false);
  assert.equal(page.bid_step_eur, 200);
});

test('counts ground in parcels too narrow to use alone', () => {
  const box = (w, l) => ({
    area_m2: w * l,
    rings: [
      [
        [0, 0],
        [w, 0],
        [w, l],
        [0, l],
        [0, 0],
      ],
    ],
  });
  assert.equal(stripShare([box(5, 700), box(50, 70)]), 50);
  assert.equal(stripShare([box(50, 70)]), 0);
  // Checks kept without an outline claim nothing.
  assert.equal(stripShare([{ area_m2: 3500, rings: [] }]), 0);
});

test('Thuringia: squares of one grid are read from the address outwards', async () => {
  const spot = [600600, 5601000];
  const tiles = tilesAround(spot);
  assert.equal(tiles.length, 25);
  assert.deepEqual(tiles[0], [600600, 5601000]);
  // Another address in the same square asks for the same ones.
  assert.deepEqual(tilesAround([600700, 5600900])[0], tiles[0]);
  const parcel = `<ave:Flurstueck gml:id="a"><ave:flaeche>3929</ave:flaeche><ave:flurstnr>1592</ave:flurstnr><ave:gemarkung>Musterdorf</ave:gemarkung><ave:flur>Flur 22</ave:flur><gml:posList>601800 5600500 601850 5600500 601850 5600580 601800 5600580 601800 5600500</gml:posList></ave:Flurstueck>`;
  const asked = [];
  const fetcher = async (url) => {
    const box = new URL(url).searchParams.get('BBOX').split(',').map(Number);
    asked.push(box);
    const here = box[0] <= 601800 && box[2] >= 601850 && box[1] <= 5600500 && box[3] >= 5600580;
    return { text: `<wfs:FeatureCollection>${here ? parcel : ''}</wfs:FeatureCollection>` };
  };
  const stated = { district: 'Musterdorf', section: '22', number: '1592', area_m2: 3929 };
  const hit = await thuringianParcel(stated, spot, fetcher);
  assert.equal(hit.parcel.area_m2, 3929);
  assert.ok(asked.length < 9);
  // A second look at the same squares costs no request.
  const before = asked.length;
  await thuringianParcel(stated, spot, fetcher);
  assert.equal(asked.length, before);
  asked.length = 0;
  // Without Flur and size every near square is read before one hit counts.
  const loose = { district: 'Musterdorf', section: null, number: '1592', area_m2: null };
  assert.ok((await thuringianParcel(loose, spot, (url) => fetcher(url))).parcel);
  assert.equal(asked.length, 9);
  asked.length = 0;
  // The size of a lot of one parcel ends the search like a size said for the parcel.
  await thuringianParcel({ ...loose, area_m2: 3929, soft: true }, spot, (url) => fetcher(url));
  assert.ok(asked.length < 9);
});

test('field and wood in one lot count at their own values', () => {
  const field = { eur_m2: 2.6, basis: 'Acker' };
  const wood = { eur_m2: 0.3, basis: 'Wald' };
  assert.equal(mixedValue(wood, { use: 'wald', wood: 0.6, other: field }).eur_m2, 1.22);
  assert.equal(mixedValue(field, { use: 'acker', wood: 0.4, other: wood }).eur_m2, 1.68);
  // No forest value in the state: the price woods were sold for, never above the field.
  assert.equal(mixedValue(field, { use: 'acker', wood: 0.4, other: null }).eur_m2, 1.8);
  const poor = { eur_m2: 0.5, basis: 'Acker' };
  assert.equal(mixedValue(poor, { use: 'acker', wood: 0.4, other: null }).eur_m2, 0.5);
  // A few trees at the edge change nothing, building land is no field.
  assert.equal(mixedValue(field, { use: 'acker', wood: 0.05, other: wood }), field);
  assert.equal(mixedValue(field, { use: 'bau', wood: 0.4, other: wood }), field);
});

test('a scattered lot is looked at piece by piece, the largest first', () => {
  const box = (x, y, w, l) => ({
    area_m2: w * l,
    rings: [
      [
        [x, y],
        [x + w, y],
        [x + w, y + l],
        [x, y + l],
        [x, y],
      ],
    ],
  });
  const pieces = piecesOf([box(0, 0, 20, 30), box(3000, 0, 50, 100), box(30, 0, 20, 20)]);
  assert.equal(pieces.length, 2);
  // The middle of the whole lot would lie 1.5 km from either piece.
  assert.deepEqual(pieces[0].at, [3025, 50]);
  assert.equal(pieces[1].parcels.length, 2);
  assert.equal(pieces[1].half, 250);
  assert.equal(piecesOf([box(0, 0, 5, 700)])[0].half, 380);
});

test('a size in hectares is no parcel number', () => {
  const stated = statedParcels({
    ...lot,
    title: 'Wald',
    text: 'Gemarkung Musterdorf, Flurstück 925, 0,4000 ha',
  });
  assert.deepEqual(
    stated.map((p) => p.number),
    ['925'],
  );
});

test('a wood without a state value gets a rough figure, never better than close', () => {
  const wood = {
    ...lot,
    title: 'Waldstück',
    text: 'Waldfläche',
    kind: 'wald',
    state: 'br',
    price_kind: 'verkehrswert',
    price_eur: 4000,
    bid_eur: null,
    area_m2: 20000,
    parcel_check: {
      parcels: [{ district: 'Musterdorf', section: '1', number: '2', area_m2: 20000 }],
      use: 'wald',
      road_access: true,
      slope_pct: null,
      warnings: [],
      reasons: ['Flurstück bestätigt, aber kein erlaubter Richtwert für Wald in diesem Land.'],
      checked_at: '2030-01-01',
    },
  };
  const judged = rejudge(structuredClone(wood), { budget_eur: 25000 });
  assert.equal(judged.parcel_check.status, 'knapp');
  assert.ok(judged.parcel_check.max_bid_eur > 0);
  assert.match(judged.parcel_check.value_basis, /Erfahrungswert/);
  // Hesse has no such figure.
  assert.equal(
    rejudge({ ...structuredClone(wood), state: 'he' }, { budget_eur: 25000 }).parcel_check.status,
    'nicht prüfbar',
  );
});

test('the short report counts turned-down lots without a row', () => {
  const checked = (status, name) => ({
    ...lot,
    location: name,
    status,
    parcel_check: {
      parcels: [{ district: 'Musterdorf', section: '1', number: '2', area_m2: 900 }],
      area_m2: 900,
      use: 'bau',
      reasons: [],
      warnings: [],
    },
  });
  const lots = [checked('knapp', 'Altdorf'), checked('abgelehnt', 'Neudorf')];
  const short = checkedSection(lots, 15).join('\n');
  assert.match(short, /2 Lose.*1 davon abgelehnt/);
  assert.match(short, /Altdorf/);
  assert.doesNotMatch(short, /Neudorf/);
  assert.match(checkedSection(lots).join('\n'), /Neudorf/);
  assert.equal(checkedSection([lots[1]], 15).length, 2);
});

test('Saxony writes the section behind the district', () => {
  const xml = (district) =>
    `<wfs:FeatureCollection><Flurstueck gml:id="a"><gemarkung>${district}</gemarkung><flstnrzae>261</flstnrzae><flaeche>2020</flaeche><gml:posList>0 0 10 0 10 10 0 0</gml:posList></Flurstueck></wfs:FeatureCollection>`;
  const [parcel] = readParcels(xml('Musterdorf Flur 2'));
  assert.deepEqual([parcel.district, parcel.section], ['Musterdorf', '2']);
  const stated = { district: 'Musterdorf', section: '2', number: '261', area_m2: 2020 };
  const pick = (district, more) =>
    pickParcel(readParcels(xml(district)), { ...stated, ...more }, { spot: [0, 0] }).parcel;
  assert.ok(pick('Musterdorf Flur 2'));
  assert.ok(pick('Musterdorf'));
  assert.equal(pick('Musterdorf Flur 3'), null);
});

test('a Saxon parcel with a letter is not the parcel without it', () => {
  const numbers = (state, text) =>
    statedParcels({ title: 'Grundstück', text, state, location: 'Musterdorf' }).map(
      (p) => p.number,
    );
  assert.deepEqual(numbers('sn', 'Gemarkung Musterdorf, Flurstück 173d'), ['173/d']);
  assert.deepEqual(numbers('sn', 'Gemarkung Musterdorf, Flurstück Nr. 1879 c, 1879 l und 12'), [
    '1879/c',
    '1879/l',
    '12',
  ]);
  assert.deepEqual(numbers('br', 'Gemarkung Musterdorf, Flurstück 173 und 174'), ['173', '174']);
  assert.match(
    lookupURL('sn', { district: 'Musterdorf', number: '173/d' }, [0, 0]),
    /flstnrnen.*%3Ed%3C/,
  );
});

test('a garage on its own land is measured by the land, a unit in a building is not', () => {
  const garage = {
    title: 'Grundstück mit Doppelgarage',
    text: 'Gemarkung Musterdorf, Flurstück 7',
    kind: 'garage',
    state: 'sn',
    location: 'Musterdorf',
    price_kind: 'verkehrswert',
    price_eur: 16000,
    area_m2: 580,
    status: 'nicht prüfbar',
  };
  assert.equal(isCandidate(garage), true);
  assert.equal(isCandidate({ ...garage, area_m2: 18 }), false);
  assert.equal(isCandidate({ ...garage, text: `${garage.text}, Teileigentum` }), false);
});

test('without a proven right to build only a conditional bid is named', () => {
  const o = {
    title: 'Unbebautes Grundstück',
    text: '',
    state: 'sn',
    price_kind: 'verkehrswert',
    price_eur: 16000,
    area_m2: 580,
  };
  const facts = {
    parcels: [
      {
        district: 'Musterdorf',
        section: '1',
        number: '7',
        area_m2: 580,
        rings: [
          [
            [0, 0],
            [24, 0],
            [24, 24],
            [0, 24],
            [0, 0],
          ],
        ],
        uses: [],
      },
    ],
    use: 'garten',
    value: null,
    zone: { eur_m2: 45 },
    road_access: true,
    slope_pct: 4,
    flood: [],
    zoned: null,
  };
  const judged = judgeLot(o, facts, { budget_eur: 25000 });
  assert.equal(judged.status, 'nicht prüfbar');
  assert.equal(judged.max_bid_eur, null);
  assert.ok(judged.if_buildable_eur >= 1000 && judged.if_buildable_eur < 10000);
  assert.match(judged.reasons[0], /^Nur falls die Gemeinde Baurecht bestätigt/);
  // A flooded lot gets none.
  assert.equal(judgeLot(o, { ...facts, flood: ['HQ100'] }, {}).if_buildable_eur, undefined);
});

test('a town lot without a price gets a highest bid, a court lot without a value does not', () => {
  const lot = {
    source: 'gemeinde',
    title: 'Musterstadt: Unbebautes Grundstück',
    text: 'Gemarkung Musterstadt, Flur 1, Flurstück 7',
    location: 'Musterstadt',
    state: 'th',
    price_eur: null,
    price_kind: 'anfrage',
    area_m2: 800,
    status: 'nicht prüfbar',
  };
  assert.equal(isCandidate(lot, 25000), true);
  assert.equal(isCandidate({ ...lot, source: 'zvg-pilot' }, 25000), false);
  const parcel = {
    district: 'Musterstadt',
    section: '1',
    number: '7',
    area_m2: 800,
    rings: [
      [
        [0, 0],
        [28, 0],
        [28, 28],
        [0, 28],
        [0, 0],
      ],
    ],
    uses: [],
  };
  const judged = judgeLot(
    lot,
    {
      parcels: [parcel],
      use: 'bau',
      value: { eur_m2: 30, basis: 'Baulandrichtwert' },
      road_access: true,
      slope_pct: 2,
      flood: [],
      zoned: null,
    },
    { budget_eur: 25000 },
  );
  assert.ok(judged.max_bid_eur > 1000 && judged.max_bid_eur < 24000);
  assert.ok(judged.warnings.some((w) => /nur zum vollen Wert/.test(w)));
  applyParcelCheck(lot, { ...judged, checked_at: '2026-12-25' });
  assert.match(checkedSection([lot]).join('\n'), /gegen Gebot, kein Preis genannt/);
});

test('a court lot without a number is found by exact size close to its exact point', () => {
  const lot = {
    source: 'zvg-pilot',
    title: 'Unbebautes Grundstück im Außenbereich',
    text: '',
    location: '18573 Musterdorf',
    state: 'mv',
    kind: 'gruen',
    latitude: 54.3581,
    longitude: 13.2204,
    price_eur: 9500,
    price_kind: 'verkehrswert',
    area_m2: 1382,
    status: 'nicht prüfbar',
  };
  assert.equal(isCandidate(lot, 25000), true);
  assert.equal(sizedOnly({ ...lot, latitude: 54.36 }), false);
  assert.equal(sizedOnly({ ...lot, area_m2: 1400 }), false);
  assert.equal(sizedOnly({ ...lot, price_kind: 'fest', source: 'immowelt' }), false);
  const parcel = (number, x, area_m2, use) => ({
    district: 'Musterdorf',
    section: '1',
    number,
    area_m2,
    rings: [
      [
        [x, 0],
        [x + 37, 0],
        [x + 37, 37],
        [x, 37],
        [x, 0],
      ],
    ],
    uses: [{ use, area_m2 }],
  });
  const garden = parcel('140', 50, 1382, 'Garten');
  const found = parcelBySize(
    [
      garden,
      parcel('2', 0, 1383, 'Straßenverkehr'),
      parcel('3', 0, 1382, 'Wohnbaufläche'),
      parcel('4', 900, 1382, 'Grünland'),
      parcel('5', 0, 1390, 'Grünland'),
    ],
    lot,
    [0, 0],
  );
  assert.equal(found.parcel, garden);
  assert.ok(found.by_size_m > 50 && found.by_size_m < 90);
  assert.match(
    parcelBySize([garden, parcel('6', 0, 1381, 'Grünland')], lot, [0, 0]).why,
    /2 Flurst/,
  );
  // A guess never passes as more than close, and says so again when judged from the store.
  const facts = {
    parcels: [garden],
    use: 'acker',
    value: { eur_m2: 25, basis: 'Ackerrichtwert' },
    road_access: true,
    slope_pct: 2,
    flood: [],
    by_size_m: 71,
  };
  const judged = judgeLot(lot, facts, { budget_eur: 25000 });
  assert.equal(judged.status, 'knapp');
  const stored = applyParcelCheck(lot, {
    ...judged,
    checked_at: '2026-12-25',
    facts: { ...facts, flood: { hits: [] } },
  });
  const again = rejudge(stored, { budget_eur: 25000 });
  assert.equal(again.reasons.filter((r) => /nur über Größe/.test(r)).length, 1);
});

test('a garden in a building zone is listed for a question to the town, never with a bid', () => {
  const lot = {
    url: 'https://beispiel.example/los',
    source: 'zvg-pilot',
    title: 'Unbebautes Grundstück im Außenbereich',
    text: '',
    location: '18573 Musterdorf',
    state: 'mv',
    price_eur: 9500,
    price_kind: 'verkehrswert',
    deadline: '2027-01-14',
    area_m2: 1382,
  };
  const garden = {
    district: 'Musterdorf',
    section: '1',
    number: '140',
    area_m2: 1382,
    rings: [
      [
        [0, 0],
        [37, 0],
        [37, 37],
        [0, 37],
        [0, 0],
      ],
    ],
    uses: [{ use: 'Garten', area_m2: 1382 }],
  };
  const facts = {
    parcels: [garden],
    use: 'garten',
    value: { eur_m2: 1, basis: 'Richtwert Grünland' },
    zone: { eur_m2: 55 },
    road_access: true,
    slope_pct: 1,
    flood: [],
  };
  const listed = (extra = {}, today = '2026-12-25') => {
    const judged = judgeLot(lot, { ...facts, ...extra }, { budget_eur: 25000 });
    const o = applyParcelCheck(
      { ...lot },
      { ...judged, checked_at: '2026-12-25', facts: { ...facts, ...extra } },
    );
    assert.equal(o.status, 'abgelehnt');
    assert.equal(o.max_price_eur, null);
    return openZoneSection([o], { today }).join('\n');
  };
  assert.match(listed(), /Baurecht ungeklärt[^]*4\.750 €[^]*55 €\/m²/);
  assert.equal(listed({ road_access: false }), '');
  assert.equal(listed({ zone: { eur_m2: 12 } }), '');
  assert.equal(listed({ flood: ['HQ100'] }), '');
  assert.equal(listed({}, '2027-01-15'), '');
});

test('further out only a rare size or the named village tells the parcel', () => {
  const parcel = (district, number, area_m2, use, name = '') => ({
    district,
    section: '1',
    number,
    area_m2,
    name,
    rings: [
      [
        [5000, 0],
        [5100, 0],
        [5100, 100],
        [5000, 0],
      ],
    ],
    uses: [{ use, area_m2 }],
  });
  const wood = parcel('Kiefernau', '37', 26896, 'Wald (Nadelholz)');
  const lot = { title: 'Waldfläche', location: '16259 Musterstadt', kind: 'wald', area_m2: 26896 };
  const field = parcel('Kiefernau', '38', 26896, 'Ackerland');
  assert.equal(parcelBySizeWide([wood, field], lot, [0, 0]).parcel, wood);
  assert.ok(parcelBySizeWide([wood], lot, [0, 0]).by_size_m > 5000);
  assert.equal(parcelBySizeWide([wood, { ...wood, number: '9' }], lot, [0, 0]), null);
  // A small size occurs by chance; the village makes it one parcel.
  const small = parcel('Kiefernau', '5', 981, 'Grünanlage');
  const plot = { ...lot, title: 'Unbebautes Grundstück', kind: 'sonstiges', area_m2: 981 };
  assert.equal(parcelBySizeWide([small], plot, [0, 0]), null);
  const there = { ...plot, location: '16259 Musterstadt OT Kiefernau' };
  assert.equal(parcelBySizeWide([small], there, [0, 0]).parcel, small);
  assert.equal(
    parcelBySizeWide([small], { ...there, location: 'Stadt OT Birkenau' }, [0, 0]),
    null,
  );
  const house = parcel('Kiefernau', '6', 981, 'Wohnbaufläche', 'Dorfstraße 8');
  assert.equal(parcelBySizeWide([house], there, [0, 0]), null);
});
