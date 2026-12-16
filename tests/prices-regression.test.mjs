import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areaEvidence,
  explicitTotalPrice,
  monetaryObservations,
  priceEvidence,
  unitPriceIndicated,
} from '../src/prices.mjs';

test('German grouped amounts and literal brackets retain their value and quotation', () => {
  const quote = 'Kaufpreis (Verhandlungsbasis): von 123\u00a0456,78 Euro';
  const text = 'Objekt A. ' + quote + '.';
  const result = priceEvidence(text, 600);
  assert.equal(result.price_eur, 123456.78);
  assert.equal(result.price_excerpt, quote);
  const [observation] = result.price_observations;
  assert.equal(text.slice(observation.start, observation.end), quote);
  assert.equal(explicitTotalPrice(text, 123456.78), true);
});

test('a square-meter servicing fee does not override an explicit total of the same amount', () => {
  const text = 'Kaufpreis (gesamt): 150 EUR. Erschließungskosten pro m²: 150 EUR.';
  assert.equal(priceEvidence(text, 600).price_eur, 150);
  assert.equal(unitPriceIndicated('150 EUR', 150, text), false);
  assert.deepEqual(
    monetaryObservations(text).map(({ unit }) => unit),
    ['object', 'm2'],
  );
});

test('a negated total cannot suppress affirmative per-area evidence', () => {
  const text = 'Kein Kaufpreis von 150 EUR. Preis pro m²: 150 EUR.';
  assert.equal(explicitTotalPrice(text, 150), false);
  assert.equal(unitPriceIndicated('150 EUR', 150, text), true);
  assert.equal(priceEvidence(text, 600).price_eur, 90000);
  assert.equal(priceEvidence('Kein Kaufpreis pro m²: 150 EUR.', 600).price_kind, 'unknown');
});

test('yearly and monthly amounts cannot qualify as total purchase prices', () => {
  for (const suffix of ['pro Jahr', 'je Monat', 'p.a.']) {
    assert.equal(explicitTotalPrice('Preis: 150 EUR ' + suffix, 150), false);
    assert.equal(
      priceEvidence('Preis pro ha: 150 EUR ' + suffix, 5000).price_kind,
      'periodic_payment',
    );
  }
  assert.equal(priceEvidence('Kaufpreis: 1.500 EUR pauschal.', 5000).price_eur, 1500);
});

test('area unit prefixes inside longer words cannot classify a unit price', () => {
  assert.equal(monetaryObservations('Preis 150 EUR je Quadratmeterangabe')[0].unit, 'object');
  assert.equal(unitPriceIndicated('150 EUR/m20', 150), false);
  assert.equal(areaEvidence('ab 500 Quadratmeterangaben', 700).area_m2, 700);
  assert.equal(priceEvidence('Mietpreis: 150 EUR.', 600).price_kind, 'unknown');
});

test('auction reference values and the minimum offer remain separate', () => {
  const text =
    'Verkehrswert (Gutachten): 57.000,50 €. Gebote, die unter einem Betrag von 28.500,– EUR liegen, sind nicht zuschlagsfähig.';
  const result = priceEvidence(text, 600);
  assert.equal(result.price_kind, 'minimum_offer');
  assert.equal(result.minimum_offer_eur, 28500);
  assert.equal(result.price_eur, null);
  assert.equal(
    result.price_observations.find(({ kind }) => kind === 'valuation_reference').amount,
    57000.5,
  );
});
