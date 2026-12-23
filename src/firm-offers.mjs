// Small firms for sale on nexxt-change, the public succession exchange. The website reads its
// offers from the same open address; its robots.txt allows every path.
import { fetchPublic } from './network.mjs';
import { calculateIRR } from './investment-models.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

const API = 'https://api.nexxt-change.org';
export const offerURL = (id) => `https://www.nexxt-change.org/suche/verkaufsangebote/${id}`;

// Words of sellers who have recurring customers or state a profit.
export const FIRM_TERMS = ['Gewinn', 'Kundenstamm', 'Bestandskunden', 'Verwalterverträge'];

// Trades that need a master craftsman or a comparable licence of the buyer.
const LICENSED =
  /^(Friseur|Elektroinst|Sanitär|Augenoptik|Kfz-Werk|Fahrschule|Bäckerei|Fleischerei|Maler|Metallbau|Tischler|Möbeltisch|Zimmer|Dach|Konditor|Klempner|Gold- und|Raumausst|Apothek)/;

const NUMBER = '(\\d{1,3}(?:[.\\s]\\d{3})+|\\d+)(?:,\\d+)?';
const MONEY = `${NUMBER}\\s?(T€|TEUR|k€|€|EUR|Euro)`;
const money = (digits, unit) =>
  Number(digits.replace(/[.\s]/g, '')) * (/^(T€|TEUR|k€)$/i.test(unit) ? 1000 : 1);

function near(text, words, { before = false } = {}) {
  const after = new RegExp(`(?:${words})(?:ca\\.|[^.€(]){0,60}?${MONEY}`, 'i').exec(text);
  if (after) return money(after[1], after[2]);
  if (!before) return null;
  const ahead = new RegExp(`${MONEY}\\s(?:${words})`, 'i').exec(text);
  return ahead ? money(ahead[1], ahead[2]) : null;
}

// Only what the seller writes; nothing is estimated for missing numbers.
export function readFirm(raw) {
  const text = [raw.title, raw.description, raw.productsServices, raw.usp, raw.price?.note]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
  const asked = raw.price?.exact ?? near(text, 'Kaufpreis\\w*|Festpreis|Ablöse\\w*|Preis:');
  // Sellers also put the price into the title: "32.500 € VB".
  const titled = new RegExp(`${MONEY}\\s?VB`, 'i').exec(raw.title ?? '');
  const price = titled ? money(titled[1], titled[2]) : asked;
  const category = raw.industry?.category?.name ?? '';
  return {
    id: String(raw.id),
    title: String(raw.title ?? '').trim(),
    url: offerURL(raw.id),
    place: [raw.location?.ort, raw.location?.state?.name].filter(Boolean).join(', '),
    category,
    first_seen: raw.firstPublishedAt?.slice(0, 10) ?? null,
    price_eur: price >= 100 ? price : null,
    revenue_eur: near(text, 'Jahresumsatz|Umsatz|Umsätze|Jahresnettovergütung|Nettoumsatz', {
      before: true,
    }),
    profit_eur: near(text, 'Gewinn|EBIT|Überschuss', { before: true }),
    stated_hours: statedHours(text),
    licensed: LICENSED.test(category),
    one_customer: /\b(1|ein(en)?) Kunden?\b|Großkunden/i.test(text),
    no_sales_yet:
      /ohne (bestehende )?Umsätze|(noch|bisher) keine[n]? Umsatz|Umsätze? noch keine/i.test(text),
  };
}

// Hours are unknown before a talk with the seller, so half a working year is charged unless the
// offer states them; then the upper end counts, plus office time.
export const OWN_HOURS = 850;
export function statedHours(text) {
  const daily =
    /(?:täglich\w*|pro Tag|am Tag)[^.]{0,60}?(?:(\d+)\s?[–-]\s?)?(\d+)\s?(Minuten|Min\b|Stunden|Std)/i.exec(
      text,
    ) ??
    /(?:(\d+)\s?[–-]\s?)?(\d+)\s?(Minuten|Min\b|Stunden|Std)\w*\s(?:täglich|pro Tag|am Tag)/i.exec(
      text,
    );
  if (!daily) return null;
  const hours = Number(daily[2]) / (/^Min/i.test(daily[3]) ? 60 : 1);
  return Math.round(hours * 365 + 60);
}

