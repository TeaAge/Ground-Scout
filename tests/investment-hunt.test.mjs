import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateAuctionGarage,
  garageRentLevel,
  groupAuctionGarages,
} from '../src/auction-garages.mjs';
import { appraisalsFor, burdenKinds, caseKey, parseAppraisalPage } from '../src/appraisals.mjs';
import {
  cheapPlots,
  evaluatePlot,
  officialLandValue,
  parsePlotLot,
  permitNote,
  plotPriceLevel,
} from '../src/court-plots.mjs';
import {
  bidOutlook,
  courtFlatInput,
  courtLots,
  parseCourtLot,
  resaleCap,
} from '../src/court-flats.mjs';
import {
  evaluateFlat,
  parseFlatOffer,
  placeSearchURL,
  rentLevel,
  saleLevel,
} from '../src/flat-deals.mjs';
import {
  evaluateGarden,
  gardenLevel,
  paidPrices,
  parseGarden,
  protectionAt,
  yearlyRent,
} from '../src/garden-deals.mjs';
import { huntInvestments, huntMarkdown } from '../src/investment-hunt.mjs';
import { DECISION_RULE, calculateIRR, presentValue } from '../src/investment-models.mjs';
import {
  classifiedCards,
  classifiedOffer,
  classifiedURL,
  distanceKm,
  quantile,
  readPages,
} from '../src/live-offers.mjs';
import { evaluateHouse, houseLevel, parseHouseOffer } from '../src/house-deals.mjs';
import { evaluateOwnSolar, partPrices } from '../src/own-solar.mjs';
import { evaluateRooftopSupply, simulateRooftop } from '../src/rooftop-supply.mjs';

const card = ({ id, title, price, place, placeId = 1, area = '', category = 197 }) =>
  `<article data-adid="${id}" data-href="/s-anzeige/x/${id}-${category}-${placeId}"><h2>${title}</h2><p>${price}</p><span>${place}</span>${area ? `<p>${area}</p>` : ''}</article>`;
const auction = (id, over = {}) => ({
  id: `zvg:he:${id}`,
  title: 'Garage',
  location: 'Am Sportfeld 8, 63579 Freigericht, Somborn',
  state: 'he',
  valuation_eur: 4500,
  auction_date: '2027-02-04',
  case_number: `0081 K 0${id}/2016`,
  source_url: `https://www.zvg-portal.de/index.php?button=showZvg&zvg_id=${id}&land_abk=he`,
  canceled: false,
  expired: false,
  ...over,
});

test('classified cards keep price, area with room count and the place from the postcode', () => {
  const [c] = classifiedCards(
    card({
      id: 7,
      title: 'Garage zu vermieten',
      price: '90 € VB',
      place: '63517 Rodenbach',
      area: '51,30 m² · 2 Zi.',
    }),
  );
  assert.equal(c.price_eur, 90);
  assert.equal(c.negotiable, true);
  assert.equal(c.area_m2, 51.3);
  assert.equal(c.state, 'he');
  assert.equal(
    classifiedURL({ category: 'garage-lagerraum', code: 197, term: 'x', page: 2 }),
    'https://www.kleinanzeigen.de/s-garage-lagerraum/seite:2/x/k0c197',
  );
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantile([], 0.5), null);
  assert.equal(distanceKm({ latitude: 50, longitude: 9 }, {}), null);
  assert.equal(classifiedOffer('<p>nichts</p>', 'https://x.de'), null);
});

test('readPages reports blocked pages instead of dropping them', async () => {
  const fetcher = async (u) => {
    if (u.endsWith('b')) throw new Error('robots.txt');
    return { text: 'ok', fetched_at: 'now' };
  };
  const r = await readPages(['https://x/a', 'https://x/b'], (t) => t, { fetcher, pauseMs: 0 });
  assert.deepEqual(
    r.pages.map((p) => p.value),
    ['ok'],
  );
  assert.match(r.errors[0].error, /robots/);
});

test('garages of one owner become one package, flats and expired dates stay out', () => {
  const groups = groupAuctionGarages([
    auction(108, { auction_date: '2027-03-18' }),
    auction(107),
    auction(107),
    auction(1, { title: 'Eigentumswohnung, Garage' }),
    auction(2, { expired: true }),
    auction(3, {
      valuation_eur: null,
      valuation_raw: '38.800,00 Bietsicherheit',
      title: 'Kfz-Stellplatz (Tiefgarage)',
    }),
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].units.length, 2);
  assert.equal(groups[0].units[0].auction_date, '2027-02-04');
  assert.equal(groups[0].town, 'Freigericht');
  assert.equal(groups[1].valuation_eur, 38800);
  assert.equal(groups[1].kind, 'underground');
});

test('garage rents: only comparable offers count and thin evidence is cut deeper', () => {
  const at = (price_eur, title, id, latitude = 50.13) => ({
    id,
    price_eur,
    title,
    text: title,
    latitude,
    longitude: 9.13,
    location: '63579 Freigericht',
    url: `https://x/${id}`,
  });
  const thin = garageRentLevel(
    [
      at(100, 'Garage zu vermieten', 1),
      at(90, 'Garage', 2),
      at(150, 'Garage mit Strom', 3),
      at(139, 'Garage Container', 4),
      at(60, 'Suche Garage', 5),
      at(40, 'Garage fern', 6, 52),
    ],
    { postcode: '63579' },
  );
  assert.equal(thin.offers, 3);
  assert.equal(thin.evidence, 'thin');
  assert.equal(thin.planning_rent_eur, 68);
  assert.equal(thin.lowest, 90);
  assert.equal(thin.wanted_ads, 1);
  const good = garageRentLevel(
    [90, 95, 100, 110, 150].map((p, i) => at(p, 'Garage', i)),
    { postcode: '63579' },
  );
  assert.equal(good.evidence, 'good');
  assert.equal(good.planning_rent_eur, 90);
  assert.equal(garageRentLevel([], { postcode: '63579' }).planning_rent_eur, null);
});

