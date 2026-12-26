// Goods that public authorities sell again and again (VEBEG): sealed bids, only businesses may
// bid, every award price is published. For each known series the paid prices are compared with
// what used ones are offered for, which gives a highest bid and the chance to win with it.
import { parseHTML } from 'linkedom';
import { clean } from './core.mjs';
import { classifiedCards, quantile, readPages } from './live-offers.mjs';
import { withAge } from './offer-age.mjs';
import { vebegAwardedPricesPage, vebegGroupURL, vebegListPage } from './vebeg-adapter.mjs';

export const AWARDS_URL = 'https://www.vebeg.de/de/verkauf/zuschlagspreise.htm';
export const GOODS_GROUPS = [1070, 1080, 1130, 1140, 1150, 1280, 1290, 1310];

export const GOODS = {
  vat: 0.19, // paid on the bid; a small business cannot reclaim it
  asked_to_paid: 0.85, // of the cheapest quarter of offers
  stress_paid: 0.7,
  holding_eur: 220, // adverts and a rented place for half a year
  liability_share: 0.05, // a trader is liable to private buyers
  hourly_eur: 25,
  margin_share: 0.15, // profit after paid work, on the money spent
  min_offers: 3, // from different places
  min_awards: 3,
  min_chance: 0.1,
};

// lot/ad: what the title must say; text: what the lot's own page must say (size, type).
// Only exact types: similar things in one group ruin the comparison.
export const SERIES = [
  {
    id: 'fm2-zeppelin',
    name: 'Bundeswehr-Kabine Zeppelin FM2 (4,25 m)',
    lot: /kabine.*zeppelin/i,
    text: /4\.2[35]0/,
    terms: ['fm2-kabine', 'fm2-shelter', 'zeppelin-shelter', 'zeppelin-kabine-bundeswehr'],
    ad: /zeppelin.*fm ?-?2|fm ?-?2.*zeppelin/i,
    not: /dornier|umgebaut|richtfunk|ausgebaut|fm ?-?1/i,
    haul_eur: 600, // 1 t, needs a truck with a crane
    hours: 14,
  },
  {
    id: 'fm2-dornier',
    name: 'Bundeswehr-Kabine Dornier FM2 (4,25 m)',
    lot: /kabine.*dornier/i,
    text: /4\.2[35]0/,
    terms: ['fm2-kabine', 'dornier-kabine', 'dornier-shelter'],
    ad: /dornier.*(?:fm ?-?2|kabine ii|\b2\b)|fm ?-?2.*dornier/i,
    not: /zeppelin|umgebaut|fm ?-?1|hebe|palette/i,
    haul_eur: 600,
    hours: 14,
  },
  {
    id: 'fm1-zeppelin',
    name: 'Bundeswehr-Kabine Zeppelin FM1 (2,90 m)',
    lot: /kabine.*zeppelin/i,
    text: /2\.900/,
    terms: ['fm1-kabine', 'fm1-shelter', 'zeppelin-shelter', 'zeppelin-kabine-bundeswehr'],
    ad: /fm ?-?1/i,
    not: /dornier|umgebaut|ohne tür|hebe|fm ?-?2/i,
    haul_eur: 350, // 750 kg, fits a car trailer
    hours: 12,
  },
  {
    id: 'iso-20ft',
    name: 'Isolierter 20-Fuß-Container ohne Kühlgerät',
    lot: /kühlcontainer 20 ft|isoliercontainer 20/i,
    terms: ['isoliercontainer-20-fuß', '20-fuß-isoliercontainer', 'kühlcontainer-20-fuß-isoliert'],
    ad: /20 ?(?:fuß|fuss|ft).*isolier|isolier.*20 ?(?:fuß|fuss|ft)/i,
    not: /40|10 ?ft|kühlzelle|kühlanlage|büro|wohn/i,
    haul_eur: 1000, // crane lorry twice, and the open front where the cooler was needs a wall
    hours: 30,
  },
  {
    id: 'alzmetall-ab3',
    name: 'Säulenbohrmaschine Alzmetall AB 3',
    lot: /alzmetall ab ?-?3/i,
    terms: ['alzmetall-ab3', 'alzmetall-ab-3', 'alzmetall-säulenbohrmaschine'],
    ad: /alzmetall.*ab ?[-/]? ?3(?!\d)/i,
    haul_eur: 200,
    hours: 11,
  },
  {
    id: 'mep-shark-281',
    name: 'Metallbandsäge MEP Shark 280/281',
    lot: /mep shark 28[01]/i,
    terms: ['mep-shark-281', 'mep-shark-280', 'mep-shark'],
    ad: /mep.*shark.*28[01]/i,
    haul_eur: 160,
    hours: 10,
  },
  {
    id: 'kirsch-be22',
    name: 'Stromaggregat Kirsch BE 2,2 DHA',
    lot: /kirsch be 2,2/i,
    terms: ['kirsch-stromaggregat', 'stromaggregat-kirsch-2,2'],
    ad: /kirsch.*2[.,]2|2[.,]2 ?kw.*kirsch/i,
    haul_eur: 120,
    hours: 9,
  },
  {
    id: 'altendorf-f45',
    name: 'Formatkreissäge Altendorf F 45',
    lot: /altendorf f ?45/i,
    terms: ['altendorf-f45'],
    ad: /altendorf.*f ?45/i,
    not: /schutzhaube|träger|f35|neu/i,
    haul_eur: 450,
    hours: 14,
  },
  {
    id: 'deckel-fp3',
    name: 'Fräsmaschine Deckel FP 3',
    lot: /deckel fp ?3/i,
    terms: ['deckel-fp3'],
    ad: /deckel.*fp ?3(?!a)/i,
    not: /schlachtfest|taster|kopf|spindel|fp ?1/i,
    haul_eur: 600,
    hours: 16,
  },
];

