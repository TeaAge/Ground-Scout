import assert from 'node:assert/strict';
import test from 'node:test';
import { courtDays, courtDaysSection } from '../src/court-days.mjs';

const today = '2030-01-01';
// Invented lots: meadows whose yardstick lies far above what a bid of 5/10 needs.
const lot = (number, extra = {}) => ({
  source: 'zvg-pilot',
  url: `https://www.zvg-pilot.de/objekt/${number}K0001-2030-amtsgericht-musterstadt`,
  title: 'Grünland: Wiese',
  text: '',
  location: 'Musterdorf',
  state: 'by',
  kind: 'gruen',
  price_kind: 'verkehrswert',
  price_eur: 8000,
  area_m2: 8000,
  deadline: '2030-02-10',
  compare: { value: 5, basis: 'dem Beispielwert' },
  ...extra,
});
const days = (offers, more = {}) => courtDays({ budget_eur: 25000, offers, ...more }, { today });

test('groups fitting lots of one court on the same or the next day', () => {
  const groups = days([
    lot('0001'),
    lot('0002', { deadline: '2030-02-11' }),
    lot('0003', { deadline: '2030-02-14' }),
    lot('0004', { url: 'https://www.zvg-pilot.de/objekt/0004K0001-2030-amtsgericht-anderswo' }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].court, 'Musterstadt');
  assert.deepEqual(groups[0].days, ['2030-02-10', '2030-02-11']);
  assert.deepEqual(
    groups[0].lots.map((l) => l.half_eur),
    [4000, 4000],
  );
  assert.ok(groups[0].lots.every((l) => l.ratio >= 1 && l.needed_eur_m2 > 0 && !l.max_bid_eur));
});

test('one lot from two lists or sources counts once', () => {
  const one = lot('0001');
  const copy = lot('0001', {
    source: 'zvnow',
    url: 'https://www.zvnow.de/beispiel',
    notice: { court: 'Amtsgericht Musterstadt', file_number: '0001K0001/2030' },
  });
  assert.deepEqual(days([one, copy], { court_lapsed: [one] }), []);
});

test('plots of one proceeding count singly and are marked as one', () => {
  const found = {
    budget_eur: 25000,
    offers: [1, 2].map((n) => lot('0001', { url: `${lot('0001').url}#los-${n}` })),
  };
  assert.equal(courtDays(found, { today })[0].lots.length, 2);
  assert.match(courtDaysSection(found, { today }).join('\n'), /ein Verfahren, 2 Einzelgrundstücke/);
});

test('turned down, too dear, unfit and lonely lots make no group', () => {
  const other = [
    { review: { max_eur: 0, note: 'Beispiel', date: '2030-01-01' } },
    { price_eur: 90000, area_m2: 90000 },
    { title: 'Einfamilienhaus' },
    { kind: 'garage' },
    { area_m2: null },
    { deadline: '2029-12-01' },
    { status: 'abgelehnt' },
    { faults: ['Miteigentumsanteil genannt: Was gehört allein?'] },
    { compare: { value: 0.01, basis: 'zu niedrig' } },
  ];
  for (const extra of other) assert.deepEqual(days([lot('0001'), lot('0002', extra)]), []);
});

test('a highest bid from the parcel check is enough', () => {
  const checked = {
    compare: undefined,
    status: 'nur bis Höchstgebot',
    parcel_check: { parcels: [{ number: '1' }], max_bid_eur: 5000 },
  };
  const [group] = days([lot('0001', checked), lot('0002')]);
  assert.ok(group.lots.some((l) => l.max_bid_eur === 5000));
});

test('no section without a group, at most six lots in one', () => {
  assert.deepEqual(courtDaysSection({ budget_eur: 25000, offers: [] }, { today }), []);
  const offers = Array.from({ length: 8 }, (_, i) => lot(`000${i + 1}`));
  const text = courtDaysSection({ budget_eur: 25000, offers }, { today }).join('\n');
  assert.match(text, /^## Gerichtstage mit mehreren passenden Losen/);
  assert.match(text, /8 Lose/);
  assert.match(text, /Weitere 2 in daten.json/);
});
