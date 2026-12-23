// A small rooftop PV system built by hand on someone else's building. The occupier buys solar power
// below the grid price; the rest is fed in. Hourly simulation instead of a guessed own-use share.
import { validate } from './finance.mjs';
import { DECISION_RULE, calculateIRR, presentValue } from './investment-models.mjs';

const round2 = (n) => Math.round(n * 100) / 100;
const rad = Math.PI / 180;
// Typical share of annual yield per month in Germany, south, about 30 degrees.
const MONTH_SHARE = [3.1, 5.0, 8.9, 11.6, 12.5, 12.6, 12.7, 11.7, 9.3, 6.6, 3.5, 2.5];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const DAY_WEATHER = [0.2, 1.55, 0.7, 1.7, 0.45, 1.25, 1.0, 0.3, 1.6, 0.85, 1.4];

const HOURS = {
  household: [
    2.2, 1.8, 1.7, 1.6, 1.7, 2.2, 3.6, 4.7, 4.6, 4.3, 4.3, 5.0, 5.4, 4.8, 4.2, 4.0, 4.3, 5.4, 6.9,
    7.3, 6.7, 5.7, 4.4, 3.2,
  ],
  commerce: [
    1.4, 1.3, 1.3, 1.3, 1.4, 2.0, 3.6, 6.0, 7.6, 8.0, 8.0, 7.8, 6.8, 7.3, 7.6, 7.2, 6.2, 4.6, 2.6,
    2.0, 1.8, 1.6, 1.5, 1.4,
  ],
  farm: [
    1.8, 1.6, 1.6, 2.2, 5.0, 7.6, 7.8, 6.6, 4.4, 3.6, 3.4, 3.8, 3.8, 3.4, 3.4, 4.0, 6.4, 7.8, 7.4,
    5.4, 3.4, 2.6, 2.1, 1.9,
  ],
  // Lunch and dinner service, cooling all night.
  restaurant: [
    2.4, 1.9, 1.8, 1.8, 1.8, 1.8, 1.9, 2.1, 2.7, 3.8, 5.6, 7.2, 7.4, 6.0, 3.8, 3.5, 4.6, 6.6, 7.8,
    7.8, 6.9, 5.2, 3.4, 2.2,
  ],
  // Ovens run before sunrise.
  bakery: [
    5.0, 7.6, 9.0, 9.4, 9.0, 8.0, 6.6, 5.2, 4.4, 4.0, 3.6, 3.2, 2.8, 2.6, 2.4, 2.2, 2.0, 1.8, 1.6,
    1.5, 1.5, 1.6, 2.0, 3.0,
  ],
};
const SEASON = { household: 0.16, commerce: 0.06, farm: 0.05, restaurant: 0.04, bakery: 0.04 };
// Real loads are spiky; hourly averages overstate direct use. Set so that 5 kWp and 5,000 kWh give
// about 30 % own use for a household, the usual published order of magnitude.
const COINCIDENCE = {
  household: 0.74,
  commerce: 0.88,
  farm: 0.82,
  restaurant: 0.84,
  bakery: 0.84,
};
export const LOAD_PROFILES = Object.keys(HOURS);

