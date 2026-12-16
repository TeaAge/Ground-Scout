import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { priceEvidence, unitPriceIndicated, areaEvidence } from '../src/prices.mjs';
import { normalizeOffer, offerQuality } from '../src/offer-policy.mjs';
import { mergeListing } from '../src/market-identity.mjs';
import { acquisitionEstimate, validateSearch, classify } from '../src/core.mjs';
import { prepareListing } from '../src/llm-context.mjs';
const rows = JSON.parse(
  fs.readFileSync(new URL('./fixtures/v7-adversarial-prices.json', import.meta.url), 'utf8'),
);
const by = (id) => rows.find((r) => r.id === id);
const filters = validateSearch({ budget_eur: 20000, reserve_eur: 3000 });
const base = {
  id: 'ka:123456',
  title: 'Baugrundstück',
  location: '12345 Ort',
  source: 'sale',
  source_url: 'https://www.kleinanzeigen.de/s-anzeige/test/123456-207-1',
  area_m2: 600,
  display_price_eur_claim: 10000,
  price_eur: 10000,
  price_kind: 'asking_price',
  provider: 'Kleinanzeigen',
  extraction_stage: 'detail',
  listing_identity: 'object_url',
  fetched_at: '2026-10-09T07:57:05.738Z',
  issues: [],
};
test('original suffix-index now blocks false 206 EUR purchase and supplies range minimum', async () => {
  const r = normalizeOffer(by('ka:3232217531'));
  assert.equal(r.price_eur, null);
  assert.equal(r.minimum_total_price_claim_eur, 291490);
  assert.equal(acquisitionEstimate(r, filters).budget_status, 'unknown');
  assert.equal((await prepareListing(r, { filters })).packet.facts.asking_price.value, null);
});
test('original rental excludes advertised 180 EUR from purchase and dossier', async () => {
  const r = normalizeOffer(by('ka:3509427833'));
  assert.equal(r.offer_quality.kind, 'rental');
  assert.equal(r.price_eur, null);
  assert.equal(acquisitionEstimate(r, filters).purchase_eur, null);
  assert.equal((await prepareListing(r, { filters })).packet.budget.screening_status, 'unknown');
});
test('original Dammheim cannot bind a part price to whole area after repeated merge', () => {
  const old = by('web:classifieds:e05571c5');
  let r = normalizeOffer(old);
  for (let i = 0; i < 3; i++) r = normalizeOffer(mergeListing(old, r));
  assert.equal(r.object_selection_required, true);
  assert.equal(r.price_eur, null);
  assert.equal(r.area_m2, null);
  assert.equal(r.price_per_m2, null);
  assert.equal(acquisitionEstimate(r, filters).purchase_eur, null);
});
test('original Dammheim joint land/forest category is not forest proof', () => {
  const r = normalizeOffer(by('web:classifieds:e05571c5'));
  assert.equal(r.issues.includes('Wald / Forst'), false);
  assert.equal(r.solar_status, 'needs_review');
});
test('original one-square multi-building index is blocked', async () => {
  const r = normalizeOffer(by('ka:3350034009'));
  assert.equal(r.area_m2, null);
  assert.equal(r.price_eur, null);
  assert.equal(acquisitionEstimate(r, filters).purchase_eur, null);
  assert.equal((await prepareListing(r, { filters })).packet.budget.screening_status, 'unknown');
});
test('original multiple-building range does not qualify advertised 140 EUR as total', async () => {
  const r = normalizeOffer(by('ka:3532738068'));
  assert.equal(r.area_min_m2, 850);
  assert.equal(r.area_max_m2, 950);
  assert.equal(r.price_eur, null);
  assert.equal((await prepareListing(r, { filters })).packet.budget.screening_status, 'unknown');
});
test('already leased sale/auction remains sale candidate', () =>
  assert.equal(offerQuality(by('diia:www.diia.de:44343')).excluded_from_sale_views, false));
test('already leased sale with disclosed annual rent remains sale candidate', () =>
  assert.equal(
    offerQuality({
      ...base,
      title: 'Verkaufe verpachtetes Grundstück',
      source_text:
        'Zum Verkauf steht das derzeit verpachtete Grundstück, Kaufpreis 10.000 EUR. Pachtpreis beträgt 200 EUR pro Jahr.',
    }).excluded_from_sale_views,
    false,
  ));
test('clear two-parcel overall package is not automatically rejected', () => {
  const r = normalizeOffer({
    ...base,
    price_eur: 15000,
    display_price_eur_claim: 15000,
    area_m2: 1000,
    source_text: 'Zwei Flurstücke, Gesamtfläche 1.000 m², Gesamtkaufpreis 15.000 EUR.',
  });
  assert.equal(r.price_eur, 15000);
  assert.equal(r.area_m2, 1000);
  assert.equal(r.object_selection_required, false);
});
test('total plus lower per-square value with colon keeps total', () =>
  assert.equal(
    normalizeOffer({
      ...base,
      price_eur: 60000,
      display_price_eur_claim: 60000,
      source_text: 'Baugrundstück 600 m². Kaufpreis: 60.000 €. Preis pro m²: 100 EUR.',
    }).price_eur,
    60000,
  ));
test('total plus lower per-square value without colon keeps total', () =>
  assert.equal(
    normalizeOffer({
      ...base,
      price_eur: 60000,
      display_price_eur_claim: 60000,
      source_text: 'Baugrundstück 600 m². Kaufpreis 60.000 €. Preis pro m²: 100 EUR.',
    }).price_eur,
    60000,
  ));
