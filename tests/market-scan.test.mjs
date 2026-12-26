import assert from 'node:assert/strict';
import test from 'node:test';
import { afterSale, collect, diiaEnded, repeatNote } from '../src/diia-sales.mjs';
import {
  faultsOf,
  finishOffers,
  expectedHammer,
  courtAbove,
  assess,
  isHouse,
  kindOf,
  markNew,
  marketMarkdown,
  mergeOffers,
  priceCheck,
  scanMarket,
  whyUnchecked,
  reopen,
  askBack,
  noAccess,
} from '../src/market-scan.mjs';
import { auctionParcelChecks, isCandidate, saysBuildable } from '../src/auction-parcels.mjs';
import {
  LANDS,
  KLEINANZEIGEN,
  SOURCES,
  applyBids,
  classifiedPlots,
  bimaOffers,
  blbCards,
  lmbvDetail,
  sparkasseOffers,
  zfmAds,
  zvnowDetail,
  diiaDetail,
  diiaList,
  diiaRunning,
  hlgCards,
  immoweltCards,
  lgsaCards,
  marktCards,
  offer,
  ohneMaklerCards,
  pilotOffers,
  reader,
  sueddeutscheCards,
  zvnowArea,
  zvnowCards,
  ZVNOW,
} from '../src/market-sources.mjs';

const AT = 'https://example.test/';

test('DIIA: start price stays a start price, the running bid and dealer limit are kept', () => {
  const [lot] = diiaList(
    `<ul><li class="object-list-item" id="object-1"><h2><a href="./?loadObjectId=1">Waldfläche</a></h2>
    <div>Zuschlag am 12.01.2027 ab 11:00 Uhr</div><ul><li>Grundstücksgröße: 2.009 m²</li></ul>
    <span class="postal-code">14621</span> <span class="locality">Musterdorf</span>
    <span>1.200 EUR Startpreis</span><span>1.600 EUR Höchstgebot</span></li></ul>`,
    AT,
  );
  assert.deepEqual(
    [lot.price_eur, lot.price_kind, lot.bid_eur, lot.area_m2, lot.deadline, lot.state],
    [1200, 'start', 1600, 2009, '2027-01-12', 'br'],
  );
  assert.equal(
    diiaDetail('<main>Das Objekt steht nur für inländische Händler zur Verfügung.</main>')
      .dealers_only,
    true,
  );
  assert.throws(() => diiaList('<p></p>', AT), /nicht erkannt/);
});

test('DIIA: every running auction is read, not only the first page of the next one', async () => {
  const pick =
    '<select><option selected value="__all__">Auktionstitel<option  value="487">Auktion am 12. Januar 2027</option><option  value="488">Auktion am 21. Januar 2027</option></select>';
  const lot = (id) =>
    `<li class="object-list-item" id="object-${id}"><h2><a href="./?loadObjectId=${id}">Wiese</a></h2><span class="postal-code">14621</span> <span class="locality">Musterdorf</span><span>1.200 EUR Startpreis</span></li>`;
  const asked = [];
  const fetcher = async (url) => {
    const q = new URL(url).searchParams;
    const auction = q.get('a_searchData::auctionId__searchSelectAuctionId');
    const kind = q.get('a_searchData::estateType__equal');
    asked.push(`${auction} ${kind}`);
    const ids = !auction ? [1] : kind !== 'estateTypeLand' ? [] : auction === '487' ? [1, 2] : [3];
    return { text: `${pick}<ul>${ids.map(lot).join('') || 'Keine Einträge vorhanden.'}</ul>` };
  };
  const read = reader('diia', { fetcher, pauseMs: 0 });
  const lots = await diiaRunning(read);
  assert.deepEqual(
    lots.map((o) => o.url.match(/Id=(\d)/)[1]),
    ['1', '2', '3'],
  );
  assert.equal(asked.length, 7);
  assert.deepEqual(read.errors, []);
});

test('BImA: sales and yearly leases, no flats for rent', () => {
  const item = (id, extra) => ({ id, attributes: { offer_id: id, title: 'Grundstück', ...extra } });
  const offers = bimaOffers(
    {
      meta: { total: 3 },
      data: [
        item('1', {
          commercialization_type: 'BUY',
          property_type: 'buy_site',
          display_price: 9000,
          display_price_attribute_name: 'buy_price',
          display_area: 800,
          display_area_attribute_name: 'plot_area',
          city: 'Musterdorf',
          postcode: '39164',
          federal_state: 'sachsen_anhalt',
        }),
        item('2', {
          commercialization_type: 'LEASE',
          display_price: 100,
          display_price_attribute_name: 'lease_per_year',
        }),
        item('3', { commercialization_type: 'RENT', property_type: 'rent_apartment' }),
      ],
    },
    AT,
  );
  assert.deepEqual(
    offers.map((o) => [o.price_eur, o.price_kind, o.area_m2]),
    [
      [9000, 'fest', 800],
      [100, 'pacht_jahr', null],
    ],
  );
});

test('LGSA and HLG cards', () => {
  const [lot] = lgsaCards(
    `<a class="grundstueckTeaser" href="/x/1/"><div class="text"><h3 class="titel">Forstfläche</h3>
    <div class="ort">06917 Musterdorf</div><div><strong>Fläche: </strong>13.761 m² Wald<br>
    <strong>Kaufpreis: </strong>Gebotsverfahren; Mindestgebot 11.600,00 €</div></div></a>`,
    AT,
  );
  assert.deepEqual([lot.price_eur, lot.price_kind, lot.area_m2], [11600, 'mindest', 13761]);
  const [plot] = hlgCards(
    `<div class="line_bottom"><a href="${AT}#objekt,BG1"></a><h2>Wohngebiet »A«</h2>
    <p><strong>36219 Musterdorf</strong></p><p>Bauplätze ab:</p><p>536 m²</p><p>Preise ab:</p>
    <p>41,00 €/m²</p></div>`,
  );
  assert.deepEqual([plot.price_eur, plot.area_m2, plot.postcode], [21976, 536, '36219']);
});

