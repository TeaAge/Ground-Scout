// Self-built photo booths that stand for months in bars, cinemas and bowling alleys. Guests pay by
// card for a printed strip and the venue gets a part. The booth stays the owner's and can move.
import { calculateIRR } from './investment-models.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

// What others report, for comparison only:
// - ME Group, 30,520 booths worldwide, mostly passport photos: 5,437 £ a year each without VAT
//   (audited annual results 2025), about 520 € a month.
// - A German operator in clubs since 2018: 160 to 400 strips a month and booth, 200 to 500 € of it
//   for the venue (own statement, club-machine.com, December 2026).
// The plan stays below both because a newcomer gets the weaker venues.
// Fixed before the first result was known.
export const BOOTHS = {
  months: 60,
  most: 6,
  // Less than this a month after its own costs ends the test: about 110 sales at 4 €. It was 60 €
  // at first; the reviewer showed that the plan then went on buying booths that never paid the work.
  worth_eur: 215,
  vat_limit_eur: 25000,
  vat_pct: 19,
  base: {
    sales: 120,
    price: 4,
    venue_share: 0.25,
    booth: 2600,
    resale: 0.4,
    start: 500,
    fixed: 30,
    running: 75,
    venue_every: 3,
    stay: 24,
    move: 100,
    build_hours: 60,
    next_build_hours: 30,
    sale_hours: 12,
  },
  stress: {
    sales: 50,
    price: 4,
    venue_share: 0.35,
    booth: 3600,
    resale: 0.2,
    start: 900,
    fixed: 45,
    running: 100,
    venue_every: 6,
    stay: 12,
    move: 200,
    build_hours: 90,
    next_build_hours: 45,
    sale_hours: 24,
  },
  // Second plan, added after the first result: buy a used event booth with a printer (58 offers in
  // December 2026: 1,200 / 2,250 / 2,799 € for the quarters), build only the cabin around it, count
  // for six months and stay below the VAT limit with four booths. Machine price and building hours
  // differ from the first plan. The resale share must not: a higher one had no source, and a
  // reviewer showed that the verdict hung on it alone.
  used: {
    most: 4,
    test_months: 6,
    base: { booth: 2900, build_hours: 40 },
    stress: { booth: 3400, build_hours: 60 },
  },
  // Before anything is bought: count on five weekends at the wanted venue with a rented event booth
  // (120 to 250 € a day are asked). Advice of the reviewer; it does not change the verdict, because
  // sales can still fall once the novelty is gone.
  weekends: {
    count: 5,
    share_of_month: 0.6,
    // Above the 110 sales the plan needs: the owner stands beside it and it is new.
    go_on_sales: 140,
    base: { rent: 200, travel: 30, start: 300 },
    stress: { rent: 300, travel: 60, start: 500 },
    hours: { search: 25, weekend: 12 },
  },
  // Paper for two strips from a box of 1,400 prints for about 160 €; card fee of a small terminal.
  paper: 0.12,
  card_fee: 0.22,
  hours: { booth_month: 3, month: 1.5, move: 8 },
};

/** What one booth leaves in a month before tax and own pay. */
export function boothMonth(s, vat = false) {
  const net = vat ? s.price / (1 + BOOTHS.vat_pct / 100) : s.price;
  return s.sales * (net * (1 - s.venue_share) - BOOTHS.paper - BOOTHS.card_fee) - s.running;
}