export const TAKEOVER = {
  years: 5,
  // Moving the shop or office, contract and first repairs.
  setup_eur: 2000,
  base: { cut: 0.15, decline: 0.05, hours: 1 },
  stress: { cut: 0.4, decline: 0.15, hours: 1.35 },
};

export function takeoverCase({ profit_eur, hours, price_eur }, scene, rule = BUSINESS_RULE) {
  const { cut, decline, hours: factor } = TAKEOVER[scene];
  const spent = price_eur + TAKEOVER.setup_eur;
  // Goodwill is written off over 15 years (section 7 (1) EStG).
  const written_off = price_eur / 15 + TAKEOVER.setup_eur / TAKEOVER.years;
  const flows = [{ t: 0, amount: -spent }];
  let kept = -spent;
  let first = 0;
  for (let t = 1; t <= TAKEOVER.years; t++) {
    const profit = profit_eur * (1 - cut) * (1 - decline) ** (t - 1);
    const surplus = profit - hours * factor * rule.hourly_rate_eur;
    const tax = Math.max(0, surplus - written_off) * (rule.tax_pct / 100);
    flows.push({ t, amount: surplus - tax });
    kept += profit;
    if (t === 1) first = profit;
  }
  return {
    irr_after_own_pay_pct: calculateIRR(flows),
    profit_after_price_eur: Math.round(kept),
    earned_per_hour_eur: Math.round((kept / (hours * factor * TAKEOVER.years)) * 10) / 10,
    // The buyer gives up after a year and gets nothing for the firm.
    quit_after_one_year_eur: Math.round(Math.min(0, first - spent)),
  };
}