test('portals: immowelt, sueddeutsche, ohne-makler, markt', () => {
  const [iw] = immoweltCards(
    `<div data-testid="serp-core-classified-card-testid"><a href="${AT}expose/a?x=1"
    title="Grundstück zum Kauf - Musterdorf - 4.700 € - 6.520 m² Grundstück"></a>
    <div data-testid="cardmfe-description-box-address">Ortsteil, Musterdorf (02943)</div></div>`,
    AT,
  );
  assert.deepEqual(
    [iw.price_eur, iw.area_m2, iw.postcode, iw.url],
    [4700, 6520, '02943', `${AT}expose/a`],
  );
  const [sz] = sueddeutscheCards(
    `<div class="js-serp-item"><button class="js-bookmark-btn" data-id="GWHS8Q" data-title="Acker"
    data-url="/immobilien/a" data-price="15.990,00 €" data-space="8.081" data-address="83125 Musterdorf">
    </button><p class="js-show-more-item">Ein Zuschlag ist gegebenenfalls schon ab 11.193 € möglich.</p></div>`,
    'https://immobilienmarkt.sueddeutsche.de/suche/x',
  );
  assert.equal(sz.url, 'https://immobilienmarkt.sueddeutsche.de/immobilien/a');
  // A broker advert for a forced sale shows a court value, not a price.
  assert.equal(sz.price_kind, 'verkehrswert');
  assert.match(sz.note, /ab 11\.193 €/);
  const [om] = ohneMaklerCards(
    `<a data-om-id="1" data-om-type="SELL" href="/immobilie/1/"><span class="text-primary-500">9.000 €</span>
    <h4>Grundstück</h4><span> 32257 Musterdorf </span><div title="Grundstücksfläche">659m²</div></a>`,
    AT,
  );
  assert.deepEqual([om.price_eur, om.area_m2, om.postcode], [9000, 659, '32257']);
  const item = (category, title, price) =>
    `<li class="clsy-c-result-list-item"><div class="clsy-c-result-list-item__date">Gestern, 08:00</div>
    <h2><a href="${AT}a/1/">${title}</a></h2><span class="clsy-visually-hidden">2 Bilder, Kategorie: ${category}</span>
    <div class="clsy-c-result-list-item__price-amount">${price}</div>
    <div class="clsy-c-result-list-item__location">85540&#160;Musterdorf</div></li>`;
  const cards = marktCards(
    item('Freizeitgrundstücke', 'Garten 400 m²', '1.200 €') + item('Wohnungen', 'Wohnung', '900 €'),
    AT,
  );
  assert.deepEqual(
    cards.map((c) => [c.land, c.price_eur, c.area_m2, c.age]),
    [
      [true, 1200, 400, 1],
      [false, 900, null, 1],
    ],
  );
});

test('court lists: zvnow and zvg-pilot give court values, houses are left out', () => {
  const card = (slug, title) =>
    `<a href="/zwangsversteigerungen/${slug}-07952-x.a1"><p class="truncate">${title}</p>
    <p class="truncate">Musterdorf, Sachsen</p><time datetime="2027-03-16T09:00:00.000Z"></time>
    <p class="font-bold">3.300 € </p></a>`;
  const [plot, house] = zvnowCards(card('a', 'unbebautes Grundstück') + card('b', 'Wohnhaus'), AT);
  assert.deepEqual(
    [plot.price_eur, plot.price_kind, plot.postcode, plot.deadline, plot.land, house.land],
    [3300, 'verkehrswert', '07952', '2027-03-16', true, false],
  );
  assert.equal(zvnowArea('<html><body><div>Grundstück<b>2.880 m²</b></div></body></html>'), 2880);
  const lots = pilotOffers(
    [
      {
        slug: 's',
        objektart: 'unbebautes Grundstück',
        plz: '04178',
        ort: 'Musterstadt',
        bundesland: 'sachsen',
        verkehrswertCent: 1200000,
        grundstueckQm: '612.00',
        termin: '2027-01-05T09:00:00.000Z',
      },
      { slug: 't', objektart: 'Einfamilienhaus', verkehrswertCent: 100 },
    ],
    '2026-12-25',
  );
  assert.deepEqual(
    lots.map((o) => [o.price_eur, o.area_m2, o.price_kind, o.state]),
    [[12000, 612, 'verkehrswert', 'sn']],
  );
});

test('what is no price: leasehold, placeholder, bids', () => {
  const kind = (text, price_eur, area_m2 = 500) =>
    offer({ title: 'Grundstück', text, price_eur, area_m2 }).price_kind;
  assert.equal(kind('Erbbaurecht', 3000), 'erbbau');
  assert.equal(kind('', 390, 2800), 'unklar');
  assert.equal(kind('Gegen Mindestgebot', 5000), 'mindest');
  assert.equal(kind('Versteigerung im Juni', 5000), 'start');
  assert.equal(kind('ruhig', 5000), 'fest');
  assert.equal(kind('Preis ist reine Fiktion, bitte beachten', 5000), 'unklar');
  assert.equal(kind('Preis ist ab, für ein Teilstück ohne Bebauung', 13000), 'unklar');
  assert.equal(kind('Der Preis ist verhandelbar', 5000), 'fest');
});

