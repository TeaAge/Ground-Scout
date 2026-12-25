import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateGarden,
  gardenLevel,
  officialGarden,
  paidPrices,
  parseGarden,
} from '../src/garden-deals.mjs';
import { buildingsOn } from '../src/garden-zones.mjs';
import { keepByHand } from '../src/investment-hunt.mjs';
import {
  appraiserValue,
  comparisonOf,
  districtOf,
  districtsOf,
  hintsOf,
  landLevel,
} from '../src/market-compare.mjs';
import { reviewLine } from '../src/lot-reviews.mjs';
import { investSection, nearMiss, nearMisses, nearMissLines } from '../src/near-miss.mjs';
import { plotWarnings, valueJump } from '../src/plot-warnings.mjs';

const advert = (title, text = '', details = '') =>
  parseGarden({ title, text, details, price_eur: 6000, area_m2: 1800, location: '71364 X' });

test('farmland is a meadow and is compared with meadows only', () => {
  const target = advert(
    'Grundstück mit Hütte',
    'Hütte mit Bestandsschutz. 48°50\'41.0"N 9°24\'39.7"E',
    'Grundstücksart Land-/Forstwirtschaft',
  );
  assert.ok(target.meadow);
  assert.deepEqual(target.exact, { latitude: 48.844722, longitude: 9.411028 });
  assert.equal(advert('Gerätehütte', 'Die Hütte steht.').structures, 1);
  const at = { latitude: 48.8, longitude: 9.4 };
  const offer = (title, price_eur, url) => ({
    ...advert(title),
    ...at,
    url,
    price_eur,
    area_m2: 1800,
  });
  const found = gardenLevel(
    [offer('Streuobstwiese', 5400, 'a'), offer('Freizeitgrundstück', 30000, 'b')],
    { ...target, ...at },
  );
  assert.equal(found.plain.offers, 1);
  assert.equal(found.plain.median, 3);
  assert.equal(paidPrices('71364 Winnenden', { meadow: true }).use, 'Grünland');
  assert.equal(paidPrices('71364 Winnenden'), null);
  assert.equal(paidPrices('01067 Dresden', { meadow: true }), null);
});

test('a hut counts only with a building in the land register', () => {
  const g = { ...advert('Garten mit Hütte', 'Gartenhaus erlaubt.'), meadow: false };
  const none = officialGarden(g, { buildings: 0, protected: ['Landschatzsschutzgebiete'] });
  assert.equal(none.hut_confirmed, false);
  assert.ok(none.meadow && none.hut_forbidden && !none.hut_allowed);
  assert.equal(none.level, 'plain');
  assert.match(none.official_notes.join(' '), /nicht im Kataster/);
  const built = officialGarden(g, { buildings: 1, zone: 'Gartenhausgebiet', planned: true });
  assert.ok(built.hut_confirmed && !built.meadow);
  assert.equal(officialGarden(g, null).hut_confirmed, false);
  assert.ok(evaluateGarden({ price_eur: 6000, area_m2: 1800, plain_value_m2: 5 }));
});

test('buildings are counted by their centre on the parcel', async () => {
  const square = (x) => [
    [x, 0],
    [x + 2, 0],
    [x + 2, 2],
    [x, 2],
    [x, 0],
  ];
  const body = {
    features: [4, 40].map((x) => ({ geometry: { type: 'Polygon', coordinates: [square(x)] } })),
  };
  const parcel = {
    ring: [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ],
  };
  assert.equal(await buildingsOn(parcel, async () => ({ text: JSON.stringify(body) })), 1);
});

test('district values replace the state mean, which hides differences', async () => {
  assert.equal(landLevel('by', 'acker', '09676').area, 'Miltenberg');
  assert.equal(landLevel('by', 'acker', '09199').ags, '091');
  assert.equal(landLevel('by', 'acker').ags, undefined);
  const offer = { state: 'by', kind: 'acker', price_kind: 'fest', location: '63849 Leidersbach' };
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    return { text: JSON.stringify([{ district: { key: '09676' } }]) };
  };
  const offers = [{ ...offer, price_eur: 4000, eur_m2: 2 }, { ...offer }];
  await districtsOf(offers, { fetcher, pauseMs: 0, errors: [], log() {} });
  assert.equal(asked.length, 1);
  assert.equal(offers[0].district, '09676');
  assert.match(comparisonOf(offers[0]).text, /Kreiswert 2,39 .*Miltenberg.*2024/);
});