function pvShape(latitude, tilt, azimuth) {
  const out = new Float64Array(8760);
  let day = 0;
  for (let m = 0; m < 12; m++) {
    const days = [];
    for (let d = 0; d < MONTH_DAYS[m]; d++, day++) {
      const decl = 23.45 * rad * Math.sin((2 * Math.PI * (284 + day + 1)) / 365);
      const row = [];
      for (let h = 0; h < 24; h++) {
        const w = (h + 0.5 - 12.3) * 15 * rad;
        const sinAlt =
          Math.sin(latitude * rad) * Math.sin(decl) +
          Math.cos(latitude * rad) * Math.cos(decl) * Math.cos(w);
        if (sinAlt <= 0.02) {
          row.push(0);
          continue;
        }
        const alt = Math.asin(sinAlt);
        const az = Math.atan2(
          Math.cos(decl) * Math.sin(w),
          Math.sin(latitude * rad) * Math.cos(decl) * Math.cos(w) -
            Math.cos(latitude * rad) * Math.sin(decl),
        );
        const poa = (a) =>
          Math.max(
            0,
            sinAlt * Math.cos(tilt * rad) +
              Math.cos(alt) * Math.sin(tilt * rad) * Math.cos(az - a * rad),
          );
        const beam = azimuth === 'east_west' ? (poa(-90) + poa(90)) / 2 : poa(azimuth);
        const air = 0.75 ** ((1 / Math.max(sinAlt, 0.06)) ** 0.68);
        row.push(beam * air + 0.13 * sinAlt);
      }
      const k = DAY_WEATHER[(day * 7 + m) % DAY_WEATHER.length];
      days.push(row.map((x) => x * k));
    }
    const sum = days.flat().reduce((a, x) => a + x, 0);
    days.flat().forEach((x, i) => {
      out[(day - MONTH_DAYS[m]) * 24 + i] = (x / sum) * (MONTH_SHARE[m] / 100);
    });
  }
  return out;
}

function loadShape(profile) {
  const out = new Float64Array(8760);
  let sum = 0;
  for (let i = 0; i < 8760; i++) {
    const day = Math.floor(i / 24);
    const weekday = (day + 4) % 7;
    const quiet =
      profile === 'commerce' && weekday >= 5
        ? weekday === 5
          ? 0.45
          : 0.22
        : // One closed day a week; fridges keep running.
          (profile === 'restaurant' && weekday === 0) || (profile === 'bakery' && weekday === 6)
          ? 0.35
          : 1;
    out[i] =
      HOURS[profile][i % 24] *
      quiet *
      (1 + SEASON[profile] * Math.cos((2 * Math.PI * (day - 15)) / 365));
    sum += out[i];
  }
  return out.map((x) => x / sum);
}

// Heat pumps draw most power when there is little sun; cars are charged in the evening,
// or half of it at midday when the car stands at home then.
const HEAT_MONTHS = [17, 14, 12, 8, 4, 2.5, 2.5, 2.5, 4, 8, 11.5, 14];
function extraShape(kind) {
  const out = new Float64Array(8760);
  let i = 0;
  MONTH_DAYS.forEach((days, m) => {
    for (let h = 0; h < days * 24; h++, i++) {
      const hour = h % 24;
      if (kind === 'heat_pump')
        out[i] = (HEAT_MONTHS[m] / 100 / days / 24) * (hour >= 9 && hour < 17 ? 1.15 : 0.925);
      else if (kind === 'car_midday')
        out[i] = ((hour >= 11 && hour < 15) || (hour >= 19 && hour < 23) ? 1 / 8 : 0) / 365;
      else out[i] = (hour >= 18 ? 1 / 6 : 0) / 365;
    }
  });
  return out;
}

const shapes = new Map();
const cached = (key, make) => {
  if (!shapes.has(key)) shapes.set(key, make());
  return shapes.get(key);
};