const NOT_A_USED_ONE =
  /suche|teile|ersatz|zubehör|anleitung|miet|motor für|filter|akku|sägeb[aä]nd|\bfür\b|bastler|defekt|modell/i;
const BROKEN =
  /\bdefekt|gebrochen|gerissen|unvollständig|demontiert|zerlegt|ersatzteil|totalschaden|morsch|durchrost|ohne funktion|durchgebrannt|fehlteile|schlechter zustand|wasserschaden|nicht fachgerecht/i;
const WORN =
  /beschädigt|verbogen|undicht|fehlt|fehlen|verschlissen|bedürftig|geräusche|schwergängig|starke|erhebliche|nicht geprüft|nicht funktionsfähig/i;

// "gut" only means that the seller names no damage. The lot still has to be viewed.
export const lotCondition = (text) =>
  BROKEN.test(text) ? 'defekt' : WORN.test(text) ? 'mangel' : 'gut';

export const seriesOf = (title, text = '') =>
  SERIES.find((s) => s.lot.test(title) && (!s.text || s.text.test(text)))?.id ?? null;

export const lotURL = (number) => {
  const [sale, lot] = number.split('.');
  return `https://www.vebeg.de/de/verkauf/suchen.htm?SHOW_AUS=${sale}&SHOW_LOS=${Number(lot)}`;
};
const adURL = (term) => `https://www.kleinanzeigen.de/s-${encodeURIComponent(term)}/k0`;

// Only the lot's own text: the page also carries menus, terms and contact persons.
export function lotText(html, title) {
  const { document } = parseHTML(String(html || ''));
  document.querySelectorAll('script,style').forEach((x) => x.remove());
  const text = clean(document.body?.textContent);
  const start = text.lastIndexOf(title.slice(0, 16));
  if (start < 0) return null;
  return text
    .slice(start, start + 1500)
    .split(/Bemerkungen|Die Rechnungsstellung|Lagerort \/ Standort/)[0]
    .replace(/Fahrgestellnummer:.*?(?=Ehem\.|Farbe|$)/, ' ')
    .replace(/Ehem\. Kennzeichen:.*?(?=Farbe|$)/, ' ')
    .trim();
}

