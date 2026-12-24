import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appsMarkdown,
  assessApp,
  findApps,
  ownTrend,
  readProfile,
  statedMonth,
  steadyMonth,
  yearlyChange,
} from '../src/app-offers.mjs';

const page = ({ months, last = months.at(-1), price = '$5,000', text = '' }) =>
  [
    '- Name: Beispiel',
    `- Description: ${text}`,
    `- Last 30 days revenue snapshot: $${last}`,
    '- Revenue data last synced: 2026-12-23T18:00:00Z',
    '### Monthly revenue timeline',
    '| Month | Verified revenue |',
    '| --- | ---: |',
    ...months
      .map((x, i) => [i, x])
      .filter(([, x]) => x != null)
      .map(
        ([i, x]) => `| 2026-${String(i + 1).padStart(2, '0')} | $${x.toLocaleString('en-US')} |`,
      ),
    '| 2026-12 | $9,999 |',
    '',
    '## Metric Snapshots',
    '- Last 30 days profit margin: 90.0%',
    `- Asking price: ${price}`,
  ].join('\n');
const even = (x) => Array(11).fill(x);
const change = { base: 0.8, stress: 0.5 };
const judge = (p) => assessApp(p, { change, usd_eur: 0.9 });

test('the page is read without the running month, and a month without sales counts as zero', () => {
  const months = even(1000);
  months[4] = null;
  const p = readProfile(page({ months }), 'beispiel');
  assert.equal(p.months.length, 11);
  assert.equal(p.months[4], 0);
  assert.equal(p.price_usd, 5000);
  assert.equal(p.margin_pct, 90);
});

test('a jump right before the sale does not raise the value', () => {
  const p = readProfile(page({ months: even(100), last: 1641, price: '$2,490' }));
  assert.equal(steadyMonth(p), 100);
  const r = judge(p);
  assert.equal(r.verdict, 'REJECT');
  assert.match(r.notes.join(), /sprang/);
});

test('the smaller figure in the seller text beats the whole payment account', () => {
  assert.equal(statedMonth('22k users / 475$ MRR, ~$465/month, $2,418 total since May'), 465);
  assert.equal(statedMonth('Plans from $9.99/month'), null);
  const p = readProfile(page({ months: even(5000), text: 'about $465/month', price: '$17,900' }));
  const r = judge(p);
  assert.equal(r.verdict, 'REJECT');
  assert.match(r.notes.join(), /anderes Geschäft/);
});

test('a falling program keeps falling in the calculation', () => {
  const p = readProfile(
    page({ months: [...Array(5).fill(4000), 4000, 4000, 4000, 2000, 2000, 2000] }),
  );
  assert.ok(ownTrend(p) < 0.1);
  assert.equal(ownTrend({ ...p, months: even(10), last_30_days_usd: 10 }), 1);
});

test('steady sales at a low price pass, young programs stay open', () => {
  assert.equal(judge(readProfile(page({ months: even(1500) }))).verdict, 'PASS');
  assert.equal(
    judge(readProfile(page({ months: [...Array(6).fill(null), ...Array(5).fill(900)] }))).verdict,
    'UNKNOWN',
  );
});

test('shrinking is measured only with enough programs and growth is never assumed', () => {
  assert.equal(yearlyChange([]).count, 0);
  const grown = Array(9).fill({ months: [...Array(5).fill(100), 0, ...Array(5).fill(300)] });
  assert.equal(yearlyChange(grown).base, 1);
  assert.ok(yearlyChange(grown).stress < 1);
});

test('the search reads only the offered pages and stops when the site refuses', async () => {
  const seen = [];
  const fetchText = async (url) => {
    seen.push(url);
    if (url.endsWith('/api/ai')) return '{"bestDeals":[{"slug":"a","askingPrice":4000}]}';
    if (url.includes('/acquire/')) return '<a href="/startup/b">b</a>';
    if (url.endsWith('/a.md')) throw new Error('HTTP 429');
    return page({ months: even(100) });
  };
  const r = await findApps({ usd_eur: 0.9, fetchText, pause_ms: 0 });
  assert.equal(r.read, 0);
  assert.ok(!seen.some((u) => u.endsWith('/b.md')));
  assert.match(appsMarkdown(r), /429/);
});
