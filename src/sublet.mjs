// Rent a large plain store, let it room by room. Offers for large and small rooms come from public
// classified ads; a pair counts only when small rooms are offered nearby.
import { BUSINESS_RULE } from './service-business.mjs';
import { calculateIRR } from './investment-models.mjs';
import { classifiedCards, classifiedURL } from './live-offers.mjs';
import { fetchPublic } from './network.mjs';

export const SUBLET_SEARCHES = [
  ...['lagerraum-mieten', 'lagerflaeche', 'kellerraeume', 'halle-mieten', 'lager-zu-vermieten'].map(
    (term) => ({ category: 'gewerbeimmobilien', code: 277, term }),
  ),
  ...['kellerraum', 'lagerraum', 'lagerabteil'].map((term) => ({
    category: 'garage-lagerraum',
    code: 197,
    term,
  })),
];

const WANTED = /\bsuche\b|\bsuchen\b|gesucht|gesuch\b/i;
const OTHER =
  /stellplatz|tiefgarage|freifläche|außenfläche|container|scheune|grundstück|büro|praxis|laden|coworking|verkauf|wohnmobil|oldtimer|wohnung|zimmer/i;
// Rooms people spend time in fetch other rents than stores.
const STAY = /übungsraum|proberaum|bandraum|hobbyraum|studio|atelier|werkstatt/i;

export function readStore(card) {
  const text = `${card.title} ${card.text}`;
  const found = /(?<![\d.,x–-])(\d{1,4}(?:[.,]\d{1,2})?)\s*-?\s*(?:m²|m2|qm)/i.exec(text)?.[1];
  const area = card.area_m2 ?? (found ? Number(found.replace(',', '.')) : null);
  if (!area || !card.price_eur || card.latitude == null) return null;
  const store = {
    id: card.id,
    url: card.url,
    title: card.title,
    location: card.location,
    latitude: card.latitude,
    longitude: card.longitude,
    area_m2: area,
    rent_eur: card.price_eur,
    eur_m2: card.price_eur / area,
  };
  if (WANTED.test(text) || OTHER.test(card.title)) return null;
  if (area >= 8 && area <= 35 && !STAY.test(card.title) && store.eur_m2 >= 3 && store.eur_m2 <= 35)
    return { ...store, kind: 'room' };
  if (area >= 75 && area <= 400 && store.eur_m2 >= 1) return { ...store, kind: 'store' };
  return null;
}

const km = (a, b) =>
  111 *
  Math.hypot(
    a.latitude - b.latitude,
    (a.longitude - b.longitude) * Math.cos((a.latitude * Math.PI) / 180),
  );
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// No figure here is measured: occupancy starts from the storage trade's 76 % (CBRE/VDSU 2026) and
// is higher only because a handful of long-term tenants replaces many short ones.
export const SUBLET = {
  base: { net: 0.67, price: 0.9, occupancy: 0.85, ramp: 8, side: 2, other: 70, setup: 1500 },
  stress: { net: 0.6, price: 0.75, occupancy: 0.65, ramp: 14, side: 3, other: 90, setup: 2500 },
  months: 36,
  deposit_rents: 3,
  setup_hours: 60,
  hours_month: 5,
  // A lease without a fixed term ends about six months after notice (section 580a BGB).
  stop_month: 18,
  // Turnover lease: the owner gets this part of what is really paid and bears the side costs.
  owner_share: 0.65,
  // Nobody signs for much less than the rent he asks for.
  owner_min_of_rent: 0.8,
};

export function subletCase(
  { area_m2, rent_eur, local_eur_m2, turnover_lease = false },
  scene,
  rule = BUSINESS_RULE,
) {
  const s = SUBLET[scene];
  const takings = area_m2 * s.net * local_eur_m2 * s.price;
  const full = turnover_lease ? takings * (1 - SUBLET.owner_share) : takings;
  const costs = turnover_lease ? s.other : rent_eur + area_m2 * s.side + s.other;
  const deposit = turnover_lease ? 0 : SUBLET.deposit_rents * rent_eur;
  const settled = full * s.occupancy - costs;
  const months = settled < 0 ? SUBLET.stop_month : SUBLET.months;
  const rate = rule.hourly_rate_eur;
  const flows = [{ t: 0, amount: -deposit - s.setup - SUBLET.setup_hours * rate }];
  let cash = -s.setup;
  let lowest = 0;
  for (let m = 1; m <= months; m++) {
    const surplus = full * s.occupancy * Math.min(1, m / s.ramp) - costs;
    const tax = Math.max(0, surplus - SUBLET.hours_month * rate) * (rule.tax_pct / 100);
    cash += surplus;
    lowest = Math.min(lowest, cash);
    flows.push({
      t: m / 12,
      amount: surplus - tax - SUBLET.hours_month * rate + (m === months ? deposit : 0),
    });
  }
  const irr = calculateIRR(flows);
  const hours = SUBLET.setup_hours + SUBLET.hours_month * months;
  return {
    months,
    settled_eur_month: Math.round(settled),
    owner_eur_month: turnover_lease
      ? Math.round(takings * s.occupancy * SUBLET.owner_share - area_m2 * s.side)
      : rent_eur,
    profit_before_tax_eur: Math.round(cash),
    earned_per_hour_eur: Math.round((cash / hours) * 10) / 10,
    capital_eur: Math.round(deposit - lowest),
    surplus_after_own_pay_eur: Math.round(flows.reduce((sum, f) => sum + f.amount, 0)),
    irr_after_own_pay_pct: irr == null ? null : Math.round(irr * 10) / 10,
    let_to_cover_costs_pct: Math.round((costs / full) * 100),
  };
}

