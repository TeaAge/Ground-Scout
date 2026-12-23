// Small condominiums where the return comes from a measurable gap: a sitting rent below the local
// level (raised step by step under § 558 BGB) or a vacant flat renovated by hand.
import { TAX, clean } from './core.mjs';
import { validate } from './finance.mjs';
import { DECISION_RULE, calculateIRR, presentValue } from './investment-models.mjs';
import { quantile } from './live-offers.mjs';

const round2 = (n) => Math.round(n * 100) / 100;
const num = (s) => Number(String(s).replace(/\./g, '').replace(',', '.'));
const N = String.raw`(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)`;
const EUR = String.raw`\s*(?:€|eur(?:o)?\b)`;

function firstAmount(text, patterns, [lo, hi]) {
  for (const p of patterns) {
    for (const m of text.matchAll(new RegExp(p, 'giu'))) {
      const value = num(m[1]);
      if (value >= lo && value <= hi)
        return {
          value,
          quote: clean(text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 25)),
        };
    }
  }
  return null;
}

export function parseFlatOffer(offer) {
  const text = clean([offer.title, offer.text, offer.details].join(' '));
  const issues = [];
  const blockers = [];
  const area =
    new RegExp(String.raw`wohnfläche[^\d]{0,12}${N}\s*m²`, 'iu').exec(offer.details || '') ||
    new RegExp(String.raw`${N}\s*(?:m²|qm)`, 'iu').exec(text);
  const areaM2 = area ? num(area[1]) : null;
  const monthly = firstAmount(
    text,
    [
      String.raw`(?:netto)?(?:kalt)miete[^\d€]{0,45}${N}${EUR}(?!\s*(?:\/|pro|je|im)\s*(?:jahr|m²|qm))`,
      String.raw`(?:monatliche[nr]?|aktuelle?)\s+(?:netto|kalt|ist)?-?miete[^\d€]{0,40}${N}${EUR}`,
      String.raw`${N}${EUR}\s*(?:netto)?(?:kalt)miete`,
    ],
    [60, 899],
  );
  const yearly = firstAmount(
    text,
    [
      String.raw`(?:jahres(?:netto)?(?:kalt)?miete|jährliche\s+(?:netto)?(?:kalt)?miete|mieteinnahmen?|kaltmiete)[^\d€]{0,45}${N}${EUR}`,
      String.raw`${N}${EUR}\s*(?:p\.?\s?a\.?|jährlich|im jahr|\/\s?jahr)`,
    ],
    [900, 12000],
  );
  const agree =
    monthly && yearly && Math.abs(monthly.value * 12 - yearly.value) / yearly.value < 0.05;
  if (monthly && yearly && !agree)
    issues.push('Monats- und Jahresmiete in der Anzeige passen nicht zusammen.');
  const rentSource = yearly && !agree ? yearly : monthly || yearly;
  let rent = rentSource ? round2(rentSource === yearly ? yearly.value / 12 : monthly.value) : null;
  const vacant =
    /leer\s?stehend|leerstand|bezugsfrei|nicht vermietet|unvermietet|sofort beziehbar|derzeit frei/i.test(
      text,
    ) &&
    !/(?:ist|wird|derzeit|aktuell|langfristig|zuverlässig|bereits)[^.]{0,40}vermietet|mietverhältnis/i.test(
      text,
    );
  if (vacant) rent = null;
  const heavy =
    /sanierungsbedürftig|kernsanier\w* (?:nötig|erforderlich|notwendig)|zum aus\s?bauen?|zum ausbau|ausbaufähig|rohbau|entkernt|nicht bewohnbar|unsaniert|teilsaniert|angefangen\w* (?:renovierung|sanierung)/i.test(
      text,
    );
  const shell =
    /rohbau|ausbaureserve|(?:nicht ausgebaut|unausgebaut)\w*|zum (?:selbst)?ausbau|dachgeschoss zum/i.test(
      `${offer.title} ${text}`,
    ) && /dachgeschoss|rohbau|speicher/i.test(`${offer.title} ${text}`);
  if (shell)
    blockers.push(
      'Rohbau oder Dachausbau: Baugenehmigung und Ausbaukosten nicht über Mietvergleich prüfbar',
    );
  const renovation =
    heavy ||
    /renovierungsbedürftig|zu renovieren|zum renovieren|handwerker|modernisierungsbedarf|modernisierungsbedürftig|unrenoviert|renovierungsbedarf|bastler/i.test(
      text,
    );
  if (
    /(?:gebäude|haus|gemeinschaftseigentum)[^.]{0,70}sanierungsbedürftig/i.test(text) ||
    /sanierungsstau|dach (?:ist )?(?:undicht|defekt)|einsturz/i.test(text)
  )
    blockers.push('Gebäude selbst sanierungsbedürftig: Sonderumlage nicht kalkulierbar');
  const possible =
    /mögliche[nr]?\s+(?:kalt)?miete|erzielbar|kann[^.]{0,40}(?:erzielt|vermietet) werden|potenzielle miete/i.test(
      rentSource?.quote || '',
    );
  if (possible) issues.push('Miete ist nur als möglich bezeichnet, nicht als laufend belegt.');
  const fee = firstAmount(
    text,
    [String.raw`(?:nicht[- ]umlagefähig\w*|nicht[- ]umlegbar\w*)[^\d€]{0,45}${N}${EUR}`],
    [5, 400],
  );
  const reserve = firstAmount(
    text,
    [
      String.raw`(?:monatliche\s+)?(?:rücklagenzuführung|zuführung[^\d€]{0,40}rücklage)[^\d€]{0,20}${N}${EUR}`,
    ],
    [3, 300],
  );
  const hausgeld = firstAmount(text, [String.raw`hausgeld[^\d€]{0,30}${N}${EUR}`], [20, 2500]);
  const pot = firstAmount(
    text,
    [String.raw`(?:erhaltungs|instandhaltungs)rücklage[^\d€]{0,70}?${N}${EUR}`],
    [500, 5000000],
  );
  const provision = firstAmount(
    text,
    [String.raw`(?:käufer)?(?:provision|courtage)[^\d€]{0,45}${N}${EUR}`],
    [200, 12000],
  );
  const percent = /(?:provision|courtage)[^.€]{0,40}?(\d(?:,\d{1,2})?)\s*%/i.exec(text);
  if (/erbbau|erbpacht|pachtgrundstück/i.test(text)) blockers.push('Erbbaurecht oder Pachtland');
  if (/zwangsversteiger|versteigerung/i.test(text)) blockers.push('Versteigerung: Preis offen');
  if (/nießbrauch|wohnrecht|wohnungsrecht/i.test(text)) blockers.push('Nießbrauch oder Wohnrecht');
  if (/miteigentumsanteil an der wohnung|bruchteil|timeshar|ferienpark/i.test(text))
    blockers.push('Kein ganzes Wohnungseigentum');
  if (/pflegeapartment|pflegeimmobilie|betreutes wohnen|hotel/i.test(text))
    blockers.push('Betreiberimmobilie');
  if (/sonderumlage/i.test(text) && !/keine\s+(?:beschlossene[nr]?\s+)?sonderumlage/i.test(text))
    issues.push('Sonderumlage erwähnt: Höhe und Anlass klären.');
  if (/feuchtigkeit|schimmel|wasserschaden/i.test(text))
    issues.push('Feuchtigkeit oder Schimmel erwähnt.');
  if (/ofenheizung|kohleofen|ohne heizung|nachtspeicher/i.test(text))
    issues.push('Veraltete Heizung: Kosten vor Kauf klären.');
  if (hausgeld && areaM2 && hausgeld.value / areaM2 > 6)
    issues.push(
      `Hausgeld ${round2(hausgeld.value / areaM2)} €/m² ist auffällig hoch: Abrechnung prüfen.`,
    );
  const year = /baujahr[^\d]{0,12}((?:18|19|20)\d{2})/i.exec(text);
  return {
    title: offer.title,
    url: offer.url,
    location: offer.location,
    state: offer.state,
    price_eur: offer.price_eur,
    negotiable: offer.negotiable,
    published: offer.published,
    unavailable: offer.unavailable,
    area_m2: areaM2,
    price_eur_m2: areaM2 && offer.price_eur ? round2(offer.price_eur / areaM2) : null,
    rent_eur_month: rent,
    rent_eur_m2: rent && areaM2 ? round2(rent / areaM2) : null,
    rent_quote: vacant ? null : (rentSource?.quote ?? null),
    use: rent ? 'rented' : vacant || renovation ? 'vacant' : 'unknown',
    renovation_level: heavy ? 'heavy' : renovation ? 'cosmetic' : 'none',
    // "Nicht umlagefähig" normally already contains the reserve; a separate figure is added.
    // Without a stated figure, a third of the monthly charge is taken, but never less than 1,45 €/m².
    owner_cost_eur_month: fee
      ? round2(fee.value + (reserve && reserve.value !== fee.value ? reserve.value : 0))
      : hausgeld && areaM2
        ? round2(Math.max(1.45 * areaM2, hausgeld.value * 0.35))
        : null,
    owner_cost_quote: fee?.quote ?? null,
    hausgeld_eur_month: hausgeld?.value ?? null,
    association_reserve_eur: pot?.value ?? null,
    broker_eur:
      provision?.value ??
      (percent && offer.price_eur ? round2((offer.price_eur * num(percent[1])) / 100) : 0),
    construction_year: year ? Number(year[1]) : null,
    issues,
    blockers,
  };
}