test('houses out, kinds from the title first', () => {
  assert.equal(isHouse({ title: 'Grundstück mit saniertem Einfamilienhaus' }), true);
  assert.equal(isHouse({ title: 'Wohnhausruine' }), true);
  assert.equal(isHouse({ title: 'Bauplatz für Ihr Einfamilienhaus' }), false);
  assert.equal(isHouse({ title: 'Wiese zwischen Wohnhäusern' }), false);
  assert.equal(
    isHouse({
      title: 'Baureifes Land',
      text: 'Das Grundstück umfasst 1.250 m² und ist mit einer Doppelhaushälfte aus dem Baujahr 1900 bebaut.',
    }),
    true,
  );
  assert.equal(
    isHouse({
      title: 'Baureifes Land',
      text: 'Das Grundstück umfasst 1.250 m² und kann mit einer Doppelhaushälfte bebaut werden.',
    }),
    false,
  );
  assert.equal(kindOf({ title: 'Garten am Waldrand' }), 'garten');
  assert.equal(kindOf({ title: 'Unbebautes Grundstück', text: 'mit Garage' }), 'sonstiges');
});

const make = (source, url, extra) =>
  offer({
    source,
    url,
    title: 'Bauplatz',
    location: '39164 Musterdorf',
    price_eur: 9000,
    ...extra,
  });

test('the same land on two sources is one offer', () => {
  const merged = mergeOffers([
    make('bima', 'u1', { area_m2: 837 }),
    make('markt', 'u2', { area_m2: 837, price_eur: 9500 }),
    make('markt', 'u3', { area_m2: 600 }),
    make('markt', 'u4', { area_m2: 600, price_eur: 8000 }),
  ]);
  assert.deepEqual(
    merged.map((o) => o.url),
    ['u1', 'u3', 'u4'],
  );
  assert.deepEqual(merged[0].also, ['u2']);
  assert.equal(markNew(merged, [{ url: 'u2' }])[0].is_new, false);
});

test('a start price never passes; the limit leaves room for the auction fee', () => {
  const found = { verdict: 'MAX_BID', max_price_eur: 11785, reasons: [] };
  const lot = make('diia', 'https://www.diia.de/1', { price_eur: 1200, price_kind: 'start' });
  assert.deepEqual(
    [assess(lot, found).status, assess(lot, found).max_price_eur],
    ['nur bis Höchstgebot', 10000],
  );
  assert.equal(assess({ ...lot, bid_eur: 12000 }, found).status, 'abgelehnt');
  assert.equal(assess({ ...lot, faults: ['Außenbereich.'] }, found).status, 'nicht prüfbar');
});

test('one failing source stays visible and does not stop the run; a refusal ends a source', async () => {
  let calls = 0;
  const fetcher = async (url) => {
    calls++;
    if (url.includes('refused')) throw new Error('HTTP 403');
    return { text: '' };
  };
  const found = await scanMarket({
    fetcher,
    pauseMs: 0,
    check: 5,
    checker: async () => ({ candidates: [], errors: [] }),
    sources: {
      lgsa: async (read) => {
        await read.get(`${AT}refused/1`, () => []);
        await read.get(`${AT}refused/2`, () => []);
        return [];
      },
      bima: async () => {
        throw new Error('kaputt');
      },
      markt: async () => [make('markt', 'm1', { area_m2: 837, land: true })],
    },
  });
  assert.equal(calls, 1);
  assert.equal(found.offers.length, 1);
  assert.equal(found.stats.lgsa.errors, 1);
  assert.match(
    marketMarkdown(found),
    /Quelle abgebrochen[\s\S]*kaputt|kaputt[\s\S]*Quelle abgebrochen/,
  );
});

test('every source reader is wired to a state list', () => {
  assert.equal(LANDS.length, 16);
  assert.equal(Object.keys(SOURCES).length, 19);
  assert.equal(typeof reader('x').get, 'function');
});

test('Sparkasse, BLB, ZFM and LMBV', () => {
  const estate = (id, group, price, extra = {}) => ({
    id,
    estateTypeGroupingId: group,
    estateSubTypeId: 101,
    title: 'Sicher parken',
    subtitle: 'Musterdorf',
    priceData: { numeric: price },
    mainFacts: [{ name: 'propertySpace', numeric: 414 }],
    ...extra,
  });
  const spk = sparkasseOffers({
    estates: [estate('FID-1', 397, 24000), estate('FID-2', 396, 9000), estate('FID-3', 404, 1)],
  });
  assert.deepEqual(
    spk.map((o) => [o.price_eur, o.price_kind, o.url.slice(-10)]),
    [
      [24000, 'fest', 'FID-1.html'],
      [1, 'unklar', 'FID-3.html'],
    ],
  );
  const [blb] = blbCards(
    `<article><a href="/x/pressemitteilung/~1"><h2>Baulandfläche in Guteborn</h2>
    <p>Kaufpreisvorstellung: 25.000,00 EUR</p></a></article>`,
    AT,
  );
  assert.deepEqual([blb.price_eur, blb.price_kind, blb.location], [25000, 'mindest', 'Guteborn']);
  const ads = {
    initialAds: [
      0,
      {
        ads: [
          1,
          [
            [
              0,
              {
                url: [0, '/s-anzeige/a/1'],
                title: [0, 'Gartengrundstück in Zeitz (Sachsen-Anhalt) - Bieterverfahren'],
                location: [0, 'Sachsen-Anhalt - Zeitz'],
                price: [0, '3.000 € VB'],
                tags: [1, [[0, '999 m²']]],
              },
            ],
          ],
        ],
      },
    ],
  };
  const [ad] = zfmAds(
    `<astro-island props="${JSON.stringify(ads).replaceAll('"', '&quot;')}"></astro-island>`,
    AT,
  );
  assert.deepEqual(
    [ad.price_eur, ad.price_kind, ad.area_m2, ad.state],
    [3000, 'mindest', 999, 'st'],
  );
  const lot = lmbvDetail(
    `<html><body><h1>Unbebautes Grundstück in Zinnitz</h1><p>Größe: 3431 m²</p>
    <p>Land: Brandenburg</p><p>Gemarkung: Zinnitz Flur: 2</p></body></html>`,
    AT,
  );
  assert.deepEqual(
    [lot.price_kind, lot.area_m2, lot.state, lot.location],
    ['anfrage', 3431, 'br', 'Zinnitz'],
  );
});