export function simulateRooftop({
  kwp,
  yield_kwh_kwp,
  consumption_kwh,
  heat_pump_kwh = 0,
  car_kwh = 0,
  car_midday = false,
  profile = 'household',
  battery_kwh = 0,
  latitude = 51,
  tilt = 30,
  azimuth = 0,
  feed_in_cap = 0.5,
  inverter_kw = kwp,
}) {
  const pv = cached(`pv|${Math.round(latitude)}|${tilt}|${azimuth}`, () =>
    pvShape(Math.round(latitude), tilt, azimuth),
  );
  const load = cached(`load|${profile}`, () => loadShape(profile));
  const heat = cached('extra|heat_pump', () => extraShape('heat_pump'));
  const car = cached(`extra|${car_midday}`, () =>
    extraShape(car_midday ? 'car_midday' : 'car_evening'),
  );
  const extras = heat_pump_kwh + car_kwh;
  // The special loads are part of the consumption and shrink with it.
  const share = extras > consumption_kwh ? consumption_kwh / extras : 1;
  const general = consumption_kwh - extras * share;
  const total = kwp * yield_kwh_kwp;
  const power = battery_kwh * 0.5;
  let soc = 0;
  let direct = 0;
  let fromBattery = 0;
  let fed = 0;
  let lost = 0;
  for (let i = 0; i < 8760; i++) {
    const raw = pv[i] * total;
    const p = Math.min(raw, inverter_kw);
    const l = load[i] * general + (heat[i] * heat_pump_kwh + car[i] * car_kwh) * share;
    const d = Math.min(p, l) * COINCIDENCE[profile];
    direct += d;
    let extra = p - d;
    const charge = Math.min(extra, power, (battery_kwh - soc) / 0.95);
    soc += charge * 0.95;
    extra -= charge;
    const out = Math.min((l - d) / 0.94, soc, power);
    soc -= out;
    fromBattery += out * 0.94;
    const f = Math.min(extra, kwp * feed_in_cap);
    fed += f;
    lost += extra - f + raw - p;
  }
  return {
    produced_kwh: Math.round(total),
    direct_kwh: Math.round(direct),
    battery_kwh: Math.round(fromBattery),
    sold_to_occupier_kwh: Math.round(direct + fromBattery),
    fed_in_kwh: Math.round(fed),
    curtailed_kwh: Math.round(lost),
    occupier_solar_share_pct: consumption_kwh
      ? round2(((direct + fromBattery) / consumption_kwh) * 100)
      : 0,
  };
}

// Conservative planning yield for a south roof; a site-specific value should replace it.
export function planningYield(latitude, azimuth = 0) {
  const south = Math.max(870, Math.min(1010, 1000 - (latitude - 48) * 17));
  const turn =
    azimuth === 'east_west' ? 0.84 : 1 - 0.18 * (Math.min(90, Math.abs(azimuth)) / 90) ** 1.6;
  return Math.round(south * turn);
}

const n = (minimum, maximum, value, description) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value == null ? {} : { default: value }),
  ...(description ? { description } : {}),
});
export const ROOFTOP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['consumption_kwh', 'supply_price_ct'],
  properties: {
    kwp: n(1, 100, 19.8),
    latitude: n(47, 55.2, 51),
    tilt: n(0, 60, 30),
    azimuth: {
      anyOf: [{ type: 'number', minimum: -180, maximum: 180 }, { const: 'east_west' }],
      default: 0,
    },
    yield_kwh_kwp: n(0, 1300, 0, '0 = vorsichtiger Planwert nach Breitengrad.'),
    consumption_kwh: n(0, 1000000, null, 'Jahresverbrauch des Gebäudenutzers laut Rechnung.'),
    heat_pump_kwh: n(0, 100000, 0, 'Davon Wärmepumpe (Winterlast).'),
    car_kwh: n(0, 100000, 0, 'Davon E-Auto.'),
    car_midday: {
      type: 'boolean',
      default: false,
      description: 'Das Auto steht mittags am Haus und lädt dann zur Hälfte.',
    },
    profile: { type: 'string', enum: LOAD_PROFILES, default: 'household' },
    supply_price_ct: n(
      0,
      60,
      null,
      'Was der Nutzer je kWh zahlt. Gilt für Kleinunternehmer ohne Umsatzsteuer; sonst netto eintragen.',
    ),
    customer_grid_price_ct: n(
      0,
      60,
      0,
      'Arbeitspreis, den der Nutzer sonst zahlt, ohne erstattete Umsatzsteuer. 0 = unbekannt.',
    ),
    feed_in_after_exit_ct: n(0, 20, 3, 'Erlös nach Vermarktungskosten, wenn der Kunde wegfällt.'),
    customer_exit_pct_year: n(
      0,
      50,
      5,
      'Jährliche Wahrscheinlichkeit, dass der Kunde schließt, umzieht oder kündigt. Gastronomie und Bäckerei eher 8 bis 10.',
    ),
    feed_in_ct: n(
      0,
      30,
      0,
      'Beim Verkauf an den Gebäudenutzer 0: Die beschlossene EEG-Fassung 2027 schließt dann die feste Vergütung aus. Nur bei Eigenverbrauch unter 20 kWp eintragen.',
    ),
    feed_in_cap: n(0, 1, 0.5),
    battery_kwh: n(0, 200, 14),
    module_eur_kwp: n(0, 1000, 160),
    mounting_eur_kwp: n(0, 1000, 85),
    inverter_eur: n(0, 20000, 2100),
    battery_eur_kwh: n(0, 1500, 170),
    dc_material_eur: n(0, 10000, 650),
    electrician_eur: n(0, 30000, 3500, 'Anschluss, Zähler, Anmeldung durch eingetragenen Betrieb.'),
    scaffold_eur: n(0, 20000, 1300),
    logistics_eur: n(0, 10000, 500),
    legal_eur: n(0, 10000, 300, 'Vertrag und Dienstbarkeit, je Anlage.'),
    roof_rent_eur_year: n(0, 10000, 0),
    opex_eur_year: n(0, 10000, 330, 'Versicherung, Messung, Rücklage für Kleinteile.'),
    degradation_pct: n(0, 5, 0.5),
    inverter_replacement_year: { type: 'integer', minimum: 0, maximum: 30, default: 12 },
    battery_life_years: { type: 'integer', minimum: 1, maximum: 30, default: 14 },
    removal_eur_kwp: n(0, 500, 40),
    income_tax_percent: n(
      0,
      60,
      0,
      '§ 3 Nr. 72 EStG: bis 30 kWp je Einheit steuerfrei; sonst eigenen Satz eintragen.',
    ),
    diy_hours: n(0, 2000, 130),
    admin_hours_year: n(0, 200, 5),
    hourly_rate_eur: n(0, 500, 25),
    years: { type: 'integer', minimum: 5, maximum: 30, default: 20 },
    etf_benchmark_pct: n(0, 50, 7.5),
    budget_eur: n(1000, 1000000, 50000),
  },
};

