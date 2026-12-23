import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assessFirm,
  findFirms,
  firmsMarkdown,
  readFirm,
  statedHours,
  takeoverCase,
} from '../src/firm-offers.mjs';

const raw = (over = {}) => ({
  id: 1,
  title: 'Hausmeisterdienst mit Bestandskunden',
  description: 'Jahresumsatz: ca. 90.000 €. Gewinn ca. 40.000 € im Jahr. Kaufpreis: 12.500 € VB.',
  location: { ort: 'Musterstadt', state: { name: 'Hessen' } },
  industry: { category: { name: 'Hausmeisterdienst' } },
  price: { range: 'UNDER_50K', exact: null, note: null },
  firstPublishedAt: '2026-06-02T12:00:00Z',
  ...over,
});

test('price, revenue and profit are read as the seller wrote them', () => {
  const firm = readFirm(raw());
  assert.equal(firm.price_eur, 12500);
  assert.equal(firm.revenue_eur, 90000);
  assert.equal(firm.profit_eur, 40000);
  const titled = readFirm(
    raw({ title: 'Stand: 32.500 € VB', description: 'Kaufpreis unter dem Richtwert (36–37 T€).' }),
  );
  assert.equal(titled.price_eur, 32500);
  assert.equal(titled.profit_eur, null);
});

test('stated numbers never lead to a pass and missing ones stay missing', () => {
  const good = assessFirm(readFirm(raw()));
  assert.equal(good.verdict, 'BID_LIMIT');
  const { price_eur } = good.limit;
  const dearer = { profit_eur: 40000, hours: good.hours, price_eur };
  assert.ok(takeoverCase(dearer, 'base').irr_after_own_pay_pct >= 9);
  assert.ok(takeoverCase(dearer, 'stress').profit_after_price_eur >= 0);
  const poor = assessFirm(readFirm(raw({ description: 'Umsatz 50.000 €. Gewinn 9.000 €.' })));
  assert.equal(poor.verdict, 'MARGINAL');
  const silent = assessFirm(readFirm(raw({ description: 'Treuer Kundenstamm.' })));
  assert.equal(silent.verdict, 'UNKNOWN');
  assert.ok(silent.reasons.includes('kein Gewinn genannt'));
});

test('licensed trades, firms without sales and prices above the budget are rejected', () => {
  const salon = raw({ industry: { category: { name: 'Friseursalon' } } });
  assert.equal(assessFirm(readFirm(salon)).verdict, 'REJECT');
  const idea = raw({ description: 'Asset Deal ohne bestehende Umsätze. Kaufpreis: 9.900 €' });
  assert.equal(assessFirm(readFirm(idea)).verdict, 'REJECT');
  assert.equal(assessFirm(readFirm(raw()), { budget_eur: 10000 }).verdict, 'REJECT');
});

test('the search reads each firm once and stops when the source refuses', async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    return {
      status: 200,
      text: JSON.stringify(
        url.includes('/search/')
          ? { items: [{ id: 1, categoryName: 'Hausmeisterdienst' }] }
          : raw(),
      ),
    };
  };
  const result = await findFirms({ terms: ['a', 'b'], pause_ms: 0, fetchImpl });
  assert.equal(result.firms.length, 1);
  assert.equal(seen.length, 3);
  assert.match(firmsMarkdown(result), /12\.500 €/);

  let calls = 0;
  const refused = await findFirms({
    pause_ms: 0,
    fetchImpl: async () => (calls++, { status: 403, text: '' }),
  });
  assert.equal(calls, 1);
  assert.match(firmsMarkdown(refused), /Nicht gelesen/);
});

test('stated working time counts at its upper end plus office hours', () => {
  assert.equal(statedHours('bei einem täglichen Zeitaufwand von nur 30–60 Minuten'), 425);
  assert.equal(statedHours('Wenig Aufwand'), null);
});
