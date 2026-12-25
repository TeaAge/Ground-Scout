import assert from 'node:assert/strict';
import test from 'node:test';
import { portalNumber, withAge, youngerThan } from '../src/offer-age.mjs';
import { samePlots } from '../src/plot-finder.mjs';
import { NOTHING_NEW, watch, watchMarkdown } from '../src/watch.mjs';

test('the advert number tells the real age, also of a reposted advert', () => {
  assert.equal(portalNumber('222223'), 1);
  assert.equal(portalNumber('AEIOU1'), null);
  const base = { location: '98529 Suhl', area_m2: 1216, price_eur: 30000 };
  const cards = withAge([
    { ...base, url: 'a', id: '3605982801' },
    { ...base, url: 'b', id: '3355703618', area_m2: 1217 },
    { ...base, url: 'c', id: 'HBJDJL', brief: true, area_m2: 1218 },
    { ...base, url: 'd', id: 'GSHDWN', brief: true },
    { ...base, url: 'e', id: 'x', area_m2: 1219 },
  ]);
  assert.deepEqual(
    cards.map((c) => c.age_days),
    [0, 281, 0, 266, null],
  );
  // The fresh advert is the old plot again.
  const plots = samePlots(cards);
  assert.equal(plots.find((c) => c.url === 'a').age_days, 266);
  assert.deepEqual(
    youngerThan(plots, 3).map((c) => c.url),
    ['c', 'e'],
  );
  assert.equal(youngerThan(plots, null), plots);
});

const find = (url, verdict, max_price_eur = 9000) => ({
  offer: { url, title: `Platz ${url}`, location: '1 Ort', price_eur: 5000, area_m2: 700 },
  verdict,
  max_price_eur,
  reasons: ['Grund'],
});

test('the daily run reports only new finds and says clearly when there is nothing', async () => {
  const asked = [];
  const search = {
    Bauplatz: async (o) => {
      asked.push(o);
      return {
        cards: 10,
        errors: [],
        candidates: [find('a', 'MAX_BID'), find('b', 'REJECT'), find('c', 'UNKNOWN')],
      };
    },
  };
  const first = await watch({ days: 2, search });
  assert.equal(asked[0].max_age_days, 2);
  assert.deepEqual(
    first.finds.map((f) => f.offer.url),
    ['a', 'c'],
  );
  assert.match(watchMarkdown(first), /NEUE TREFFER: 1/);
  assert.match(watchMarkdown(first), /## Platz a\n\n- Grund/);
  const second = await watch({ search, known: ['a'] });
  assert.ok(watchMarkdown(second).includes(NOTHING_NEW));
  assert.match(watchMarkdown(second), /nicht prüfbar/);
});

test('a lot turned down by hand wakes nobody up until its price can fit', async () => {
  const search = {
    Bauplatz: async () => ({ cards: 1, errors: [], candidates: [find('https://a', 'MAX_BID')] }),
  };
  const review = { url: 'https://a', max_eur: 3000, note: 'Hang', date: '2026-12-25' };
  const down = await watch({ search, reviews: [review] });
  assert.deepEqual(down.finds, []);
  const text = watchMarkdown(down);
  assert.ok(text.includes(NOTHING_NEW));
  assert.match(text, /durchgefallen/);
  const fits = await watch({ search, reviews: [{ ...review, max_eur: 6000 }] });
  assert.equal(fits.finds.length, 1);
  assert.match(watchMarkdown(fits), /- Von Hand geprüft am 25\.12\.2026/);
});

test('a run that read nothing does not pass for a quiet day', () => {
  const text = watchMarkdown({
    cards: 0,
    days: 3,
    finds: [],
    errors: [{ url: 'x', error: 'HTTP 403' }],
  });
  assert.match(text, /fehlgeschlagen/);
  assert.match(text, /1 Seiten nicht lesbar/);
});