test('a rate or a part sum in the price field is corrected or called unclear', () => {
  const check = (price_eur, area_m2, text) =>
    priceCheck({ title: 'Acker', text, price_eur, area_m2, price_kind: 'fest' });
  const rate = check(
    11000,
    15988,
    'Kaufpreis: 11,00 €/m² Gesamtkaufpreis beider Flurstücke: 175.868,00 €',
  );
  assert.deepEqual([rate.price_eur, rate.price_kind], [175868, 'fest']);
  assert.equal(
    check(100, 2367, 'Die Grundstücke werden für 100€ pro m² verkauft.').price_eur,
    236700,
  );
  assert.equal(check(5000, 1000, 'Bodenrichtwert: 66 EUR/m²').price_kind, 'unklar');
  assert.equal(check(23310, 666, 'für € 23.310,00. Bodenrichtwert € 90,00/m²').price_kind, 'fest');
  assert.equal(check(22500, 627, 'Erschließungskosten von 26,08 €/m².').price_eur, 22500);
  assert.equal(
    check(5019, 20342, 'Ackerland: 1,70 €/m². Grünland: 1,00 €/m²').price_kind,
    'unklar',
  );
});

test('the parcel: the named one counts, a size match alone is doubtful', () => {
  const found = {
    verdict: 'MARGINAL',
    max_price_eur: 20000,
    reasons: [],
    matches: [{ parcel: { number: '101/5' } }],
  };
  const lot = (text) =>
    make('zvnow', 'u', { title: 'Grundstück', text, price_eur: 8000, price_kind: 'verkehrswert' });
  assert.deepEqual(
    [assess(lot(''), found).status, assess(lot(''), found).max_price_eur],
    ['nicht prüfbar', null],
  );
  assert.equal(assess(lot('Voll erschlossenes Bauland'), found).status, 'knapp');
  assert.match(assess(lot('Voll erschlossenes Bauland'), found).parcel_doubt, /unsicher/);
  assert.equal(assess(lot('Bauland, Flurstück 26/5'), found).status, 'nicht prüfbar');
  assert.equal(assess(lot('Flurstück 101/5'), found).status, 'knapp');
});

test('no building-land value where the advert rules out a house', () => {
  const detail = zvnowDetail(
    `<html><body><div>Flurstücke<b>Asbach, Flur 1 - 26/5</b><i>709 m²</i> Grundstück baulich nicht mehr
    nutzbar, Stellplatzbaulast</div><h3>Grundbuch</h3><p>Fensterrecht für Flurstück 27/1</p></body></html>`,
  );
  assert.match(detail.text, /^Flurstück 26\/5, Flur 1, Asbach\..*Stellplatzbaulast$/);
  for (const text of [detail.text, 'Gartenland', 'im Plan Grünfläche', 'nicht bebaubar'])
    assert.match(
      whyUnchecked({
        ...make('zvnow', 'u', { text, area_m2: 709, price_kind: 'verkehrswert' }),
        kind: 'bauplatz',
      }),
      /kein Bauland-Richtwert/,
    );
});

const kaCard = (id, title, price, size, extra = '') =>
  `<article data-adid="${id}" data-href="/s-anzeige/x/${id}"><h2>${title}</h2><p>04109 Leipzig</p><p>${extra}</p><p>${price}</p><span>${size}</span></article>`;

test('classified land: hectares in the square-metre field, leases and paging limits', async () => {
  const html =
    kaCard(1, 'Wald zu verkaufen', '9.000 €', '1,85 m²', 'Mischwald, 1,85 ha') +
    kaCard(2, 'Wiese', '3.000 €', '5,5 m²', 'schöne Wiese') +
    kaCard(3, 'Gartenparzelle im Kleingartenverein', '2.000 € VB', '300 m²', 'Ablöse') +
    kaCard(4, 'Acker', '4.000 €', '2.500 m²', 'derzeit verpachtet, Verkauf mit Grundbuch');
  const [wood, meadow, plot, field] = classifiedPlots(html, 'wald');
  assert.equal(wood.area_m2, 18500);
  assert.equal(meadow.area_m2, null);
  assert.equal(plot.land, false);
  assert.equal(field.land, undefined);
  assert.equal(field.area_m2, 2500);
  const asked = [];
  const full = Array.from({ length: 25 }, (_, i) => i);
  const fetcher = async (url, options) => {
    asked.push([url, options.robots_policy]);
    const page = asked.length;
    return { text: full.map((i) => kaCard(`${page}${i}`, 'Wiese', '1.000 €', '900 m²')).join('') };
  };
  await SOURCES.kleinanzeigen(reader('kleinanzeigen', { fetcher, pauseMs: 0 }), {
    fetcher,
    pauseMs: 0,
  });
  // One page per state and word.
  assert.equal(asked.length, KLEINANZEIGEN.terms.length * 16);
  assert.ok(asked.length <= KLEINANZEIGEN.max_requests);
  assert.equal(new Set(asked.map(([url]) => url)).size, asked.length);
  assert.ok(asked.every(([url]) => !/preis:|seite:/.test(url)));
  assert.match(asked[0][0], /\/s-grundstuecke-garten\/baden-wuerttemberg\/wald\/k0c207l7970$/);
});

