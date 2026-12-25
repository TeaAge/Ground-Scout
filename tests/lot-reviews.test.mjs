import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyReviews,
  lotKey,
  noteReview,
  readReviews,
  reviewedSection,
  splitReviewed,
  turnedDown,
} from '../src/lot-reviews.mjs';

const url = 'https://www.example.org/objekt/1';
const lot = (more) => ({
  url,
  location: 'Musterdorf',
  price_eur: 6000,
  price_kind: 'verkehrswert',
  ...more,
});

test('a lot turned down by hand stays out until its price can fit', () => {
  const review = { url, max_eur: 2500, note: 'Ortswert nur 0,90 €/m²', date: '2030-01-01' };
  const judge = (more) => turnedDown(applyReviews([lot(more)], [review])[0]);
  assert.equal(judge(), true); // Half the court value is 3,000 €.
  assert.equal(judge({ price_eur: 4800 }), false);
  assert.equal(judge({ note: 'Wiederholter Termin: Wertgrenzen laut Quelle weggefallen.' }), false);
  assert.equal(judge({ price_kind: 'fest', price_eur: 3000 }), true);
  assert.equal(judge({ url: 'https://www.example.org/b', also: [url] }), true);
  assert.equal(judge({ url: `${url}#los-2` }), false);
  assert.equal(turnedDown(lot()), false);
  assert.match(
    reviewedSection(applyReviews([lot()], [review])).join('\n'),
    /Musterdorf.*höchstens 2\.500 €\. Ortswert/,
  );
});

test('a review needs a link, a price and a reason, and replaces the earlier one', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'reviews-')), 'sub', 'pruefungen.json');
  assert.deepEqual(readReviews(file), []);
  noteReview(file, { url, max_eur: 100, note: 'erst' });
  noteReview(file, { url, max_eur: 0, note: 'dann' });
  assert.deepEqual(readReviews(file), [{ url, max_eur: 0, note: 'dann' }]);
  assert.throws(() => noteReview(file, { url, note: 'x' }), /Höchstpreis/);
  assert.throws(() => noteReview(file, { url, max_eur: 1 }), /Grund/);
  assert.throws(() => noteReview(file, { max_eur: 1, note: 'x' }), /Link/);
});

test('one review counts for the same lot on every site and inside a finding', () => {
  const at = (host) => `https://www.${host}/objekt/D26-04-047.html?cHash=1`;
  assert.equal(lotKey(at('a.example')), lotKey(at('b.example')));
  const after = (price_eur) => ({
    offer: { url: at('b.example'), price_eur, price_kind: 'Nachverkauf' },
  });
  const { open, down } = splitReviewed(
    [after(4500), after(6000)],
    [{ url: at('a.example'), max_eur: 3700, note: 'Außenbereich' }],
    (x) => x.offer,
  );
  // Sellers may come down by a quarter after the auction.
  assert.deepEqual([open[0].offer.price_eur, down[0].price_eur], [4500, 6000]);
});