test('auction garage model: the maximum bid and the required rent sit exactly on the rule', () => {
  const input = {
    valuation_eur: 4500,
    units: 6,
    state: 'he',
    rent_eur_month: 75,
    owner_cost_eur_month: 8,
  };
  const m = evaluateAuctionGarage(input);
  assert.equal(m.verdict, 'MARGINAL');
  assert.ok(m.max_bid_eur > 3000 && m.max_bid_eur < 4500);
  assert.equal(evaluateAuctionGarage({ ...input, bid_eur: m.max_bid_eur }).verdict, 'PASS');
  assert.notEqual(
    evaluateAuctionGarage({ ...input, bid_eur: m.max_bid_eur + 150 }).verdict,
    'PASS',
  );
  const need = m.required_rent_eur.at_valuation;
  assert.equal(evaluateAuctionGarage({ ...input, rent_eur_month: need }).verdict, 'PASS');
  assert.notEqual(evaluateAuctionGarage({ ...input, rent_eur_month: need - 2 }).verdict, 'PASS');
  assert.ok(m.stress.irr_after_labour_pct < m.base.irr_after_labour_pct);
  // Hand check: 6 × (4,500 × 1.06 + 160) purchase plus 6 × 150 preparation.
  assert.equal(m.base.capital_eur, 30480);
  const { 1: one, 3: three, 6: six } = m.max_bid_by_units_eur;
  assert.ok(one < three && three < six);
  assert.ok(
    (evaluateAuctionGarage({ ...input, vat_on_rent: true }).max_bid_eur ?? 0) < m.max_bid_eur,
  );
});

test('no transfer tax up to 2,500 € per unit and the budget is binding', () => {
  const small = evaluateAuctionGarage({ valuation_eur: 2500, state: 'he', rent_eur_month: 80 });
  assert.equal(small.base.capital_eur, 2810);
  const big = evaluateAuctionGarage({
    valuation_eur: 4500,
    units: 20,
    state: 'he',
    rent_eur_month: 200,
  });
  assert.notEqual(big.verdict, 'PASS');
  assert.match(big.reasons.join(' '), /über Budget/);
});

test('flat parser: shell, high service charge and vacancy', () => {
  const offer = (text, over = {}) => ({
    title: 'Wohnung',
    text,
    details: 'Wohnfläche 60 m²; Hausgeld 480 €',
    price_eur: 40000,
    url: 'https://www.kleinanzeigen.de/s-anzeige/x/1-196-20',
    location: '07768 Kahla',
    state: 'th',
    ...over,
  });
  const shell = parseFlatOffer(offer('Dachgeschoss im Rohbau zum Selbstausbau'));
  assert.match(shell.blockers.join(' '), /Rohbau/);
  const high = parseFlatOffer(offer('Die Wohnung ist vermietet. Kaltmiete 300 €.'));
  assert.equal(high.owner_cost_eur_month, 168);
  assert.match(high.issues.join(' '), /auffällig hoch/);
  assert.equal(
    parseFlatOffer(offer('Sanierungsbedürftige Wohnung, leer')).renovation_level,
    'heavy',
  );
  assert.match(
    parseFlatOffer(offer('Das Haus ist stark sanierungsbedürftig')).blockers.join(' '),
    /Gebäude/,
  );
  assert.equal(
    placeSearchURL('https://www.kleinanzeigen.de/s-anzeige/x/1-196-20'),
    'https://www.kleinanzeigen.de/s-wohnung-mieten/c203l20',
  );
});

test('sale comparables: the own postcode caps prices from the richer neighbouring town', () => {
  const c = (id, price, location) => ({
    id,
    url: `u${id}`,
    text: 'Wohnung',
    price_eur: price,
    area_m2: 50,
    location,
  });
  const cards = [
    c(1, 55000, '07768 Kahla'),
    c(2, 60000, '07768 Kahla'),
    c(3, 110000, '07743 Jena'),
    c(4, 120000, '07743 Jena'),
    c(5, 130000, '07743 Jena'),
  ];
  const s = saleLevel(cards, 50, { postcode: '07768' });
  assert.equal(s.median, 1150);
  assert.equal(s.reliable, true);
  assert.equal(saleLevel(cards.slice(2), 50, { postcode: '07768' }).reliable, false);
  assert.equal(rentLevel(cards, 50).reliable, false);
});

test('flat model: a let flat gains no value on paper and the maximum price passes', () => {
  const m = evaluateFlat({
    price_eur: 40000,
    area_m2: 50,
    state: 'sn',
    market_rent_eur_m2: 6,
    current_rent_eur_month: 300,
  });
  assert.ok(m.base.exit_value_eur <= 300 * 12 * 1.4 * (40000 / 3600));
  const cheap = evaluateFlat({
    price_eur: 12000,
    area_m2: 50,
    state: 'sn',
    market_rent_eur_m2: 7,
    current_rent_eur_month: 350,
  });
  assert.equal(cheap.verdict, 'PASS');
  assert.ok(cheap.max_purchase_price_eur >= 12000);
});

test('rooftop supply plans without a feed-in tariff and direct use stays plausible', () => {
  const s = simulateRooftop({ kwp: 5, yield_kwh_kwp: 950, consumption_kwh: 5000 });
  const share = (s.direct_kwh ?? s.own_use_kwh) / (5 * 950);
  assert.ok(share > 0.2 && share < 0.4, `Anteil ${share}`);
  const m = evaluateRooftopSupply({
    consumption_kwh: 45000,
    supply_price_ct: 22,
    profile: 'commerce',
  });
  assert.equal(m.assumptions.feed_in_ct, 0);
  const less = evaluateRooftopSupply({
    consumption_kwh: 10000,
    supply_price_ct: 22,
    profile: 'commerce',
  });
  assert.ok(m.base.irr_after_labour_pct > (less.base.irr_after_labour_pct ?? -99));
});

