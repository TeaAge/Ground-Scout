import assert from 'node:assert/strict';
import test from 'node:test';
import {
  brandenburgValue,
  COURT_FEES_MIN_EUR,
  evaluateLand,
  farmlandValue,
  neededValue,
  saxonyValue,
  joinLots,
  landKind,
  monumentAt,
  parseCatalogue,
  parseLandList,
  premiumPct,
  leaseDeal,
  thinLease,
  leaseLines,
  leaseRent,
} from '../src/auction-land.mjs';
import { huntInvestments, huntMarkdown } from '../src/investment-hunt.mjs';

const block = (id, page, limit, title, lat = 52.1, lon = 14.3) =>
  `<div class="tx_goauktion_block" data-lat="${lat}" data-lon="${lon}">
  <a href="/objekt/${id}.html?cHash=a&amp;b=1">x</a><p class="addr-list">${title}</p>
  <div class="katalogseite"><p>${page}</p></div>
  <div class="verkaufsstatus"><p>Im Nachverkauf</p></div><span class="ForSorting"> ${limit}</span></div>`;

const building =
  '69. 15848 Beeskow - vertragsfrei -\nLage: Brandenburg. Ruhige Lage, Berlin in 90 Minuten.\nObjekt: Unbebautes Grundstück. Lage im Innenbereich gemäß § 34 BauGB.\nGrundstücksgröße: ca. 1.136 m²\nMindestgebot: € 9.500,-*';
const field =
  '16 23974 Neuburg\nLage: Ilow in Mecklenburg-Vorpommern.\nObjekt: Acker mit ca. 47 BP. Außenbereich (siehe § 35 BauGB).\nGrundstück: ca. 16.700 m²\nJahrespacht: ca. € 668,-, verpachtet bis zum 30.09.2028\nMindestgebot: € 22.500,-*';

const zones =
  'Bodenrichtwertanzeige 2026 Bodenrichtwert 0,28 €/m² (Forst) Stichtag 01.01.2026 Entwicklungszustand Fläche der Land- und Forstwirtschaft (LF) Art der Nutzung landwirtschaftliche Fläche (L) Bodenrichtwertanzeige 2026 Bodenrichtwert 32 €/m² (Gemischte Baufläche) Stichtag 01.01.2026 Entwicklungszustand Baureifes Land (B) Art der Nutzung gemischte Baufläche (M) Beitragsrechtlicher Zustand beitragsfrei (frei)';

test('lots of the auction list are read and joined with the catalogue by page and price', () => {
  const list = parseLandList(block('D26-04-069', 1, 9500, 'Grundstück 15848 Beeskow'));
  assert.equal(list.length, 1);
  assert.deepEqual(
    [list[0].id, list[0].page, list[0].limit_eur, list[0].postcode, list[0].lat],
    ['D26-04-069', 1, 9500, '15848', 52.1],
  );
  const [lot] = joinLots(list, { 'D26-04': parseCatalogue([building]) });
  assert.equal(lot.area_m2, 1136);
  assert.equal(lot.described, true);
  assert.equal(landKind(lot), 'building');
  assert.equal(joinLots(list, {})[0].described, false);
});

test('fields, houses and shares are told apart', () => {
  const [lot] = parseCatalogue([field]);
  assert.deepEqual([lot.area_m2, lot.rent_eur_year, lot.soil_points], [16700, 668, 47]);
  assert.equal(landKind({ title: 'Acker', ...lot }), 'farmland');
  assert.equal(
    landKind({ title: 'Freizeitgrundstück mit Bungalow', description: 'Innenbereich' }),
    'other',
  );
  assert.equal(
    landKind({ title: 'Garten', description: 'Lage im Außenbereich (§ 35 BauGB)' }),
    'other',
  );
});

test('the building land value ignores forest and farmland zones at the same point', async () => {
  const value = await brandenburgValue(
    { lat: 52.1, lon: 14.3 },
    async () => ({ text: zones }),
    'building',
  );
  assert.deepEqual(value, {
    eur_m2: 32,
    date: '01.01.2026',
    use: 'gemischte Baufläche',
    serviced: true,
  });
  const none = zones.split('Bodenrichtwertanzeige')[1];
  assert.equal(
    await brandenburgValue({ lat: 1, lon: 1 }, async () => ({ text: none }), 'building'),
    null,
  );
});

