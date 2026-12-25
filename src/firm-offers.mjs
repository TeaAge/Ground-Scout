// Small firms for sale on nexxt-change, the public succession exchange (the website reads its
// offers from the same open address), and classified adverts for a business takeover.
import { errorLines } from './run-report.mjs';
import { classifiedCards, classifiedOffer } from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import { calculateIRR } from './investment-models.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

const API = 'https://api.nexxt-change.org';
export const offerURL = (id) => `https://www.nexxt-change.org/suche/verkaufsangebote/${id}`;

const PAGE_SIZE = 60;
export const MAX_PAGES = 15;
const CLASSIFIED = 'https://www.kleinanzeigen.de';
export const classifiedFirmURL = (page = 1) =>
  `${CLASSIFIED}/s-${page > 1 ? `seite:${page}/` : ''}geschaeftsuebernahme/k0`;
const CLASSIFIED_PAGES = 3;
// Adverts read in full; the list only shows the start of each text.
export const CLASSIFIED_DETAILS = 8;
// A price below this is a placeholder for "ask me".
const PLACEHOLDER_EUR = 100;
const LICENSED_TITLE =
  /friseur|kfz-werkstatt|bäckerei|metzgerei|fleischerei|fahrschule|apotheke|optiker|elektroinstall|dachdecker|tischlerei|schreinerei|malerbetrieb/i;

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

// "Festpreis 0,6 × Jahresnettovergütung (6.291 €)": the sum stands in brackets.
const FIXED = new RegExp(
  `Festpreis(?:[^€(]{0,60}\\(\\s*(?:ca\\.\\s*)?|[^€(.]{0,40}?)${MONEY}`,
  'gi',
);