test('internal rate of return survives late costs and small losses', () => {
  const flows = (last) => [
    { t: 0, amount: -1000 },
    ...Array.from({ length: 19 }, (_, i) => ({ t: i + 1, amount: 100 })),
    { t: 20, amount: last },
  ];
  assert.ok(calculateIRR(flows(-300)) > 5);
  assert.ok(calculateIRR(flows(-950 + 1000)) > 0);
  // Late costs can leave no rate at all; an ordinary loss still has a negative one.
  assert.equal(calculateIRR(flows(-1100)), null);
  assert.ok(
    calculateIRR([
      { t: 0, amount: -1000 },
      { t: 5, amount: 800 },
    ]) < 0,
  );
  assert.equal(
    calculateIRR([
      { t: 0, amount: -100 },
      { t: 1, amount: 110 },
    ]),
    10,
  );
  assert.equal(
    calculateIRR([
      { t: 0, amount: -100 },
      { t: 1, amount: 100 },
    ]),
    0,
  );
  assert.equal(calculateIRR([{ t: 0, amount: -100 }]), null);
});

test('own solar: parts need plausible unit prices and more consumption pays more', () => {
  const c = (id, title, price_eur) => ({
    id,
    title,
    text: title,
    price_eur,
    url: `https://x/${id}`,
  });
  const modules = partPrices(
    [
      c(1, 'Solarmodul 450W neu', 60),
      c(2, 'Solarmodul 450W Set', 60),
      c(3, 'Solarmodul 450W', 5900),
      c(4, 'Suche Solarmodul 450W', 50),
    ],
    'module',
  );
  assert.equal(modules.offers, 1);
  assert.equal(modules.median_eur, 133.3);
  assert.equal(partPrices([c(1, 'Deye Hybrid Wechselrichter 12 kW', 1300)], 'inverter').offers, 1);
  assert.equal(partPrices([c(1, 'LiFePO4 Speicher 16,1 kWh', 1949)], 'battery').median_eur, 121.1);
  const low = evaluateOwnSolar({ consumption_kwh: 4000 });
  const high = evaluateOwnSolar({ consumption_kwh: 14000 });
  assert.ok(high.base.irr_after_labour_pct > low.base.irr_after_labour_pct);
  assert.ok(high.kwp < 20);
  assert.ok(high.without_feed_in.profit_eur < high.base.profit_eur);
  assert.throws(() => evaluateOwnSolar({ consumption_kwh: 9000, max_kwp: 25 }));
});

test('winter load from a heat pump uses less solar power than a car charged at midday', () => {
  const run = (extra) =>
    simulateRooftop({
      kwp: 10,
      yield_kwh_kwp: 950,
      consumption_kwh: 9000,
      battery_kwh: 10,
      ...extra,
    });
  const used = (r) => 10 * 950 - r.fed_in_kwh - (r.lost_kwh ?? r.curtailed_kwh ?? 0);
  assert.ok(used(run({ heat_pump_kwh: 5000 })) < used(run({})));
  assert.equal(run({ consumption_kwh: 0, heat_pump_kwh: 5000 }).sold_to_occupier_kwh, 0);
  assert.ok(used(run({ car_kwh: 5000, car_midday: true })) > used(run({ heat_pump_kwh: 5000 })));
});

test('customer failure lowers the supply result and can stop a pass', () => {
  const run = (extra) =>
    evaluateRooftopSupply({
      kwp: 19.8,
      consumption_kwh: 45000,
      profile: 'commerce',
      supply_price_ct: 22,
      battery_kwh: 14,
      ...extra,
    });
  const safe = run({ customer_exit_pct_year: 0 });
  const risky = run({ customer_exit_pct_year: 30 });
  assert.equal(
    safe.expected_with_customer_exit.irr_after_labour_pct,
    safe.base.irr_after_labour_pct,
  );
  assert.notEqual(risky.verdict, 'PASS');
  assert.ok(
    risky.expected_with_customer_exit.profit_eur < safe.expected_with_customer_exit.profit_eur,
  );
});

test('supply to a business checks the trade and what the customer saves', () => {
  const run = (extra) =>
    evaluateRooftopSupply({
      kwp: 29.9,
      consumption_kwh: 45000,
      supply_price_ct: 22,
      profile: 'commerce',
      ...extra,
    });
  const office = run({ customer_grid_price_ct: 30 });
  assert.equal(office.customer.saving_pct, 26.67);
  const thin = run({ customer_grid_price_ct: 25 });
  assert.ok(thin.reasons.some((r) => /spart nur 12 %/.test(r)));
  assert.notEqual(thin.verdict, 'PASS');
  const bakery = run({ profile: 'bakery' });
  assert.ok(bakery.base.irr_after_labour_pct < office.base.irr_after_labour_pct);
  assert.ok(
    office.stress_with_customer_exit.irr_after_labour_pct < office.stress.irr_after_labour_pct,
  );
  assert.ok(bakery.reasons.some((r) => /Verlust/.test(r)));
});

test('own solar waits for the EU approval and names the power price it needs', () => {
  const home = { consumption_kwh: 12000, heat_pump_kwh: 5000, car_kwh: 2500, price_ct: 40 };
  const waiting = evaluateOwnSolar(home);
  assert.equal(waiting.verdict, 'AFTER_APPROVAL');
  const approved = evaluateOwnSolar({ ...home, eeg_approved: true });
  assert.equal(approved.verdict, 'PASS');
  const need = approved.required_price_ct;
  assert.ok(need > 20 && need < 40);
  assert.notEqual(
    evaluateOwnSolar({ ...home, eeg_approved: true, price_ct: need - 2 }).verdict,
    'PASS',
  );
});

