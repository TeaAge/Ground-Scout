import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCoarseSlope } from '../src/market-scan.mjs';
import { coarseNote, coarseSlopes, COARSE, rasterAround } from '../src/coarse-slope.mjs';

// Heights rising northwards by `pct` percent.
const hill = (pct, calls) => async (url) => {
  calls.push(url);
  const points = new URL(url).searchParams.get('locations').split('|');
  return {
    text: JSON.stringify({
      results: points.map((p) => ({ elevation: (Number(p.split(',')[0]) * 111_320 * pct) / 100 })),
    }),
  };
};
const spot = { lat: 48.8, lon: 9.4, area_m2: 800 };

test('coarse slope reads four rasters per call and measures the plane', async () => {
  const calls = [];
  const found = await coarseSlopes(Array(5).fill(spot), { fetcher: hill(28, calls), pauseMs: 0 });
  assert.equal(calls.length, 2);
  assert.ok(found.every((pct) => Math.abs(pct - 28) < 0.5));
  assert.equal(rasterAround(spot, 800).length, 25);
  assert.match(coarseNote(28), /Steilhang \(grob\)/);
  assert.match(coarseNote(18), /^Hang rund 18 %/);
  assert.equal(coarseNote(10), null);
});

test('coarse slope stops at the limit and after a refusal', async () => {
  const calls = [];
  const errors = [];
  await coarseSlopes(Array((COARSE.requests + 1) * 4).fill(spot), {
    fetcher: hill(1, calls),
    pauseMs: 0,
    errors,
  });
  assert.equal(calls.length, COARSE.requests);
  assert.ok(errors[0].limit);
  let tries = 0;
  const refused = await coarseSlopes(Array(9).fill(spot), {
    fetcher: async () => {
      tries++;
      throw new Error('HTTP 429');
    },
    pauseMs: 0,
  });
  assert.equal(tries, 1);
  assert.ok(refused.every((x) => x === undefined));
});

test('steep ground takes the cautious garden value and never rejects', () => {
  const lot = () => ({ status: 'nur bis Höchstpreis', max_price_eur: 3000, max_steep_eur: 2000 });
  assert.equal(applyCoarseSlope(lot(), 28).max_price_eur, 2000);
  assert.equal(applyCoarseSlope(lot(), 20).max_price_eur, 3000);
  const none = applyCoarseSlope({ ...lot(), max_steep_eur: null }, 30);
  assert.equal(none.status, 'nicht prüfbar');
});