test('a refusal ends the classified search at once', async () => {
  for (const status of [401, 403, 429]) {
    let asked = 0;
    const fetcher = async () => {
      asked++;
      throw new Error(`HTTP ${status}`);
    };
    const read = reader('kleinanzeigen', { fetcher, pauseMs: 0 });
    await SOURCES.kleinanzeigen(read, { fetcher, pauseMs: 0 });
    assert.equal(asked, 1);
    assert.equal(read.errors.length, 1);
  }
});

test('immowelt: plot and farm lists, several cards of one object count once', async () => {
  const card = (id, size) =>
    `<div data-testid="serp-core-classified-card-testid"><a href="${AT}expose/${id}"
    title="Wiese - Musterdorf - 2.800 € - ${size} m² Grundstück"></a>
    <div data-testid="cardmfe-description-box-address">Musterdorf (09599)</div></div>`;
  const asked = [];
  const fetcher = async (url, options) => {
    asked.push(url);
    assert.equal(options.robots_policy, 'respect');
    return { text: card('a', '350') + card('b', '350,1') + card('c', '350,6') + card('d', '900') };
  };
  const rows = await SOURCES.immowelt(reader('immowelt', { fetcher, pauseMs: 0 }));
  assert.equal(asked.length, 32);
  assert.equal(asked.filter((u) => u.includes('/landwirtschaft/')).length, 16);
  assert.ok(asked.every((u) => !u.includes('/expose/')));
  assert.deepEqual(
    rows.map((o) => o.area_m2),
    [350, 900],
  );
});

test('a title that offers to rent is no sale', () => {
  const kind = (title) => offer({ title, price_eur: 500, area_m2: 400 }).price_kind;
  for (const title of ['Garten zu vermieten', 'Vermiete Stellplatz', 'Wiese zur Miete'])
    assert.equal(kind(title), 'pacht_jahr', title);
  for (const title of ['Vermietete Garage', 'Garage, vermietet', 'Garage zu verkaufen, 50 € Miete'])
    assert.notEqual(kind(title), 'pacht_jahr', title);
});

test('court values above the budget are listed apart, without a highest price', () => {
  const lot = (price_eur, note) => ({
    ...make('zvg-pilot', `https://a.test/${price_eur}`, { price_eur, area_m2: 500, note }),
    price_kind: 'verkehrswert',
  });
  const list = courtAbove([lot(20000), lot(30000), lot(40000, ''), lot(60000)], 25000);
  assert.deepEqual(
    list.map((o) => o.price_eur),
    [30000, 40000],
  );
  const lapsed = lot(45000, 'Wiederholter Termin: Wertgrenzen laut Quelle weggefallen.');
  const report = marketMarkdown({
    budget_eur: 25000,
    stats: {},
    medians: {},
    offers: [],
    court_above: [...list, lapsed],
    errors: [],
  });
  assert.match(report, /Zuschlag darunter möglich/);
  assert.match(report, /15\.000 € \| [^|]+ \| 21\.000 €/);
  assert.match(report, /entfallen \| – \| entfallen/);
});

test('auction lots show what sold lots paid above the limit', () => {
  const lot = (price_eur, extra) => ({
    ...make('bima', 'https://www.dga-ag.de/x', { price_eur }),
    price_kind: 'start',
    ...extra,
  });
  assert.deepEqual(expectedHammer(lot(1000)), {
    eur: 1800,
    low_eur: 1000,
    high_eur: 2700,
    cases: 12,
  });
  assert.equal(expectedHammer(lot(20000)).eur, 24800);
  assert.equal(expectedHammer(lot(1000, { bid_eur: 3000 })).eur, 3000);
  assert.equal(expectedHammer(lot(1000, { price_kind: 'fest' })), null);
});

test('land without a way in is rejected, rights and shares are named', () => {
  const [a, b, c, d] = finishOffers(
    [
      'Das Grundstück hat keine eigene Straßenanbindung.',
      'Die Zuwegung erfolgt über die Landesstraße. Kein Zugang zum Keller.',
      'Grunddienstbarkeit und 1/14 Miteigentumsanteil am Weg.',
      'Eine Wegeerschließung ist nicht vorhanden.',
    ].map((text) => ({ ...make('diia', 'https://www.diia.de/y', { text }), status: 'x' })),
  );
  assert.deepEqual([a.status, b.status, c.status, d.status], ['abgelehnt', 'x', 'x', 'abgelehnt']);
  const said = 'ANFRAGEN KÖNNEN NUR MIT ANGABE EINER TELEFONNUMMER BEARBEITET WERDEN.';
  assert.equal(offer({ title: 'Wiese', text: said, price_eur: 900 }).price_kind, 'verkehrswert');
  assert.equal(faultsOf(c).filter((f) => /Grunddienst|Miteigentum/.test(f)).length, 2);
});