test('a loan raises the chance and the risk of a let flat, and ground rent stops transfer tax', () => {
  const flat = {
    price_eur: 80000,
    area_m2: 65,
    state: 'nw',
    market_rent_eur_m2: 9,
    current_rent_eur_month: 520,
    exit_rent_multiple: 20,
  };
  const cash = evaluateFlat(flat);
  const loan = evaluateFlat({ ...flat, loan_pct: 60 });
  assert.ok(loan.base.capital_eur < cash.base.capital_eur);
  assert.ok(loan.stress.irr_after_labour_pct < cash.stress.irr_after_labour_pct);
  assert.ok(loan.base.debt_at_exit_eur < loan.base.loan_eur);
  const garage = { valuation_eur: 5000, state: 'nw', rent_eur_month: 70 };
  const own = evaluateAuctionGarage(garage).base.capital_eur;
  assert.ok(evaluateAuctionGarage({ ...garage, leased_land: true }).base.capital_eur < own);
});

test('houses: missing heating, heavy work and builder adverts are recognised', () => {
  const offer = (text, more = {}) => ({
    url: 'https://www.kleinanzeigen.de/s-anzeige/haus/1-208-1',
    title: 'Haus',
    text,
    details: 'Wohnfläche 120 m²; Grundstücksfläche 200 m²; Baujahr 1900; Mit Provision',
    price_eur: 50000,
    state: 'he',
    location: '36277 Schenklengsfeld',
    ...more,
  });
  const ready = parseHouseOffer(offer('Gepflegt, sofort bezugsfrei, Gaszentralheizung.'));
  assert.equal(ready.heating, 'central');
  assert.equal(ready.condition, 'ready');
  assert.equal(ready.year, 1900);
  assert.equal(ready.broker_eur, 3000);
  const cold = parseHouseOffer(
    offer(
      'Beheizt über einen Ölofen. Eine Zentralheizung ist nicht vorhanden. Erdgeschoss unsaniert.',
    ),
  );
  assert.equal(cold.heating, 'stoves');
  assert.equal(cold.condition, 'work');
  assert.ok(parseHouseOffer(offer('Das Haus ist entkernt.')).blockers.length);
  const bath = parseHouseOffer(
    offer('Gasheizung gepflegt. Das Bad befindet sich aktuell im Rohbauzustand.'),
  );
  assert.deepEqual(bath.blockers, []);
  assert.equal(bath.condition, 'work');
  const logs = parseHouseOffer(
    offer('Modernisiert, Scheitholzheizung mit Heizkörpern, Original-Kastenfenster.'),
  );
  assert.equal(logs.heating, 'stoves');
  assert.equal(logs.condition, 'work');
  const card = (id, price_eur, area_m2, title = 'Einfamilienhaus') => ({
    id: `c${id}`,
    url: `https://x/${id}`,
    title,
    text: title,
    price_eur,
    area_m2,
    location: '36277 Schenklengsfeld',
  });
  const level = houseLevel(
    [
      card(1, 120000, 120),
      card(2, 120000, 120),
      card(3, 90000, 110),
      card(4, 140000, 140),
      card(5, 99000, 100),
      card(6, 362578, 137),
      card(7, 250000, 130, 'Neubau'),
    ],
    ready,
    [150, 4000],
  );
  assert.equal(level.offers, 4);
  assert.ok(level.q25 < 1000);
  const rent = { q25: 7 };
  const good = evaluateHouse(ready, rent, level);
  const bad = evaluateHouse(cold, rent, level);
  assert.ok(good.base.capital_eur < bad.base.capital_eur);
  assert.ok(good.base.irr_after_labour_pct > bad.base.irr_after_labour_pct);
});

test('present value discounts at the benchmark', () => {
  assert.equal(
    presentValue(
      [
        { t: 0, amount: -100 },
        { t: 1, amount: 107.5 },
      ],
      7.5,
    ),
    0,
  );
  assert.ok(DECISION_RULE.base_irr_min_pct > DECISION_RULE.stress_irr_min_pct);
});

test('hunt: ranks an affordable package first and never calls an offer ready', async () => {
  const housing = card({
    id: 50,
    title: 'Wohnung',
    price: '700 €',
    place: '63579 Freigericht',
    placeId: 7404,
    category: 203,
  });
  const garages = [90, 95, 100, 110, 150]
    .map((p, i) =>
      card({
        id: 60 + i,
        title: 'Garage zu vermieten',
        price: `${p} €`,
        place: '63517 Rodenbach',
        placeId: 4281,
      }),
    )
    .join('');
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    return { text: /garage-lagerraum/.test(url) ? garages : housing, fetched_at: 'now' };
  };
  const auctionSearch = async (state, options) => {
    assert.equal(options.robots_policy, 'respect');
    if (state === 'ni') throw new Error('Portal nicht erreichbar');
    return {
      items: [
        ...[101, 102, 103, 104, 105, 106].map((id) => auction(id, { valuation_eur: 3000 })),
        auction(108, { valuation_eur: 30000, location: 'Weg 1, 63579 Freigericht' }),
      ],
    };
  };
  const r = await huntInvestments(
    { states: ['he', 'ni'], strategies: ['auction_garages', 'rooftop_supply'] },
    { fetcher, auctionSearch, pauseMs: 0 },
  );
  assert.equal(r.investment_ready, false);
  assert.equal(r.candidates.length, 2);
  assert.ok(['PASS', 'BID_LIMIT'].includes(r.candidates[0].verdict));
  assert.equal(r.candidates[1].verdict, 'REJECT');
  assert.equal(r.errors.length, 1);
  assert.equal(r.rooftop_thresholds.length, 12);
  assert.ok(!asked.some((u) => /zvg-portal/.test(u)));
  const md = huntMarkdown(r);
  assert.match(md, /63579 Freigericht/);
  assert.match(md, /Höchstgebot/);
});

