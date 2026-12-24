import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COUNTED,
  MEADOW,
  countBookings,
  countCalendars,
  findMeadows,
  fullMonths,
  highestRent,
  judgeMeadow,
  meadowCase,
  meadowMarkdown,
  monthURL,
  peopleAround,
  readMeadowAd,
  readTerms,
} from '../src/dog-meadow.mjs';

const unix = (text) => Date.parse(`${text}Z`) / 1000;
const digital = { place: 'A', kind: 'digital', id: 'x', latitude: 51.38, longitude: 12.49 };
const saas = { place: 'B', kind: 'supersaas', id: 'k/p', latitude: 48.26, longitude: 12.41 };

test('the last full months end before the current one, also across a year', () => {
  assert.deepEqual(fullMonths(new Date('2026-02-10T00:00:00Z'), 3), [
    [2025, 11],
    [2025, 12],
    [2026, 1],
  ]);
  assert.match(monthURL(digital, [2025, 12]), /startDate=2025-12-01.*endDate=2026-01-01/);
  assert.match(monthURL(saas, [2025, 12]), /schedule\/k\/p\?view=month&day=10&month=12&year=2025/);
});

test('only customers inside the month are counted, not closures or own courses', () => {
  const e = (start_date, end_date, title = 'Bello') => ({ start_date, end_date, title, who: '' });
  const list = [
    e('2026-11-03 09:00:00', '2026-11-03 10:00:00'),
    e('2026-11-03 10:00:00', '2026-11-03 11:00:00', 'Kurs Anfänger'),
    e('2026-11-04 00:00:00', '2026-11-05 00:00:00'),
    e('2026-10-31 09:00:00', '2026-10-31 10:00:00'),
  ];
  assert.equal(countBookings(digital, [2026, 11], JSON.stringify(list)), 1);
  const rows = [
    [unix('2026-11-05T10:00:00'), unix('2026-11-05T10:55:00'), 1, 1, 0, 0, 121],
    [unix('2026-12-01T10:00:00'), unix('2026-12-01T10:55:00'), 1, 2, 0, 0, 121],
    [unix('2026-11-06T06:00:00'), unix('2026-11-06T20:00:00'), 1, 3, 0, 0, 121],
  ];
  assert.equal(countBookings(saas, [2026, 11], `x;var app=${JSON.stringify(rows)};y`), 1);
  assert.throws(() => countBookings(saas, [2026, 11], '<html>'), /nicht lesbar/);
});

test('a calendar that fails midway gives no average', async () => {
  let calls = 0;
  const { counted, errors } = await countCalendars({
    calendars: [digital],
    months: 2,
    pause_ms: 0,
    fetchImpl: async () => {
      if (++calls === 2) throw new Error('HTTP 500');
      return { text: '[]' };
    },
  });
  assert.equal(counted[0].per_month, null);
  assert.equal(errors.length, 1);
});

test('people nearby tell a city edge from a small town', () => {
  assert.ok(peopleAround(digital) > 500000);
  assert.ok(peopleAround(saas) < 100000);
});

test('the settled month of a leased and a shared place adds up by hand', () => {
  const paid = MEADOW.base.price * MEADOW.paid_of_list;
  const bookings = COUNTED.small;
  assert.equal(
    meadowCase({ rent_eur: 200 }, 'base').settled_eur_month,
    Math.round(bookings * paid - 200 - MEADOW.base.other),
  );
  assert.equal(
    meadowCase({ way: 'share' }, 'base').settled_eur_month,
    Math.round(
      bookings * MEADOW.beside_club * paid * (1 - MEADOW.base.owner) - MEADOW.base.other * 0.6,
    ),
  );
});

test('a losing place is given up when the lease allows it', () => {
  const lost = meadowCase({ rent_eur: 500 }, 'stress');
  assert.equal(lost.bookings_month, MEADOW.weak);
  assert.equal(lost.months, MEADOW.leave_after.lease);
  assert.ok(lost.profit_before_tax_eur < 0);
});

