// Used office and living containers: whole buildings are cleared out for little per unit, single
// ones sell for much more, and people post what they would pay. Finds cheap ones and the highest
// price at which cleaning up and reselling still pays.
import { classifiedCards, classifiedOffer, quantile, readPages } from './live-offers.mjs';
import { withAge } from './offer-age.mjs';
import { vebegAwardedPricesPage, vebegGroupURL, vebegListPage } from './vebeg-adapter.mjs';
import { AWARDS_URL, lotURL } from './auction-goods.mjs';

export const CONTAINERS = {
  asked_to_paid: 0.85,
  stress_share: 0.7, // of the planned sale
  haul_eur: 450, // 430 to 880 € net a crane trip, at best two units on it
  dismantle_eur: 250, // more crane time for units that are joined or stacked
  material_eur: 400, // paint, seals, floor, locks, electrician
  yard_eur: 200, // half a year on a rented place, adverts
  liability_share: 0.05,
  hours: 14,
  hourly_eur: 25,
  margin_share: 0.15,
  min_offers: 4,
};

const SELL_TERMS = [
  'bürocontainer',
  'bürocontainer-gebraucht',
  'bürocontaineranlage',
  'wohncontainer',
  'wohncontainer-gebraucht',
  'wohncontaineranlage',
  'wohncontainer-anlage',
  'flüchtlingsunterkunft-container',
  'containeranlage-zu-verkaufen',
  'containeranlage-selbstabbau',
  'baucontainer-gebraucht',
  'raumcontainer',
  'mannschaftscontainer',
];
const WANTED_TERMS = ['suche-bürocontainer', 'suche-wohncontainer', 'bürocontainer-gesucht'];
const RENT_TERMS = ['bürocontainer-mieten', 'wohncontainer-mieten'];
const adURL = (term, page = 1) =>
  `https://www.kleinanzeigen.de/s-${page > 1 ? `seite:${page}/` : ''}${encodeURIComponent(term)}/k0`;
// Whole buildings are rare and may sit behind many dealers' adverts, so these lists are read further.
const DEEP_TERMS = ['wohncontaineranlage', 'bürocontaineranlage', 'bürocontainer', 'wohncontainer'];
const PAGES = [2, 3, 4, 5];

const OFFICE = /büro|wohn|mannschaft|aufenthalt|sozial|raumcontainer|raumtainer|containeranlage/i;
const NOT_SOLD_USED =
  /miet|suche|gesucht|\bneu(?:e[rs]?|wertig)?\b|modulhaus|tiny|mobilheim|bauwagen|kläranl|40 ?(?:fuß|fuss|ft|hc)|isoliercontainer|kühlcontainer|lagercontainer|seecontainer|transport|dichtgummi|rollcontainer|schreibtisch|nach maß|usm|haller|möbel|\b10 ?(?:fuß|ft)/i;
const NEW_GOODS =
  /classic-linie|plus-linie|villex|modell |direkt vom hersteller|werksneu|fabrikneu/i;
// "Bürocontainer" is also the name of a drawer unit under a desk.
const FURNITURE = /mit rollen|schublade|schubfach|schreibtisch|hängeregist/i;
const JOINED = /anlage|zweigeschossig|2-geschossig|demontage|selbstabbau|rückbau|zusammenhängend/i;
const OPEN_SIDES = /seiten sind offen|offene[rn]? (?:längs)?seite|drei wänden|3 wänden/i;

const WORDS = { zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, acht: 8, neun: 9, zehn: 10 };

// How many units an advert or lot covers.
export function unitCount(title, text = '') {
  for (const s of [title, text]) {
    const digits =
      /(?<![\d.,])(\d{1,2}) ?(?:x|×|stück|gebrauchte) ?(?:20|büro|wohn|container|raum)/i.exec(s) ??
      /(?<![\d.,])(\d{1,2})[ -](?:[\p{L}]+[ -])?(?:raumtainer-)?(?:container|modulen?|module|teilig)/iu.exec(
        s,
      );
    if (digits && Number(digits[1]) > 1 && Number(digits[1]) !== 20) return Number(digits[1]);
    const word =
      /\b(zwei|drei|vier|fünf|sechs|acht|neun|zehn) (?:\p{L}+ )?(?:container|modulen?)/iu.exec(s);
    if (word) return WORDS[word[1].toLowerCase()];
    if (/\bduo|doppel|2er/i.test(s)) return 2;
    if (/\b3er\b/i.test(s)) return 3;
  }
  return 1;
}