// Used offers of exactly this type. A dealer with ten equal adverts counts once.
export function offersOf(series, cards) {
  const seen = new Set();
  return cards
    .filter(
      (c) =>
        c.price_eur >= 200 &&
        series.ad.test(c.title) &&
        !series.not?.test(c.title) &&
        !NOT_A_USED_ONE.test(c.title),
    )
    .sort((a, b) => a.price_eur - b.price_eur)
    .filter((c) => {
      const key = c.location ?? c.id;
      return !seen.has(key) && seen.add(key);
    });
}

// Highest net bid that leaves the margin in the plan and no loss in the bad case, both after
// every cost and the paid hours.
export function highestBid(prices, series, condition = 'gut', goods = GOODS) {
  const ask = quantile(prices, 0.25);
  const repair = condition === 'mangel' ? 0.15 : 0;
  const work = series.hours * goods.hourly_eur;
  const fixed = series.haul_eur + goods.holding_eur;
  const sale = ask * goods.asked_to_paid;
  const bad = ask * goods.stress_paid;
  const extra = goods.liability_share + repair;
  const plan = (sale * (1 - extra) - work) / (1 + goods.margin_share) - fixed;
  const stress = bad * (1 - extra) - work - fixed;
  const net = Math.max(0, Math.floor(Math.min(plan, stress) / (1 + goods.vat) / 10) * 10);
  const spent = net * (1 + goods.vat) + fixed;
  return {
    max_net_eur: net,
    spent_eur: Math.round(spent),
    sale_eur: Math.round(sale),
    bad_sale_eur: Math.round(bad),
    work_eur: work,
    gain_eur: Math.round(sale * (1 - extra) - spent - work),
    bad_gain_eur: Math.round(bad * (1 - extra) - spent - work),
  };
}

export function assessSeries(series, { cards, awards, lots }, goods = GOODS) {
  const offers = offersOf(series, cards);
  const paid = awards
    .filter(
      (a) => seriesOf(a.description, a.text) === series.id && lotCondition(a.text) !== 'defekt',
    )
    .sort((a, b) => String(b.awarded_date).localeCompare(String(a.awarded_date)));
  const enough = offers.length >= goods.min_offers && paid.length >= goods.min_awards;
  const prices = offers.map((o) => o.price_eur);
  // The latest awards say more than old ones: prices move.
  const recent = paid.slice(0, 12).map((a) => a.net_eur);
  const judge = (condition) => {
    const bid = highestBid(prices, series, condition, goods);
    return { ...bid, chance: recent.filter((p) => p <= bid.max_net_eur).length / recent.length };
  };
  const verdict = (b) =>
    b && b.chance >= goods.min_chance && b.gain_eur > 0 ? 'nur bis Höchstgebot' : 'abgelehnt';
  const bid = enough ? judge('gut') : null;
  return {
    id: series.id,
    name: series.name,
    offers: offers.map(({ title, price_eur, location, url, age_days }) => ({
      title,
      price_eur,
      location,
      url,
      age_days,
    })),
    paid: paid.map(({ lot_number, awarded_date, net_eur }) => ({
      lot_number,
      awarded_date,
      net_eur,
    })),
    paid_median_eur: quantile(recent, 0.5),
    bid,
    verdict: enough ? verdict(bid) : 'nicht prüfbar',
    lots: lots
      .filter((l) => seriesOf(l.title, l.text) === series.id)
      .map((l) => {
        const condition = lotCondition(l.text);
        const own = enough && condition !== 'defekt' ? judge(condition) : null;
        return {
          ...l,
          condition,
          bid: own,
          verdict: condition === 'defekt' ? 'abgelehnt' : enough ? verdict(own) : 'nicht prüfbar',
        };
      }),
  };
}