test('the highest rent is the last one that is not rejected', () => {
  // The best counted place could carry a rent, the ordinary one cannot.
  assert.equal(highestRent({}), null);
  const input = {};
  const options = { counts: { small: COUNTED.best }, budget_eur: 60000 };
  const top = highestRent(input, options);
  assert.ok(top > 0);
  assert.notEqual(judgeMeadow({ ...input, rent_eur: top }, options).verdict, 'REJECT');
  assert.equal(judgeMeadow({ ...input, rent_eur: top + 10 }, options).verdict, 'REJECT');
  assert.ok((highestRent(input, options, ['PASS']) ?? -1) <= top);
});

const card = (id, title, extra = {}) => ({
  id,
  url: `https://www.kleinanzeigen.de/s-anzeige/x/${id}`,
  title,
  text: '',
  price_eur: null,
  area_m2: null,
  location: '44577 Castrop-Rauxel',
  latitude: 51.55,
  longitude: 7.31,
  ...extra,
});

test('wanted ads, rivals, places and things are told apart', () => {
  assert.equal(readMeadowAd(card('1', 'Hundeplatz zur Pacht gesucht')).kind, 'wanted');
  assert.equal(readMeadowAd(card('2', 'Hundewiese', { text: '10 € pro Stunde' })).kind, 'rival');
  assert.equal(readMeadowAd(card('3', 'Hundeplatz, Agility')).kind, 'place');
  assert.equal(readMeadowAd(card('4', 'Playmobil Hundeplatz')), null);
  assert.equal(readMeadowAd(card('5', 'Wiese für Esel gesucht')), null);
});

test('rent is read per month or per year, else taken from the price with a mark', () => {
  const t = readTerms(
    'Fläche: ca. 4000 Quadratmeter, eingefriedetes Grundstück, Strom. Monatspacht: 500 € VB Verfügbar am 01.01.2028',
    { price_eur: 6000 },
  );
  assert.equal(t.rent_eur, 500);
  assert.equal(t.rent_known, true);
  assert.equal(t.area_m2, 4000);
  assert.equal(t.fenced, true);
  assert.equal(t.free_from, '01.01.2028');
  assert.equal(readTerms('Pacht 1.200 € pro Jahr').rent_eur, 100);
  assert.deepEqual(
    [readTerms('Wiese', { price_eur: 90 }).rent_eur, readTerms('Wiese').rent_eur],
    [90, null],
  );
});

test('the search reads adverts, judges the lease and stops when it is refused', async () => {
  const article = (id, title, text) =>
    `<article data-adid="${id}" data-href="/s-anzeige/x/${id}"><h2>${title}</h2><p>${text}</p><span>44577 Castrop-Rauxel</span></article>`;
  const list =
    article('1', 'Hundeplatz zu verpachten', 'Top') +
    article('2', 'Hundewiese gesucht', 'für meinen Hund');
  const detail =
    '<p id="viewad-description-text">Hundeplatz 4000 m², eingezäunt. Monatspacht: 500 €</p>';
  const found = await findMeadows({
    searches: ['hundeplatz'],
    pages: 1,
    pause_ms: 0,
    fetchImpl: async (url) => ({ text: url.includes('s-anzeige') ? detail : list }),
  });
  assert.equal(found.wanted, 1);
  assert.equal(found.places.length, 1);
  assert.equal(found.places[0].rent_eur, 500);
  assert.equal(found.places[0].wanted_near, 1);
  const report = meadowMarkdown({ counted: [], found, counts: COUNTED, errors: [] });
  assert.match(report, /Castrop-Rauxel/);
  assert.match(report, /Bauvoranfrage/);

  let calls = 0;
  const refused = await findMeadows({
    pause_ms: 0,
    fetchImpl: async () => {
      calls++;
      throw new Error('HTTP 403');
    },
  });
  assert.equal(calls, 1);
  assert.equal(refused.errors.length, 1);
});