test('garden adverts: huts, meadows, lease and official values are told apart', () => {
  const offer = (title, text, rest = {}) =>
    parseGarden({
      title,
      text,
      details: 'Angebotsart Kaufen',
      price_eur: 20000,
      area_m2: 1000,
      ...rest,
    });
  const allowed = offer(
    'Gartengrundstück in Uhlbach',
    'Wiesengrundstück mit Obstbäumen. Ein Gartenhaus bis max. 20 Kubikmeter darf unter Einhaltung der baurechtlichen Vorschriften auf dem Grundstück errichtet werden. Koordinaten: 48.7711750, 9.2768446. Bodenrichtwert: 23 Euro / Quadratmeter.',
  );
  assert.equal(allowed.structures, 0);
  assert.equal(allowed.level, 'plain');
  assert.equal(allowed.meadow, true);
  assert.equal(allowed.official_value_m2, 23);
  assert.deepEqual(allowed.exact, { latitude: 48.771175, longitude: 9.2768446 });
  const huts = offer(
    'Gartengrundstück Stuttgart',
    'Steinhaus mit Terrasse, Holz-Gartenhaus und WC-Häuschen. Zuletzt von zwei verschiedenen Pächtern getrennt genutzt.',
  );
  assert.ok(huts.structures >= 3);
  assert.equal(huts.let_in_parts, 2);
  assert.equal(huts.meadow, false);
  assert.equal(offer('Obstwiese', 'Zaun und Hütte sind hier nicht erlaubt.').hut_forbidden, true);
  assert.equal(
    offer('Garten', 'Verpachte Garten, Pacht 50 € monatlich', { details: '' }).kind,
    'lease',
  );
});

test('lease adverts: the period decides, unclear sums count as yearly', () => {
  assert.equal(yearlyRent({ title: 'Garten', text: '150 € pro Monat', price_eur: 150 }), 1800);
  assert.equal(yearlyRent({ title: 'Garten', text: 'Pacht pro Jahr', price_eur: 450 }), 450);
  assert.equal(yearlyRent({ title: 'Garten', text: 'Pacht', price_eur: 60 }), 60);
});

test('paid garden prices: district by postcode, meadows as grassland', () => {
  assert.equal(paidPrices('70186 Stuttgart-Ost').q25, 35);
  assert.equal(paidPrices('70329 Uhlbach').median, 28);
  assert.equal(paidPrices('70329 Uhlbach', { meadow: true }).median, 11);
  assert.equal(paidPrices('71384 Weinstadt'), null);
});

test('garden comparables ignore building land', () => {
  const at = { latitude: 48.77, longitude: 9.2 };
  const sale = (i, price_eur) => ({
    ...at,
    url: `u${i}`,
    title: 'Garten',
    kind: 'sale',
    level: 'plain',
    is_land: true,
    price_eur,
    area_m2: 700,
  });
  const level = gardenLevel(
    [sale(1, 14000), sale(2, 15000), sale(3, 16000), sale(4, 17000), sale(5, 1600000)],
    { ...at, url: 'x', area_m2: 800 },
  );
  assert.equal(level.plain.offers, 4);
  assert.ok(level.plain.median < 25);
  // Gardens with a hut say nothing about a plot without one and without a right to one.
  const huts = [1, 2, 3, 4].map((i) => ({ ...sale(i, 20000 + i), level: 'hut' }));
  const target = { ...at, url: 'x', area_m2: 800, level: 'plain' };
  assert.equal(gardenLevel(huts, target).plain.reliable, false);
  assert.equal(gardenLevel(huts, { ...target, level: 'hut' }).plain.reliable, true);
});

test('garden land: huts without a permit lower the price limit', () => {
  const input = {
    price_eur: 36000,
    area_m2: 1936,
    plain_value_m2: 27.3,
    paid_q25_m2: 27.3,
    value_is_paid: true,
    structures: 5,
  };
  const r = evaluateGarden(input);
  assert.notEqual(r.verdict, 'PASS');
  assert.ok(r.if_huts_confirmed.max_purchase_price_eur > r.max_purchase_price_eur * 2);
  const limit = r.if_huts_confirmed.max_purchase_price_eur;
  const at = (price_eur) =>
    evaluateGarden({ ...input, price_eur, structures: 0, huts_confirmed: true }).verdict;
  assert.equal(at(limit), 'PASS');
  assert.notEqual(at(limit + 100), 'PASS');
  // Hand check of the resale: cost 36000 * 1.05 + 750 + 700 = 39250.
  assert.equal(r.plans.tidy_and_sell.base.capital_eur, 39250);
  assert.equal(r.plans.tidy_and_sell.base.proceeds_eur, Math.round(27.3 * 1936 - 400));
});

test('protected areas come from the state service and bad answers are errors', async () => {
  const reply =
    (body, ok = true) =>
    async () => ({ ok, status: ok ? 200 : 500, json: async () => body });
  const point = { latitude: 48.77, longitude: 9.27 };
  assert.deepEqual(
    await protectionAt(point, reply({ results: [{ layerName: 'Landschaftsschutzgebiete' }] })),
    ['Landschaftsschutzgebiete'],
  );
  await assert.rejects(protectionAt(point, reply({ error: {} })));
  await assert.rejects(protectionAt(point, reply({}, false)));
});

