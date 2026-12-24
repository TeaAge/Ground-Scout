// Small online programs for sale whose revenue the marketplace reads from the payment provider.
// TrustMRR offers AI programs a snapshot, price lists and one Markdown page per program and asks not
// to copy the whole market; this module reads only those pages.
import { calculateIRR } from './investment-models.mjs';
import { fetchPublic } from './network.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

const HOME = 'https://trustmrr.com';
export const APP_LISTS = ['under-5k', 'under-10k', 'under-25k', 'micro-saas', 'profitable'];

// Fixed before the first result. How fast programs shrink is measured on the offers themselves
// (yearlyChange), because owners often sell when sales fall.
export const APPS = {
  months: 36,
  // The public page shows twelve calendar months; the running one is not complete.
  min_months: 11,
  // More than this many times the middle month in the last 30 days is a jump, not a trend.
  jump: 2.5,
  max_margin: 0.75,
  base: { fees: 800, takeover_hours: 40, hours: 8, fixed: 40, resale_years: 1 },
  stress: { fees: 1200, takeover_hours: 80, hours: 12, fixed: 80, resale_years: 0 },
};

const money = (text) => {
  const m = /\$([\d,.]+)\s*([kKmM])?/.exec(text ?? '');
  if (!m) return null;
  const scale = { k: 1000, m: 1e6 }[m[2]?.toLowerCase()] ?? 1;
  return Number(m[1].replaceAll(',', '')) * scale;
};
const middle = (list) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const i = (s.length - 1) / 2;
  return (s[Math.floor(i)] + s[Math.ceil(i)]) / 2;
};
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

/** The lowest monthly revenue that the seller names in the text, or null. */
export function statedMonth(text) {
  const found = [
    ...text.matchAll(
      /(?:\$\s?([\d,.]+)(k?)|([\d,.]+)(k?)\s?\$)\s*(?:\/\s?mo(?:nth)?\b|per month|a month|monthly|MRR)/gi,
    ),
  ].map((m) => Number((m[1] ?? m[3]).replaceAll(',', '')) * (m[2] || m[4] ? 1000 : 1));
  const real = found.filter((x) => x >= 100);
  return real.length ? Math.min(...real) : null;
}

/** Reads one public Markdown page. Months without a sale are missing there and count as zero. */
export function readProfile(text, slug = '') {
  const line = (name) => new RegExp(`^- ${name}: (.+)$`, 'm').exec(text)?.[1]?.trim() ?? null;
  const today = /last synced: (\d{4}-\d{2})/i.exec(text)?.[1] ?? null;
  const part = text.split('### Monthly revenue timeline')[1]?.split('\n## ')[0] ?? '';
  const sold = new Map(
    [...part.matchAll(/^\| (\d{4}-\d{2}) \| (.+?) \|$/gm)].map((m) => [m[1], money(m[2]) ?? 0]),
  );
  const months = [];
  const first = [...sold.keys()].sort()[0];
  if (first && today) {
    let [y, m] = first.split('-').map(Number);
    for (;;) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      // The running month is not complete.
      if (key >= today) break;
      months.push(sold.get(key) ?? 0);
      if (++m > 12) [y, m] = [y + 1, 1];
    }
  }
  const margin = /profit margin: (-?[\d.]+)%/i.exec(text)?.[1];
  return {
    slug,
    name: line('Name') ?? slug,
    url: `${HOME}/startup/${slug}`,
    description: line('Description') ?? '',
    price_usd: money(line('Asking price')),
    listed: line('First listed for sale'),
    last_30_days_usd: money(/Last 30 days revenue snapshot: (.+)/.exec(text)?.[1]),
    margin_pct: margin == null ? null : Number(margin),
    pricing: line('Pricing model'),
    seller_text: line('Message from the seller'),
    // The marketplace reads the whole payment account. When it also holds other business, the
    // seller's own words name the smaller truth ("475$ MRR", "~$465/month").
    stated_month_usd: statedMonth(
      [line('Description'), line('Additional info'), line('Message from the seller')].join(' '),
    ),
    mrr_growth_pct: Number(/MRR growth: ([+-]?[\d.]+)%/.exec(text)?.[1] ?? 0),
    months,
  };
}

/** Sales of the last five full months against those six months earlier, taken to a whole year. */
export function yearlyChange(profiles) {
  const ratios = profiles
    .filter((p) => p.months.length >= APPS.min_months)
    .map((p) => [mean(p.months.slice(-11, -6)), mean(p.months.slice(-5))])
    .filter(([before]) => before >= 50)
    .map(([before, now]) => (now / before) ** 2)
    .sort((a, b) => a - b);
  const at = (f) => ratios[Math.round((ratios.length - 1) * f)];
  if (ratios.length < 8) return { count: ratios.length, base: 0.7, stress: 0.35 };
  // Growth is never assumed.
  return { count: ratios.length, base: Math.min(1, at(0.5)), stress: Math.min(0.7, at(0.25)) };
}

