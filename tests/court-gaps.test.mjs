import assert from 'node:assert/strict';
import test from 'node:test';
import { APPRAISAL_INDEX } from '../src/appraisals.mjs';
import {
  causesOf,
  findGaps,
  gapsMarkdown,
  judgeGap,
  valueAt,
  wantedLot,
} from '../src/court-gaps.mjs';
import { configurePoints } from '../src/point-facts.mjs';

// No counter and no memory of the real runs.
configurePoints({ dir: null });

const lot = (extra = {}) => ({
  id: '1',
  url: 'https://example.org/1',
  title: 'unbebautes Grundstück',
  text: 'Ebenes Eckgrundstück.',
  location: '37000 Musterdorf',
  address: 'Dorfstraße',
  postcode: '37000',
  state: 'ni',
  latitude: 51.8,
  longitude: 9.7,
  valuation_eur: 35000,
  land_m2: 1350,
  land_value_eur_m2: 29,
  limits_lapsed: true,
  is_flat: false,
  blocked: false,
  auction_date: '2027-02-19',
  court: 'Amtsgericht Musterstadt',
  case_number: '0008 K 0025/2024',
  appraisal: { url: 'https://example.org/a', deductions: [], defects: [], encumbrances: [] },
  ...extra,
});

test('names what pulls the value down and who can cure it', () => {
  assert.deepEqual(causesOf('Abbruch der Scheune'), [
    { cure: 'work', name: 'Abbruch oder Räumung' },
  ]);
  assert.equal(causesOf('Stellplatzbaulast für 14 Kfz')[0].cure, 'consent');
  assert.equal(causesOf('Abschlag wegen Hanglage')[0].cure, 'fixed');
  assert.deepEqual(causesOf('Ebenes Grundstück'), []);
});

test('leaves out houses, flats, shares, farmland and lots over budget', () => {
  const p = { budget_eur: 30000, soon: '2027-01-01' };
  assert.equal(wantedLot(lot(), p), true);
  for (const extra of [
    { title: 'Einfamilienhaus' },
    { title: 'land- und forstwirtschaftlich genutztes Grundstück' },
    { text: 'Garage als Teileigentum' },
    { blocked: true },
    { is_flat: true },
    { valuation_eur: 1 },
    { valuation_eur: 200000 },
    { auction_date: '2026-12-30' },
  ])
    assert.equal(wantedLot(lot(extra), p), false, JSON.stringify(extra));
  assert.equal(wantedLot(lot({ valuation_eur: 90000, limits_lapsed: false }), p), false);
});

test('a sound plot without a lowest bid gets a limit far below the court value', () => {
  const r = judgeGap(lot());
  assert.equal(r.verdict, 'LONG_SHOT');
  assert.ok(r.max_price_eur > 3000 && r.max_price_eur < 10000);
  assert.ok(r.model.at_max_bid.stress.irr_after_labour_pct >= 2);
});

test('the value under a burden is a chance to look at, never part of the plan', () => {
  const r = judgeGap(
    lot({
      valuation_eur: 8000,
      land_m2: 709,
      land_value_eur_m2: 150,
      limits_lapsed: false,
      appraisal: {
        deductions: [{ eur: 87000, note: 'Rückbau Schuppen, Baulasten, Fensterrecht' }],
        defects: [{ note: 'Stellplatzbaulast' }],
        encumbrances: ['Fensterrecht'],
      },
    }),
  );
  assert.equal(r.verdict, 'BURDEN');
  assert.equal(r.gap, 13.3);
  // Planned resale stays below the court value, not at the 106,350 euros of clean land.
  assert.ok(r.model.assumptions.resale_eur <= 8000);
});

test('demolition costs what the expert says, and land outside the village is refused', () => {
  const r = judgeGap(
    lot({
      valuation_eur: 40000,
      land_m2: 440,
      land_value_eur_m2: 150,
      limits_lapsed: false,
      appraisal: { deductions: [{ eur: 23000, note: 'Rückbau Scheune' }] },
    }),
  );
  assert.equal(r.model.assumptions.preparation_eur, 26000);
  assert.equal(judgeGap(lot({ title: 'Grundstück im Außenbereich' })).verdict, 'REJECT');
  assert.equal(judgeGap(lot({ land_value_eur_m2: null, appraisal: null })).gap, null);
});

test('reads feed, appraisals and land value, joins double cases and remembers lots', async () => {
  const item = (id, extra = {}) => ({
    id,
    slug: `fall-${id}`,
    objektart: 'unbebautes Grundstück',
    beschreibung: 'Bauplatz',
    bundesland: 'niedersachsen',
    plz: '37000',
    ort: 'Musterdorf',
    strasse: 'Dorfstraße',
    location: { x: 9.7, y: 51.8 },
    verkehrswertCent: 3500000,
    grundstueckQm: '1350.00',
    wertgrenzenWeggefallen: true,
    termin: '2027-02-19T09:00:00.000Z',
    aktenzeichen: '0008 K 0025/ 2024',
    gericht: 'Amtsgericht Musterstadt',
    ...extra,
  });
  const fetcher = async (url) => {
    if (url.includes('/api/auctions'))
      return {
        text: JSON.stringify({
          items: [
            item('1'),
            item('2'),
            item('3', { objektart: 'Wohnhaus', aktenzeichen: '1 K 1/2024' }),
          ],
          hasMore: false,
        }),
      };
    if (url === APPRAISAL_INDEX) return { text: '<urlset></urlset>' };
    return { text: '<p>Bodenrichtwert dieser Zone (29 €/m², Wohnen, Stand 2026)</p>' };
  };
  const run = (seen) =>
    findGaps({ fetcher, pauseMs: 0, now: Date.parse('2026-12-24'), ...(seen ? { seen } : {}) });
  const first = await run();
  assert.equal(first.read, 3);
  assert.equal(first.candidates.length, 1);
  assert.equal(first.candidates[0].lot.land_value_eur_m2, 29);
  assert.equal(first.candidates[0].is_new, true);
  const text = gapsMarkdown(first);
  assert.match(text, /ohne Mindestgebot/);
  assert.match(text, /NEU/);
  const again = await run([first.candidates[0].mark]);
  assert.equal(again.candidates[0].is_new, false);
});

test('three states answer with their official value, and woodland is no building land', async () => {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(new URL(url).hostname);
    throw new Error('zu');
  };
  for (const state of ['th', 'sn', 'br'])
    await valueAt({ state, latitude: 51, longitude: 12 }, fetcher).catch(() => null);
  assert.ok(asked.length >= 3);
  assert.ok(!asked.some((host) => host.includes('grundradar')));
  assert.deepEqual(
    causesOf('teilweise forstwirtschaftliche Fläche').map((c) => c.name),
    ['kein Bauland'],
  );
});