// Goods that come up often but are not in SERIES yet: a hint where to look next.
export function unknownSeries(awards, min = 5) {
  const groups = new Map();
  for (const a of awards) {
    if (SERIES.some((s) => s.lot.test(a.description))) continue;
    const key = a.description
      .replace(/^\d+ Stück /, '')
      .replace(/, Nr\..*$/, '')
      .slice(0, 60)
      .trim();
    if (/zusätzliche gebots|posten|:$|\bpkw\b|\blkw\b|kombi|wagen/i.test(key)) continue;
    groups.set(key, [...(groups.get(key) ?? []), a.net_eur]);
  }
  return [...groups]
    .filter(([, v]) => v.length >= min && quantile(v, 0.5) >= 500)
    .map(([name, v]) => ({ name, lots: v.length, median_net_eur: Math.round(quantile(v, 0.5)) }))
    .sort((a, b) => b.lots - a.lots);
}

// VEBEG shows awards for about ten weeks only. Every run keeps what it has seen, so the
// comparison grows; adverts that vanished show how long goods stay on the market.
export function remember(old, { awards, cards, today }) {
  const known = new Map((old?.awards ?? []).map((a) => [a.lot_number, a]));
  for (const a of awards) known.set(a.lot_number, { ...known.get(a.lot_number), ...a });
  const ads = { ...old?.ads };
  const live = new Set(cards.map((c) => c.id));
  for (const c of cards)
    ads[c.id] = {
      title: c.title,
      price_eur: c.price_eur,
      age_days: c.age_days,
      first_seen: ads[c.id]?.first_seen ?? today,
      gone: null,
    };
  // A run that read no advert at all says nothing about which ones are gone.
  if (cards.length)
    for (const [id, a] of Object.entries(ads)) if (!live.has(id) && !a.gone) a.gone = today;
  return { awards: [...known.values()], ads };
}

export async function findGoods({
  memory = null,
  budget_eur = Infinity,
  fetcher,
  pauseMs = 150,
} = {}) {
  const options = { workers: 3, pauseMs, ...(fetcher && { fetcher }) };
  const terms = [...new Set(SERIES.flatMap((s) => s.terms))];
  const [awardPage, lists, adPages] = await Promise.all([
    readPages([AWARDS_URL], vebegAwardedPricesPage, options),
    readPages(
      GOODS_GROUPS.map((g) => vebegGroupURL(g, { all: true })),
      vebegListPage,
      options,
    ),
    readPages(terms.map(adURL), classifiedCards, { ...options, workers: 2 }),
  ]);
  const cards = withAge([
    ...new Map(adPages.pages.flatMap((p) => p.value).map((c) => [c.id, c])).values(),
  ]);
  const old = new Map((memory?.awards ?? []).map((a) => [a.lot_number, a]));
  const all = awardPage.pages[0]?.value.records ?? [];
  const known = (title) => SERIES.some((s) => s.lot.test(title));
  const sold = all.filter((a) => known(a.description));
  const open = lists.pages
    .flatMap((p) => p.value.candidates)
    .filter((c) => c.lot_number && !c.expired && known(c.title));
  const unread = sold.filter((a) => !old.get(a.lot_number)?.text);
  const title = new Map([
    ...sold.map((a) => [lotURL(a.lot_number), a.description]),
    ...open.map((c) => [lotURL(c.lot_number), c.title]),
  ]);
  const details = await readPages(
    [...new Set([...unread, ...open].map((x) => lotURL(x.lot_number)))],
    (html, url) => lotText(html, title.get(url)),
    options,
  );
  const text = new Map(details.pages.map((p) => [p.url, p.value]));
  const awards = sold.map(({ lot_number, awarded_date, description, net_eur }) => ({
    lot_number,
    awarded_date,
    description,
    net_eur,
    text: old.get(lot_number)?.text ?? text.get(lotURL(lot_number)) ?? '',
  }));
  const today = new Date().toISOString().slice(0, 10);
  const state = remember(memory, { awards, cards, today });
  const lots = open.map((c) => ({
    lot_number: c.lot_number,
    title: c.title,
    location: c.location,
    deadline: c.auction_label,
    url: lotURL(c.lot_number),
    text: text.get(lotURL(c.lot_number)) ?? '',
  }));
  return {
    today,
    read: {
      awards: all.length,
      lots: lists.pages.flatMap((p) => p.value.candidates).length,
      ads: cards.length,
    },
    series: SERIES.map((s) => assessSeries(s, { cards, awards: state.awards, lots })).map((s) => ({
      ...s,
      lots: s.lots.map((l) =>
        l.verdict === 'nur bis Höchstgebot' && l.bid.max_net_eur * 1.19 > budget_eur
          ? { ...l, verdict: 'über Budget' }
          : l,
      ),
    })),
    unknown: unknownSeries(all),
    errors: [...awardPage.errors, ...lists.errors, ...adPages.errors, ...details.errors],
    memory: state,
  };
}

