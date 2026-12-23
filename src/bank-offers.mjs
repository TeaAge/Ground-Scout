// Insured bank money: new-customer interest and account bonuses, planned for twelve months.
// Only offers that two independent public comparison pages name alike are used.
import { parseHTML } from 'linkedom';
import { clean } from './core.mjs';

export const BANK_SOURCES = {
  savings: 'https://www.kritische-anleger.de/tagesgeld/vergleich/',
  savings_check: 'https://www.saifin.de/tagesgeld-zinsen-aktuell',
  fixed: 'https://www.modern-banking.de/vergleich-festgeld-12-monate.php',
  bonuses: 'https://kosten.org/deals',
  bonuses_check: 'https://www.finanzfluss.de/vergleich/girokonto/praemien/',
};
export const INSURED_RULE = {
  lead_min_pp: 1.5,
  text: 'Gesicherte Anlage: nach Steuern und bezahlter Arbeit mindestens 1,5 Prozentpunkte über dem besten Dauerzins ohne Aufwand, auch bei Ausfall der größeren Hälfte der Prämien nicht darunter, Kapital voll in der gesetzlichen Einlagensicherung.',
};
const INTEREST_TAX = 0.26375;
const HOUR_EUR = 25;
const DAYS_LOST_PER_SWITCH = 3;
const number = (s) => Number(String(s).replace(/\./g, '').replace(',', '.'));
const plain = (html) =>
  clean(parseHTML(`<p>${String(html || '')}</p>`).document.querySelector('p')?.textContent).replace(
    /\u00ad/g,
    '',
  );
const pageText = (html) =>
  plain(
    String(html || '')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  );
const key = (name) =>
  clean(name)
    .toLowerCase()
    .replace(/\b(bank|direktbank|direkt)\b/g, '')
    .replace(/[^a-z0-9äöüß]/g, '');

const monthsUntil = (date, now) => {
  const [d, m, y] = date.split('.').map(Number);
  return Math.max(0, Math.floor((Date.UTC(y, m - 1, d) - now) / (30.44 * 864e5)));
};

export function parseSavings(html, now = Date.now()) {
  return String(html || '')
    .split('class="tgv_list_product_name"')
    .slice(1)
    .flatMap((part) => {
      const name = /tgv_result_counter">[^<]*<\/span>([^<]+)</.exec(part);
      const rate = /tgv_list_zinssatz">(?:<span[^>]*>)?([\d,]+)%/.exec(part);
      // Offers behind the member area carry no name and stay out.
      if (!name || !rate) return [];
      const after = /tgv_list_zinssatz_secondary">[^<]*?(\d+,\d+)%/.exec(part);
      const product = /tgv_list_product_title"[^>]*>([^<]+)</.exec(part);
      const insured = /title="([^"]*gesetzliche[^"]*Einlagensicherung[^"]*)"/.exec(part);
      const months = /Zinsgarantie für (\d+) Monat/.exec(part);
      const until = /Zinsgarantie bis (\d{2}\.\d{2}\.\d{4})/.exec(part);
      return [
        {
          bank: plain(name[1]),
          product: product ? plain(product[1]) : '',
          rate_pct: number(rate[1]),
          after_pct: after ? number(after[1]) : null,
          months: months ? Number(months[1]) : until ? monthsUntil(until[1], now) : null,
          insurance: insured ? /gesetzliche (\S+)/.exec(plain(insured[1]))[1] : null,
        },
      ];
    });
}

// Second source: "3,95% p.a. für 6 Monate bis 250.000 €" after the name of the bank.
export function parseSavingsCheck(html) {
  const text = pageText(html);
  return [
    ...text.matchAll(
      /Konditionen bei (.{3,40}?) Tagesgeld.{0,60}?Aktionszins ([\d,]+) % Dauer (\d+) Mon/g,
    ),
  ].map((m) => {
    const before = text.slice(Math.max(0, m.index - 160), m.index);
    const cap = /bis ([\d.]+) €/.exec(before);
    return {
      bank: m[1],
      rate_pct: number(m[2]),
      months: Number(m[3]),
      cap_eur: cap ? number(cap[1]) : null,
    };
  });
}