/** The month a buyer may count on: the lowest of a middle month, the last quarter and now. */
export function steadyMonth(p) {
  if (p.months.length < APPS.min_months) return null;
  return Math.min(
    middle(p.months.slice(-12)),
    mean(p.months.slice(-3)),
    p.last_30_days_usd ?? Infinity,
    p.stated_month_usd ?? Infinity,
  );
}

/** A program that shrank from one quarter to the next is assumed to go on shrinking. */
export function ownTrend(p) {
  const before = mean(p.months.slice(-6, -3));
  const now = Math.min(mean(p.months.slice(-3)), p.last_30_days_usd ?? Infinity);
  return before ? Math.max(0.02, Math.min(1, (now / before) ** 4)) : 1;
}

export function appCase(scene, { month_eur, margin, change, price_eur }, rule = BUSINESS_RULE) {
  const s = APPS[scene];
  const rate = rule.hourly_rate_eur;
  const monthly = change ** (1 / 12);
  let cash = -price_eur - s.fees;
  let hours = s.takeover_hours;
  const flows = [{ t: 0, amount: cash - s.takeover_hours * rate }];
  for (let m = 1; m <= APPS.months; m++) {
    const surplus = month_eur * monthly ** m * margin - s.fixed;
    const own = s.hours * rate;
    const tax = Math.max(0, surplus - price_eur / APPS.months - own) * (rule.tax_pct / 100);
    cash += surplus;
    hours += s.hours;
    flows.push({ t: m / 12, amount: surplus - own - tax });
  }
  const back = Math.max(0, month_eur * change ** 3 * 12 * margin * s.resale_years);
  cash += back;
  flows.at(-1).amount += back;
  const left = flows.reduce((sum, f) => sum + f.amount, 0);
  const irr = left > 0 ? calculateIRR(flows) : null;
  return {
    first_year_surplus_eur: Math.round(
      [...Array(12).keys()].reduce(
        (sum, m) => sum + month_eur * monthly ** (m + 1) * margin - s.fixed,
        0,
      ),
    ),
    profit_before_tax_eur: Math.round(cash),
    hours,
    earned_per_hour_eur: Math.round((cash / hours) * 10) / 10,
    irr_after_own_pay_pct: irr == null ? null : Math.round(irr * 10) / 10,
  };
}