// "Preis ab 400 € pro Container" beats the headline price.
export const unitPrice = (price, title, text = '') => {
  const each = /(?:ab )?(\d[\d.]*) ?€ (?:pro|je|\/) ?(?:stück|container|modul)/i.exec(text)?.[1];
  if (each) return Number(each.replace(/\./g, ''));
  return price ? Math.round(price / unitCount(title, text)) : null;
};

const isUsedOffice = (c) =>
  OFFICE.test(c.title) && !NOT_SOLD_USED.test(c.title) && !NEW_GOODS.test(`${c.title} ${c.text}`);

// One price per place: dealers repeat the same advert dozens of times.
const perPlace = (cards, price) => {
  const best = new Map();
  for (const c of cards) {
    const key = c.location ?? c.id;
    if (!best.has(key) || price(c) < price(best.get(key))) best.set(key, c);
  }
  return [...best.values()];
};

export function marketPrices(cards, wanted, rents, a = CONTAINERS) {
  const single = perPlace(
    cards.filter(
      (c) =>
        isUsedOffice(c) &&
        c.price_eur >= 700 &&
        c.price_eur < 9000 &&
        unitCount(c.title, c.text) === 1 &&
        !JOINED.test(c.title) &&
        !/herrichten|bastler/i.test(c.title),
    ),
    (c) => c.price_eur,
  );
  // Joke prices such as 1 € or 123.456 € say nothing.
  const budgets = wanted
    .filter(
      (c) =>
        /suche|gesucht/i.test(c.title) &&
        /büro|wohn|bau|mannschaft/i.test(c.title) &&
        !/doppel|transport|duo|firma/i.test(c.title) &&
        c.price_eur >= 500 &&
        c.price_eur <= 8000,
    )
    .map((c) => c.price_eur);
  const seekers = wanted.filter(
    (c) =>
      /suche|gesucht/i.test(c.title) &&
      /büro|wohn|mannschaft/i.test(c.title) &&
      !/transport|fahrer|demontage|firma|dichtgummi/i.test(c.title) &&
      c.age_days <= 30,
  ).length;
  const rent = rents
    .filter(
      (c) =>
        /miet/i.test(c.title) && OFFICE.test(c.title) && c.price_eur >= 60 && c.price_eur <= 500,
    )
    .map((c) => c.price_eur);
  const asked = single.map((c) => c.price_eur);
  const enough = asked.length >= a.min_offers;
  const planned = enough
    ? Math.min(
        quantile(asked, 0.25) * a.asked_to_paid,
        budgets.length >= 3 ? quantile(budgets, 0.5) : Infinity,
      )
    : null;
  return {
    offers: asked.length,
    asked_quarter_eur: quantile(asked, 0.25),
    asked_median_eur: quantile(asked, 0.5),
    budgets_eur: budgets.sort((x, y) => x - y),
    seekers_30_days: seekers,
    rent_eur: rent.sort((x, y) => x - y),
    sale_eur: planned && Math.round(planned),
  };
}

// Highest price per unit: margin in the plan, no loss in the bad case, hours paid in both.
export function highestPrice(sale, { joined = false, open = false } = {}, a = CONTAINERS) {
  // A unit that lacks a wall needs one before anybody buys it on its own.
  const material = a.material_eur + (open ? 400 : 0);
  const hours = a.hours + (joined ? 4 : 0) + (open ? 10 : 0);
  const fixed = a.haul_eur + (joined ? a.dismantle_eur : 0) + material + a.yard_eur;
  const work = hours * a.hourly_eur;
  const net = (s) => s * (1 - a.liability_share) - work;
  const plan = net(sale) / (1 + a.margin_share) - fixed;
  const stress = net(sale * a.stress_share) - fixed;
  const floor = (n) => Math.max(0, Math.floor(n / 10) * 10);
  return {
    max_eur: floor(plan),
    safe_eur: floor(Math.min(plan, stress)),
    fixed_eur: fixed,
    work_eur: work,
  };
}

