import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findParking,
  judgeParking,
  parkingMarkdown,
  parkingPages,
  parkingTerms,
} from '../src/parking-finder.mjs';

const offer = (over = {}) => ({
  url: 'https://www.kleinanzeigen.de/s-anzeige/x/1-197-1',
  title: 'Tiefgaragenstellplatz zu verkaufen',
  text: 'Der Stellplatz ist für 60 € im Monat vermietet. Das Hausgeld beträgt 15 € monatlich.',
  details: 'Art Kaufen',
  price_eur: 12000,
  location: '81377 München',
  state: 'by',
  unavailable: null,
  ...over,
});

test('rent and fee are read from the wording of real adverts', () => {
  const read = (text, title = 'Stellplatz') => {
    const t = parkingTerms({ title, text });
    return [t.rent_eur_month, t.fee_eur_month];
  };
  assert.deepEqual(read('Die Garage ist für 100 € / Monat vermietet.'), [100, null]);
  assert.deepEqual(
    read('Die Grundmiete beträgt 50,- € im Monat. Das monatliche Wohngeld beträgt 19,- €.'),
    [50, 19],
  );
  assert.deepEqual(
    read('Stellplatz ist vermietet, für 55 Eur/Monat. Hausgeld 20Eur/Monat'),
    [55, 20],
  );
  // The purchase price and the reserve are neither rent nor fee.
  assert.deepEqual(read('Kaufpreis 12.900 €. Erhaltungsrücklage ca. 1.490 €. Leer.'), [null, null]);
});

test('rent per space counts for every space in the advert', () => {
  const two = parkingTerms({
    title: 'Zwei vermietete Duplexstellplätze zu verkaufen',
    text: 'Hausgeld nur 36 € pro Monat je Stellplatz. Mieteinnahmen 100 € pro Stellplatz im Monat.',
  });
  assert.deepEqual([two.units, two.rent_eur_month, two.fee_eur_month], [2, 200, 72]);
  const each = parkingTerms({
    title: '3 Duplex-Stellplätze',
    text: 'Je 12.000 €. Miete 55 € je Stellplatz.',
  });
  assert.equal(each.rent_eur_month, 55);
});

test('a space passes only at a price its rent can carry', () => {
  const dear = judgeParking(offer());
  assert.equal(dear.verdict, 'abgelehnt');
  assert.ok(dear.max_price_eur < 12000);
  const cheap = judgeParking(
    offer({ price_eur: 3000, text: 'Vermietet für 80 € im Monat. Hausgeld 10 €.' }),
  );
  assert.equal(cheap.verdict, 'besteht');
  assert.ok(cheap.base_irr_pct >= 9 && cheap.stress_irr_pct >= 2);
});

test('leased land, silence about the rent and sold offers are not recommended', () => {
  const leased = judgeParking(
    offer({ price_eur: 3000, text: 'Vermietet für 80 €. Pachtgarage, Jahrespacht 90 €.' }),
  );
  assert.equal(leased.verdict, 'abgelehnt');
  assert.match(leased.notes.join(' '), /gepachtet/);
  assert.equal(judgeParking(offer({ text: 'Trocken und hell.' })).verdict, 'nicht prüfbar');
  assert.equal(judgeParking(offer({ unavailable: 'Reserviert' })).verdict, 'nicht mehr verfügbar');
});

test('the search uses lists that robots.txt allows and reports what it could not read', async () => {
  for (const url of parkingPages(2)) assert.doesNotMatch(url, /preis:|anzeige:/);
  const card = (id, title, price_eur) => ({ id, title, price_eur, url: `https://x.test/${id}` });
  let call = 0;
  const reader = async (urls) =>
    ++call === 1
      ? {
          pages: [
            {
              value: [
                card('1', 'Stellplatz', 12000),
                card('2', 'Stellplatz zu vermieten', 60),
                card('3', 'Isolierte Garage aus Sandwichpaneelen', 9000),
              ],
            },
          ],
          errors: [{ url: urls[1], error: 'HTTP 500' }],
        }
      : { pages: urls.map((url) => ({ value: offer({ url }) })), errors: [] };
  const found = await findParking({ reader });
  assert.equal(found.cards, 1);
  assert.equal(found.offers.length, 1);
  const report = parkingMarkdown(found);
  assert.match(report, /HTTP 500/);
  assert.match(report, /ohne Wertzuwachs/);
});

test('adverts read within 14 days are taken over instead of asked again', async () => {
  const card = (id) => ({ id, title: 'Stellplatz', price_eur: 12000, url: `https://x.test/${id}` });
  const advert = (url) => offer({ url });
  const run = async (earlier, today) => {
    const asked = [];
    const reader = async (urls) => {
      if (urls[0]?.includes('kleinanzeigen'))
        return { pages: [{ value: [card('1'), card('2')] }], errors: [] };
      asked.push(...urls);
      return { pages: urls.map((url) => ({ url, value: advert(url) })), errors: [] };
    };
    return { found: await findParking({ reader, earlier, today }), asked };
  };
  const first = await run(null, '2026-12-01');
  assert.equal(first.asked.length, 2);
  const next = await run(first.found, '2026-12-10');
  assert.deepEqual([next.asked.length, next.found.reused, next.found.offers.length], [0, 2, 2]);
  const late = await run(next.found, '2026-12-20');
  assert.equal(late.asked.length, 2);
  // Files of older versions have only the judged rows.
  const old = await run({ offers: first.found.offers, at: '2026-12-01' }, '2026-12-10');
  assert.equal(old.asked.length, 0);
});