test('farmland value and monuments are read for the point', async () => {
  const field = await brandenburgValue(
    { lat: 1, lon: 1 },
    async () => ({ text: zones }),
    'farmland',
  );
  assert.equal(field.eur_m2, 0.28);
  const answer = (text) => async () => ({ text });
  const at = { lat: 52.1, lon: 14.3 };
  assert.equal(await monumentAt(at, answer('<FeatureCollection><featureMember/>')), true);
  assert.equal(await monumentAt(at, answer('<FeatureCollection/>')), false);
  // An error page is no all-clear.
  await assert.rejects(monumentAt(at, answer('<html>Fehler</html>')));
});

test('land is planned with premium, tax, rent and three sale prices', () => {
  const land = {
    price_eur: 22500,
    area_m2: 16700,
    value_eur_m2: 2.55,
    rent_eur_year: 668,
    state: 'mv',
    budget_eur: 30000,
  };
  const r = evaluateLand(land);
  assert.ok(r.base.capital_eur > 22500 * (1 + premiumPct(22500) / 100 + 0.06));
  assert.ok(r.base.irr_after_labour_pct > r.stress.irr_after_labour_pct);
  assert.ok(r.stress.irr_after_labour_pct > r.severe.irr_after_labour_pct);
  assert.equal(r.verdict, 'MARGINAL');
  assert.ok(r.max_purchase_price_eur < 22500);
  assert.equal(evaluateLand({ ...land, value_eur_m2: 1.5 }).verdict, 'REJECT');
});

test('an answer without a value is not taken as a farmland price', async () => {
  assert.equal(await farmlandValue({ lat: 53.9, lon: 11.5 }, async () => ({ text: '' })), null);
});

test('the hunt compares an unsold building plot with the official value', async () => {
  const list =
    block('D26-04-069', 1, 9500, 'Großes Grundstück 15848 Beeskow') +
    block('D26-04-070', 1, 8000, 'Ferienhaus 15848 Beeskow') +
    block('D26-04-071', 1, 90000, 'Grundstück 15848 Beeskow') +
    block('S26-04-001', 2, 9000, 'Wiese Wandlitzer Chaussee 16515 Mühlenbecker Land');
  const seen = [];
  const fetcher = async (url) => {
    seen.push(url);
    if (/status=nachverkauf/.test(url)) return { text: list };
    if (/boris_wms/.test(url)) return { text: zones };
    if (/\.html/.test(url)) return { text: '<a href="/k/D26-04.pdf#page=1">Katalog</a>' };
    throw new Error('kein Katalog');
  };
  const report = await huntInvestments(
    { strategies: ['auction_land'], budget_eur: 20000 },
    { fetcher },
  );
  // Without a catalogue nothing is known about a lot, so none is recommended.
  assert.equal(report.candidates.length, 0);
  assert.equal(report.searched.auction_land.found, 4);
  assert.equal(report.errors.length, 2);
  assert.ok(seen.some((u) => u.endsWith('/k/D26-04.pdf')));
  // "Chaussee" contains "haus" but is no house.
  assert.ok(seen.some((u) => u.includes('S26-04-001')));
  assert.ok(!seen.some((u) => u.includes('D26-04-070')));
  assert.match(huntMarkdown(report), /Kein Angebot/);
});

test('a source that cannot be read is not reported as an empty market', async () => {
  const report = await huntInvestments(
    { strategies: ['auction_land'], budget_eur: 20000 },
    {
      fetcher: async () => {
        throw new Error('Verbindung abgebrochen');
      },
    },
  );
  const page = huntMarkdown(report);
  assert.match(page, /Nicht geprüft, weil die Quelle nicht lesbar war: auction_land/);
  assert.doesNotMatch(page, /Kein Angebot besteht/);
});

