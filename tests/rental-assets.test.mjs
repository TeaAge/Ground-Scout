import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASSETS,
  countRentals,
  evaluateRental,
  measureCalendar,
  median,
  rentalMarkdown,
} from '../src/rental-assets.mjs';

const legend = (id, name) =>
  `<div class="wpbs-legend-item-icon wpbs-legend-item-icon-${id}" data-type="single"></div><span class=wpbs-legend-item-name>${name}</span>`;
const page = `<div class="wpbs-container wpbs-calendar-1 " data-id="1" data-changeover_start="4" data-changeover_end="3">${legend(1, 'Verfügbar')}${legend(2, 'Gebucht')}${legend(9, 'Feiertag')}</div>`;
const day = (month, d, id) =>
  `<div class="wpbs-date wpbs-legend-item-${id} " data-year="2026" data-month="${month}" data-day="${d}"></div>`;

test('bookings are counted from a public calendar', async () => {
  // Friday to Monday, directly followed by another weekend; a holiday; a long block.
  const june = [
    [5, 4],
    [6, 2],
    [7, 2],
    [8, 3],
    [9, 4],
    [10, 3],
    [20, 9],
  ];
  const result = await measureCalendar(
    { url: 'https://verleih.example/sauna/' },
    {
      year: 2026,
      pauseMs: 0,
      fetcher: async (url, options) => {
        if (!options) return { text: page };
        assert.equal(url, 'https://verleih.example/wp-admin/admin-ajax.php');
        const month = Number(new URLSearchParams(options.body).get('current_month'));
        if (month === 6) return { text: june.map(([d, id]) => day(6, d, id)).join('') };
        if (month === 8)
          return { text: Array.from({ length: 31 }, (_, i) => day(8, i + 1, 2)).join('') };
        return { text: day(month, 1, 1) };
      },
    },
  );
  assert.deepEqual(result, { rentals: 2, rented_days: 4, blocked_days: 31 });
});

test('without half days every booked day counts', () => {
  const days = [1, 2, 3, 7].map((d) => ({ day: d, id: '2' }));
  assert.deepEqual(countRentals(days, { booked: new Set(['2']), start: '3' }), {
    rentals: 2,
    rented_days: 4,
    blocked_days: 0,
  });
  assert.equal(median([1, 9, 3, 5]), 4);
});

test('few rentals fail, many rentals pass', () => {
  const few = evaluateRental(ASSETS.sauna, { rentals: 23, days_per_rental: 2.7 });
  assert.equal(few.verdict, 'REJECT');
  assert.ok(few.rentals_for_rule > few.rentals_for_money_back);
  assert.equal(evaluateRental(ASSETS.sauna, { rentals: 90, days_per_rental: 2.7 }).verdict, 'PASS');
  const text = rentalMarkdown({
    year: 2026,
    measured: [],
    errors: [],
    ideas: [{ ...ASSETS.sauna, rentals: 23, days_per_rental: 2.7, units: 7, ...few }],
  });
  assert.match(text, /abgelehnt/);
});