export function evaluateSublet(input, { budget_eur = 30000 } = {}, rule = BUSINESS_RULE) {
  const base = subletCase(input, 'base', rule);
  const stress = subletCase(input, 'stress', rule);
  const owner_agrees = base.owner_eur_month >= input.rent_eur * SUBLET.owner_min_of_rent;
  const ok =
    owner_agrees &&
    (base.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct &&
    Math.max(base.capital_eur, stress.capital_eur) <= budget_eur &&
    -stress.profit_before_tax_eur <= (budget_eur * rule.max_loss_share_of_budget_pct) / 100;
  return {
    verdict: !ok
      ? 'REJECT'
      : stress.profit_before_tax_eur >= rule.stress_profit_min_eur
        ? 'PASS'
        : 'MARGINAL',
    owner_agrees,
    base,
    stress,
  };
}

export function pairStores(offers, { radius_km = 20, min_rooms = 2, ...options } = {}) {
  const rooms = offers.filter((o) => o.kind === 'room');
  const order = { PASS: 0, MARGINAL: 1, REJECT: 2 };
  return offers
    .filter((o) => o.kind === 'store')
    .flatMap((store) => {
      const near = rooms.filter((r) => km(store, r) <= radius_km);
      if (near.length < min_rooms) return [];
      const local_eur_m2 = Math.round(median(near.map((r) => r.eur_m2)) * 10) / 10;
      const input = { area_m2: store.area_m2, rent_eur: store.rent_eur, local_eur_m2 };
      return [{ ...store, local_eur_m2, rooms: near, ...evaluateSublet(input, options) }];
    })
    .sort(
      (a, b) =>
        order[a.verdict] - order[b.verdict] ||
        b.stress.profit_before_tax_eur - a.stress.profit_before_tax_eur,
    );
}

export async function findStores({
  searches = SUBLET_SEARCHES,
  pages = 3,
  pause_ms = 1500,
  fetchImpl = fetchPublic,
  ...options
} = {}) {
  const found = new Map();
  const errors = [];
  search: for (const search of searches)
    for (let page = 1; page <= pages; page++) {
      const url = classifiedURL({ ...search, page });
      try {
        const answer = await fetchImpl(url);
        for (const card of classifiedCards(answer.text)) {
          const offer = readStore(card);
          if (offer) found.set(offer.id, offer);
        }
      } catch (error) {
        errors.push({ source: url, error: error.message });
        if (/HTTP 4(01|03|29)/.test(error.message)) break search;
      }
      await new Promise((done) => setTimeout(done, pause_ms));
    }
  const offers = [...found.values()];
  return { offers, errors, pairs: pairStores(offers, options) };
}

const LABEL = { PASS: 'besteht', MARGINAL: 'knapp', REJECT: 'abgelehnt' };
const eur = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;

export function subletMarkdown({ pairs, offers, errors }) {
  const rows = pairs.map((x) => ({ x, turnover: evaluateSublet({ ...x, turnover_lease: true }) }));
  const lines = [
    '# Große Lagerräume mieten, raumweise weitervermieten',
    '',
    `${offers.length} brauchbare Inserate, ${pairs.length} große Flächen mit mindestens zwei kleinen Lagerräumen im Umkreis von 20 km. Umsatzmiete heißt: Der Eigentümer erhält ${SUBLET.owner_share * 100} % der bezahlten Mieten statt einer festen Miete und trägt die Nebenkosten. Gewinn vor Steuern über drei Jahre.`,
    '',
    '| Ort | Fläche | Miete | Kleine Räume je m² | Feste Miete: Urteil | Plan | Schlecht | Umsatzmiete: Urteil | Plan | Schlecht | Eigentümer im Plan |',
    '| --- | ---: | ---: | ---: | --- | ---: | ---: | --- | ---: | ---: | ---: |',
    ...rows.map(
      ({ x, turnover: u }) =>
        `| [${x.location}](${x.url}) | ${Math.round(x.area_m2)} m² | ${eur(x.rent_eur)} | ${x.local_eur_m2} € (${x.rooms.length}) | ${LABEL[x.verdict]} | ${eur(x.base.profit_before_tax_eur)} | ${eur(x.stress.profit_before_tax_eur)} | ${LABEL[u.verdict]} | ${eur(u.base.profit_before_tax_eur)} | ${eur(u.stress.profit_before_tax_eur)} | ${eur(u.base.owner_eur_month)} im Monat |`,
    ),
    '',
    'Angenommen, nicht belegt: vermietbarer Anteil, Belegung, Nebenkosten, Stunden und dass ein Eigentümer der Umsatzmiete zustimmt. Inseratspreise sind Wunschpreise.',
    '',
    '- [ ] Grundriss: Ist jeder Raum erreichbar, ohne durch einen anderen zu gehen?',
    '- [ ] Untervermietung schriftlich erlaubt? Nutzung als Lager baurechtlich zulässig, Brandschutz geklärt?',
    '- [ ] Interessenten für die Hälfte der Fläche vor der Unterschrift?',
    '- [ ] Trocken, heizbar oder belüftet, mit dem Auto erreichbar?',
  ];
  if (errors.length)
    lines.push('', '## Fehler', '', ...errors.map((e) => `- ${e.source}: ${e.error}`));
  return `${lines.join('\n')}\n`;
}