/** Month by month. Every booth is built only once its venue has agreed in writing. */
export function boothCase(
  scene,
  { used = false, most = used ? BOOTHS.used.most : BOOTHS.most, change = {} } = {},
  rule = BUSINESS_RULE,
) {
  const s = { ...BOOTHS[scene], ...(used ? BOOTHS.used[scene] : {}), ...change };
  const test_months = used ? BOOTHS.used.test_months : 12;
  const rate = rule.hourly_rate_eur;
  let cash = -s.start;
  let lowest = cash;
  let booths = 0;
  let bought = 0;
  let hours = 0;
  let surplus = 0;
  let h = 0;
  let year_sales = 0;
  let vat = false;
  let next = s.venue_every;
  const flows = [{ t: 0, amount: cash }];
  for (let m = 1; m <= BOOTHS.months; m++) {
    let paid = 0;
    h = BOOTHS.hours.month + booths * BOOTHS.hours.booth_month;
    const each = boothMonth(s, vat);
    // The first booth is the test; more only while they are worth it and pay back in time.
    // Judged without VAT: the tax arrives later and must not end a booth that passed its test.
    const passes = boothMonth(s) >= BOOTHS.worth_eur;
    const go_on = booths === 0 || passes;
    if (booths < most && go_on && m <= BOOTHS.months - 24) {
      h += s.sale_hours / s.venue_every;
      if (m >= next) {
        paid += s.booth;
        h += bought ? s.next_build_hours : s.build_hours;
        booths++;
        bought++;
        next = m + s.venue_every;
      }
    }
    // Venues close or change hands; the booth moves on.
    paid += (booths / s.stay) * s.move;
    h += (booths / s.stay) * (BOOTHS.hours.move + s.sale_hours);
    surplus = booths * each - s.fixed;
    year_sales += booths * s.sales * s.price;
    if (m % 12 === 0) {
      vat ||= year_sales > BOOTHS.vat_limit_eur;
      year_sales = 0;
    }
    const wear = (booths * s.booth * (1 - s.resale)) / BOOTHS.months;
    const tax = Math.max(0, surplus - wear - h * rate) * (rule.tax_pct / 100);
    cash += surplus - paid;
    lowest = Math.min(lowest, cash);
    hours += h;
    flows.push({ t: m / 12, amount: surplus - paid - tax - h * rate });
    // A test that does not pay is ended and the booth is sold.
    if (booths && !passes && m >= s.venue_every + test_months) break;
  }
  const back = booths * s.booth * s.resale;
  cash += back;
  flows.at(-1).amount += back;
  const left = flows.reduce((sum, f) => sum + f.amount, 0);
  const irr = calculateIRR(flows);
  return {
    months: flows.length - 1,
    booths,
    vat,
    settled_eur_month: Math.round(surplus),
    hours_month: Math.round(h * 10) / 10,
    hours: Math.round(hours),
    profit_before_tax_eur: Math.round(cash),
    earned_per_hour_eur: Math.round((cash / hours) * 10) / 10,
    capital_eur: Math.round(-lowest),
    surplus_after_own_pay_eur: Math.round(left),
    irr_after_own_pay_pct: irr == null || left < 0 ? null : Math.round(irr * 10) / 10,
  };
}

/** Money and hours that the weekend count costs before the first booth is bought. */
export function weekendTest(scene) {
  const w = BOOTHS.weekends;
  const s = { ...BOOTHS[scene], ...w[scene] };
  const sales = ((s.sales * w.share_of_month) / 4.3) * w.count;
  const left = sales * (s.price * (1 - s.venue_share) - BOOTHS.paper - BOOTHS.card_fee);
  return {
    sales: Math.round(sales),
    profit_before_tax_eur: Math.round(left - s.start - w.count * (s.rent + s.travel)),
    hours: w.hours.search + w.count * w.hours.weekend,
  };
}

