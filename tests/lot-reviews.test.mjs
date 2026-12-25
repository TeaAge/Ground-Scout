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
  bearableSection,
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

test('lots an independent check would still buy stand together, by date and up to their price', () => {
  const kept = (url, extra) => ({
    url: `https://example.org/${url}`,
    max_eur: 5000,
    note: 'Nur mit Zufahrt.',
    date: '2026-12-24',
    ...extra,
  });
  const reviews = [
    kept('spaet', { verdict: 'nicht schlecht', until: '2027-02-15', place: 'Musterdorf' }),
    kept('gericht', { verdict: 'nicht schlecht' }),
    kept('vorbei', { verdict: 'gut', until: '2026-12-01' }),
    kept('schlecht', { verdict: 'schlecht' }),
    kept('vorpruefung'),
  ];
  const court = {
    url: 'https://example.org/gericht',
    location: 'Altdorf',
    price_eur: 12000,
    price_kind: 'verkehrswert',
    deadline: '2027-01-20',
  };
  const [head, , rows] = bearableSection(reviews, [court], '2026-12-25');
  assert.match(head, /Gegengeprüft/);
  const lines = rows.split('\n');
  assert.equal(lines.length, 2);
  assert.match(
    lines[0],
    /Altdorf.*höchstens 5\.000 €.*Frist 20\.01\.2027, derzeit zu teuer, ab 6\.000 €/,
  );
  assert.match(lines[1], /Musterdorf.*Frist 15\.02\.2027, im letzten Lauf nicht gelesen/);
  const known = { url: reviews.find((r) => !court.url.includes(r.url)).url, read_at: '2026-12-24' };
  const [, , again] = bearableSection(reviews, [court], '2026-12-25', [known]);
  assert.match(again, /ohne festen Preis, zuletzt gelesen am 24\.12\.2026/);
  // A bid that almost never wins stands last, even with the nearest date.
  const odds = bearableSection(
    [
      kept('wette', { verdict: 'gut', until: '2027-01-01', chance_pct: 3 }),
      kept('echt', { verdict: 'nicht schlecht', until: '2027-03-01', chance_pct: 25 }),
    ],
    [],
    '2026-12-25',
  )[2].split('\n');
  assert.match(odds[0], /echt.*Zuschlagschance rund 25 %,/);
  assert.match(odds[1], /wette.*Zuschlagschance rund 3 % \(fast aussichtslos\)/);
  assert.deepEqual(bearableSection([], [], '2026-12-25'), []);
});