const courtItem = (over = {}) => ({
  id: 'c1',
  slug: '1K1-2026-amtsgericht-krefeld',
  aktenzeichen: '1 K 1/2026',
  gericht: 'Amtsgericht Krefeld',
  bundesland: 'nordrhein-westfalen',
  termin: '2027-03-01T09:00:00.000Z',
  objektart: 'Eigentumswohnung (1 bis 2 Zimmer)',
  beschreibung: 'Leerstehende Wohnung mit Balkon.',
  plz: '47799',
  ort: 'Krefeld',
  location: { x: 6.57, y: 51.33 },
  verkehrswertCent: 4500000,
  wohnflaecheQm: '50.00',
  kaltmieteCent: 35000,
  istVermietet: false,
  innenbesichtigung: true,
  ...over,
});

test('court flats: shares, hazards and yearly rents are recognised', () => {
  const plain = parseCourtLot(courtItem({ bruchteil: '285/10.000' }));
  assert.equal(plain.blocked, false);
  assert.equal(plain.is_flat, true);
  assert.equal(plain.valuation_eur, 45000);
  assert.equal(parseCourtLot(courtItem({ bruchteil: '1/2' })).blocked, true);
  for (const text of [
    '20-geschossiges Wohnhochhaus',
    'Wohnung (Erbbaurecht)',
    'bestehendes ordnungsbehördliches Verfahren',
    'Kernsanierung erforderlich',
  ])
    assert.equal(parseCourtLot(courtItem({ beschreibung: text })).blocked, true, text);
  const worn = parseCourtLot(
    courtItem({ detaillierteBeschreibung: 'renovierungs- und reparaturbedürftiger Zustand' }),
  );
  assert.equal(worn.blocked, false);
  assert.equal(worn.hazards.length, 1);
  // 8.400 € in the monthly field is a yearly rent.
  assert.equal(parseCourtLot(courtItem({ kaltmieteCent: 840000 })).rent_eur_month, null);
  assert.equal(parseCourtLot(courtItem({ objektart: 'Mehrfamilienhaus' })).is_flat, false);
  assert.equal(
    parseCourtLot(courtItem({ beschreibung: 'Hausgeld gem. Wirtschaftsplan 2026: 409 €/mtl.' }))
      .service_charge_eur_month,
    409,
  );
});

test('court flats: resale is capped by the appraisal and the bid by the law', () => {
  const lot = parseCourtLot(courtItem());
  const sale = { q25: 4000, offers: 6, reliable: true };
  assert.equal(resaleCap(lot, sale, 150), Math.round((1200 / 0.85) * 100) / 100);
  assert.equal(resaleCap(lot, { ...sale, q25: 1000 }, 150), 1000);
  assert.equal(resaleCap(lot, { ...sale, reliable: false }, 150), 0);
  assert.equal(bidOutlook(lot, 20000).realistic, false);
  assert.equal(bidOutlook({ ...lot, limits_lapsed: true }, 20000).realistic, true);
  assert.equal(bidOutlook(lot, 25000).realistic, true);
  assert.equal(bidOutlook(lot, null).realistic, false);
  const rent = { q25: 8 };
  const options = { budget_eur: 50000, income_tax_percent: 35 };
  // A contract above the market does not count in full.
  const let_ = { ...lot, let_now: true, rent_eur_month: 700 };
  assert.equal(courtFlatInput(let_, rent, sale, options).current_rent_eur_month, 418);
  assert.equal(courtFlatInput(lot, rent, sale, options).current_rent_eur_month, 0);
  const unseen = courtFlatInput({ ...lot, inspected: false }, rent, sale, options);
  assert.ok(unseen.renovation_eur_m2 > courtFlatInput(lot, rent, sale, options).renovation_eur_m2);
});

test('court flats: the feed is read page by page and a run names a bid limit', async () => {
  const pages = [
    { items: [courtItem()], hasMore: true, nextCursor: 'a~1', totalCount: 2 },
    { items: [courtItem({ id: 'c2', bruchteil: '1/2' })], hasMore: false, totalCount: 2 },
  ];
  const cards = (category, prices) =>
    prices
      .map((price, i) =>
        card({
          id: `${category}${i}`,
          title: 'Wohnung mit Balkon',
          price: `${price} €`,
          place: '47799 Krefeld',
          area: '50 m²',
          category,
        }),
      )
      .join('');
  const seen = [];
  const fetcher = async (url) => {
    seen.push(url);
    if (url.includes('zvg-pilot')) return { text: JSON.stringify(pages[+url.includes('cursor')]) };
    return {
      text: url.includes('mieten')
        ? cards(203, [500, 510, 520, 530, 540, 550, 560])
        : cards(196, [90000, 92000, 95000, 99000, 105000]),
    };
  };
  const feed = await courtLots({ fetcher, pauseMs: 0 });
  assert.equal(feed.items.length, 2);
  assert.ok(seen[1].includes('cursor=a~1'));
  const r = await huntInvestments(
    { strategies: ['court_flats'] },
    { fetcher, pauseMs: 0, now: Date.parse('2027-01-02') },
  );
  assert.equal(r.candidates.length, 1);
  const [c] = r.candidates;
  assert.ok(['BID_LIMIT', 'REJECT'].includes(c.verdict));
  assert.ok(c.max_price_eur < 45000);
  if (c.verdict === 'BID_LIMIT') assert.ok(c.model.at_max_bid.base.irr_after_labour_pct >= 9);
  assert.match(huntMarkdown(r), /Krefeld/);
  // Too close to prepare a bid.
  const late = await huntInvestments(
    { strategies: ['court_flats'] },
    { fetcher, pauseMs: 0, now: Date.parse('2027-02-25') },
  );
  assert.equal(late.candidates.length, 0);
});

