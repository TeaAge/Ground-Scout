// What a check by hand found on a lot, kept beside the results (ergebnis/pruefungen.json, never
// checked in), so that a lot already turned down does not lead the lists again on every run.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const readReviews = (file) =>
  existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];

const plain = (url) => String(url ?? '').replace(/[#?].*$/, '');

export function noteReview(file, review) {
  if (!/^https:\/\/\S+$/.test(review.url ?? '')) throw new Error('Link des Angebots fehlt.');
  if (!(review.max_eur >= 0)) throw new Error('Höchstpreis fehlt (0, wenn kein Preis trägt).');
  if (!review.note?.trim()) throw new Error('Grund fehlt.');
  const reviews = [...readReviews(file).filter((r) => r.url !== review.url), review];
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(reviews, null, 1));
  return reviews;
}

const LIMITS_OFF = /Wertgrenzen laut Quelle weggefallen|§ 85a ZVG versagt/;
// The least that can buy the lot: half the court value at a first date, any bid once the limits
// are gone, otherwise the price asked.
export const leastPrice = (o) =>
  o.price_kind === 'verkehrswert'
    ? LIMITS_OFF.test(o.note ?? '')
      ? 0
      : o.price_eur / 2
    : (o.price_eur ?? 0);

export function applyReviews(offers, reviews) {
  // A single lot of a proceeding (#los-2) is not the proceeding.
  const whole = new Map(reviews.map((r) => [r.url, r]));
  for (const o of offers) {
    delete o.review;
    const hit =
      whole.get(o.url) ??
      (o.also ?? [])
        .filter((url) => plain(url) === url)
        .map((url) => whole.get(url))
        .find(Boolean);
    if (hit) o.review = hit;
  }
  return offers;
}

// Turned down for good only while the lot still costs more than the check would bear.
export const turnedDown = (o) =>
  Boolean(o.review) && (o.review.max_eur === 0 || leastPrice(o) > o.review.max_eur);

const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
const safe = (s) =>
  String(s ?? '')
    .replace(/[|[\]\r\n]+/g, ' ')
    .trim();
export const reviewLine = (o) =>
  o.review
    ? `Von Hand geprüft am ${o.review.date}: ${o.review.max_eur ? `höchstens ${euro(o.review.max_eur)}` : 'kein Preis trägt'}. ${safe(o.review.note)}`
    : null;

export function reviewedSection(offers) {
  const down = offers.filter(turnedDown);
  if (!down.length) return [];
  return [
    '## Von Hand geprüft und durchgefallen',
    `${down.length} Angebote, die in keiner Liste oben mehr stehen. Sinkt der Preis unter den geprüften Höchstpreis oder fallen die Wertgrenzen weg, erscheinen sie wieder.`,
    down
      .map(
        (o) =>
          `- [${safe(o.location ?? o.title)}](${o.url}), ${euro(o.price_eur)}: ${reviewLine(o)}`,
      )
      .join('\n'),
  ];
}
