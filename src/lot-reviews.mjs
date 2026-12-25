// What a check by hand found on a lot, kept beside the results (ergebnis/pruefungen.json, never
// checked in), so that a lot already turned down does not lead the lists again on every run.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const readReviews = (file) =>
  existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];

// One lot, one key: the houses of the DGA group show the same lot on several sites.
export const lotKey = (url) =>
  /\/objekt\/([A-Z]\d{2}-\d{2}-\d{3})\.html/.exec(url ?? '')?.[1] ?? String(url ?? '');
const single = (url) => /#los-\d/.test(url);

// The verdict of the independent check at the highest price named, not of a first look.
export const VERDICTS = ['gut', 'nicht schlecht', 'schlecht'];

export function noteReview(file, review) {
  if (!/^https:\/\/\S+$/.test(review.url ?? '')) throw new Error('Link des Angebots fehlt.');
  if (!(review.max_eur >= 0)) throw new Error('Höchstpreis fehlt (0, wenn kein Preis trägt).');
  if (!review.note?.trim()) throw new Error('Grund fehlt.');
  if (review.verdict && !VERDICTS.includes(review.verdict))
    throw new Error(`Urteil unbekannt, erlaubt: ${VERDICTS.join(', ')}.`);
  if (review.until && !/^\d{4}-\d\d-\d\d$/.test(review.until))
    throw new Error('Frist bitte als JJJJ-MM-TT.');
  if (review.chance_pct != null && !(review.chance_pct >= 0 && review.chance_pct <= 100))
    throw new Error('Zuschlagschance bitte in Prozent von 0 bis 100.');
  const reviews = [
    ...readReviews(file).filter((r) => lotKey(r.url) !== lotKey(review.url)),
    review,
  ];
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(reviews, null, 1));
  return reviews;
}

const LIMITS_OFF = /Wertgrenzen laut Quelle weggefallen|§ 85a ZVG versagt/;
// The least that can buy the lot: half the court value at a first date, any bid once the limits
// are gone, otherwise the price asked.
// After an auction sellers almost never go more than a quarter below their limit.
export function leastPrice(o) {
  if (o.price_kind === 'verkehrswert') return LIMITS_OFF.test(o.note ?? '') ? 0 : o.price_eur / 2;
  return (o.price_eur ?? 0) * (o.price_kind === 'Nachverkauf' ? 0.75 : 1);
}

export function applyReviews(offers, reviews) {
  // A single lot of a proceeding (#los-2) is not the proceeding.
  const whole = new Map(reviews.map((r) => [lotKey(r.url), r]));
  for (const o of offers) {
    delete o.review;
    const hit =
      whole.get(lotKey(o.url)) ??
      (o.also ?? [])
        .filter((url) => !single(url))
        .map((url) => whole.get(lotKey(url)))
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
const germanDay = (iso) =>
  String(iso ?? '')
    .split('-')
    .reverse()
    .join('.');
export const reviewLine = (o) =>
  o.review
    ? `Von Hand geprüft am ${germanDay(o.review.date)}: ${o.review.max_eur ? `höchstens ${euro(o.review.max_eur)}` : 'kein Preis trägt'}. ${safe(o.review.note)}`
    : null;

// Lots an independent check would still buy up to its price. They stand first, with their date,
// even where the last run did not read their source.
// `elsewhere` holds lots of the other searches, each with the day it was read.
// A bid that almost never wins stands behind the lots that can really be bought.
const LONG_SHOT_PCT = 10;
const longShot = (r) => r.chance_pct != null && r.chance_pct < LONG_SHOT_PCT;

export const bearable = (r) => ['gut', 'nicht schlecht'].includes(r?.verdict) && r.max_eur > 0;
export function bearableSection(reviews, offers, today, elsewhere = []) {
  const others = new Map(elsewhere.map((o) => [lotKey(o.url), o]));
  const byLot = new Map(
    offers.flatMap((o) => [o.url, ...(o.also ?? [])].map((url) => [lotKey(url), o])),
  );
  const rows = reviews
    .filter(bearable)
    .map((r) => {
      const offer = byLot.get(lotKey(r.url)) ?? others.get(lotKey(r.url));
      return { r, offer, until: offer?.deadline?.slice(0, 10) ?? r.until ?? null };
    })
    .filter(({ until }) => !until || until >= today)
    .sort(
      (a, b) =>
        longShot(a.r) - longShot(b.r) || (a.until ?? '9999').localeCompare(b.until ?? '9999'),
    );
  if (!rows.length) return [];
  return [
    '## Gegengeprüft: nur bis zum Höchstpreis vertretbar',
    'Urteil einer unabhängigen Prüfung, gültig nur bis zum genannten Preis und mit den Bedingungen in der Notiz. Stand und Frist vor jedem Schritt auf der Seite des Anbieters nachsehen.',
    rows
      .map(({ r, offer, until }) => {
        const day = until ? `Frist ${until.split('-').reverse().join('.')}` : 'ohne bekannte Frist';
        const least = offer?.price_eur ? leastPrice(offer) : null;
        const price =
          least == null
            ? offer?.read_at
              ? `ohne festen Preis, zuletzt gelesen am ${offer.read_at.split('-').reverse().join('.')}`
              : 'im letzten Lauf nicht gelesen'
            : least > r.max_eur
              ? `derzeit zu teuer, ab ${euro(least)}`
              : least
                ? `möglich ab etwa ${euro(least)}`
                : 'kein Mindestgebot bekannt';
        return `- [${safe((offer?.read_at ? r.place : null) ?? offer?.location ?? r.place ?? 'Los')}](${r.url}): höchstens ${euro(r.max_eur)}, „${r.verdict}“${r.chance_pct == null ? '' : `, Zuschlagschance rund ${r.chance_pct} %${longShot(r) ? ' (fast aussichtslos)' : ''}`}, ${day}, ${price}. Geprüft am ${germanDay(r.date)}. ${safe(r.note)}`;
      })
      .join('\n'),
  ];
}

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

// Splits the findings of a search; "of" names the offer inside a finding.
export function splitReviewed(list, reviews, of = (x) => x) {
  applyReviews(list.map(of), reviews);
  return {
    open: list.filter((x) => !turnedDown(of(x))),
    down: list.map(of).filter(turnedDown),
  };
}
