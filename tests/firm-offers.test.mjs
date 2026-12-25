import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assessFirm,
  findFirms,
  firmsMarkdown,
  readFirm,
  statedHours,
  takeoverCase,
  textPrice,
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

test('adverts are a second source, placeholder prices stay open and hollow offers sink', async () => {
  const card = (id, title, price, text) =>
    `<article data-adid="${id}" data-href="/s-anzeige/x/${id}"><h2>${title}</h2><p>${text}</p><p>${price}</p></article>`;
  const list =
    card(1, 'Geschäftsübernahme Online-Shop', '900 €', 'Umsatz 50.000 €, Kundenstamm') +
    card(2, 'Automatenaufstellung abzugeben', '1 € VB', 'Stammkunden seit Jahren') +
    card(3, 'Lieferdienst mit Kundenstamm', '8.000 €', 'Kurz');
  const full = `<h1 id="viewad-title">Lieferdienst</h1><h2 id="viewad-price">8.000 €</h2><p id="viewad-description-text">Jahresumsatz 40.000 €. 12 Wartungsverträge, Miete 300 €, Fahrzeug dabei.</p>`;
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    if (url.includes('nexxt')) return { status: 200, text: '{"items":[]}' };
    if (url.endsWith('/s-anzeige/x/3')) return { status: 200, text: full };
    if (url.endsWith('/s-anzeige/x/1')) return { status: 200, text: '' };
    if (url.includes('/s-anzeige/')) return { status: 429, text: '' };
    return { status: 200, text: list };
  };
  const result = await findFirms({ classified: true, pause_ms: 0, fetchImpl });
  const [first, second, last] = result.firms;
  assert.equal(first.price_eur, 8000);
  assert.equal(first.revenue_eur, 40000);
  assert.equal(first.stated.rent_eur, 300);
  assert.equal(first.stated.contracts, '12 Wartungsverträge');
  assert.equal(second.price_eur, null);
  assert.equal(last.hollow, 'Online-Shop ohne Ware');
  assert.equal(seen.filter((u) => u.includes('/s-anzeige/')).length, 3);
  assert.ok(result.errors.some((e) => /429/.test(e.error)));
  assert.match(firmsMarkdown(result), /Preis erfragen/);
});

test('a price named in the text replaces a placeholder in the price field', () => {
  assert.equal(textPrice('Die Ablösesumme für die Übernahme beträgt 25.000 €.'), 25000);
  assert.equal(textPrice('Kaltmiete 1170€ NK 170€ Übernahmepreis 118T'), 118000);
  assert.equal(textPrice('Kaltmiete 300 €'), null);
});

test('a fixed price in brackets; of several models the lowest fixed price', () => {
  const firm = readFirm(
    raw({
      price: undefined,
      description:
        'Jahresnettovergütung: 10.485 €. Kaufpreis: - Modell A: Festpreis 0,6 × Jahresnettovergütung (6.291 €). - Modell B: 1,0 × Jahresnettovergütung (bis 10.485 €).',
    }),
  );
  assert.equal(firm.price_eur, 6291);
  assert.equal(firm.price_models, true);
  assert.equal(
    readFirm(raw({ price: undefined, description: 'Festpreis: 5.000 €' })).price_eur,
    5000,
  );
});