// The page keeps every value once in a flat list; objects point to it by index.
const appraisalPage = (over = {}) => {
  const list = [];
  const put = (v) => {
    const at = list.push(null) - 1;
    if (Array.isArray(v)) list[at] = v.map(put);
    else if (v && typeof v === 'object')
      list[at] = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, put(x)]));
    else list[at] = v;
    return at;
  };
  put({
    case_number: '0001 K 0032/ 2024',
    cancelled_at: null,
    property: { zip_code: '67822' },
    details: {
      grundstuecksflaeche: 708,
      bodenrichtwert: 50,
      mängelliste: [{ schwere: 'mittel', beschreibung: 'verwildert' }],
      abschläge_verkehrswert: [{ betrag: 1500, beschreibung: 'Rodung' }],
      ...over,
    },
  });
  return `<html><script type="application/json">${JSON.stringify(list)}</script></html>`;
};
const plotItem = (over = {}) =>
  courtItem({
    id: 'p1',
    slug: '1K32-2024-amtsgericht-rockenhausen',
    aktenzeichen: '1 K 32/2024',
    bundesland: 'rheinland-pfalz',
    objektart: 'unbebautes Grundstück',
    beschreibung:
      'Verwilderter Bauplatz. Der Zuschlag wurde in einem früheren Versteigerungstermin aus den Gründen des § 85a ZVG versagt.',
    plz: '67822',
    ort: 'Kalkofen',
    location: { x: 7.83, y: 49.73 },
    verkehrswertCent: 3700000,
    wohnflaecheQm: null,
    grundstueckQm: '708.00',
    kaltmieteCent: null,
    wertgrenzenWeggefallen: true,
    ...over,
  });

test('appraisals: extracts are read and matched by case and postcode', async () => {
  assert.equal(caseKey('0001 K 0032/ 2024'), caseKey('1 K 32/2024'));
  assert.notEqual(caseKey('1 K 32/2024'), caseKey('1 K 32/2025'));
  const page = parseAppraisalPage(appraisalPage());
  assert.equal(page.land_value_eur_m2, 50);
  assert.deepEqual(page.deductions, [{ eur: 1500, note: 'Rodung' }]);
  assert.equal(parseAppraisalPage('<html></html>'), null);
  // Entries of the register name people: only their kind is kept.
  assert.deepEqual(
    burdenKinds([
      'Zwangsversteigerungsvermerk',
      'Beschränkte persönliche Dienstbarkeit (Nutzungsbeschränkung) für Erika Muster',
      { text: 'Wegerecht' },
    ]),
    ['Nutzungsbeschränkung', 'Wegerecht'],
  );
  const url = 'https://www.zvnow.de/zwangsversteigerungen/bauplatz-67822-kalkofen.a1';
  const seen = [];
  const fetcher = async (u) => {
    seen.push(u);
    return {
      text: u.endsWith('sitemap.xml')
        ? `<loc>${url}</loc><loc>${url.replace('67822', '10115')}</loc>`
        : appraisalPage(),
    };
  };
  const lot = parseCourtLot(plotItem());
  const { found } = await appraisalsFor([lot], { fetcher, pauseMs: 0 });
  assert.equal(found.get('p1').url, url);
  assert.equal(seen.length, 2);
});

test('court plots: shares, missing access and unbuildable land are refused', () => {
  const read = (over, a) => parsePlotLot(parseCourtLot(plotItem(over)), a);
  const good = read();
  assert.equal(good.is_plot, true);
  assert.deepEqual(good.faults, []);
  assert.equal(good.earlier_bid_below_half, true);
  assert.match(bidOutlook(good, 18000).note, /unter 18500 €/);
  assert.equal(bidOutlook(good, 12500).realistic, true);
  const first = { valuation_eur: 90000, limits_lapsed: false };
  assert.equal(bidOutlook(first, 40800).realistic, false);
  assert.equal(bidOutlook(first, 40800).second_date, true);
  assert.equal(read({ objektart: '1/2 Anteil an einem unbebauten Grundstück' }).blocked, true);
  assert.ok(read({ beschreibung: 'Bauplatz im Außenbereich' }).faults.length);
  assert.ok(read({ beschreibung: 'Rohbauland ohne Erschließung' }).faults.length);
  assert.equal(
    read({
      beschreibung:
        'Bebaubar ist nur der hintere Teil, da der vordere Teil durch ein Wegerecht nicht bebaubar ist.',
    }).faults.length,
    0,
  );
  const expert = parseAppraisalPage(
    appraisalPage({ grundbuch_lasten_beschränkungen: ['Stellplatzbaulast für 14 Plätze'] }),
  );
  assert.ok(read({}, expert).faults.length);
  assert.equal(read({ objektart: 'Einfamilienhaus' }).is_plot, false);
});

