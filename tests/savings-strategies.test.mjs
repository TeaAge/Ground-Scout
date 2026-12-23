import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bonusEffort,
  confirmOffers,
  parseBonusCheck,
  parseBonuses,
  parseFixed,
  parseSavings,
  parseSavingsCheck,
  planBankYear,
} from '../src/bank-offers.mjs';
import { huntInvestments, huntMarkdown } from '../src/investment-hunt.mjs';
import {
  evaluatePension,
  pensionProviders,
  pensionSubsidy,
  pensionTaxRefund,
} from '../src/pension-depot.mjs';

const row = (name, rate, after, guarantee, insured = 'deutsche') =>
  `<div class="tgv_list_product_name"><a><span class="tgv_result_counter">1.</span> ${name} <span class="tgv_list_product_title" style="x">Tagesgeld</span></a></div>
  <img title="Ihr Guthaben ist über die gesetzliche ${insured} Einlagensicherung bis 100.000 EUR abgesichert."><img title="${guarantee}">
  <div class="tgv_list_zinssatz">${after ? `<span style="color:#a90047;">${rate}%</span><span class="tgv_list_zinssatz_secondary"> &#8674; ${after}%</span>` : `${rate}%`}</div>`;
const locked =
  '<div class="tgv_list_product_name"><span class="highlight">Jetzt Angebot freischalten</span></div><div class="tgv_list_zinssatz"><span>6,00%</span></div>';
const SAVINGS =
  locked +
  row('Alpha Bank', '4,00', '2,00', 'Zinsgarantie für 6 Monate') +
  row('Beta Bank', '3,90', '1,00', 'Zinsgarantie bis 30.06.2027', 'spanische') +
  row('Gamma Bank', '4,50', '1,00', 'Zinsgarantie für 4 Monate') +
  row('Dauer Bank', '2,50', null, 'Variabler Zinssatz (keine Zinsgarantie)');
const check = (bank, rate, months) =>
  `<p>${rate}% p.a. für ${months} Monate bis 100.000 € (Neukunden)</p><p>Konditionen bei ${bank} Tagesgeld · geprüft am 3. Dezember 2026 Aktionszins ${rate} % Dauer ${months} Mon.</p>`;
const CHECK = check('Alpha Bank', '4,00', 6) + check('Beta Bank', '3,90', 6);
const deal = (bank, kind, amount, terms, until = 'bis auf Weiteres') =>
  `<div class="deal-card" data-cat="${kind}"><div class="font-black">${bank}</div><span class="text-success">${amount}</span><p>${terms}</p><div><span class="deal-countdown">${until}</span></div><a href="/deals/x-${bank}">Infos</a></div>`;
const DEALS =
  deal('Delta', 'Girokonto', '250€', 'Fünf Trans&shy;aktionen über 25 Euro.') +
  deal('Epsilon', 'Girokonto', '200€', 'Zwei Gehaltseingänge über 700 Euro.') +
  deal('Zeta', 'Girokonto', '75€', 'Automatisierte Schließung des alten Kontos.') +
  deal('Eta', 'Shopping', '50 % Rabatt', 'Gutschein');
const DEAL_CHECK =
  '<p>1 Delta Girokonto Gut (3,7) Startprämie 250€ Kontoführungsgebühr (p.M.) 0€</p><p>2 Epsilon Konto Gut (3,6) Startprämie Bis 200€ Bonus Kontoführungsgebühr (p.M.) 2,00€</p>';
const FIXED =
  '<p>#1 🇩🇪 #1 Fest AG Festgeld ⓘ Inlandsanlage 🇩🇪 3,80 % Direktanlage Deutschland Deutschland Entschädigungs&shy;einrichtung deutscher Banken GmbH (gesetzliche Einlagen&shy;sicherung) EUR 2.500 EUR 250.000 zum Laufzeitende</p><p>#2 🇩🇪 #2 Portal SE Festgeld via Raisin ⓘ Inlandsanlage 🇩🇪 3,90 % Raisin Deutschland Deutschland Entschädigungseinrichtung deutscher Banken GmbH EUR 1.000 EUR 100.000</p>';
const NOW = Date.UTC(2026, 11, 23);
const offers = () =>
  confirmOffers({
    savings: parseSavings(SAVINGS, NOW),
    savingsCheck: parseSavingsCheck(CHECK),
    bonuses: parseBonuses(DEALS),
    bonusCheck: parseBonusCheck(DEAL_CHECK),
  });
const plan = (x = {}) =>
  planBankYear({
    savings: parseSavings(SAVINGS, NOW),
    ...offers(),
    budget_eur: 10000,
    tax_pct: 35,
    allowance_eur: 1000,
    ...x,
  });

test('savings offers are read with guarantee, later rate and insurance; hidden ones stay out', () => {
  const s = parseSavings(SAVINGS, NOW);
  assert.deepEqual(
    s.map((x) => [x.bank, x.rate_pct, x.after_pct, x.months, x.insurance]),
    [
      ['Alpha Bank', 4, 2, 6, 'deutsche'],
      ['Beta Bank', 3.9, 1, 6, 'spanische'],
      ['Gamma Bank', 4.5, 1, 4, 'deutsche'],
      ['Dauer Bank', 2.5, null, null, 'deutsche'],
    ],
  );
});

test('only offers named alike by two sources are planned', () => {
  const o = offers();
  assert.deepEqual(
    o.legs.map((l) => l.bank),
    ['Alpha Bank', 'Beta Bank'],
  );
  assert.deepEqual(
    o.bonuses.map((b) => [b.bank, b.confirmed, b.usable, b.monthly_fee_eur]),
    [
      ['Delta', true, true, 0],
      ['Epsilon', true, true, 2],
      ['Zeta', false, false, null],
    ],
  );
  assert.equal(o.bonuses[0].terms, 'Fünf Transaktionen über 25 Euro.');
});