export function judgeOffer(offer, market, a = CONTAINERS) {
  const text = `${offer.title} ${offer.text ?? ''}`;
  const units = unitCount(offer.title, offer.text);
  const each = unitPrice(offer.price_eur, offer.title, offer.text);
  const joined = JOINED.test(text) && !/einzelverkauf/i.test(text);
  const open = OPEN_SIDES.test(text) && !/einzelverkauf/i.test(text);
  if (!market.sale_eur || !each)
    return { ...offer, units, each_eur: each, verdict: 'nicht prüfbar' };
  const limit = highestPrice(market.sale_eur, { joined, open }, a);
  const gain = (sale) =>
    Math.round(sale * (1 - a.liability_share) - limit.work_eur - limit.fixed_eur - each);
  return {
    ...offer,
    units,
    each_eur: each,
    joined,
    open_sides: open,
    limit,
    gain_eur: gain(market.sale_eur),
    bad_gain_eur: gain(market.sale_eur * a.stress_share),
    invest_each_eur: each + limit.fixed_eur,
    verdict: each <= limit.safe_eur ? 'besteht' : each <= limit.max_eur ? 'knapp' : 'abgelehnt',
  };
}

export async function findContainers({ fetcher, pauseMs = 250, seen = [] } = {}) {
  const options = { workers: 3, pauseMs, ...(fetcher && { fetcher }) };
  const [ads, awards, lists] = await Promise.all([
    readPages(
      [
        ...[...SELL_TERMS, ...WANTED_TERMS, ...RENT_TERMS].map((t) => adURL(t)),
        ...DEEP_TERMS.flatMap((t) => PAGES.map((n) => adURL(t, n))),
      ],
      classifiedCards,
      options,
    ),
    readPages([AWARDS_URL], vebegAwardedPricesPage, options),
    readPages(
      [1280, 1290].map((g) => vebegGroupURL(g, { all: true })),
      vebegListPage,
      options,
    ),
  ]);
  const of = (terms) =>
    withAge([
      ...new Map(
        ads.pages
          .filter((p) => terms.some((t) => [1, ...PAGES].some((n) => p.url === adURL(t, n))))
          .flatMap((p) => p.value)
          .map((c) => [c.id, c]),
      ).values(),
    ]);
  const cards = of(SELL_TERMS);
  const market = marketPrices(cards, of(WANTED_TERMS), of(RENT_TERMS));
  const used = cards.filter(isUsedOffice);
  const cheap = used.filter(
    (c) =>
      c.price_eur == null ||
      (c.price_eur <= 30_000 &&
        unitPrice(c.price_eur, c.title, c.text) <= (market.sale_eur ?? 2000)),
  );
  const details = await readPages(
    cheap.map((c) => c.url),
    classifiedOffer,
    options,
  );
  const known = new Set(seen);
  const offers = cheap
    .flatMap((c) => {
      const d = details.pages.find((p) => p.url === c.url)?.value;
      if (!d || d.unavailable) return [];
      if (
        NEW_GOODS.test(d.text) ||
        FURNITURE.test(d.text) ||
        /zur miete an|nur zur miete/i.test(d.text)
      )
        return [];
      const { id, url, title, price_eur, location, age_days } = c;
      return [
        judgeOffer(
          { id, url, title, price_eur, location, age_days, text: d.text, new: !known.has(id) },
          market,
        ),
      ];
    })
    .sort((x, y) => (y.gain_eur ?? -1e9) - (x.gain_eur ?? -1e9));
  const building = /containeranlage|bürocontainer|wohncontainer|raumcontainer/i;
  return {
    today: new Date().toISOString().slice(0, 10),
    read: cards.length,
    market,
    limits: market.sale_eur && {
      single: highestPrice(market.sale_eur),
      joined: highestPrice(market.sale_eur, { joined: true }),
    },
    offers,
    awards: (awards.pages[0]?.value.records ?? [])
      .filter((r) => building.test(r.description))
      .map((r) => ({ ...r, url: lotURL(r.lot_number) })),
    lots: lists.pages
      .flatMap((p) => p.value.candidates)
      .filter((c) => building.test(c.title) && !c.expired && c.lot_number)
      .map((c) => ({
        title: c.title,
        location: c.location,
        deadline: c.auction_label,
        url: lotURL(c.lot_number),
      })),
    errors: [...ads.errors, ...awards.errors, ...lists.errors, ...details.errors],
  };
}