// The third number in an advert link is the portal's place id; it also works for rental searches.
// Radius searches are excluded by robots.txt, so only the place itself is read.
export function placeSearchURL(
  offerURL,
  { category = 'wohnung-mieten', code = 203, page = 1 } = {},
) {
  const m = /\/\d+-\d+-(\d+)(?:$|[?#])/.exec(offerURL || '');
  return m
    ? `https://www.kleinanzeigen.de/s-${category}/${page > 1 ? `seite:${page}/` : ''}c${code}l${m[1]}`
    : null;
}

// Asking prices for flats nearby. The place search mixes in neighbouring towns, so the
// offer's own postcode decides; other places only count when it has too few offers, and
// then never above what the own postcode shows.
export function saleLevel(cards, areaM2, { exclude, postcode } = {}) {
  const usable = [...new Map(cards.map((c) => [c.id ?? c.url, c])).values()].filter(
    (c) =>
      c.url !== exclude &&
      c.price_eur >= 8000 &&
      c.area_m2 >= 25 &&
      c.area_m2 <= 160 &&
      (!areaM2 || (c.area_m2 >= areaM2 * 0.45 && c.area_m2 <= areaM2 * 1.8)) &&
      !/gesuch|\bsuche\b|pflege|neubau|erstbezug|haus zum kauf|gewerbe|büro|laden|mobilheim|sanierungsbedürftig|ausbau/i.test(
        c.text,
      ),
  );
  const rates = (list) =>
    list.map((c) => round2(c.price_eur / c.area_m2)).filter((x) => x >= 250 && x <= 6000);
  const own = rates(usable.filter((c) => postcode && c.location?.startsWith(postcode)));
  const all = own.length >= 4 ? own : rates(usable);
  const cap = own.length && own.length < 4 ? quantile(own, 0.5) : Infinity;
  const q = (p) => (all.length ? round2(Math.min(quantile(all, p), cap)) : null);
  return {
    offers: all.length,
    local: own.length,
    q25: q(0.25),
    median: q(0.5),
    reliable: own.length >= 2 && all.length >= 4,
  };
}

export function rentLevel(cards, areaM2) {
  const rates = [...new Map(cards.map((c) => [c.id ?? c.url, c])).values()]
    .filter((c) => c.price_eur && c.area_m2 >= 25 && c.area_m2 <= 110)
    .filter((c) => !/gesuch|\bsuche\b|möbliert|monteur|wg-zimmer|ferien|tausch/i.test(c.text))
    .filter((c) => !areaM2 || (c.area_m2 >= areaM2 * 0.6 && c.area_m2 <= areaM2 * 1.7))
    .map((c) => round2(c.price_eur / c.area_m2))
    .filter((r) => r >= 2.5 && r <= 25);
  const q = (p) => (rates.length ? round2(quantile(rates, p)) : null);
  return {
    offers: rates.length,
    q25: q(0.25),
    median: q(0.5),
    q75: q(0.75),
    reliable: rates.length >= 6,
  };
}

const n = (minimum, maximum, value, description) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value == null ? {} : { default: value }),
  ...(description ? { description } : {}),
});
export const FLAT_MODEL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['price_eur', 'area_m2', 'market_rent_eur_m2'],
  properties: {
    price_eur: n(1000, 500000),
    area_m2: n(10, 300),
    state: { type: 'string', default: 'unknown' },
    market_rent_eur_m2: n(1, 40, null, 'Vorsichtige ortsübliche Kaltmiete.'),
    current_rent_eur_month: n(0, 5000, 0, '0 = leer; dann Renovierung in Eigenarbeit.'),
    broker_eur: n(0, 50000, 0),
    owner_cost_eur_month: n(
      0,
      2000,
      0,
      'Nicht umlagefähig inklusive Rücklage; 0 = 1,45 €/m² ansetzen.',
    ),
    sale_comp_eur_m2: n(
      0,
      10000,
      0,
      'Unteres Viertel der Angebotspreise am Ort; 0 = nur Mietfaktor.',
    ),
    renovation_eur_m2: n(
      0,
      2000,
      130,
      'Material, Fachbetriebe für Strom und Wasser, Leihgeräte. Leicht 130, Ausbau 250.',
    ),
    renovation_months: n(0, 24, 4),
    letting_months: n(0, 24, 3),
    diy_hours_m2: n(0, 20, 2.5, 'Leicht 2,5, Ausbau 6.'),
    unit_repairs_eur_m2_year: n(0, 50, 4),
    vacancy_pct: n(0, 100, 7),
    rent_step_pct: n(0, 20, 20, 'Kappungsgrenze § 558 BGB je drei Jahre.'),
    market_rent_growth_pct: n(-5, 10, 1),
    exit_rent_multiple: n(
      1,
      40,
      8.5,
      'Wird auf den Kauffaktor begrenzt: kein eingerechneter Wertsprung.',
    ),
    exit_cost_pct: n(0, 20, 4),
    building_share_pct: n(0, 100, 85),
    depreciation_pct: n(0, 10, 2),
    income_tax_percent: n(0, 60, 30),
    loan_pct: n(
      0,
      80,
      0,
      'Bankdarlehen in Prozent des Kaufpreises; Nebenkosten zahlt das Eigenkapital.',
    ),
    interest_pct: n(0, 15, 4.8, 'Zehn Jahre fest, Kapitalanlage: Marktzins plus Aufschlag.'),
    repayment_pct: n(0, 10, 2, 'Anfängliche Tilgung.'),
    reserve_eur: n(0, 50000, 0, 'Barreserve, die nur auf das Budget angerechnet wird.'),
    holding_years: { type: 'integer', minimum: 3, maximum: 30, default: 11 },
    admin_hours_year: n(0, 200, 8),
    hourly_rate_eur: n(0, 500, 25),
    etf_benchmark_pct: n(0, 50, 7.5),
    budget_eur: n(1000, 1000000, 50000),
  },
};