function roofRun(o, s = {}) {
  const {
    yieldMult = 1,
    priceMult = 1,
    loadMult = 1,
    capexMult = 1,
    opexMult = 1,
    customerYears = 99,
    exitPct = 0,
  } = s;
  const spec = (o.yield_kwh_kwp || planningYield(o.latitude, o.azimuth)) * yieldMult;
  const sim = (consumption, battery) =>
    simulateRooftop({
      ...o,
      yield_kwh_kwp: spec,
      consumption_kwh: consumption,
      battery_kwh: battery,
      inverter_kw: o.kwp,
    });
  const withBattery = sim(o.consumption_kwh * loadMult, o.battery_kwh * 0.9);
  const noBattery = sim(o.consumption_kwh * loadMult, 0);
  const noCustomer = sim(0, 0);
  const capex = round2(
    (o.kwp * (o.module_eur_kwp + o.mounting_eur_kwp) +
      o.inverter_eur +
      o.battery_kwh * o.battery_eur_kwh +
      o.dc_material_eur +
      o.electrician_eur +
      o.scaffold_eur +
      o.logistics_eur +
      o.legal_eur) *
      capexMult,
  );
  const cash = [{ t: 0, amount: -capex }];
  const paid = [{ t: 0, amount: -round2(capex + o.diy_hours * o.hourly_rate_eur) }];
  let first = null;
  for (let y = 1; y <= o.years; y++) {
    const r = y > customerYears ? noCustomer : y > o.battery_life_years ? noBattery : withBattery;
    const age = (1 - o.degradation_pct / 100) ** (y - 1);
    const supplied =
      r.sold_to_occupier_kwh * (o.supply_price_ct / 100) * priceMult +
      r.fed_in_kwh * (o.feed_in_ct / 100);
    // Without a customer the power goes to the grid at market value less handling.
    const alone = noCustomer.fed_in_kwh * (o.feed_in_after_exit_ct / 100);
    const stays = (1 - exitPct / 100) ** (y - 0.5);
    const revenue = age * (y > customerYears ? alone : stays * supplied + (1 - stays) * alone);
    const costs = (o.opex_eur_year + o.roof_rent_eur_year) * opexMult * 1.015 ** (y - 1);
    const replace = y === o.inverter_replacement_year ? o.inverter_eur * 0.8 * capexMult : 0;
    const removal = y === o.years ? o.kwp * o.removal_eur_kwp : 0;
    const tax = o.income_tax_percent
      ? ((revenue - costs - replace - capex / o.years) * o.income_tax_percent) / 100
      : 0;
    const net = revenue - costs - replace - removal - tax;
    if (y === 1) first = round2(net);
    cash.push({ t: y, amount: round2(net) });
    paid.push({ t: y, amount: round2(net - o.admin_hours_year * o.hourly_rate_eur) });
  }
  return {
    capital_eur: capex,
    energy: withBattery,
    first_year_net_eur: first,
    payback_years: first > 0 ? round2(capex / first) : null,
    irr_pct: calculateIRR(cash),
    irr_after_labour_pct: calculateIRR(paid),
    excess_vs_etf_after_labour_eur: presentValue(paid, o.etf_benchmark_pct),
    profit_eur: round2(cash.reduce((a, c) => a + c.amount, 0)),
  };
}