test('surroundings, street names and the official phrase do not name the kind', () => {
  const kind = (title, text = '') => kindOf({ title, text });
  assert.equal(kind('Land- und forstwirtschaftlich genutztes Grundstück'), 'landforst');
  assert.equal(kind('Land- und forstwirtschaftliches Grundstück', 'Waldfläche'), 'wald');
  assert.equal(kind('Ackerland am Wald- und Feldrand'), 'acker');
  assert.equal(kind('Grundstück an der Waldstraße'), 'sonstiges');
  assert.equal(kind('Grundstück Am Wald in Steinwald'), 'sonstiges');
  assert.equal(kind('Wohngrundstück mit Garten'), 'bauplatz');
  assert.equal(kind('Gartenhaus und Garage'), 'garten');
  assert.equal(kind('Kiefernwald 2 ha'), 'wald');
});

test('a postcode far from the named state is not used', () => {
  const o = offer({
    source: 'x',
    url: 'https://a.test/p',
    title: 'Wiese',
    location: '48153 Theisseil',
    state: 'by',
  });
  assert.equal(o.latitude, null);
  assert.equal(o.postcode, null);
  assert.equal(o.state, 'by');
  assert.match(o.note, /PLZ passt nicht/);
});

test('a reason taken from an unconfirmed parcel only asks for its number', () => {
  const lot = make('kleinanzeigen', 'u', {
    title: 'Bauplatz in Plascheid',
    text: '',
    price_eur: 9000,
    price_kind: 'fest',
  });
  const found = { verdict: 'REJECT', reasons: ['x'], matches: [{ parcel: { number: '7' } }] };
  assert.equal(assess(lot, { ...found, parcel_only: true }).status, 'nicht prüfbar');
  assert.equal(assess(lot, { ...found, wrong_parcel: true }).status, 'nicht prüfbar');
  assert.equal(assess(lot, found).status, 'abgelehnt');

  const old = (reasons) => ({
    ...lot,
    status: 'abgelehnt',
    parcel_doubt: 'Flurstück unsicher: nur über die Größe zugeordnet.',
    value_eur_m2: 70,
    reasons,
  });
  assert.equal(reopen(old(['Steilhang: 20 % Gefälle.'])).status, 'nicht prüfbar');
  assert.equal(reopen(old(['Anzeige: Verkauft.', 'Steilhang: 20 %.'])).status, 'abgelehnt');
  const meadow = { ...old(['Kein Gartenhausgebiet und kein Bauland.']), kind: 'garten' };
  assert.equal(reopen({ ...meadow, title: 'Gartengrundstück' }).status, 'nicht prüfbar');
  const away = reopen(
    old(['Das gefundene Flurstück liegt in Neuerburg, die Anzeige nennt Plascheid.']),
  );
  assert.deepEqual([away.status, away.value_eur_m2], ['nicht prüfbar', undefined]);
});

test('cheap offers with an open parcel are listed for a question to the seller', () => {
  const lot = (price_eur) => ({
    ...make('kleinanzeigen', `u${price_eur}`, { title: 'Bauplatz', price_eur, area_m2: 500 }),
    price_kind: 'fest',
    status: 'nicht prüfbar',
    parcel_doubt: 'Flurstück unsicher.',
    value_eur_m2: 40,
    reasons: [],
  });
  assert.deepEqual(
    askBack([lot(15000), lot(11000), lot(5000)]).map((o) => o.price_eur),
    [5000, 11000],
  );
  // Refused by a small margin on a guessed parcel: still worth the question.
  const refused = (max) => ({
    ...lot(10000),
    status: 'abgelehnt',
    reasons: [`Nur falls das Flurstück stimmt: höchstens ${max} €.`],
  });
  assert.equal(askBack([refused('8.700')]).length, 1);
  assert.equal(askBack([refused('1.000')]).length, 0);
  assert.equal(askBack([{ ...lot(10000), status: 'abgelehnt' }]).length, 0);
});

test('a driveway that may be built or a public road at the land is access', () => {
  const said = (text) => noAccess({ title: '', text });
  const none = 'Das Grundstück hat keine eigene Zufahrt.';
  assert.equal(
    said(`${none} Die Herstellung einer eigenen Grundstückszufahrt ist möglich.`),
    false,
  );
  assert.equal(said(`Die Zuwegung erfolgt über die öffentliche Landesstraße. ${none}`), false);
  assert.equal(said(`${none} Es grenzt nicht an die öffentliche Straße.`), true);
  assert.equal(said(`${none} Die Herstellung einer Zufahrt ist nicht möglich.`), true);
});

test('zvnow counts real requests and names the states it did not read', async () => {
  const card = (id) =>
    `<a href="/zwangsversteigerungen/x-12345-${id}"><p class="truncate">Acker</p><p class="truncate">Ort</p><p class="font-bold">1.000 €</p></a>`;
  let asked = 0;
  const fetcher = async () => {
    asked++;
    return { text: Array.from({ length: 40 }, (_, i) => card(`${asked}-${i}`)).join('') };
  };
  const read = reader('zvnow', { fetcher, pauseMs: 0 });
  await SOURCES.zvnow(read);
  assert.equal(asked, ZVNOW.requests);
  assert.match(read.errors.at(-1).error, /Nicht vollständig gelesen: .*thueringen/);
  assert.ok(read.errors.every((e) => e.limit));
});

test('a mere right to claim ownerless land is rejected on the text alone', () => {
  const [o] = finishOffers([
    {
      url: 'https://example.org/1',
      title: 'herrenlose Liegenschaft',
      text: 'Angeboten wird das Aneignungsrecht.',
      price_eur: 9500,
      price_kind: 'fest',
      area_m2: 2260,
      status: 'nicht prüfbar',
      reasons: [],
      faults: [],
    },
  ]);
  assert.equal(o.status, 'abgelehnt');
  assert.match(o.reasons[0], /Aneignungsrecht/);
});