function flatRun(o, s = {}) {
  const {
    rentMult = 1,
    steps = true,
    costMult = 1,
    renoMult = 1,
    extraVacancy = 0,
    levyEurM2 = 0,
    multiple = o.exit_rent_multiple,
    extraMonths = 0,
    compMult = 1,
    rateAdd = 0,
    refinanceAdd = 0,
  } = s;
  const vacant = !o.current_rent_eur_month;
  const market = o.market_rent_eur_m2 * o.area_m2 * rentMult;
  const acquisition =
    o.price_eur * (1 + (o.price_eur <= 2500 ? 0 : (TAX[o.state] ?? 0.065)) + 0.01) +
    900 +
    o.broker_eur;
  const renovation = vacant ? o.renovation_eur_m2 * o.area_m2 * renoMult : 0;
  const labour = vacant ? o.diy_hours_m2 * o.area_m2 * o.hourly_rate_eur : 0;
  const loan = (o.price_eur * o.loan_pct) / 100;
  // Land charge, bank valuation and handling.
  const loanCost = loan ? 400 + loan * 0.006 : 0;
  const annuity = (loan * (o.interest_pct + rateAdd + o.repayment_pct)) / 100;
  let debt = loan;
  const capex = acquisition + renovation - loan + loanCost;
  const ownerCost = o.owner_cost_eur_month || 1.45 * o.area_m2;
  // The administration part is deductible at once, the reserve only when spent.
  const deductible = Math.max(0.35 * ownerCost, 0);
  const depreciation =
    ((acquisition * o.building_share_pct) / 100 + renovation) * (o.depreciation_pct / 100);
  let rent = vacant ? market : o.current_rent_eur_month;
  const cash = [{ t: 0, amount: -round2(capex) }];
  const paid = [{ t: 0, amount: -round2(capex + labour) }];
  const years = [];
  // Asking prices are cut by 15 %; a sale never counts for more than 14 yearly rents.
  const resale = (monthly, y) =>
    vacant && o.sale_comp_eur_m2
      ? Math.min(o.sale_comp_eur_m2 * 0.85 * compMult * o.area_m2 * 1.005 ** y, monthly * 12 * 14)
      : monthly * 12 * multiple;
  for (let y = 1; y <= o.holding_years; y++) {
    const level = market * (1 + o.market_rent_growth_pct / 100) ** (y - 1);
    if (vacant) rent = y > 1 && (y - 1) % 3 === 0 ? Math.max(rent, steps ? level : rent) : rent;
    else if (steps && y >= 2 && (y - 2) % 3 === 0)
      rent = Math.max(rent, Math.min(level, rent * (1 + o.rent_step_pct / 100)));
    const empty =
      vacant && y === 1 ? Math.min(12, o.renovation_months + o.letting_months + extraMonths) : 0;
    const gross = rent * (12 - empty) * (1 - (o.vacancy_pct + extraVacancy) / 100);
    const running =
      (deductible * 12 + o.unit_repairs_eur_m2_year * o.area_m2) * costMult +
      // Service charges the owner carries while the flat is empty.
      empty * 2.6 * o.area_m2;
    const reserveYear = (ownerCost - deductible) * 12 * costMult;
    const levy = y === 3 ? levyEurM2 * o.area_m2 : 0;
    const rate = o.interest_pct + rateAdd + (y > 10 ? refinanceAdd : 0);
    const interest = (debt * rate) / 100;
    const repaid = Math.min(debt, Math.max(0, annuity - interest));
    debt -= repaid;
    const taxable = gross - running - depreciation - levy - interest - (y === 1 ? loanCost : 0);
    const tax = (taxable * o.income_tax_percent) / 100;
    const net = gross - running - reserveYear - levy - tax - interest - repaid;
    const exit = y === o.holding_years ? resale(rent, y) * (1 - o.exit_cost_pct / 100) - debt : 0;
    cash.push({ t: y, amount: round2(net + exit) });
    paid.push({ t: y, amount: round2(net + exit - o.admin_hours_year * o.hourly_rate_eur) });
    years.push({ year: y, rent_eur_month: round2(rent), net_eur: round2(net) });
  }
  return {
    capital_eur: round2(capex),
    acquisition_eur: round2(acquisition),
    renovation_eur: round2(renovation),
    own_labour_eur: round2(labour),
    exit_value_eur: round2(resale(rent, o.holding_years)),
    loan_eur: round2(loan),
    debt_at_exit_eur: round2(debt),
    // Money that has to be added in bad years, on top of the capital at the start.
    top_up_eur: round2(years.reduce((a, x) => a + Math.max(0, -x.net_eur), 0)),
    irr_pct: calculateIRR(cash),
    irr_after_labour_pct: calculateIRR(paid),
    excess_vs_etf_after_labour_eur: presentValue(paid, o.etf_benchmark_pct),
    profit_eur: round2(cash.reduce((a, c) => a + c.amount, 0)),
    years,
  };
}