const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const cell = (s) => String(s ?? '–').replace(/\|/g, '/');

export function containersMarkdown({ today, read, market, limits, offers, awards, lots, errors }) {
  const good = offers.filter((o) => ['besteht', 'knapp'].includes(o.verdict));
  const fresh = good.filter((o) => o.new);
  const out = [
    `# Gebrauchte Büro- und Wohncontainer, ${today}`,
    '',
    fresh.length
      ? `**NEUE TREFFER: ${fresh.length}**`
      : `**KEINE NEUEN TREFFER**${good.length ? `, ${good.length} schon bekannt` : ''}`,
    '',
    `Gelesen: ${read} Anzeigen. Einzelne gebrauchte Container kosten im günstigsten Viertel ${eur(market.asked_quarter_eur)}, in der Mitte ${eur(market.asked_median_eur)} (${market.offers} Orte). Kaufgesuche nennen ${market.budgets_eur.map(eur).join(', ') || 'keine Preise'}; in den letzten 30 Tagen kamen ${market.seekers_30_days} Gesuche. Mieten: ${market.rent_eur.map(eur).join(', ') || 'nicht gelesen'} im Monat.`,
    '',
  ];
  if (limits)
    out.push(
      `Geplanter Verkauf: ${eur(market.sale_eur)} je Container. **Höchstpreis je Container: ${eur(limits.single.safe_eur)}** ohne Verlust im schlechten Fall, ${eur(limits.single.max_eur)} im Plan. Aus einer zusammengebauten Anlage: ${eur(limits.joined.safe_eur)} und ${eur(limits.joined.max_eur)}. Eingerechnet sind Kran-Lkw, Material, Stellfläche und 25 € je Arbeitsstunde.`,
      '',
    );
  out.push(
    '`besteht`: kein Verlust im schlechten Fall. `knapp`: Gewinn nur im Plan, vorher handeln. Der Preis „ab“ gilt für das schlechteste Stück.',
    '',
    '| Urteil | Angebot | Ort | Alter | Stück | je Stück | Einsatz je Stück | Gewinn Plan | schlecht |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...offers
      .slice(0, 30)
      .map(
        (o) =>
          `| ${o.verdict}${o.new ? ' NEU' : ''} | [${cell(o.title)}](${o.url})${o.open_sides ? ' (offene Seiten)' : ''} | ${cell(o.location)} | ${o.age_days ?? '–'} T | ${o.units} | ${eur(o.each_eur)} | ${eur(o.invest_each_eur)} | ${eur(o.gain_eur)} | ${eur(o.bad_gain_eur)} |`,
      ),
    '',
  );
  if (lots.length)
    out.push(
      '## Offene Lose bei VEBEG (nur für Gewerbetreibende)',
      '',
      ...lots.map(
        (l) => `- [${cell(l.title)}](${l.url}), ${cell(l.location)}, bis ${cell(l.deadline)}`,
      ),
      '',
    );
  if (awards.length)
    out.push(
      '## Bezahlt bei VEBEG in den letzten zehn Wochen, mit 19 % Steuer',
      '',
      ...awards.map((r) => `- [${cell(r.description)}](${r.url}): ${eur(r.gross_eur)}`),
      '',
    );
  if (errors.length) out.push('## Fehler', '', ...errors.map((e) => `- ${e.url}: ${e.error}`), '');
  return out.join('\n');
}
