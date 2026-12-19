import test from 'node:test';
import assert from 'node:assert/strict';
import { monetaryObservations, priceEvidence, unlabeledPriceHints } from '../src/prices.mjs';
import { normalizeOffer } from '../src/offer-policy.mjs';
import { acquisitionEstimate, validateSearch } from '../src/core.mjs';
import { prepareListing, projectPacket } from '../src/llm-context.mjs';
import { listingMarkdown } from '../src/markdown-context.mjs';

const periodOf = (text) => monetaryObservations(text).map((o) => o.period ?? null);

test('a period stated before the amount marks a periodic payment', () => {
  assert.deepEqual(periodOf('Erbbauzins jährlich 1.200 €'), ['year']);
  assert.deepEqual(periodOf('jährlicher Erbbauzins: 1.200 €'), ['year']);
  assert.deepEqual(periodOf('Erbbauzins: 900 €'), ['year']);
  assert.deepEqual(periodOf('Pacht jährlich ca. 300 €'), ['year']);
  assert.deepEqual(periodOf('Jahrespacht 250 Euro'), ['year']);
  assert.deepEqual(periodOf('monatliche Miete 80 €'), ['month']);
  assert.deepEqual(periodOf('Miete pro Monat: 60 €'), ['month']);
});

test('a period word elsewhere in the text does not touch the purchase price', () => {
  assert.deepEqual(periodOf('Die Grundsteuer wird jährlich erhoben. Kaufpreis 9.000 €'), [null]);
  const r = priceEvidence('Kaufpreis 15.000 €, Erbbauzins jährlich 1.200 €');
  assert.equal(r.price_kind, 'asking_price');
  assert.equal(r.price_eur, 15000);
});

test('unlabeled amounts become hints, never a purchase price', () => {
  const r = priceEvidence('Grundstück ca. 1.200 qm für 18.500,- €', 1200);
  assert.equal(r.price_eur, null);
  assert.equal(r.price_kind, 'unknown');
  assert.equal(r.price_hint_eur, 18500);
  assert.equal(r.price_hints[0].purchase_price_verified, false);
  assert.match(r.price_hints[0].quote, /^Grundstück ca\. 1\.200 qm für 18\.500,- €$/);
});

test('labelled prices take precedence and produce no hints', () => {
  const r = priceEvidence('Kaufpreis: 15.000 € VB');
  assert.equal(r.price_eur, 15000);
  assert.equal(r.price_hints, undefined);
});

test('costs, fees, rents and negated prices are not hints', () => {
  for (const text of [
    'Provision: 1.785 € inkl. MwSt.',
    'Grundstück, Erschließungskosten ca. 8.000 €',
    'Gartenland 400 qm, Pacht 120 € im Jahr',
    'Kein Preis von 5.000 €',
    'Grundstück 1 €',
  ])
    assert.deepEqual(unlabeledPriceHints(text).price_hints ?? [], [], text);
  // A bidding procedure has no asking price; the amount is usually a minimum bid.
  const bidding = priceEvidence('Bieterverfahren, Grundstück 900 qm, 6.000 €');
  assert.equal(bidding.price_kind, 'offer_required');
  assert.equal(bidding.price_hints, undefined);
  const fee = unlabeledPriceHints('Wiese 3.000 qm – 4.500 Euro, Provision 1.000 €');
  assert.deepEqual(
    fee.price_hints.map((h) => h.amount),
    [4500],
  );
});

test('a commission-free note does not hide the amount', () => {
  assert.equal(unlabeledPriceHints('Kein Makler, Grundstück 600 qm, 7.500 €').price_hint_eur, 7500);
});

test('several different amounts stay a list without a single hint value', () => {
  const r = unlabeledPriceHints('Grundstück 800 m² zu verkaufen, 22.000 € oder 25.000 € mit Hütte');
  assert.deepEqual(
    r.price_hints.map((h) => h.amount),
    [22000, 25000],
  );
  assert.equal(r.price_hint_eur, null);
});

test('hints reach normalized records, dossiers and Markdown but not the budget', async () => {
  const text = 'Baugrundstück in 12345 Musterdorf, ca. 1.200 qm für 18.500,- €. Kein Makler.';
  const record = {
    id: 'web:test:hint',
    title: 'Baugrundstück Musterdorf',
    location: '12345 Musterdorf',
    source: 'sale',
    source_url: 'https://www.example-gemeinde.de/grundstueck-1',
    area_m2: 1200,
    price_eur: null,
    price_kind: 'unknown',
    provider: 'Test',
    description: text,
    source_text: text,
    fetched_at: '2026-12-19T10:00:00.000Z',
    issues: [],
  };
  const n = normalizeOffer(record);
  assert.equal(n.price_eur, null);
  assert.equal(n.price_hint_eur, 18500);
  const budget = acquisitionEstimate(n, validateSearch({ budget_eur: 20000, reserve_eur: 3000 }));
  assert.equal(budget.budget_status, 'unknown');

  const { packet } = await prepareListing(record, { filters: { budget_eur: 20000 } });
  assert.equal(packet.facts.asking_price.value, null);
  assert.deepEqual(
    packet.price.unlabeled_amount_hints.map((h) => h.amount),
    [18500],
  );
  assert.ok(packet.price.unlabeled_amount_hints[0].evidence_refs.length);
  assert.match(listingMarkdown(packet), /Preis-Hinweis ohne Beschriftung: 18\.500 EUR/);
  assert.match(
    listingMarkdown(projectPacket(packet, 'brief')),
    /Preis-Hinweis ohne Beschriftung: 18\.500 EUR/,
  );
});

test('a known price removes hints after normalization', () => {
  const text = 'Grundstück 700 qm. Kaufpreis: 12.000 €. Alternativ 14.000 € mit Zufahrt.';
  const n = normalizeOffer({
    id: 'web:test:priced',
    title: 'Grundstück',
    source: 'sale',
    source_url: 'https://www.example-gemeinde.de/grundstueck-2',
    price_eur: 12000,
    price_kind: 'asking_price',
    description: text,
    source_text: text,
    issues: [],
  });
  assert.deepEqual(n.price_hints, []);
  assert.equal(n.price_hint_eur, null);
});