test('DIIA: the running bid and a correction replace the start price', () => {
  const detail = diiaDetail(
    `<main>Zusammenfassung Garagen <span id="bidCount">2 Gebote</span><div class="datenaenderungBody"><p>21.12.2026 Die Jahresnettopacht beträgt ca. € 380.</p></div></main><script>var jsStartwertN = 1600.00; var bidExists = true;</script>`,
  );
  assert.deepEqual([detail.bid_eur, detail.bids], [1600, 2]);
  const lot = { price_eur: 1500, price_kind: 'start' };
  applyBids(lot, detail);
  assert.deepEqual([lot.price_eur, lot.start_eur, lot.bids], [1600, 1500, 2]);
  assert.match(lot.note, /Korrektur der Quelle: 21\.12\.2026/);
  const untouched = { price_eur: 1500 };
  applyBids(
    untouched,
    diiaDetail('<main>x</main><script>var jsStartwertN = 1500; var bidExists = false;</script>'),
  );
  assert.deepEqual(untouched, { price_eur: 1500 });
});

const ENDED = (items) =>
  `<ol><li><h1><div>Auktion am 03. Dezember 2026</div></h1></li>${items
    .map(
      ([n, size, plz, start, end], i) =>
        `<li class="object-list-item" id="object-${n}"><h2><a href="./?loadObjectId=${n}">Waldfläche ${i}</a></h2>
        <span class="all-copy">486-00${i}</span><ul><li>Grundstücksgröße: ${size} m²</li></ul>
        <div><span class="postal-code">${plz}</span> <span class="locality">Musterdorf</span>, Sachsen-Anhalt</div>
        <span>${start} EUR Startpreis</span>${end}</li>`,
    )
    .join('')}</ol>`;
const HAMMER = '<span>10 Gebote - Zugeschlagen 1.300 EUR Höchstgebot von 0AB1C2D3</span>';

test('DIIA ended lots: results, unsold ones as offers, repeats and no bidder code', () => {
  const lots = diiaEnded(
    ENDED([
      [1, '2.910', '14669', 400, HAMMER],
      [2, '2.472', '06466', 800, '<span>Ohne Gebot</span>'],
      [3, '634', '45549', 100, '<span>Neu freigegeben</span>'],
    ]),
  );
  assert.deepEqual(
    lots.map((l) => [l.status, l.sold_eur, l.bids, l.area_m2, l.state, l.auction_date]),
    [
      ['verkauft', 1300, 10, 2910, 'st', '2026-12-03'],
      ['ohne Gebot', null, 0, 2472, 'st', '2026-12-03'],
      ['neu freigegeben', null, 0, 634, 'st', '2026-12-03'],
    ],
  );
  assert.ok(!JSON.stringify(lots).includes('0AB1C2D3'));
  assert.throws(() => diiaEnded('<p></p>'), /nicht erkannt/);

  const ledger = collect({}, lots);
  const [left, ...more] = afterSale(ledger, { today: '2026-12-25' });
  assert.equal(more.length, 0);
  assert.deepEqual([left.price_eur, left.price_kind, left.postcode], [800, 'start', '06466']);
  assert.match(left.note, /Nachverkauf möglich, beim Auktionshaus erfragen/);
  assert.equal(afterSale(ledger, { today: '2027-03-01' }).length, 0);

  const running = (n, postcode, area_m2, price_eur) => ({
    url: `https://www.diia.de/?loadObjectId=${n}`,
    postcode,
    area_m2,
    price_eur,
    deadline: '2027-01-12',
  });
  // Running again under a new number: merged into the running lot.
  assert.equal(
    afterSale(ledger, { today: '2026-12-25', running: [running(9, '06466', 2480, 400)] }).length,
    0,
  );
  assert.match(repeatNote(running(9, '06466', 2480, 400), ledger), /800 € angeboten, nicht/);
  assert.match(repeatNote(running(8, '14669', 2910, 200), ledger), /1\.300 € zugeschlagen/);
  assert.equal(repeatNote(running(8, '14669', 3000, 200), ledger), null);
  collect(ledger, [{ ...lots[0], status: 'laufend' }]);
  assert.equal(ledger.lots[1].status, 'verkauft');
});

test('DIIA hammer: measured by kind from eight sales, otherwise all kinds, else the old factor', () => {
  const lot = (kind, sold_eur) => ({
    kind,
    status: sold_eur ? 'verkauft' : 'ohne Gebot',
    start_eur: 1000,
    sold_eur,
    area_m2: 1000,
  });
  const lots = [
    ...Array.from({ length: 8 }, () => lot('wald', 2000)),
    lot('wald', null),
    ...Array.from({ length: 3 }, () => lot('acker', 5000)),
    lot('haus', 90_000),
  ];
  const offer = (kind) => ({
    source: 'diia',
    url: 'https://www.diia.de/x',
    price_kind: 'start',
    price_eur: 500,
    kind,
  });
  const wood = expectedHammer(offer('wald'), lots);
  assert.deepEqual([wood.eur, wood.cases, wood.offered, wood.basis], [1000, 8, 9, 'wald']);
  const field = expectedHammer(offer('acker'), lots);
  assert.deepEqual([field.cases, field.offered, field.basis], [11, 12, 'alle Arten']);
  assert.equal(expectedHammer(offer('wald'), lots.slice(0, 5)).cases, 12);
});