test('court plots: nearest comparables decide and the three cases get worse', () => {
  const lot = parsePlotLot(parseCourtLot(plotItem()));
  const at = (km, eur, postcode, title = 'Bauplatz') => ({
    url: `u${km}-${eur}`,
    title,
    text: '',
    price_eur: eur * 500,
    area_m2: 500,
    location: `${postcode} Ort`,
    latitude: lot.latitude + km / 111.2,
    longitude: lot.longitude,
  });
  const far = [at(12, 190, '1'), at(13, 195, '1'), at(14, 200, '1')];
  const same = [at(1, 60, '67822'), at(2, 70, '67822'), at(3, 80, '67822')];
  assert.equal(plotPriceLevel([...far, ...same], lot).median, 70);
  assert.equal(plotPriceLevel(far, lot).offers, 3);
  assert.equal(plotPriceLevel([at(5, 400, '1')], lot).offers, 0);
  // One estate with ten equal plots counts three times at most.
  const estate = Array.from({ length: 10 }, (_, i) => at(4 + i / 100, 90, '2'));
  assert.equal(plotPriceLevel(estate, lot).offers, 3);
  // The advert for the auctioned plot itself is no evidence.
  assert.equal(plotPriceLevel([at(0, 52, '67822', 'Versteigerung Bauplatz')], lot).offers, 0);
  const m = evaluatePlot({ price_eur: 37000, resale_eur: 35150, state: 'rp' });
  assert.equal(m.verdict, 'REJECT');
  assert.ok(m.max_purchase_price_eur > 10000 && m.max_purchase_price_eur < 20000);
  const { base, stress, severe } = m.at_max_bid;
  assert.ok(base.irr_after_labour_pct >= 9 && stress.irr_after_labour_pct >= 2);
  assert.ok(base.profit_after_tax_eur > stress.profit_after_tax_eur);
  assert.ok(stress.profit_after_tax_eur > severe.profit_after_tax_eur);
  assert.equal(severe.months, 60);
});

test('court plots: a failed earlier date lowers the planned resale', async () => {
  const items = [
    plotItem({
      id: 'p2',
      aktenzeichen: '9 K 9/2025',
      slug: 'x',
      wertgrenzenWeggefallen: false,
      beschreibung: 'Bauplatz',
      verkehrswertCent: 5500000,
      grundstueckQm: '1050',
    }),
    plotItem(),
  ];
  const adverts = [60, 70, 80]
    .map((m, i) =>
      card({
        id: `b${i}`,
        title: 'Bauplatz',
        price: `${m * 500} €`,
        place: '67822 Kalkofen',
        area: '500 m²',
        category: 207,
      }),
    )
    .join('');
  const fetcher = async (url) => {
    if (url.includes('zvg-pilot')) return { text: JSON.stringify({ items, hasMore: false }) };
    if (url.endsWith('sitemap.xml')) return { text: '' };
    return { text: adverts };
  };
  const r = await huntInvestments(
    { strategies: ['court_plots'] },
    { fetcher, pauseMs: 0, now: Date.parse('2027-01-02') },
  );
  assert.equal(r.candidates.length, 2);
  // Nobody bid half the value of p1 before: the plan sells far below the court's figure.
  const p1 = r.candidates.find((c) => c.offer.id === 'p1');
  const p2 = r.candidates.find((c) => c.offer.id === 'p2');
  assert.equal(p1.model.assumptions.resale_eur, 22200);
  assert.equal(p1.verdict, 'REJECT');
  assert.equal(p2.verdict, 'MARGINAL');
  assert.match(huntMarkdown(r), /Höchstgebot/);
});

test('court plots: official land value, lapsed permits and foreign markets', async () => {
  const lot = parsePlotLot(parseCourtLot(plotItem({ bundesland: 'niedersachsen' })));
  const html =
    '<table><tr><td>bodenrichtwertNummer</td><td>00400310</td></tr><tr><td>bodenrichtwert</td><td>110.0</td></tr><tr><td>stichtag</td><td>2026-01-01</td></tr><tr><td>art</td><td>W</td></tr></table>';
  assert.deepEqual(await officialLandValue(lot, async () => ({ text: html })), {
    eur_m2: 110,
    date: '2026-01-01',
    use: 'W',
  });
  assert.equal(await officialLandValue(lot, async () => ({ text: '<p>leer</p>' })), null);
  const elsewhere = parsePlotLot(parseCourtLot(plotItem()));
  assert.equal(await officialLandValue(elsewhere, assert.fail), null);

  const now = Date.parse('2027-01-02');
  assert.match(permitNote('Bauschein 146/22 vom 14.06.2023', now), /erloschen/);
  assert.equal(permitNote('Bauschein vom 14.06.2025', now), null);
});

test('plot offers: only building plots far below their neighbours, never better than marginal', async () => {
  const mk = (id, title, price, place = '99848 Wutha-Farnroda') =>
    card({ id, title, price: `${price} €`, place, area: '1.000 m²', category: 207 });
  const adverts = [
    mk('c1', 'Bauplatz in ruhiger Lage', 25000),
    mk('c2', 'Erholungsgrundstück', 12000),
    ...[80, 90, 100, 110, 120].map((m, i) => mk(`n${i}`, 'Bauplatz', m * 1000)),
  ].join('');
  const fetcher = async () => ({ text: adverts });
  const { classifiedCards } = await import('../src/live-offers.mjs');
  const cheap = cheapPlots(classifiedCards(adverts), { max_price_eur: 60000 });
  assert.deepEqual(
    cheap.map((x) => x.card.price_eur),
    [25000],
  );
  const r = await huntInvestments(
    { strategies: ['plot_offers'], states: ['th'] },
    { fetcher, pauseMs: 0, now: Date.parse('2027-01-02') },
  );
  assert.equal(r.candidates.length, 1);
  assert.ok(['MARGINAL', 'REJECT'].includes(r.candidates[0].verdict));
  assert.match(huntMarkdown(r), /Bauplatz in ruhiger Lage/);
});

test('A leased lot without a model renders with its approximate ceiling', () => {
  const report = huntMarkdown({
    decision_rule: 'x',
    errors: [],
    limits: [],
    candidates: [
      {
        strategy: 'auction_land',
        verdict: 'BID_LIMIT',
        title: 'Garagengrundstück',
        url: 'https://example.org/l',
        price_eur: 3000,
        price_kind: 'Nachverkauf',
        max_price_eur: 4700,
        evidence: { leased: {}, sources: {} },
        reasons: ['Näherung: Höchstgebot'],
      },
    ],
  });
  assert.match(report, /nur bis Höchstgebot.*Garagengrundstück/);
});
