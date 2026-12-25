// Garages and parking spaces from court auctions. No floor area is needed, rents can be checked
// locally, and instead of guessing the hammer price the model returns the highest sensible bid.
import { TAX, clean } from './core.mjs';
import { validate } from './finance.mjs';
import { postalLocation } from './geography.mjs';
import { DECISION_RULE, calculateIRR, presentValue } from './investment-models.mjs';
import { distanceKm, quantile } from './live-offers.mjs';

const round2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;

const OTHER_PROPERTY =
  /wohnung|haus|gewerbe|laden|grundst|büro|hotel|halle|landwirt|wald|gastst|keller|hobbyraum/i;

function valuationOf(row) {
  if (row.valuation_eur) return row.valuation_eur;
  const m = /([\d.]{3,9}),\d\d/.exec(String(row.valuation_raw || ''));
  return m ? Number(m[1].replaceAll('.', '')) : null;
}

// Several garages of one owner at one address are one purchase with several court dates.
export function groupAuctionGarages(rows, { maxValuationEur = 45000 } = {}) {
  const groups = new Map();
  for (const row of rows) {
    const valuation = valuationOf(row);
    if (row.canceled || row.expired || !valuation || valuation > maxValuationEur) continue;
    if (!/garage|stellplatz/i.test(row.title) || OTHER_PROPERTY.test(row.title)) continue;
    const kind = /tiefgarage/i.test(row.title)
      ? 'underground'
      : /garage/i.test(row.title)
        ? 'garage'
        : 'space';
    const key = [clean(row.location).toLowerCase(), kind, valuation].join('|');
    const g = groups.get(key) || {
      key,
      kind,
      title: row.title,
      location: row.location,
      state: row.state,
      postcode: /\b(?!00000)(\d{5})\b/.exec(row.location)?.[1] ?? null,
      town: /\b\d{5}\s+([^,/(]+)/.exec(row.location)?.[1]?.trim() ?? null,
      valuation_eur: valuation,
      units: [],
    };
    if (!g.units.some((u) => u.id === row.id))
      g.units.push({
        id: row.id,
        case_number: row.case_number,
        auction_date: row.auction_date,
        url: row.source_url,
      });
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({
    ...g,
    units: g.units.sort((a, b) => String(a.auction_date).localeCompare(String(b.auction_date))),
  }));
}

const KIND_CUE = {
  garage: /garage/i,
  underground: /tiefgarage|duplex|doppelparker/i,
  space: /stellplatz|parkplatz/i,
};
const NOT_COMPARABLE =
  /gesuch|\bsuche\b|container|lagerraum|lagerfläche|lagerbox|selfstorage|motorrad|tages|wohnmobilhalle|werkstatt|\bhalle\b/i;

// Few offers mean a deeper cut, because a single asking price is not a market.
export function garageRentLevel(cards, { postcode, kind = 'garage', maxKm = 15 } = {}) {
  const here = postcode ? postalLocation(postcode) : null;
  const offers = [...new Map(cards.map((c) => [c.id ?? c.url, c])).values()].flatMap((c) => {
    if (!c.price_eur || c.price_eur < 20 || c.price_eur > 250) return [];
    if (!KIND_CUE[kind].test(c.title) || NOT_COMPARABLE.test(c.text)) return [];
    if (kind === 'garage' && /tiefgarage|duplex|doppelparker/i.test(c.title)) return [];
    const km = here ? distanceKm(here, c) : null;
    if (km == null || km > maxKm) return [];
    return [{ rent_eur: c.price_eur, km, location: c.location, title: c.title, url: c.url }];
  });
  offers.sort((a, b) => a.km - b.km);
  const wanted = new Set(
    cards
      .filter((c) => /garage|stellplatz/i.test(c.title) && /gesuch|\bsuche\b/i.test(c.text))
      // Only people who want to rent space for a car are possible tenants.
      .filter(
        (c) =>
          !/kauf|wohnwagen|wohnmobil|caravan|boot|motorrad|roller|anhänger|lager|halle/i.test(
            c.text,
          ),
      )
      .filter((c) => here && distanceKm(here, c) <= maxKm)
      .map((c) => c.id ?? c.url),
  ).size;
  const rents = offers.map((o) => o.rent_eur);
  const n = rents.length;
  const planning = !n
    ? null
    : n >= 5
      ? quantile(rents, 0.25) * 0.95
      : Math.min(...rents) * (n >= 3 ? 0.75 : 0.6);
  return {
    offers: n,
    wanted_ads: wanted,
    lowest: n ? Math.min(...rents) : null,
    evidence: n >= 5 ? 'good' : n >= 3 ? 'thin' : n ? 'weak' : 'none',
    median: n ? round2(quantile(rents, 0.5)) : null,
    planning_rent_eur: planning == null ? null : Math.round(planning),
    comparables: offers.slice(0, 8),
  };
}

const n = (minimum, maximum, value, description) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value == null ? {} : { default: value }),
  ...(description ? { description } : {}),
});
export const AUCTION_GARAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['valuation_eur', 'rent_eur_month'],
  properties: {
    valuation_eur: n(100, 200000, null, 'Verkehrswert je Einheit laut Gericht.'),
    bid_eur: n(0, 200000, 0, 'Gebot je Einheit; 0 = Verkehrswert.'),
    units: { type: 'integer', minimum: 1, maximum: 50, default: 1 },
    state: { type: 'string', default: 'unknown' },
    rent_eur_month: n(
      1,
      1000,
      null,
      'Vorsichtige Miete je Einheit, die der Mieter insgesamt zahlt.',
    ),
    owner_cost_eur_month: n(
      0,
      200,
      20,
      'Hausgeld, Rücklage, Versicherung, Grundsteuer je Einheit. Aus dem Wirtschaftsplan übernehmen.',
    ),
    vat_on_rent: {
      type: 'boolean',
      default: false,
      description: 'Wer umsatzsteuerpflichtig ist, führt aus Garagenmieten 19 % ab.',
    },
    repairs_eur_year: n(0, 2000, 30),
    court_registry_eur: n(0, 2000, 160, 'Zuschlagsgebühr und Grundbuch je Einheit.'),
    commission_pct: n(0, 20, 0),
    leased_land: {
      type: 'boolean',
      default: false,
      description:
        'Garage auf Pachtland: keine Grunderwerbsteuer, aber das Pachtende trägt das Risiko.',
    },
    exit_value_pct: n(0, 200, 100, 'Wert am Ende in Prozent des Kaufpreises.'),
    preparation_eur: n(0, 10000, 150, 'Schloss, Dichtung, Farbe je Einheit.'),
    preparation_hours: n(0, 200, 6),
    extra_unit_hours: n(
      0,
      50,
      null,
      'Als Paket: feste Stunden einmal, je weiterer Einheit diese Stunden statt der Vorbereitung.',
    ),
    search_hours: n(0, 200, 20, 'Akteneinsicht, Ortstermin, Gerichtstermine für das ganze Paket.'),
    admin_hours_year: n(0, 100, 1, 'Je Einheit, dazu zwei Stunden für das Paket.'),
    hourly_rate_eur: n(0, 500, 25),
    letting_months: n(0, 24, 3),
    vacancy_pct: n(0, 100, 8),
    rent_growth_pct: n(-5, 10, 1),
    income_tax_percent: n(0, 60, 35),
    building_share_pct: n(0, 100, 75),
    depreciation_pct: n(0, 10, 2),
    exit_cost_pct: n(0, 20, 5),
    holding_years: { type: 'integer', minimum: 3, maximum: 30, default: 11 },
    etf_benchmark_pct: n(0, 50, 7.5),
    budget_eur: n(1000, 1000000, 50000),
  },
};