export function judgeBooths(options = {}, rule = BUSINESS_RULE) {
  const budget = options.budget_eur ?? 20000;
  const base = boothCase('base', options, rule);
  const stress = boothCase('stress', options, rule);
  const ok =
    base.surplus_after_own_pay_eur > 0 &&
    (base.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct &&
    Math.max(base.capital_eur, stress.capital_eur) <= budget &&
    -stress.profit_before_tax_eur <= (budget * rule.max_loss_share_of_budget_pct) / 100;
  const safe = stress.profit_before_tax_eur >= rule.stress_profit_min_eur;
  return { verdict: !ok ? 'REJECT' : safe ? 'PASS' : 'MARGINAL', base, stress };
}

/** Sales a month and booth from which the plan still meets the rule. */
export function salesNeeded(options = {}, rule = BUSINESS_RULE) {
  for (let sales = 20; sales <= 400; sales += 5) {
    const r = boothCase('base', { ...options, change: { ...options.change, sales } }, rule);
    if ((r.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct) return sales;
  }
  return null;
}

const LABEL = { PASS: 'besteht', MARGINAL: 'knapp', REJECT: 'abgelehnt' };
const eur = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;
const de = (n) => (n == null ? 'unter 0' : String(n).replace('.', ','));

export function boothMarkdown({ budget_eur = 20000 } = {}) {
  const { base, stress } = BOOTHS;
  const ways = [
    ['Neu bauen, bis sechs Boxen, nach einem Jahr entscheiden', {}],
    ['Gebraucht kaufen, bis vier Boxen, nach sechs Monaten entscheiden', { used: true }],
    ['Gebraucht kaufen, nur eine Box', { used: true, most: 1 }],
  ];
  return [
    '## Fotoautomaten in Bars, Kinos und Bowlingbahnen',
    '',
    `Der Ort stellt Platz und Strom und bekommt einen Anteil. Jede Box wird erst gekauft, wenn ein Ort schriftlich zugesagt hat. Plan: ${base.sales} Verkäufe im Monat zu ${eur(base.price)}, ${base.venue_share * 100} % für den Ort. Schlechter Fall: ${stress.sales} Verkäufe, ${stress.venue_share * 100} % für den Ort, danach Verkauf der Technik für ${stress.resale * 100} % des Kaufpreises.`,
    '',
    '| Weg | Urteil | Überschuss im Monat (Plan, vor Steuern) | Stunden im Monat | Geldeinsatz | Plan nach fünf Jahren vor Steuern | Rendite nach Eigenlohn und Steuern | Schlechter Fall |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...ways.map(([name, options]) => {
      const r = judgeBooths({ ...options, budget_eur });
      return `| ${name} | ${LABEL[r.verdict]} | ${eur(r.base.settled_eur_month)} | ${de(r.base.hours_month)} | ${eur(r.base.capital_eur)} | ${eur(r.base.profit_before_tax_eur)} | ${de(r.base.irr_after_own_pay_pct)} % | ${eur(r.stress.profit_before_tax_eur)} |`;
    }),
    '',
    `Vorher zählen: Fünf Wochenenden am Wunschort mit einer gemieteten Box kosten im Plan ${eur(-weekendTest('base').profit_before_tax_eur)}, im schlechten Fall ${eur(-weekendTest('stress').profit_before_tax_eur)}, und ${weekendTest('base').hours} Stunden. Gekauft wird nur, wenn das hochgerechnet mindestens ${BOOTHS.weekends.go_on_sales} Verkäufe im Monat ergibt. Besteht der Test zu Unrecht, gehen zusammen ${eur(-weekendTest('stress').profit_before_tax_eur - boothCase('stress', { used: true }).profit_before_tax_eur)} verloren.`,
    '',
    `Nötig sind mit gebrauchten Boxen mindestens ${salesNeeded({ used: true })} Verkäufe im Monat und Box, bei 5 € Preis ${salesNeeded({ used: true, change: { price: 5 } })}. Zum Vergleich: Ein deutscher Betreiber nennt 160 bis 400 Streifen in Clubs (eigene Angabe), der Weltmarktführer nimmt im Schnitt 5.437 £ im Jahr je Automat ein (Geschäftsbericht 2025, vor allem Passbilder). Was ein gewöhnlicher Ort bringt, ist unbelegt: deshalb zuerst eine Box und sechs Monate zählen.`,
  ].join('\n');
}