const yearlyRent = (o) => 12 * (o.current_rent_eur_month || o.market_rent_eur_m2 * o.area_m2);
// Base: sold at the multiple paid. A vacant flat was bought for its condition, so it uses the cap.
const baseFor = (o) => ({
  multiple: o.current_rent_eur_month
    ? Math.min(o.exit_rent_multiple, o.price_eur / yearlyRent(o))
    : o.exit_rent_multiple * 0.9,
});
const stressFor = (o) => {
  const multiple = baseFor(o).multiple * 0.8;
  const common = {
    steps: false,
    costMult: 1.25,
    extraVacancy: 6,
    levyEurM2: 50,
    multiple,
    rateAdd: 0.4,
    refinanceAdd: 2,
  };
  return o.current_rent_eur_month
    ? common
    : { ...common, rentMult: 0.92, renoMult: 1.35, extraMonths: 3, compMult: 0.8 };
};

// Sale right after the work, taxed as a private sale within ten years (§ 23 EStG).
function flipRun(o, { compMult = 1, renoMult = 1, months = 14 } = {}) {
  if (o.current_rent_eur_month || !o.sale_comp_eur_m2) return null;
  const run = flatRun(o, { renoMult });
  const carrying = months * (2.6 * o.area_m2 + (o.owner_cost_eur_month || 1.45 * o.area_m2));
  const proceeds = o.sale_comp_eur_m2 * 0.85 * compMult * o.area_m2 * (1 - o.exit_cost_pct / 100);
  const gain = proceeds - run.capital_eur - carrying;
  const net = gain > 0 ? gain * (1 - o.income_tax_percent / 100) : gain;
  return {
    months,
    proceeds_eur: round2(proceeds),
    profit_after_tax_eur: round2(net),
    eur_per_own_hour: round2(net / (o.diy_hours_m2 * o.area_m2 + 40)),
  };
}