test('a near miss names what is missing and leaves the verdict alone', () => {
  const lot = {
    strategy: 'auction_land',
    title: 'Platz',
    url: 'https://example.org/1',
    verdict: 'REJECT',
    price_eur: 9500,
    max_price_eur: 7300,
    model: { base: { irr_after_labour_pct: 12.2 }, stress: { irr_after_labour_pct: 0.25 } },
  };
  assert.match(nearMiss(lot).missing, /schlechter Fall 0,25 % statt mindestens 2 %/);
  assert.match(nearMissLines([lot])[0], /Höchstpreis 7\.300 €.*Frist: Nachverkauf/);
  assert.equal(nearMiss({ ...lot, max_price_eur: 1000, model: null }), null);
  assert.equal(nearMiss({ ...lot, verdict: 'PASS' }), null);
  assert.equal(lot.verdict, 'REJECT');
  const runs = [
    { date: '2030-01-09', candidates: [lot] },
    { date: '2030-01-08', candidates: [lot] },
    { date: '2029-12-01', candidates: [{ ...lot, url: 'https://example.org/old' }] },
  ];
  const got = investSection(runs, { today: '2030-01-10' });
  assert.equal(got.near.length, 1);
  assert.deepEqual([...got.urls], [lot.url]);
  // A lot already checked by hand says what came of it.
  const unknown = { ...lot, verdict: 'UNKNOWN', max_price_eur: null, model: null };
  const line = (c) =>
    investSection([{ date: '2030-01-09', candidates: [c] }], {
      today: '2030-01-10',
      checked: reviewLine,
    }).lines[0];
  assert.match(line(unknown), /Von Hand ansehen/);
  const review = { max_eur: 3900, note: 'Büsche', date: '2030-01-08' };
  assert.match(
    line({ ...unknown, review }),
    /geprüft am 08\.01\.2030: höchstens 3\.900 €\. Büsche/,
  );
});

test('warnings for plots and adverts', () => {
  const uses = [{ use: 'Fläche gemischter Nutzung' }];
  const all = plotWarnings({
    text: 'Neben dem Reiterhof, Installation folgt',
    neighbours: [{ uses }],
  });
  assert.equal(all.length, 3);
  assert.deepEqual(plotWarnings({ text: 'voll erschlossen, Installation' }), []);
  assert.match(plotWarnings({ text: 'nicht erschlossen' })[0], /Kanal fehlt/);
  const garden = 'Private Erschließung noch erforderlich, für Freizeit kein Wegerecht nötig';
  assert.match(plotWarnings({ text: garden })[0], /Wegerecht laut Text offen/);
  assert.match(valueJump(32, { eur_m2: 10, date: '31.12.2020' }), /10 €\/m².*32 €\/m²/);
  assert.equal(valueJump(32, { eur_m2: 30 }), null);
  assert.deepEqual(hintsOf({ title: 'Acker', text: 'verpachtet, Zufahrt am Weg', kind: 'acker' }), [
    'verpachtet: Laufzeit und Kündigung prüfen',
  ]);
  assert.ok(keepByHand({ title: 'Waldgrundstück' }));
  assert.ok(!keepByHand({ title: 'Wiese' }));
  assert.ok(keepByHand({ title: 'Wiese', described: true }));
});

test('Bavarian meadows get a district value only where an open source gives one', () => {
  const meadow = {
    state: 'by',
    kind: 'gruen',
    price_kind: 'verkehrswert',
    title: 'Grünland',
    text: '',
    price_eur: 3400,
    area_m2: 2437,
    eur_m2: 1.4,
  };
  const got = comparisonOf({ ...meadow, district: '09477' });
  assert.equal(got.value, 1.77);
  assert.match(got.text, /Kreiswert 1,77 €\/m² \(Kulmbach, Grünland 2025, grobe Einordnung\)/);
  assert.equal(comparisonOf({ ...meadow, district: '09472' }), null);
  assert.equal(comparisonOf({ ...meadow, kind: 'wald', district: '09477' }), null);
});