// Only what the seller writes; nothing is estimated for missing numbers.
export function readFirm(raw) {
  const text = [raw.title, raw.description, raw.productsServices, raw.usp, raw.price?.note]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
  // Of several fixed prices the lowest counts.
  const fixed = [...text.matchAll(FIXED)].map((m) => money(m[1], m[2])).filter((n) => n >= 100);
  const models = new Set([...text.matchAll(/\bModell\s+([A-D1-4])\b/g)].map((m) => m[1])).size > 1;
  const asked =
    raw.price?.exact ??
    (fixed.length ? Math.min(...fixed) : near(text, 'Kaufpreis\\w*|Ablöse\\w*|Preis:'));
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
    ...(models ? { price_models: true } : {}),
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

const CUSTOMERS =
  /Kundenstamm|Stammkund|Bestandskunden|Kundenbestand|Kundenkartei|Stammgäste|verträge|Abonn/i;

// What the seller says about income, rent, contracts and things that come with the firm.
export function sellerStatements(text) {
  const contracts =
    /(?:\d{1,4}\s+)?(?:(?:Wartungs|Pflege|Miet|Service|Liefer|Verwalter|Dauer|Rahmen|Kunden)-?verträge\w*|Abonnements)/i.exec(
      text,
    );
  const assets = text.match(
    /Warenbestand|Warenlager|Lagerbestand|Inventar|Maschinen|Fahrzeug|Transporter|Anhänger|Werkzeug|Ausstattung|Automaten/gi,
  );
  return {
    income_eur: near(text, 'Einnahmen|Einkünfte', { before: true }),
    rent_eur: near(text, 'Miete(?!innahm)|Kaltmiete|Warmmiete|Pacht\\b'),
    contracts: contracts?.[0] ?? null,
    assets: assets
      ? [...new Map(assets.map((a) => [a.toLowerCase(), a])).values()].slice(0, 4).join(', ')
      : null,
    assets_eur: near(text, 'Warenwert|Warenbestand\\w*|Inventarwert|Zeitwert|Neuwert'),
    customers: CUSTOMERS.test(text),
  };
}

// Offers that sell a name or a concept instead of a running business.
export function hollowOffer({ title, category = '' }, text = '') {
  if (/franchise|lizenzpartner|lizenznehmer/i.test(`${title} ${category}`)) return 'Franchise';
  if (/\bdomains?\b|domainname|[\w-]+\.(?:de|com) (?:zu verkaufen|abzugeben)/i.test(title))
    return 'nur Domain';
  if (
    /online-?shop|webshop|e-?commerce|dropshipping/i.test(`${title} ${category}`) &&
    (/dropshipping|ohne (?:Ware|Lager)/i.test(text) ||
      !/Warenbestand|Warenlager|Lagerbestand|inkl\w*[^.]{0,30}(?:Ware|Lager)/i.test(text))
  )
    return 'Online-Shop ohne Ware';
  return null;
}

// Everything a report needs; titles lose phone numbers and no seller text is kept.
function describe(raw, budget_eur, over = {}) {
  const text = [raw.title, raw.description, raw.productsServices, raw.usp, raw.price?.note]
    .filter(Boolean)
    .join(' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
  const firm = { ...readFirm(raw), ...over };
  firm.title = firm.title.replace(/(?:\+49|\b0)[\d\s/-]{6,}\d/g, '[Nummer]');
  const assessed = assessFirm(firm, { budget_eur });
  return {
    ...assessed,
    reasons: [
      ...assessed.reasons,
      ...(firm.price_models
        ? [
            `Mehrere Preismodelle in der Anzeige${firm.price_eur ? ', gerechnet ist der niedrigste Festpreis' : ''}`,
          ]
        : []),
      ...(over.note ? [over.note] : []),
    ],
    source: over.source ?? 'nexxt-change',
    stated: sellerStatements(text),
    hollow: hollowOffer(firm, text),
  };
}

const VERDICT_ORDER = { BID_LIMIT: 0, MARGINAL: 1, UNKNOWN: 2, REJECT: 3 };
// Stated income and existing customers first, then income, then customers.
const substance = (f) =>
  (f.profit_eur || f.revenue_eur || f.stated?.income_eur ? 0 : 2) + (f.stated?.customers ? 0 : 1);

export const sortFirms = (firms) =>
  firms.sort(
    (a, b) =>
      (a.verdict === 'REJECT') - (b.verdict === 'REJECT') ||
      Boolean(a.hollow) - Boolean(b.hollow) ||
      substance(a) - substance(b) ||
      VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] ||
      (b.profit_eur ?? b.revenue_eur ?? 0) - (a.profit_eur ?? a.revenue_eur ?? 0),
  );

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

// The price field of an advert is often a placeholder; a higher price in the text counts.
export function textPrice(text = '') {
  const named = near(text, 'Kaufpreis\\w*|Ablöse\\w*|Abstandszahlung|Übernahmepreis|Verkaufspreis');
  const short =
    /(?:Kaufpreis|Ablöse\w*|Übernahmepreis|Verkaufspreis)\D{0,30}?(\d{2,3})\s?T\b/i.exec(text);
  return Math.max(named ?? 0, short ? Number(short[1]) * 1000 : 0) || null;
}

const REFUSED = /HTTP 4(01|03|29)|captcha/i;
// The lists of nexxt-change come only from an interface that closes itself to programs.
const NEXXT_SEARCH = 'https://www.nexxt-change.org/suche/verkaufsangebote';

async function classifiedFirms({ budget_eur, fetchImpl, wait, detail_limit, errors }) {
  const read = async (url) => {
    const page = await fetchImpl(url, { robots_policy: 'respect' });
    if (page.status && page.status !== 200) throw new Error(`HTTP ${page.status}`);
    return page.text ?? '';
  };
  const cards = new Map();
  for (let n = 1; n <= CLASSIFIED_PAGES; n++) {
    try {
      const html = await read(classifiedFirmURL(n));
      const found = classifiedCards(html);
      if (!found.length && /captcha/i.test(html)) throw new Error('Captcha');
      const before = cards.size;
      for (const card of found) cards.set(card.id, card);
      if (found.length < 25 || cards.size === before) break;
    } catch (error) {
      errors.push({ source: classifiedFirmURL(n), error: error.message });
      if (REFUSED.test(error.message)) return { found: cards.size, firms: [] };
      break;
    }
    await wait();
  }
  if (!cards.size && !errors.some((e) => e.source === classifiedFirmURL(1)))
    errors.push({
      source: 'Kleinanzeigen',
      error: 'Keine Anzeigen erkannt (Seitenaufbau prüfen).',
    });
  const priced = (c) => (c.price_eur >= PLACEHOLDER_EUR ? c.price_eur : null);
  // Adverts with a real price within the budget are read in full first.
  const wanted = [...cards.values()]
    .filter((c) => !LICENSED_TITLE.test(c.title) && (priced(c) ?? 0) <= budget_eur)
    .sort((a, b) => Boolean(priced(b)) - Boolean(priced(a)))
    .slice(0, detail_limit);
  const full = new Map();
  for (const card of wanted) {
    await wait();
    try {
      const offer = classifiedOffer(await read(card.url), card.url);
      if (offer) full.set(card.id, offer);
    } catch (error) {
      errors.push({ source: card.url, error: error.message });
      if (REFUSED.test(error.message)) break;
    }
  }
  const firms = [...cards.values()].flatMap((card) => {
    const offer = full.get(card.id);
    if (offer?.unavailable) return [];
    const field = priced(card);
    const named = field && textPrice(offer?.text);
    const price_eur = named > field ? named : field;
    const raw = {
      id: `ka-${card.id}`,
      title: card.title,
      description: offer?.text ?? card.text,
      location: { ort: card.location },
      price: { exact: price_eur },
    };
    return describe(raw, budget_eur, {
      source: 'Kleinanzeigen',
      url: card.url,
      price_eur,
      licensed: LICENSED_TITLE.test(card.title),
      full_text: Boolean(offer),
      note:
        price_eur !== field
          ? `Preis laut Anzeigentext, im Preisfeld steht ${field} €`
          : field && !offer
            ? 'Preis nur aus dem Preisfeld, Anzeige nicht gelesen'
            : null,
    });
  });
  return { found: cards.size, firms };
}

export async function findFirms({
  budget_eur = 30000,
  max_pages = MAX_PAGES,
  limit = 700,
  classified = false,
  detail_limit = CLASSIFIED_DETAILS,
  pause_ms = 700,
  classified_pause_ms = pause_ms && 3000,
  fetchImpl = fetchPublic,
} = {}) {
  const sleep = (ms) => () => new Promise((done) => setTimeout(done, ms));
  const wait = sleep(pause_ms);
  const read = async (path) => {
    const page = await fetchImpl(`${API}${path}`, { headers: { accept: 'application/json' } });
    if (page.status && page.status !== 200) throw new Error(`HTTP ${page.status}`);
    return JSON.parse(page.text ?? page.body);
  };
  const ids = new Set();
  const errors = [];
  let refused = false;
  for (let page = 0; page < max_pages; page++) {
    try {
      const list = await read(
        `/search/inserats?type=SALE_OFFER&page=${page}&size=${PAGE_SIZE}&sort=NEWEST&priceMax=${budget_eur}`,
      );
      const before = ids.size;
      for (const item of list.items ?? [])
        if (!LICENSED.test(item.categoryName ?? '')) ids.add(item.id);
      // A page without anything new ends the list.
      if (!list.items?.length || ids.size === before) break;
    } catch (error) {
      errors.push({ source: `nexxt-change: Seite ${page + 1}`, error: error.message });
      refused = REFUSED.test(error.message);
      break;
    }
    await wait();
  }
  if (!ids.size && !errors.length)
    errors.push({ source: 'nexxt-change', error: 'Keine Angebote erkannt (Antwort prüfen).' });
  const firms = [];
  for (const id of refused ? [] : [...ids].slice(0, limit)) {
    try {
      firms.push(describe(await read(`/inserats/public/${id}`), budget_eur));
    } catch (error) {
      errors.push({ source: offerURL(id), error: error.message });
      if (REFUSED.test(error.message)) break;
    }
    await wait();
  }
  let adverts = 0;
  if (classified) {
    const ka = await classifiedFirms({
      budget_eur,
      fetchImpl,
      wait: sleep(classified_pause_ms),
      detail_limit,
      errors,
    });
    adverts = ka.found;
    firms.push(...ka.firms);
  }
  return { firms: sortFirms(firms), found: ids.size, adverts, errors };
}

const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const LABEL = {
  BID_LIMIT: 'nur bis Höchstpreis',
  MARGINAL: 'lohnt nicht bei dieser Arbeitszeit',
  UNKNOWN: 'Zahlen fehlen',
  REJECT: 'abgelehnt',
};

const ROWS = 60;

function statements({ stated = {}, hollow }) {
  return [
    stated.income_eur && `Einnahmen ${eur(stated.income_eur)}`,
    stated.rent_eur && `Miete/Pacht ${eur(stated.rent_eur)}`,
    stated.contracts,
    stated.customers && !stated.contracts && 'Kundenbestand',
    stated.assets && `Sachwerte: ${stated.assets}`,
    stated.assets_eur && `Wert ${eur(stated.assets_eur)}`,
    hollow && `zurückgestellt: ${hollow}`,
  ]
    .filter(Boolean)
    .join('; ');
}

export function firmsMarkdown({ firms, found, adverts = 0, errors }) {
  const shown = firms.filter((f) => f.verdict !== 'REJECT');
  const cell = (text) => String(text).replace(/[|[\]\n]/g, ' ');
  return `${[
    '# Kleine Firmen zum Übernehmen',
    '',
    `${found} Treffer auf nexxt-change bis zum Budget, ${adverts} Anzeigen auf Kleinanzeigen, ${firms.length} gelesen, ${firms.length - shown.length} abgelehnt. Alle Zahlen und Angaben stammen von den Verkäufern und sind ungeprüft, deshalb gibt es hier kein „besteht“.`,
    '',
    '| Urteil | Firma | Ort | Preis | Umsatz | Gewinn | Höchstpreis | Angaben des Verkäufers | Hinweise |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |',
    ...shown
      .slice(0, ROWS)
      .map(
        (f) =>
          `| ${LABEL[f.verdict]} | [${cell(f.title)}](${f.url}) | ${cell(f.place || '–')} | ${f.price_eur == null ? 'Preis erfragen' : eur(f.price_eur)} | ${eur(f.revenue_eur)} | ${eur(f.profit_eur)} | ${eur(f.limit?.price_eur)} | ${cell(statements(f) || '–')} | ${f.reasons.join('; ') || '–'} |`,
      ),
    ...(shown.length > ROWS ? ['', `${shown.length - ROWS} weitere stehen in daten.json.`] : []),
    '',
    'Vor jedem Kauf: drei Jahre Steuerbescheide und BWA, Kundenliste mit Umsatzanteilen, Vertragslaufzeiten, eigene Stunden des Inhabers, Grund des Verkaufs. Einen Teil des Preises erst zahlen, wenn die Kunden nach sechs bis zwölf Monaten noch da sind.',
    ...(errors.some((e) => String(e.source).startsWith('nexxt-change'))
      ? [
          '',
          `**nexxt-change wurde nicht (vollständig) gelesen.** Verkaufsangebote selbst suchen: ${NEXXT_SEARCH}`,
        ]
      : []),
    ...(errors.length ? ['', '## Nicht gelesen', '', ...errorLines(errors)] : []),
  ].join('\n')}\n`;
}