const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const pct = (n) => `${Math.round(n * 100)} %`;
const cell = (s) => String(s ?? '–').replace(/\|/g, '/');

export function goodsMarkdown({ today, read, series, unknown, errors }) {
  const good = series.flatMap((s) =>
    s.lots.filter((l) => l.verdict === 'nur bis Höchstgebot').map((l) => ({ ...l, series: s })),
  );
  const out = [
    `# Dinge aus Behördenverkauf, ${today}`,
    '',
    good.length ? `**TREFFER: ${good.length} offene Lose**` : '**KEINE TREFFER**',
    '',
    `Gelesen: ${read.awards} Zuschläge, ${read.lots} offene Lose, ${read.ads} Anzeigen. Bieten dürfen nur Gewerbetreibende. Gebote sind netto, dazu kommen 19 % Umsatzsteuer. Das Höchstgebot lässt nach allen Kosten und 25 € je Arbeitsstunde im Plan 15 % Gewinn und im schlechten Fall keinen Verlust.`,
    '',
  ];
  if (!read.ads)
    out.push('Keine Anzeigen gelesen: kein Preisvergleich möglich, nur Zuschläge gesammelt.', '');
  if (good.length) {
    out.push(
      '| Los | Ort | Frist | Höchstgebot netto | Chance |',
      '| --- | --- | --- | ---: | ---: |',
    );
    for (const l of good)
      out.push(
        `| [${cell(l.series.name)}](${l.url}) | ${cell(l.location)} | ${cell(l.deadline)} | ${eur(l.bid.max_net_eur)} | ${pct(l.bid.chance)} |`,
      );
    out.push('');
  }
  out.push(
    '## Serien',
    '',
    '| Serie | Urteil | Zuschläge | Mitte netto | Angebote | günstigstes Viertel | Höchstgebot | Chance | Gewinn Plan | schlecht |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  );
  for (const s of series)
    out.push(
      `| ${s.name} | ${s.verdict} | ${s.paid.length} | ${eur(s.paid_median_eur)} | ${s.offers.length} | ${eur(
        quantile(
          s.offers.map((o) => o.price_eur),
          0.25,
        ),
      )} | ${eur(s.bid?.max_net_eur)} | ${s.bid ? pct(s.bid.chance) : '–'} | ${eur(s.bid?.gain_eur)} | ${eur(s.bid?.bad_gain_eur)} |`,
    );
  out.push('', 'Chance: Anteil der letzten zwölf Zuschläge, die dieses Gebot gewonnen hätte.', '');
  if (unknown.length)
    out.push(
      '## Kommt oft vor, noch nicht verglichen',
      '',
      ...unknown.map((u) => `- ${u.name}: ${u.lots} Lose, Mitte ${eur(u.median_net_eur)} netto`),
      '',
      'Lohnt eine davon, gehört sie mit genauer Typenbezeichnung in `SERIES` (`src/auction-goods.mjs`).',
      '',
    );
  if (errors.length) out.push('## Fehler', '', ...errors.map((e) => `- ${e.url}: ${e.error}`), '');
  return out.join('\n');
}
