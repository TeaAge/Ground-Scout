import test from 'node:test';
import assert from 'node:assert/strict';
import { checkedLots } from '../src/auction-parcels.mjs';
import { shareOnly } from '../src/court-details.mjs';
import { courtGaps } from '../src/market-scan.mjs';

const lot = (text, more = {}) => ({ title: 'Waldfläche', text, kind: 'wald', ...more });

test('a fraction of the ground is told apart from the whole', () => {
  for (const text of [
    'Bruchteil 1/2.',
    '1/2-Anteil an Waldfläche',
    'Hälftiger Miteigentumsanteil',
    'Anteil 1/2',
    'versteigert werden lediglich 2 x 1/4 Anteile',
  ])
    assert.equal(shareOnly(lot(text)), true, text);
  for (const [text, more] of [
    ['Versteigert werden beide Miteigentumsanteile, je 1/2 Anteil.'],
    ['Objekt 1: 1/2 Anteil Schuldner zu 1 | Objekt 2: 1/2 Anteil Schuldner zu 2'],
    ['Eigentümer zu je 1/2 Anteil'],
    ['Acker sowie 1/14 Miteigentumsanteil an einer Wegfläche'],
    ['Die hintere Hälfte des Grundstücks ist eben.'],
    ['1/1000 Miteigentumsanteil verbunden mit Sondereigentum'],
    ['Miteigentumsanteil 1/40', { kind: 'garage' }],
  ])
    assert.equal(shareOnly(lot(text, more)), false, text);
});

test('shares stay out of the lists of court lots', () => {
  const base = {
    price_kind: 'verkehrswert',
    price_eur: 500,
    deadline: '2027-03-01',
    compare: { diff_pct: -40 },
    status: 'nicht prüfbar',
    parcel_check: { parcels: [{}], max_bid_eur: null },
  };
  const offers = [lot('Bruchteil 1/2.', base), lot('Eine Waldfläche.', base)];
  assert.deepEqual(courtGaps(offers, 25000, '2027-01-01').list, [offers[1]]);
  assert.deepEqual(checkedLots(offers), [offers[1]]);
});