const STRESS = { yieldMult: 0.92, priceMult: 0.88, loadMult: 0.7, capexMult: 1.15, opexMult: 1.25 };

export function evaluateRooftopSupply(input) {
  const o = validate(ROOFTOP_SCHEMA, input);
  const base = roofRun(o);
  const stress = roofRun(o, STRESS);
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
  const expected = o.customer_exit_pct_year
    ? roofRun(o, { exitPct: o.customer_exit_pct_year })
    : base;
  // The average over customers that stay and customers that leave has to beat an ETF after tax.
  if (!(expected.irr_after_labour_pct >= 6))
    reasons.push(
      `Mit ${o.customer_exit_pct_year} % Kundenausfall im Jahr nur ${expected.irr_after_labour_pct ?? 'n/a'} % (nötig 6 %).`,
    );
  const stressExit = o.customer_exit_pct_year
    ? roofRun(o, { ...STRESS, exitPct: o.customer_exit_pct_year })
    : stress;
  if (!(stressExit.irr_after_labour_pct >= 0))
    reasons.push('Schlechter Fall und Kundenausfall zusammen ergeben einen Verlust.');
  // The occupier signs only if it is clearly cheaper than the grid, and may simply buy a system.
  const grid = o.customer_grid_price_ct;
  const kwh = base.energy.sold_to_occupier_kwh;
  const customer = grid
    ? {
        saving_eur_year: Math.round((kwh * (grid - o.supply_price_ct)) / 100),
        saving_pct: round2((1 - o.supply_price_ct / grid) * 100),
        own_system_payback_years: round2(
          (base.capital_eur + o.diy_hours * 60) / Math.max(1, (kwh * grid) / 100 - o.opex_eur_year),
        ),
      }
    : null;
  if (customer && customer.saving_pct < 15)
    reasons.push(
      `Der Kunde spart nur ${customer.saving_pct} % (${customer.saving_eur_year} € im Jahr); nötig sind etwa 15 %.`,
    );
  const customerLeaves = roofRun(o, { customerYears: 5 });
  const neverCustomer = roofRun(o, { customerYears: 0 });
  return {
    status: 'scenario_complete',
    model: 'rooftop_supply',
    scenario_only: true,
    inputs_verified: false,
    verdict: !reasons.length ? 'PASS' : base.irr_after_labour_pct >= 6 ? 'MARGINAL' : 'REJECT',
    reasons,
    decision_rule: DECISION_RULE.text,
    base,
    stress,
    expected_with_customer_exit: {
      irr_after_labour_pct: expected.irr_after_labour_pct,
      profit_eur: expected.profit_eur,
    },
    stress_with_customer_exit: {
      irr_after_labour_pct: stressExit.irr_after_labour_pct,
      profit_eur: stressExit.profit_eur,
    },
    customer,
    customer_leaves_after_5_years: {
      irr_pct: customerLeaves.irr_pct,
      profit_eur: customerLeaves.profit_eur,
    },
    feed_in_only: { irr_pct: neverCustomer.irr_pct, profit_eur: neverCustomer.profit_eur },
    assumptions: o,
  };
}