// Twelve-month deposits opened directly with a bank in Germany and under German insurance:
// tax is withheld there, and the rate is fixed for the whole plan.
export function parseFixed(html) {
  return [
    ...pageText(html).matchAll(
      /(?:#\d+ )?🇩🇪 (?:#\d+ )?([^🇩]{3,70}?) ⓘ Inlandsanlage 🇩🇪 (\d,\d\d) % Direktanlage Deutschland Deutschland Entschädigungseinrichtung deutscher Banken GmbH.{0,140}?EUR ([\d.]+) EUR ([\d.]+)/gu,
    ),
  ]
    .map((m) => ({
      bank: clean(m[1]),
      rate_pct: number(m[2]),
      min_eur: number(m[3]),
      max_eur: number(m[4]),
      insurance: 'deutsche',
    }))
    .sort((a, b) => b.rate_pct - a.rate_pct);
}

export function parseBonuses(html) {
  const { document } = parseHTML(String(html || ''));
  return [...document.querySelectorAll('.deal-card')].flatMap((el) => {
    const kind = el.getAttribute('data-cat');
    const amount = /^([\d.]+)\s*€/.exec(clean(el.querySelector('.text-success')?.textContent));
    if (!['Girokonto', 'Depot'].includes(kind) || !amount) return [];
    const terms = plain(el.querySelector('p')?.textContent);
    const link = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href') || '');
    const deadline = /bis (\d{1,2}\.\d{1,2}\.\d{4})/.exec(
      clean(el.querySelector('.deal-countdown')?.parentElement?.textContent),
    );
    return [
      {
        bank: clean(el.querySelector('.font-black')?.textContent),
        kind,
        bonus_eur: number(amount[1]),
        terms,
        deadline: deadline?.[1] ?? null,
        source: new URL(link.find((x) => x.startsWith('/deals/')) || '/deals', BANK_SOURCES.bonuses)
          .href,
      },
    ];
  });
}

export function parseBonusCheck(html) {
  const text = pageText(html);
  return [
    ...text.matchAll(
      /\d+ ([^()]{3,60}?) (?:Sehr gut|Gut|Befriedigend|Ausreichend) \([\d,]+\) Startprämie (?:Bis (?:zu )?)?([\d.]+)€[^€]{0,20}Kontoführungsgebühr \(p\.M\.\) ([\d,]+)€/g,
    ),
  ].map((m) => ({ product: m[1], bonus_eur: number(m[2]), monthly_fee_eur: number(m[3]) }));
}

export function bonusEffort(offer) {
  const t = offer.terms;
  // A feed that only points to the terms hides them; plan for the usual demand, a salary.
  const vague = /Teilnahmebedingungen/.test(t) && !/Transaktion|Euro/.test(t.split('erhalten')[0]);
  const salary = vague || /Lohn|Gehalt|Rente|Besoldung|Geldeingang|Geldeingänge/.test(t);
  const closes = /Schließung des alten/.test(t);
  const regional = /Volksbank|Sparkasse|Raiffeisen/.test(offer.bank);
  const business = /Geschäftskonto/.test(t);
  return {
    needs_salary: salary,
    terms_incomplete: vague,
    // Opening with identification, meeting the terms, checking the payout, closing after a year.
    hours: 2 + (salary ? 1.5 : 0.5),
    usable: !closes && !regional && !business && offer.bonus_eur >= 50,
    reason: closes
      ? 'verlangt die Schließung des alten Kontos'
      : regional
        ? 'nur in der Region'
        : business
          ? 'Geschäftskonto'
          : null,
  };
}

export function confirmOffers({ savings, savingsCheck, bonuses, bonusCheck }) {
  const legs = savings.flatMap((s) => {
    const twin = savingsCheck.find((x) => key(x.bank) === key(s.bank));
    return s.after_pct != null &&
      s.months &&
      s.insurance &&
      twin &&
      Math.abs(twin.rate_pct - s.rate_pct) < 0.011 &&
      twin.months === s.months
      ? [{ ...s, cap_eur: twin.cap_eur }]
      : [];
  });
  const paid = bonuses.map((b) => {
    const twin = bonusCheck.find(
      (x) =>
        b.kind === 'Girokonto' && clean(x.product).toLowerCase().includes(b.bank.toLowerCase()),
    );
    return {
      ...b,
      ...bonusEffort(b),
      confirmed: Boolean(twin && twin.bonus_eur === b.bonus_eur),
      monthly_fee_eur: twin?.monthly_fee_eur ?? null,
    };
  });
  return { legs, bonuses: paid };
}

const interest = (capital, legs) =>
  legs.reduce(
    (sum, l, i) =>
      sum +
      ((capital * l.rate_pct) / 100) * (l.used_months / 12 - (i ? DAYS_LOST_PER_SWITCH / 365 : 0)),
    0,
  );

export function planBankYear({
  savings,
  fixed = [],
  legs,
  bonuses,
  budget_eur,
  tax_pct,
  allowance_eur,
}) {
  const insuredSavings = savings.filter((s) => s.insurance);
  // The best rate without a promotion, or the best rate any bank pays once its promotion ends.
  const lasting = insuredSavings
    .map((s) => ({ ...s, rate_pct: s.after_pct ?? s.rate_pct, after_pct: null, cap_eur: null }))
    .sort((a, b) => b.rate_pct - a.rate_pct)[0];
  const deposit = fixed.find(
    (f) =>
      f.rate_pct > (lasting?.rate_pct ?? 0) && f.min_eur <= budget_eur && f.max_eur >= budget_eur,
  );
  if (!lasting || (!legs.length && !deposit)) return null;
  const chosen = [];
  let left = 12;
  for (const leg of [...legs]
    .filter((l) => l.rate_pct > lasting.rate_pct && (l.cap_eur ?? budget_eur) >= budget_eur)
    .sort((a, b) => b.rate_pct - a.rate_pct || b.months - a.months)) {
    if (left <= 0) break;
    const used_months = Math.min(left, leg.months);
    chosen.push({ ...leg, used_months });
    left -= used_months;
  }
  if (!chosen.length && !deposit) return null;
  if (chosen.length && left > 0) chosen.push({ ...lasting, months: null, used_months: left });

  const afterTax = (income, bonus) => {
    const taxed = Math.max(0, income - allowance_eur) * INTEREST_TAX;
    // Other income below 256 euros a year stays free of tax (§ 22 no. 3 EStG); it is a cliff.
    return income - taxed + (bonus < 256 ? bonus : bonus * (1 - tax_pct / 100));
  };
  const result = (used, picked, paidBonuses) => {
    const income = interest(budget_eur, used);
    const bonus = paidBonuses.reduce((s, b) => s + b.bonus_eur, 0);
    const fees = picked.reduce((s, b) => s + (b.monthly_fee_eur || 0) * 12, 0);
    const hours = used.length + picked.reduce((s, b) => s + b.hours, 0);
    const beforeLabour = afterTax(income, bonus) - fees;
    const net = beforeLabour - hours * HOUR_EUR;
    return {
      capital_eur: budget_eur,
      interest_eur: Math.round(income),
      bonus_eur: bonus,
      hours,
      net_before_labour_eur: Math.round(beforeLabour),
      net_after_labour_eur: Math.round(net),
      irr_after_labour_pct: Math.round((net / budget_eur) * 10000) / 100,
    };
  };
  const pool = bonuses.filter((b) => b.usable && b.confirmed).slice(0, 8);
  const variant = (type, used, weak) => {
    let best = null;
    for (let mask = 0; mask < 1 << pool.length; mask++) {
      const picked = pool.filter((_, i) => mask & (1 << i));
      if (picked.length > 3) continue;
      const r = result(used, picked, picked);
      if (!best || r.net_after_labour_eur > best.base.net_after_labour_eur)
        best = { bonuses: picked, base: r };
    }
    const refused = Math.ceil(best.bonuses.length / 2);
    const stillPaid = [...best.bonuses].sort((x, y) => y.bonus_eur - x.bonus_eur).slice(refused);
    return { type, legs: used, ...best, stress: result(weak, best.bonuses, stillPaid) };
  };
  // Only the first promotion is fixed today; later ones may be gone. A deposit is fixed throughout.
  const variants = [];
  if (chosen.length)
    variants.push(
      variant(
        'switching',
        chosen,
        chosen.map((l, i) =>
          i ? { ...l, rate_pct: Math.min(l.rate_pct, lasting.rate_pct - 0.25) } : l,
        ),
      ),
    );
  if (deposit) {
    const leg = [{ ...deposit, months: 12, used_months: 12, fixed: true }];
    variants.push(variant('fixed_deposit', leg, leg));
  }
  variants.sort((x, y) => y.base.net_after_labour_eur - x.base.net_after_labour_eur);
  const [best, other] = variants;
  const baselineNet =
    afterTax((budget_eur * lasting.rate_pct) / 100, 0) / budget_eur; /* one existing account */
  const baseline_pct = Math.round(baselineNet * 10000) / 100;
  const lead = Math.round((best.base.irr_after_labour_pct - baseline_pct) * 100) / 100;
  const insured = budget_eur <= 100000;
  const pass =
    insured && lead >= INSURED_RULE.lead_min_pp && best.stress.irr_after_labour_pct >= baseline_pct;
  return {
    verdict: pass ? 'PASS' : lead > 0 ? 'MARGINAL' : 'REJECT',
    rule: INSURED_RULE.text,
    ...best,
    alternative: other ?? null,
    baseline: { bank: lasting.bank, rate_pct: lasting.rate_pct, after_tax_pct: baseline_pct },
    lead_over_baseline_pp: lead,
  };
}