test('the place name settles a postcode across districts, and answers are kept', async () => {
  const places = [
    ['Pettendorf', 'Pettendorf', '09375'],
    ['Weiler', 'Hummeltal', '09472'],
    ['Berg', 'Hummeltal', '09472'],
  ];
  assert.equal(districtOf(places, '95503 Hummeltal-Pettendorf', 'by'), '09375');
  assert.equal(districtOf(places, '95503 Hummeltal', 'by'), '09472');
  assert.equal(districtOf(places, '95503 Bergdorf', 'by'), null);
  assert.equal(districtOf(places, '95503 Pettendorf', 'sn'), null);
  const lot = { state: 'by', kind: 'wald', price_kind: 'fest', location: '95503 Berg' };
  const never = async () => assert.fail('asked again');
  const options = { fetcher: never, pauseMs: 0, errors: [], log() {} };
  await districtsOf([lot], { ...options, postcodes: { 95503: places } });
  assert.equal(lot.district, '09472');
});

test('a postcode of another state gives no district', async () => {
  const offers = [
    { state: 'by', kind: 'gruen', price_kind: 'verkehrswert', location: '48153 Theisseil' },
  ];
  const fetcher = async () => ({ text: JSON.stringify([{ district: { key: '05515' } }]) });
  await districtsOf(offers, { fetcher, pauseMs: 0, errors: [], log() {} });
  assert.equal(offers[0].district, undefined);
});

test('the land value named by the court or its appraiser is a yardstick of its own', () => {
  const lot = {
    state: 'th',
    kind: 'landforst',
    price_kind: 'verkehrswert',
    title: 'land- und forstwirtschaftlich genutztes Grundstück',
    text: 'Landwirtschaftsfläche, Bodenrichtwert 1,05 Euro/qm',
    price_eur: 1000,
    area_m2: 2000,
    eur_m2: 0.5,
  };
  assert.deepEqual(appraiserValue(lot), { eur_m2: 1.05, of: 'laut Gerichtstext' });
  assert.match(comparisonOf(lot).text, /52 % unter dem Bodenrichtwert 1,05 .*kein Kaufpreis/);
  const facts = { land_value_eur_m2: 2.1, burdens: ['Wegerecht'] };
  assert.equal(comparisonOf({ ...lot, facts }).value, 2.1);
  assert.ok(hintsOf({ ...lot, facts }).some((h) => /Gutachtenauszug: Wegerecht/.test(h)));
  // The value of the houses next door is none for a field.
  assert.equal(appraiserValue({ ...lot, facts: { land_value_eur_m2: 85 } }), null);
  // Nor is one value for house ground and field, or a building value for a garden.
  const village = { land_value_eur_m2: 18 };
  assert.equal(appraiserValue({ ...lot, facts: village }), null);
  const both = { ...lot, text: 'Gebäude- und Freifläche, Ackerland', facts };
  assert.equal(appraiserValue(both), null);
  assert.equal(appraiserValue({ ...lot, kind: 'garten', facts: { land_value_eur_m2: 90 } }), null);
  const plot = { ...lot, kind: 'bauplatz', title: 'Bauplatz', text: '' };
  assert.equal(appraiserValue({ ...plot, facts: { land_value_eur_m2: 90 } }).eur_m2, 90);
});

test('a close auction lot shows the place, area and land value of the register', () => {
  const lot = {
    strategy: 'auction_land',
    title: 'Hanggrundstück',
    location: '12345 Brandenburg',
    verdict: 'REJECT',
    price_eur: 5000,
    max_price_eur: 4000,
    evidence: {
      land_value: { eur_m2: 0.9, use: 'Grünland' },
      cadastre: { parcels: [{ district: 'Musterdorf', area_m2: 900 }, { area_m2: 100 }] },
    },
  };
  const [near] = nearMisses([lot]);
  assert.equal(near.location, '12345 Musterdorf');
  assert.equal(near.area_m2, 1000);
  assert.equal(near.compare.text, 'Richtwert 0,9 €/m² (Grünland)');
  // Without a register entry everything stays as it was.
  const [plain] = nearMisses([{ ...lot, evidence: undefined }]);
  assert.equal(plain.location, '12345 Brandenburg');
  assert.equal(plain.area_m2, undefined);
});