export function assessApp(p, { change, usd_eur, budget_eur = 20000 }, rule = BUSINESS_RULE) {
  const usd = steadyMonth(p);
  const notes = [];
  if (usd == null)
    return { ...p, verdict: 'UNKNOWN', notes: [`erst ${p.months.length} volle Monate Umsatz`] };
  const month_eur = usd * usd_eur;
  const margin = Math.max(0, Math.min(APPS.max_margin, (p.margin_pct ?? 60) / 100));
  if (p.margin_pct == null) notes.push('Gewinnspanne unbekannt, 60 % angenommen');
  if (p.last_30_days_usd > APPS.jump * Math.max(usd, 1))
    notes.push('Umsatz sprang kurz vor dem Verkauf stark an');
  const trend = ownTrend(p);
  if (trend < 0.6)
    notes.push(`Umsatz fällt: hochgerechnet ${Math.round((1 - trend) * 100)} % im Jahr`);
  if (p.stated_month_usd && p.stated_month_usd < 0.6 * mean(p.months.slice(-3)))
    notes.push(
      `Verkäufer nennt selbst nur ${Math.round(p.stated_month_usd)} $ im Monat; das Konto enthält wohl anderes Geschäft`,
    );
  const at = (scene, price_eur) =>
    appCase(scene, { month_eur, margin, change: Math.min(change[scene], trend), price_eur }, rule);
  const fits = (price) =>
    (at('base', price).irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct &&
    -at('stress', price).profit_before_tax_eur <=
      (budget_eur * rule.max_loss_share_of_budget_pct) / 100;
  let highest = 0;
  for (let price = 250; price <= budget_eur; price += 250) if (fits(price)) highest = price;
  const price_eur = p.price_usd == null ? null : Math.round(p.price_usd * usd_eur);
  const stress = price_eur == null ? null : at('stress', price_eur);
  return {
    ...p,
    price_eur,
    month_eur: Math.round(month_eur),
    highest_price_eur: highest,
    base: price_eur == null ? null : at('base', price_eur),
    stress,
    verdict:
      price_eur == null
        ? 'UNKNOWN'
        : price_eur > highest
          ? highest >= price_eur / 2
            ? 'MAX_PRICE'
            : 'REJECT'
          : stress.profit_before_tax_eur >= rule.stress_profit_min_eur
            ? 'PASS'
            : 'MARGINAL',
    notes,
  };
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

export async function findApps({ budget_eur = 20000, usd_eur, fetchText, pause_ms = 700 } = {}) {
  const read = fetchText ?? (async (url) => (await fetchPublic(url)).text);
  const errors = [];
  const slugs = new Set();
  const get = async (url) => {
    try {
      return await read(url);
    } catch (error) {
      errors.push(`${url}: ${error.message}`);
      return null;
    } finally {
      await wait(pause_ms);
    }
  };
  const snapshot = await get(`${HOME}/api/ai`);
  if (snapshot) {
    const data = JSON.parse(snapshot);
    for (const x of [...(data.recentlyListedStartups ?? []), ...(data.bestDeals ?? [])])
      if (x.askingPrice * usd_eur <= budget_eur * 1.5) slugs.add(x.slug);
  }
  for (const list of APP_LISTS)
    for (const m of ((await get(`${HOME}/acquire/${list}`)) ?? '').matchAll(
      /\/startup\/([a-z0-9-]+)/g,
    ))
      slugs.add(m[1]);
  const profiles = [];
  for (const slug of slugs) {
    if (errors.some((e) => / 403| 429/.test(e))) break;
    const text = await get(`${HOME}/startup/${slug}.md`);
    if (text) profiles.push(readProfile(text, slug));
  }
  const change = yearlyChange(profiles);
  const offers = profiles
    .filter((p) => p.price_usd != null && p.price_usd * usd_eur <= budget_eur * 1.5)
    .map((p) => assessApp(p, { change, usd_eur, budget_eur }));
  return { read: profiles.length, change, usd_eur, offers, errors };
}

const LABEL = {
  PASS: 'besteht',
  MARGINAL: 'knapp',
  MAX_PRICE: 'nur bis Höchstpreis',
  REJECT: 'abgelehnt',
  UNKNOWN: 'nicht prüfbar',
};
const ORDER = ['PASS', 'MARGINAL', 'MAX_PRICE', 'REJECT', 'UNKNOWN'];
const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const cell = (text) => String(text).replace(/[|\r\n]+/g, ' ');

export function appsMarkdown({ read, change, usd_eur, offers, errors }) {
  const count = (v) => offers.filter((o) => o.verdict === v).length;
  const judged = offers
    .filter((o) => o.verdict !== 'UNKNOWN')
    .sort(
      (a, b) =>
        ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict) ||
        b.highest_price_eur / b.price_eur - a.highest_price_eur / a.price_eur,
    );
  const pct = (x) => `${Math.round((1 - x) * 100)} %`;
  return [
    '# Kleine Online-Programme mit ausgelesenem Umsatz',
    '',
    `Gelesen: ${read} Programme auf TrustMRR, davon ${offers.length} im Preisrahmen. ${count('PASS') + count('MARGINAL')} bestehen, ${count('MAX_PRICE')} nur bis zu einem niedrigeren Preis, ${count('REJECT')} abgelehnt, ${count('UNKNOWN')} zu jung für ein Urteil (unter ${APPS.min_months} vollen Monaten). 1 $ = ${usd_eur.toFixed(3).replace('.', ',')} €.`,
    '',
    `Es zählt der niedrigste von vier Werten: mittlerer Monat eines Jahres, letztes Quartal, letzte 30 Tage und eigene Angabe des Verkäufers. Schrumpfung je Jahr, an ${change.count} Programmen gemessen: Plan ${pct(change.base)}, schlechter Fall ${pct(change.stress)}; fällt das Programm selbst schneller, zählt sein eigener Trend.`,
    '',
    '| Programm | Urteil | Preis | Höchstpreis | Monat (vorsichtig) | Schlechter Fall nach drei Jahren | Hinweise |',
    '| --- | --- | ---: | ---: | ---: | ---: | --- |',
    ...judged.map(
      (o) =>
        `| [${cell(o.name)}](${o.url}) | ${LABEL[o.verdict]} | ${eur(o.price_eur)} | ${eur(o.highest_price_eur)} | ${eur(o.month_eur)} | ${eur(o.stress?.profit_before_tax_eur)} | ${cell(o.notes.join('; '))} |`,
    ),
    '',
    '„Geprüft“ heißt nur: Der Umsatz stammt aus dem Zahlungskonto. Gehören mehrere Geschäfte zum selben Konto, steht dort zu viel. Vor jedem Kauf: Umsatz je Produkt im Zahlungskonto zeigen lassen, Kündigungen je Monat, Besucherquelle, Rechte am Namen und an fremden Diensten, Übergabe nur über einen Treuhänder.',
    ...(errors.length ? ['', '## Fehler', '', ...errors.map((e) => `- ${cell(e)}`)] : []),
    '',
  ].join('\n');
}