export function evaluateFlat(input) {
  const o = validate(FLAT_MODEL_SCHEMA, input);
  const base = flatRun(o, baseFor(o));
  const stress = flatRun(o, stressFor(o));
  const reasons = [];
  const need = round2(stress.capital_eur + o.reserve_eur);
  if (need > o.budget_eur) reasons.push(`Kapitalbedarf ${need} € über Budget.`);
  if (!(base.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct))
    reasons.push(
      `Basis-IRR ${base.irr_after_labour_pct ?? 'n/a'} % unter ${DECISION_RULE.base_irr_min_pct} %.`,
    );
  if (!(stress.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct))
    reasons.push(
      `Stress-IRR ${stress.irr_after_labour_pct ?? 'n/a'} % unter ${DECISION_RULE.stress_irr_min_pct} %.`,
    );
  let lo = 1000;
  let hi = o.budget_eur / (1 - o.loan_pct / 100);
  const good = (price) => {
    const p = { ...o, price_eur: price };
    const b = flatRun(p, baseFor(p));
    const s = flatRun(p, stressFor(p));
    return (
      b.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct &&
      s.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct &&
      s.capital_eur + o.reserve_eur <= o.budget_eur
    );
  };
  let maxPrice = null;
  if (good(lo)) {
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (good(mid)) lo = mid;
      else hi = mid;
    }
    maxPrice = Math.floor(lo / 100) * 100;
  }
  return {
    status: 'scenario_complete',
    model: 'flat_value_gap',
    scenario_only: true,
    inputs_verified: false,
    verdict: !reasons.length ? 'PASS' : base.irr_after_labour_pct >= 6 ? 'MARGINAL' : 'REJECT',
    reasons,
    decision_rule: DECISION_RULE.text,
    max_purchase_price_eur: maxPrice,
    diy_hours: Math.round(
      (o.current_rent_eur_month ? 0 : o.diy_hours_m2 * o.area_m2) +
        o.admin_hours_year * o.holding_years,
    ),
    base,
    stress,
    flip: flipRun(o),
    flip_stress: flipRun(o, { compMult: 0.8, renoMult: 1.35, months: 22 }),
    assumptions: o,
  };
}