// Same severity as the flat model: the planning rent already carries a cut on asking rents.
const STRESS = {
  rent: 0.88,
  cost: 1.5,
  prepare: 3,
  vacancy: 8,
  letting: 3,
  levy: 700,
  exit: 0.8,
};
const BASE = { rent: 1, cost: 1, prepare: 1, vacancy: 0, letting: 0, levy: 0, exit: 1 };

function run(o, bid, s) {
  // The 2,500 € exemption is only used for a single unit; a package may count as one purchase.
  const tax = o.leased_land || (bid <= 2500 && o.units === 1) ? 0 : (TAX[o.state] ?? 0.065);
  const acquisition = o.units * (bid * (1 + tax + o.commission_pct / 100) + o.court_registry_eur);
  const preparation = o.units * o.preparation_eur * s.prepare;
  // In a package the fixed hours and the trips are spent once.
  const hours =
    o.extra_unit_hours == null
      ? o.units * o.preparation_hours + o.search_hours
      : o.preparation_hours + o.search_hours + (o.units - 1) * o.extra_unit_hours;
  const capital = acquisition + preparation;
  const cash = [{ t: 0, amount: -round2(capital) }];
  const paid = [{ t: 0, amount: -round2(capital + hours * o.hourly_rate_eur) }];
  const depreciation = (acquisition * o.building_share_pct * o.depreciation_pct) / 10000;
  const yearlyHours = o.units * o.admin_hours_year + 2;
  let first = 0;
  for (let y = 1; y <= o.holding_years; y++) {
    const rent = o.rent_eur_month * s.rent * (1 + o.rent_growth_pct / 100) ** (y - 1);
    const months = y === 1 ? Math.max(0, 12 - o.letting_months - s.letting) : 12;
    const gross =
      (o.units * rent * months * (1 - (o.vacancy_pct + s.vacancy) / 100)) /
      (o.vat_on_rent ? 1.19 : 1);
    const running = o.units * (o.owner_cost_eur_month * 12 + o.repairs_eur_year) * s.cost;
    const levy = y === 3 ? o.units * s.levy : 0;
    // Preparation is small enough to be deducted at once.
    const taxable = gross - running - levy - depreciation - (y === 1 ? preparation : 0);
    const net = gross - running - levy - (taxable * o.income_tax_percent) / 100;
    if (y === 2) first = net;
    const exit =
      y === o.holding_years
        ? o.units * bid * s.exit * (o.exit_value_pct / 100) * (1 - o.exit_cost_pct / 100)
        : 0;
    cash.push({ t: y, amount: round2(net + exit) });
    paid.push({ t: y, amount: round2(net + exit - yearlyHours * o.hourly_rate_eur) });
  }
  return {
    capital_eur: round2(capital),
    own_labour_eur: round2(hours * o.hourly_rate_eur),
    net_eur_year: round2(first),
    irr_pct: calculateIRR(cash),
    irr_after_labour_pct: calculateIRR(paid),
    excess_vs_etf_after_labour_eur: presentValue(paid, o.etf_benchmark_pct),
    profit_eur: round2(cash.reduce((a, c) => a + c.amount, 0)),
  };
}