// The highest price at which the plan pays own hours and the required return, the bad case loses no
// money and giving up after a bad first year costs no more than the allowed share of the budget.
export function takeoverLimit({ profit_eur, hours, budget_eur = 30000 }, rule = BUSINESS_RULE) {
  for (let price_eur = budget_eur - TAKEOVER.setup_eur; price_eur > 0; price_eur -= 500) {
    const base = takeoverCase({ profit_eur, hours, price_eur }, 'base', rule);
    const stress = takeoverCase({ profit_eur, hours, price_eur }, 'stress', rule);
    if (
      (base.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct &&
      stress.profit_after_price_eur >= rule.stress_profit_min_eur &&
      -stress.quit_after_one_year_eur <= (budget_eur * rule.max_loss_share_of_budget_pct) / 100
    )
      return { price_eur, base, stress };
  }
  return null;
}

export function assessFirm(firm, { budget_eur = 30000 } = {}) {
  const reasons = [];
  const { price_eur: price, profit_eur: profit } = firm;
  if (price != null && price > budget_eur) reasons.push('Preis über dem Budget');
  if (firm.licensed) reasons.push('Meister oder gleichwertige Zulassung nötig');
  if (firm.no_sales_yet) reasons.push('noch kein Umsatz');
  if (reasons.length) return { ...firm, verdict: 'REJECT', reasons };
  if (firm.one_customer) reasons.push('hängt möglicherweise an einem Kunden');
  if (profit == null) reasons.push('kein Gewinn genannt');
  if (price == null) reasons.push('kein Preis genannt');
  if (profit == null) return { ...firm, verdict: 'UNKNOWN', reasons };
  if (firm.revenue_eur && profit >= firm.revenue_eur * 0.6) {
    reasons.push('genannter Gewinn ist im Verhältnis zum Umsatz unglaubwürdig');
    return { ...firm, verdict: 'UNKNOWN', reasons };
  }
  const hours = firm.stated_hours ?? OWN_HOURS;
  reasons.push(
    firm.stated_hours
      ? `Arbeitszeit laut Verkäufer, gerechnet ${hours} h im Jahr`
      : `Arbeitszeit nicht genannt, gerechnet ${hours} h im Jahr`,
  );
  const limit = takeoverLimit({ profit_eur: profit, hours, budget_eur });
  // Never a plain pass: every number comes from the seller.
  return { ...firm, verdict: limit ? 'BID_LIMIT' : 'MARGINAL', reasons, hours, limit };
}

export async function findFirms({
  budget_eur = 30000,
  terms = FIRM_TERMS,
  limit = 50,
  pause_ms = 1000,
  fetchImpl = fetchPublic,
} = {}) {
  const wait = () => new Promise((done) => setTimeout(done, pause_ms));
  const read = async (path) => {
    const page = await fetchImpl(`${API}${path}`, { headers: { accept: 'application/json' } });
    if (page.status && page.status !== 200) throw new Error(`HTTP ${page.status}`);
    return JSON.parse(page.text ?? page.body);
  };
  const ids = new Map();
  const errors = [];
  for (const term of terms) {
    try {
      const list = await read(
        `/search/inserats?type=SALE_OFFER&page=0&size=60&sort=NEWEST&priceMax=${budget_eur}&q=${encodeURIComponent(term)}`,
      );
      for (const item of list.items ?? [])
        if (!LICENSED.test(item.categoryName ?? '')) ids.set(item.id, true);
    } catch (error) {
      errors.push({ source: `nexxt-change: ${term}`, error: error.message });
      if (/HTTP 4(01|03|29)/.test(error.message)) break;
    }
    await wait();
  }
  const firms = [];
  for (const id of [...ids.keys()].slice(0, limit)) {
    try {
      firms.push(assessFirm(readFirm(await read(`/inserats/public/${id}`)), { budget_eur }));
    } catch (error) {
      errors.push({ source: offerURL(id), error: error.message });
      if (/HTTP 4(01|03|29)/.test(error.message)) break;
    }
    await wait();
  }
  const order = { BID_LIMIT: 0, MARGINAL: 1, UNKNOWN: 2, REJECT: 3 };
  firms.sort(
    (a, b) =>
      order[a.verdict] - order[b.verdict] ||
      (b.profit_eur ?? b.revenue_eur ?? 0) - (a.profit_eur ?? a.revenue_eur ?? 0),
  );
  return { firms, found: ids.size, errors };
}

const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const LABEL = {
  BID_LIMIT: 'nur bis Höchstpreis',
  MARGINAL: 'lohnt nicht bei dieser Arbeitszeit',
  UNKNOWN: 'Zahlen fehlen',
  REJECT: 'abgelehnt',
};

export function firmsMarkdown({ firms, found, errors }) {
  const shown = firms.filter((f) => f.verdict !== 'REJECT');
  return `${[
    '# Kleine Firmen zum Übernehmen',
    '',
    `${found} Treffer auf nexxt-change bis zum Budget, ${firms.length} gelesen, ${firms.length - shown.length} abgelehnt. Alle Zahlen stammen von den Verkäufern und sind ungeprüft, deshalb gibt es hier kein „besteht“.`,
    '',
    '| Urteil | Firma | Ort | Preis | Umsatz | Gewinn | Höchstpreis | Hinweise |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | --- |',
    ...shown.map(
      (f) =>
        `| ${LABEL[f.verdict]} | [${f.title.replace(/[|[\]]/g, ' ')}](${f.url}) | ${f.place || '–'} | ${eur(f.price_eur)} | ${eur(f.revenue_eur)} | ${eur(f.profit_eur)} | ${eur(f.limit?.price_eur)} | ${f.reasons.join('; ') || '–'} |`,
    ),
    '',
    'Vor jedem Kauf: drei Jahre Steuerbescheide und BWA, Kundenliste mit Umsatzanteilen, Vertragslaufzeiten, eigene Stunden des Inhabers, Grund des Verkaufs. Einen Teil des Preises erst zahlen, wenn die Kunden nach sechs bis zwölf Monaten noch da sind.',
    ...(errors.length
      ? ['', '## Nicht gelesen', '', ...errors.map((e) => `- ${e.source}: ${e.error}`)]
      : []),
  ].join('\n')}\n`;
}