test('the bank year keeps bonuses below the tax cliff and counts paid labour', () => {
  const p = plan();
  assert.deepEqual(
    p.bonuses.map((b) => b.bank),
    ['Delta'],
  );
  assert.equal(p.baseline.rate_pct, 2.5);
  // 200 and 195 euros a full year each, half a year each, three days lost on the switch.
  assert.equal(p.base.interest_eur, 392);
  assert.equal(p.base.hours, 4.5);
  assert.equal(p.base.net_after_labour_eur, 529);
  assert.equal(p.verdict, 'MARGINAL');
  assert.ok(p.stress.net_after_labour_eur > 0);
  assert.ok(p.stress.irr_after_labour_pct < p.baseline.after_tax_pct);
});

test('a fixed deposit replaces switching when it leaves more after paid labour', () => {
  const fixed = parseFixed(FIXED);
  assert.deepEqual(fixed, [
    {
      bank: 'Fest AG Festgeld',
      rate_pct: 3.8,
      min_eur: 2500,
      max_eur: 250000,
      insurance: 'deutsche',
    },
  ]);
  const p = plan({ fixed });
  assert.equal(p.type, 'fixed_deposit');
  assert.equal(p.base.interest_eur, 380);
  assert.equal(p.base.net_after_labour_eur, 543);
  assert.equal(p.alternative.type, 'switching');
  assert.equal(p.stress.interest_eur, 380);
  assert.equal(p.verdict, 'PASS');
  assert.equal(plan({ fixed, budget_eur: 2000 }).type, 'switching');
  assert.equal(plan({ fixed, legs: [] }).type, 'fixed_deposit');
});

test('terms that are only hinted at count as a salary demand', () => {
  const effort = bonusEffort({
    bank: 'Theta',
    bonus_eur: 100,
    terms: 'Sofern Sie die Teilnahmebedingungen erfüllen, erhalten Sie 100 Euro.',
  });
  assert.equal(effort.needs_salary, true);
  assert.equal(effort.terms_incomplete, true);
  assert.equal(bonusEffort({ bank: 'I', bonus_eur: 90, terms: '5 Transaktionen' }).hours, 2.5);
});

test('a bank year without a confirmed offer gives no plan', () => {
  assert.equal(plan({ legs: [] }), null);
});

test('pension subsidy and tax refund follow the law from 2027', () => {
  assert.equal(pensionSubsidy(119, 2), 0);
  assert.equal(pensionSubsidy(360), 180);
  assert.equal(pensionSubsidy(1800), 540);
  assert.equal(pensionSubsidy(6840), 540);
  assert.equal(pensionSubsidy(200, 1), 300);
  assert.equal(pensionSubsidy(1800, 2), 1140);
  assert.equal(Math.round(pensionTaxRefund(1800, 540, 35)), 279);
  assert.equal(pensionTaxRefund(360, 480, 35), 0);
});

test('the pension depot passes with a child and a small contribution, not without a child', () => {
  const parent = evaluatePension({ age: 45, children: 1, contribution_eur: 360 });
  const single = evaluatePension({ age: 45, contribution_eur: 360 });
  assert.equal(parent.verdict, 'PASS');
  assert.equal(single.verdict, 'MARGINAL');
  assert.ok(parent.lead_over_plain_pp > single.lead_over_plain_pp);
  assert.ok(parent.crash_at_retirement.depot_eur < parent.base.depot_eur);
  assert.equal(parent.base.paid_years, 20);
  const highTax = evaluatePension({ age: 55, tax_now_pct: 42, tax_later_pct: 42 });
  assert.equal(highTax.verdict, 'REJECT');
});

test('pension providers are read with cost and certification', () => {
  const html =
    '<p>1. Eins Depot 0 € Kosten pro Jahr 0,00 % Zertifizierung angekündigt</p><p> 2. Zwei Depot 1.536 € Kosten pro Jahr 0,07 % Zertifizierung zertifiziert</p>';
  assert.deepEqual(pensionProviders(html), [
    { name: 'Eins Depot', cost_pct: 0, certified: false },
    { name: 'Zwei Depot', cost_pct: 0.07, certified: true },
  ]);
});

test('the hunt reports the bank plan and the pension depot with their own rules', async () => {
  const fetcher = async (url) => ({
    text: /kritische-anleger.*tagesgeld/.test(url)
      ? SAVINGS
      : /saifin/.test(url)
        ? CHECK
        : /kosten\.org/.test(url)
          ? DEALS
          : /finanzfluss/.test(url)
            ? DEAL_CHECK
            : '',
  });
  const r = await huntInvestments(
    {
      strategies: ['bank_offers', 'pension_depot'],
      budget_eur: 10000,
      pension_age: 45,
      pension_children: 1,
    },
    { fetcher, now: NOW },
  );
  assert.deepEqual(r.errors, []);
  assert.equal(r.candidates.filter((c) => c.strategy === 'bank_offers').length, 1);
  assert.match(r.own_rules.bank_offers, /Einlagensicherung/);
  const short = await huntInvestments(
    { strategies: ['bank_offers', 'pension_depot'], budget_eur: 10000, limit: 1 },
    { fetcher, now: NOW },
  );
  assert.deepEqual(short.candidates.map((c) => c.strategy).sort(), [
    'bank_offers',
    'pension_depot',
  ]);
  const text = huntMarkdown(r);
  assert.match(text, /Zins 1: Alpha Bank 4 % für 6 Monate/);
  assert.match(text, /Prämie: Delta Girokonto 250 €/);
  assert.match(text, /Der Staat legt im ersten Jahr 480 € auf 360 €/);
});