test('a court value that is no round sum joins copies filed under another postcode', () => {
  const court = (extra) => ({
    source: 'zvg-pilot',
    url: 'https://example.org/gericht',
    title: 'Wiese',
    postcode: '98693',
    state: 'th',
    price_eur: 24677.1,
    price_kind: 'verkehrswert',
    area_m2: null,
    ...extra,
  });
  const copy = (extra) =>
    court({
      source: 'portal',
      url: 'https://example.org/kopie',
      postcode: '98704',
      price_eur: 24677,
      area_m2: 45308,
      ...extra,
    });
  const [lot, ...rest] = mergeOffers([court(), copy()]);
  assert.equal(rest.length, 0);
  assert.equal(lot.area_m2, 45308);
  assert.deepEqual(lot.also, ['https://example.org/kopie']);
  assert.equal(mergeOffers([court(), copy({ state: 'sn' })]).length, 2);
  assert.equal(mergeOffers([court({ area_m2: 1000 }), copy()]).length, 2);
  // The cents may be rounded or cut off.
  for (const price_eur of [5713, 5714])
    assert.equal(
      mergeOffers([court({ price_eur: 5713.5 }), copy({ price_eur, postcode: '98693' })]).length,
      1,
    );
  // Round sums name nobody.
  assert.equal(mergeOffers([court({ price_eur: 24000 }), copy({ price_eur: 24000 })]).length, 2);
});

test('a price cut at the thousands dot is read from the text', () => {
  const offer = {
    title: 'Baugrundstück',
    text: 'Kaufpreisvorstellung: 150.000 € VB',
    price_eur: 150,
    price_kind: 'unklar',
    area_m2: 3740,
  };
  const fixed = priceCheck(offer);
  assert.equal(fixed.price_eur, 150000);
  assert.equal(fixed.price_kind, 'fest');
  // Another sum in the text changes nothing.
  assert.equal(
    priceCheck({ ...offer, text: 'Kaufpreis der Nachbarfläche: 90.000 €' }).price_eur,
    150,
  );
});

test('a former garage site is land, a garage stays a garage', () => {
  assert.notEqual(kindOf({ title: 'Ehemaliges Garagengrundstück, Musterweg', text: '' }), 'garage');
  assert.equal(kindOf({ title: 'Garage im ehemaligen Garagenhof', text: '' }), 'garage');
});

test('a lot valued above the budget is checked where a bid of 5/10 fits it', async () => {
  const lot = (price_eur, deadline) => ({
    ...make('zvg-pilot', `https://a.test/${price_eur}-${deadline}`, { price_eur, area_m2: 5000 }),
    price_kind: 'verkehrswert',
    state: 'th',
    title: 'land- und forstwirtschaftlich genutztes Grundstück',
    text: 'Gemarkung Musterfeld, Flur 1, Flurstück 7',
    latitude: 51,
    longitude: 11,
    deadline,
  });
  const fits = lot(30000, '2027-03-01');
  assert.ok(isCandidate(fits, 25000));
  // Half of the value and its costs exceed the budget.
  assert.equal(isCandidate(lot(49000, '2027-03-01'), 25000), false);
  const asked = [];
  const run = (o) =>
    auctionParcelChecks([o], {
      fetcher: async (url) => (asked.push(url), { text: '' }),
      pauseMs: 0,
      today: '2027-01-01',
    });
  await run(lot(30000, '2026-12-01'));
  assert.equal(asked.length, 0);
  await run(fits);
  assert.ok(asked.length > 0);

  const report = marketMarkdown({
    budget_eur: 25000,
    stats: {},
    medians: {},
    offers: [],
    court_above: [fits, lot(49000, '2027-03-02')],
    errors: [],
  });
  assert.match(report, /Lohnt beim 5\/10-Gebot ab Bodenwert/);
  assert.match(report, /15\.000 € \| \d+(,\d+)? €\/m² \| 21\.000 €/);
  assert.match(report, /24\.500 € \| über Budget/);
});

test('"ohne Baugenehmigung" says nothing about building land', () => {
  const o = {
    title: 'land- und forstwirtschaftlich genutztes Grundstück',
    text: 'Grünland mit Pferdeunterstand ohne Baugenehmigung',
  };
  assert.equal(kindOf(o), 'gruen');
  assert.equal(saysBuildable(o), false);
  assert.equal(kindOf({ ...o, text: 'Baugenehmigung liegt vor.' }), 'bauplatz');
});

test('a court copy under a wrong town is joined above the budget too', () => {
  const lot = (source, url, location, area_m2) => ({
    ...make(source, url, { price_eur: 44000, area_m2, location }),
    price_kind: 'verkehrswert',
    deadline: '2027-01-18',
  });
  const list = courtAbove(
    [
      lot('zvg-pilot', 'https://a.test/objekt/1', '53332 Musterröd', 9000),
      lot('zvnow', 'https://b.test/wiese-00000-musterrod.abc', 'Anderswo', null),
    ],
    25000,
  );
  assert.equal(list.length, 1);
});

test('a start price from an old catalogue is no offer', () => {
  const lot = (date) => ({
    source: 'sueddeutsche',
    url: 'https://example.org/lot',
    title: 'Ehemaliges Garagengrundstück',
    text: `Die Angaben sind dem gedruckten Auktions-Katalog, Stand ${date}, entnommen.`,
    kind: 'sonstiges',
    price_kind: 'start',
    price_eur: 2000,
    area_m2: 4403,
    eur_m2: 0.45,
    status: 'nur bis Höchstgebot',
    max_price_eur: 3000,
    reasons: [],
  });
  const [old, fresh] = finishOffers([lot('24.10.2024'), lot('24.10.2999')]);
  assert.equal(old.status, 'abgelehnt');
  assert.match(old.reasons[0], /Auktion vorbei: Katalog vom 24\.10\.2024/);
  assert.equal(fresh.status, 'nur bis Höchstgebot');
});
