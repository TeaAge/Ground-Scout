// Solar system built by hand for one's own household. Replacing grid power is worth several times
// the feed-in tariff, and up to 30 kWp the benefit is free of income tax.
import { clean } from './core.mjs';
import { validate } from './finance.mjs';
import { classifiedCards, quantile, readPages } from './live-offers.mjs';
import { evaluateRooftopSupply } from './rooftop-supply.mjs';

const number = (x) => Number(String(x).replace(',', '.'));
const NOT_A_PART =
  /gesuch|\bsuche\b|ankauf|balkon|halterung|defekt|vermiet|komplettanlage|komplettset|\bset\b|gebraucht|bastler|miete/i;
const PARTS = {
  module: {
    terms: ['solarmodule', 'solarmodule-450w', 'pv-module-palette'],
    price: [25, 6000],
    unit: (t) => {
      const w = /\b([345]\d{2})\s*(?:w|wp|watt)\b/i.exec(t);
      return w && /modul|panel/i.test(t) ? number(w[1]) / 1000 : null;
    },
    range: [60, 260],
  },
  inverter: {
    terms: ['hybrid-wechselrichter', 'hybridwechselrichter-10kw', 'deye-hybrid'],
    price: [500, 3500],
    unit: (t) => {
      const k = /\b(\d{1,2}(?:[.,]\d)?)\s*-?\s*(?:kw|kva|ktl)\b/i.exec(t);
      return k && /wechselrichter|inverter|hybrid|deye/i.test(t) && !/speicher|batterie/i.test(t)
        ? number(k[1])
        : null;
    },
    range: [60, 260],
  },
  battery: {
    terms: ['lifepo4-speicher', 'pv-speicher-lifepo4', 'batteriespeicher-10kwh'],
    price: [500, 6000],
    unit: (t) => {
      const k = /\b(\d{1,2}(?:[.,]\d{1,2})?)\s*-?\s*kwh\b/i.exec(t);
      return k && /speicher|batterie|akku|lifepo/i.test(t) && !/wechselrichter|hybrid/i.test(t)
        ? number(k[1])
        : null;
    },
    range: [70, 320],
  },
};

// Unit prices per kWp, kW or kWh. The lower half is used, because a buyer can choose.
export function partPrices(cards, kind) {
  const part = PARTS[kind];
  const offers = [...new Map(cards.map((c) => [c.id ?? c.url, c])).values()].flatMap((c) => {
    if (!c.price_eur || c.price_eur < part.price[0] || c.price_eur > part.price[1]) return [];
    if (NOT_A_PART.test(c.text)) return [];
    const size = part.unit(clean(c.title));
    if (
      !size ||
      (kind === 'inverter' && (size < 8 || size > 20)) ||
      (kind === 'battery' && size < 4)
    )
      return [];
    const unitPrice = Math.round((c.price_eur / size) * 10) / 10;
    // A price outside the range is a pallet, a single cable or a fake offer.
    if (unitPrice < part.range[0] || unitPrice > part.range[1]) return [];
    return [
      {
        title: c.title,
        url: c.url,
        location: c.location,
        price_eur: c.price_eur,
        size,
        unit_price_eur: unitPrice,
      },
    ];
  });
  offers.sort((a, b) => a.unit_price_eur - b.unit_price_eur);
  const prices = offers.map((o) => o.unit_price_eur);
  return {
    offers: offers.length,
    median_eur: prices.length ? quantile(prices, 0.5) : null,
    reliable: offers.length >= 5,
    // Around the lower quartile; the very cheapest adverts are often bait.
    examples: offers.slice(Math.floor(offers.length * 0.2)).slice(0, 4),
  };
}

const n = (minimum, maximum, value, description) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value == null ? {} : { default: value }),
  ...(description ? { description } : {}),
});
export const OWN_SOLAR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['consumption_kwh'],
  properties: {
    consumption_kwh: n(500, 60000, null, 'Jahresverbrauch laut Stromrechnung.'),
    heat_pump_kwh: n(0, 60000, 0, 'Davon Wärmepumpe.'),
    car_kwh: n(0, 60000, 0, 'Davon E-Auto, abends geladen.'),
    car_midday: { type: 'boolean', default: false, description: 'Auto lädt zur Hälfte mittags.' },
    price_ct: n(5, 60, 28, 'Nur der Arbeitspreis; der Grundpreis bleibt bestehen.'),
    feed_in_ct: n(0, 20, 7, 'EEG 2027 unter 20 kWp; erst nach der EU-Genehmigung auszahlbar.'),
    latitude: n(47, 55.2, 51),
    eeg_approved: {
      type: 'boolean',
      default: false,
      description: 'EU-Genehmigung des EEG 2027 liegt vor; vorher wird keine Vergütung ausgezahlt.',
    },
    max_kwp: n(2, 19.9, 19.8),
    module_eur_kwp: n(20, 1000, 160),
    inverter_eur_kw: n(20, 1000, 130),
    battery_eur_kwh: n(20, 1500, 190),
    electrician_eur: n(0, 30000, 3500),
    meter_cabinet_eur: n(0, 10000, 1000, 'Rückstellung für Umbau am Zählerschrank.'),
    scaffold_eur: n(0, 20000, 1300),
    opex_eur_year: n(
      0,
      5000,
      350,
      'Messentgelt mit Steuerbox bis 160 € (§ 30 MsbG), Versicherung, Kleinteile.',
    ),
    diy_hours: n(0, 2000, 130),
    budget_eur: n(1000, 1000000, 50000),
  },
};