test('Saxony: only ready building land counts and a service error is no empty answer', async () => {
  const zone = (id, value, state) =>
    `  Feature ${id}:\n    BODENRICHTWERT_TEXT = '${value}'\n    ENTWICKLUNGSZUSTAND_TEXT = '${state}'\n    NUTZUNG_TEXT = 'Wohnbaufläche'\n    STICHTAG_TXT = '01.01.2026'\n`;
  const at = { lat: 50.83, lon: 12.92 };
  const look = (text) => saxonyValue(at, async () => ({ text }), 'building');
  const text = `Layer 'x'\n${zone(1, '8,50', 'Bauerwartungsland')}${zone(2, '45', 'Baureifes Land')}`;
  assert.deepEqual(await look(text), {
    eur_m2: 45,
    date: '01.01.2026',
    use: 'Wohnbaufläche',
    state: 'Baureifes Land',
  });
  assert.equal(await look('Search returned no results.'), null);
  await assert.rejects(look('<ServiceException>'));
});

test('without an official value the break-even land value is named', () => {
  const lot = { price_eur: 20000, area_m2: 69360, rent_eur_year: 912, state: 'st' };
  const v = neededValue(lot);
  assert.equal(evaluateLand({ ...lot, value_eur_m2: v }).verdict, 'PASS');
  assert.notEqual(evaluateLand({ ...lot, value_eur_m2: v - 0.01 }).verdict, 'PASS');
  assert.equal(neededValue({ ...lot, price_eur: 90000 }), null);
});

test('A running lease gives an approximate ceiling and the measured hammer price', () => {
  const text =
    'Objekt: Grundstück mit 16 Garagen im Fremdeigentum, Zuwegung über Fremdflurstücke. Jahrespacht (netto): ca. € 995,– (für die Flächen der 16 Garagen)';
  const deal = leaseDeal({ text, limit_eur: 8000, state: 'th' });
  assert.deepEqual(
    [deal.rent_eur_year, deal.users, deal.foreign, deal.max_bid_eur, deal.hammer.eur],
    [995, '16 Garagen', true, 4700, 49800],
  );
  assert.match(leaseLines(deal).join(' '), /SchuldRAnpG.*Werterstattung.*gefangenes Grundstück/);
  // Too little rent for the price, monthly amounts and farmland words do not count.
  assert.equal(leaseDeal({ text, limit_eur: 20000, state: 'th' }), null);
  assert.equal(leaseRent('Erbbauzins mtl. ca. € 65'), null);
  assert.equal(leaseRent('Die Jahresnettopacht beträgt insgesamt ca. € 380 und'), 380);
  assert.equal(leaseDeal({ text: 'Acker, Jahrespacht: € 900', limit_eur: 2000 }), null);
});

test('a court lot pays no notary: at least 200 € instead of 450 €', () => {
  const small = { price_eur: 4000, area_m2: 2000, value_eur_m2: 4, state: 'sn' };
  const house = evaluateLand({ ...small, premium_pct: 0 });
  const court = evaluateLand({ ...small, premium_pct: 0, fees_min_eur: COURT_FEES_MIN_EUR });
  assert.equal(house.base.capital_eur - court.base.capital_eur, 250);
  assert.ok(court.max_purchase_price_eur > house.max_purchase_price_eur);
});

test('says so where the rent of ground under foreign huts is far too small', () => {
  const text =
    'Kleingartenanlage mit 11 Parzellen, über einen Generalpachtvertrag verpachtet. Jahrespacht: ca. € 52,- Mindestgebot: € 7.000,–';
  assert.deepEqual(thinLease({ text, limit_eur: 7000 }), { rent_eur_year: 52, share_pct: 0.7 });
  // A fair rent, own garages and a leased field are other cases.
  assert.equal(thinLease({ text, limit_eur: 1000 }), null);
  assert.equal(thinLease({ text: 'Garagen vermietet. Jahresmiete: € 52', limit_eur: 7000 }), null);
  assert.equal(thinLease({ text: 'Acker. Jahrespacht: € 94', limit_eur: 17500 }), null);
});