const passes = (o, bid) => {
  const base = run(o, bid, BASE);
  const stress = run(o, bid, STRESS);
  return (
    base.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct &&
    stress.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct &&
    stress.capital_eur <= o.budget_eur
  );
};

function highestBid(o) {
  if (!passes(o, 200)) return null;
  let lo = 200;
  let hi = o.budget_eur;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (passes(o, mid)) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo / 50) * 50;
}

// Lowest rent at which a given bid passes; it can be tested with an advert before the court date.
function requiredRent(o, bid) {
  let lo = 1;
  let hi = 500;
  if (!passes({ ...o, rent_eur_month: hi }, bid)) return null;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (passes({ ...o, rent_eur_month: mid }, bid)) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi);
}

export function evaluateAuctionGarage(input) {
  const o = validate(AUCTION_GARAGE_SCHEMA, input);
  const bid = o.bid_eur || o.valuation_eur;
  const base = run(o, bid, BASE);
  const stress = run(o, bid, STRESS);
  const reasons = [];
  if (stress.capital_eur > o.budget_eur)
    reasons.push(`Kapitalbedarf ${stress.capital_eur} € über Budget.`);
  if (!(base.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct))
    reasons.push(
      `Basis-IRR ${base.irr_after_labour_pct ?? 'n/a'} % unter ${DECISION_RULE.base_irr_min_pct} %.`,
    );
  if (!(stress.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct))
    reasons.push(
      `Stress-IRR ${stress.irr_after_labour_pct ?? 'n/a'} % unter ${DECISION_RULE.stress_irr_min_pct} %.`,
    );
  const maxBid = highestBid(o);
  // Each court date is decided separately, and the fixed effort weighs more on fewer units.
  const byUnits = Object.fromEntries(
    [...new Set([1, Math.ceil(o.units / 2), o.units])].map((units) => [
      units,
      units === o.units ? maxBid : highestBid({ ...o, units }),
    ]),
  );
  return {
    status: 'scenario_complete',
    model: 'auction_garage',
    scenario_only: true,
    inputs_verified: false,
    verdict: !reasons.length ? 'PASS' : base.irr_after_labour_pct >= 6 ? 'MARGINAL' : 'REJECT',
    reasons,
    decision_rule: DECISION_RULE.text,
    bid_eur: bid,
    max_bid_eur: maxBid,
    max_bid_by_units_eur: byUnits,
    required_rent_eur: {
      at_valuation: requiredRent(o, o.valuation_eur),
      at_70_pct: requiredRent(o, o.valuation_eur * 0.7),
    },
    max_bid_pct_of_valuation: maxBid ? Math.round((maxBid / o.valuation_eur) * 100) : null,
    base,
    stress,
    at_max_bid: maxBid ? { base: run(o, maxBid, BASE), stress: run(o, maxBid, STRESS) } : null,
    assumptions: o,
  };
}