function variant(o, kwp, battery, over = {}) {
  const inverterKw = Math.min(20, Math.max(8, kwp));
  return evaluateRooftopSupply({
    kwp,
    battery_kwh: battery,
    latitude: o.latitude,
    consumption_kwh: o.consumption_kwh,
    heat_pump_kwh: o.heat_pump_kwh,
    car_kwh: o.car_kwh,
    car_midday: o.car_midday,
    profile: 'household',
    supply_price_ct: o.price_ct,
    feed_in_ct: o.feed_in_ct,
    module_eur_kwp: o.module_eur_kwp,
    inverter_eur: inverterKw * o.inverter_eur_kw,
    battery_eur_kwh: o.battery_eur_kwh,
    electrician_eur: o.electrician_eur + o.meter_cabinet_eur,
    scaffold_eur: o.scaffold_eur,
    legal_eur: 0,
    customer_exit_pct_year: 0,
    opex_eur_year: o.opex_eur_year,
    admin_hours_year: 3,
    diy_hours: o.diy_hours,
    budget_eur: o.budget_eur,
    ...over,
  });
}
const RANK = { PASS: 0, MARGINAL: 1, REJECT: 2 };

// Lowest power price at which the chosen system meets the rule.
function requiredPrice(o, kwp, battery) {
  const passes = (price_ct) => variant({ ...o, price_ct }, kwp, battery).verdict === 'PASS';
  if (!passes(60)) return null;
  let lo = 5;
  let hi = 60;
  while (hi - lo > 0.1) {
    const mid = (lo + hi) / 2;
    if (passes(mid)) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi * 10) / 10;
}

export function evaluateOwnSolar(input) {
  const o = validate(OWN_SOLAR_SCHEMA, input);
  const sizes = [6, 8, 10, 12, 15, 19.8].filter((k) => k <= o.max_kwp);
  const options = (sizes.length ? sizes : [o.max_kwp]).flatMap((kwp) =>
    [0, 5, 10, 14].map((battery) => ({ kwp, battery, model: variant(o, kwp, battery) })),
  );
  options.sort(
    (a, b) =>
      RANK[a.model.verdict] - RANK[b.model.verdict] ||
      (b.model.base.irr_after_labour_pct ?? -99) - (a.model.base.irr_after_labour_pct ?? -99),
  );
  const best = options[0];
  const waits = best.model.verdict === 'PASS' && !o.eeg_approved;
  const without = variant(o, best.kwp, best.battery, { feed_in_ct: 0 });
  return {
    status: 'scenario_complete',
    model: 'own_solar',
    scenario_only: true,
    inputs_verified: false,
    verdict: waits ? 'AFTER_APPROVAL' : best.model.verdict,
    reasons: waits
      ? ['Besteht die Regel erst, wenn die EU das EEG 2027 genehmigt hat; vorher nichts kaufen.']
      : best.model.reasons,
    required_price_ct: requiredPrice(o, best.kwp, best.battery),
    kwp: best.kwp,
    battery_kwh: best.battery,
    base: best.model.base,
    stress: best.model.stress,
    without_feed_in: {
      irr_pct: without.base.irr_pct,
      irr_after_labour_pct: without.base.irr_after_labour_pct,
      profit_eur: without.base.profit_eur,
    },
    assumptions: o,
  };
}

export async function searchParts(options) {
  const kinds = Object.keys(PARTS);
  const pages = await Promise.all(
    kinds.map((kind) =>
      readPages(
        PARTS[kind].terms.flatMap((t) => [
          `https://www.kleinanzeigen.de/s-${t}/k0`,
          `https://www.kleinanzeigen.de/s-seite:2/${t}/k0`,
        ]),
        classifiedCards,
        { ...options, workers: 2 },
      ),
    ),
  );
  return {
    parts: Object.fromEntries(
      kinds.map((kind, i) => [
        kind,
        partPrices(
          pages[i].pages.flatMap((p) => p.value),
          kind,
        ),
      ]),
    ),
    errors: pages.flatMap((p) => p.errors),
  };
}