test('overall price and vague per-square wording do not multiply total', () =>
  assert.equal(
    normalizeOffer({
      ...base,
      source_text: 'Baugrundstück 600 m². Preis pro m² verhandelbar. Gesamtkaufpreis 10.000 EUR.',
    }).price_eur,
    10000,
  ));
test('matching servicing unit cost does not multiply explicit purchase price', () =>
  assert.equal(
    normalizeOffer({
      ...base,
      price_eur: 100,
      display_price_eur_claim: 100,
      source_text: 'Baugrundstück 600 m². Kaufpreis 100 EUR. Erschließungskosten 100 EUR/m².',
    }).price_eur,
    100,
  ));
for (const suffix of [',-', ',–', ',—', '.-'])
  test('German price suffix ' + suffix, () => {
    const p = priceEvidence('Kaufpreis: 206' + suffix + '€/m².', 600);
    assert.equal(p.price_eur, 123600);
    assert.equal(p.price_kind, 'asking_price_per_m2');
  });
test('German purchase-price connector von is parsed', () => {
  const p = priceEvidence('Zum Kaufpreis von 206,-€/m².', 600);
  assert.equal(p.price_eur, 123600);
});
test('Euro written out retains per-square unit', () => {
  const p = priceEvidence('Kaufpreis: 206 Euro/m².', 600);
  assert.equal(p.price_kind, 'asking_price_per_m2');
  assert.equal(p.price_eur, 123600);
});
test('ab ca minimum is not overall area', () => {
  const p = areaEvidence('Baugrundstücke ab ca. 850 m²', 6760);
  assert.equal(p.area_m2, null);
  assert.equal(p.area_min_m2, 850);
});
test('real one-square rest parcel is not removed simply for small size', () => {
  const r = normalizeOffer({
    ...base,
    title: 'Wegegrundstück, Restfläche',
    area_m2: 1,
    price_eur: 400,
    display_price_eur_claim: 400,
    source_text: 'Zum Verkauf steht das Wegegrundstück mit 1 m². Kaufpreis 400 EUR.',
  });
  assert.equal(r.price_eur, 400);
  assert.equal(r.area_m2, 1);
});
test('Dammheim normalization output is repeatable', () => {
  const r = normalizeOffer(by('web:classifieds:e05571c5'));
  assert.deepEqual(normalizeOffer(r), r);
});
test('per hectare claim remains unit price and total depends on hectares', async () => {
  const r = normalizeOffer({
    ...base,
    title: '20 ha Ackerland zu verkaufen',
    area_m2: 200000,
    price_eur: 20000,
    display_price_eur_claim: 1000,
    price_kind: 'asking_price_per_ha',
    source_text: '20 ha Ackerland zu verkaufen. Kaufpreis: 1.000 EUR/ha',
  });
  assert.equal(r.price_eur, 20000);
  assert.equal(r.price_kind, 'asking_price_per_ha');
  assert.equal((await prepareListing(r, { filters })).packet.budget.screening_status, 'over_model');
});
test('negated partial purchase does not erase explicit whole-package price', () => {
  const r = normalizeOffer({
    ...base,
    area_m2: 1000,
    price_eur: 15000,
    display_price_eur_claim: 15000,
    source_text:
      'Zwei Flurstücke, Gesamtfläche 1.000 m², Gesamtkaufpreis 15.000 EUR. Kein Teilkauf möglich.',
  });
  assert.equal(r.price_eur, 15000);
  assert.equal(r.object_selection_required, false);
});
test('excluded partial sale does not erase explicit whole-package price', () => {
  const r = normalizeOffer({
    ...base,
    area_m2: 1000,
    price_eur: 15000,
    display_price_eur_claim: 15000,
    source_text:
      'Zwei Flurstücke, Gesamtfläche 1.000 m², Gesamtkaufpreis 15.000 EUR. Nur Gesamtkauf, Teilverkauf ausgeschlossen.',
  });
  assert.equal(r.price_eur, 15000);
  assert.equal(r.object_selection_required, false);
});
test('double-digit parcel counts cannot bypass partial-selection gate', () => {
  const r = normalizeOffer({
    ...base,
    area_m2: 1000,
    price_eur: 15000,
    display_price_eur_claim: 15000,
    source_text:
      '12 Flurstücke, Gesamtfläche 1.000 m². Teilkauf einzelner Flurstücke möglich. Preis: 15.000 EUR.',
  });
  assert.equal(r.price_eur, null);
  assert.equal(r.object_selection_required, true);
});
test('purchase unit label preceding amount is recognized', () => {
  const p = priceEvidence('Kaufpreis pro m²: 100 EUR', 600);
  assert.equal(p.price_eur, 60000);
  assert.equal(p.price_kind, 'asking_price_per_m2');
});
test('repeated repair merge preserves pre-correction original price claim', () => {
  const old = by('web:classifieds:e05571c5');
  let r = normalizeOffer(mergeListing(old, normalizeOffer(old)));
  assert.equal(r.previous_price_claim_eur, 11238);
  for (let i = 0; i < 3; i++) {
    r = normalizeOffer(mergeListing(r, normalizeOffer(r)));
    assert.equal(r.previous_price_claim_eur, 11238);
  }
});
