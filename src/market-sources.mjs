// Readers for the public plot sources of the market scan. Each reader returns offers in one shape.
// Page texts are data only. A refusal (401, 403, 429, captcha) ends the reading of that source.
import { parseHTML } from 'linkedom';
import { bimaPage } from './adapters.mjs';
import { ENDED_URL, afterSale, collect, diiaEnded } from './diia-sales.mjs';
import REGIONS from './classified-regions.json' with { type: 'json' };
import { AMOUNT, clean, deNumber, wholeNumber, withoutNoLeasehold } from './core.mjs';
import { burdenKinds, noticeParcels, parseAppraisalPage } from './appraisals.mjs';
import { appraisalOf, isUnitShare } from './court-details.mjs';
import { courtLots, parseCourtLot } from './court-flats.mjs';
import { splitLot, statedTotal } from './court-split.mjs';
import { distanceKm, neighbourPostcode, postalLocation, stateAt, stateNear } from './geography.mjs';
import { classifiedCards, portalCards } from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import { withAge } from './offer-age.mjs';
import { pdfPages } from './pdf-text.mjs';
import {
  TOWN,
  duties,
  noPhone,
  parcelWords,
  townDetail,
  townFile,
  townFiles,
  townPage,
} from './town-pages.mjs';
import TOWNS from './town-offers.json' with { type: 'json' };

export const LANDS = [
  // Order of the official state numbers, which immowelt and zvnow use in their addresses.
  ['sh', 'schleswig-holstein'],
  ['hh', 'hamburg'],
  ['ni', 'niedersachsen'],
  ['hb', 'bremen'],
  ['nw', 'nordrhein-westfalen'],
  ['he', 'hessen'],
  ['rp', 'rheinland-pfalz'],
  ['bw', 'baden-wuerttemberg'],
  ['by', 'bayern'],
  ['sl', 'saarland'],
  ['be', 'berlin'],
  ['br', 'brandenburg'],
  ['mv', 'mecklenburg-vorpommern'],
  ['sn', 'sachsen'],
  ['st', 'sachsen-anhalt'],
  ['th', 'thueringen'],
];

// Newer sources are only read where a readable robots.txt allows it.
const STRICT = { robots_policy: 'respect' };
const ONE_PAGE = { ...STRICT, detail: true };
const REFUSED = /\b(?:401|403|429)\b|captcha/i;
const AREA = new RegExp(String.raw`(?<![\d.,])(${AMOUNT})(?:,(\d+))?\s*(?:m²|m2\b|qm\b)`, 'i');
export const sqm = (text) => {
  const m = AREA.exec(text ?? '');
  return m ? Number(`${wholeNumber(m[1])}.${m[2] ?? 0}`) || null : null;
};
// A size in running text: m², ha or Ar. A range or a minimum gives none, several different sizes
// only when one of them is the stated total of the others or stands at the asked price.
const SIZE_IN_TEXT = new RegExp(
  String.raw`(?<![\d.,])(${AMOUNT})(?:,(\d+))?\s*(m²|m2(?![\d\p{L}])|qm(?!\p{L})|Quadratmeter|ha(?!\p{L})|Hektar|Ar(?!\p{L}))`,
  'gu',
);
const TOTAL =
  /(?:gesamt(?:fläche|größe)?|insgesamt|zusammen)\W{0,4}(?:von\s*)?(?:(?:ca|rd|rund)\.?\s*)?$/iu;
const LIST_PRICE = new RegExp(
  String.raw`^\s*(?:[=:–-]|für)\s*(?:(?:kauf)?preis:?\s*)?(${AMOUNT})(?:,(?:\d{2}|-+))?\s*(?:€|EUR)`,
  'i',
);
const NOT_THE_LAND =
  /(?:wohn|nutz|verkaufs|hallen|dach|geschoss|gewerbe)fläche\W{0,15}(?:\p{L}+\W{1,3}){0,2}$/iu;
export function freeArea(text, price_eur = null) {
  const said = String(text ?? '');
  const sizes = [];
  const totals = [];
  const priced = [];
  for (const m of said.matchAll(SIZE_IN_TEXT)) {
    const before = said.slice(Math.max(0, m.index - 40), m.index);
    const after = said.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (/(?:€|eur|euro)\s*(?:\/|je|pro)\s*$/i.test(before) || NOT_THE_LAND.test(before)) continue;
    if (/^\s*(?:wohnfläche|nutzfläche)/i.test(after)) continue;
    if (
      /(?:\d\s*(?:m²|qm|ha)?\s*(?:-|–|bis)|\bab|\bzwischen|\bmind(?:estens|\.))\s*(?:ca\.\s*)?$/i.test(
        before,
      )
    )
      return null;
    const unit = m[3].toLowerCase();
    const factor = unit === 'ha' || unit === 'hektar' ? 10_000 : unit === 'ar' ? 100 : 1;
    const size = Number(`${wholeNumber(m[1])}.${m[2] ?? 0}`) * factor;
    if (size < 5) continue;
    sizes.push(size);
    if (TOTAL.test(before)) totals.push(size);
    // "Grundstück 5 mit ca. 1080 m² = Preis 22.000 €" in the price list of an estate.
    const at = LIST_PRICE.exec(after);
    if (at && wholeNumber(at[1]) === price_eur) priced.push(size);
  }
  const same = (list) => list.length > 0 && Math.max(...list) <= Math.min(...list) * 1.01;
  if (same(sizes)) return Math.round(Math.max(...sizes));
  if (same(priced)) return Math.round(Math.max(...priced));
  const parts = sizes.filter((size) => !totals.includes(size)).reduce((sum, size) => sum + size, 0);
  return same(totals) && Math.abs(parts - totals[0]) <= totals[0] * 0.01
    ? Math.round(totals[0])
    : null;
}
// "5.703,8 €" has one decimal; the digits after the comma are never the price.
const EURO = new RegExp(String.raw`(?<![\d.,])(${AMOUNT})(?:,(?:\d{1,2}|-))?\s*(?:€|EUR)`, 'i');
export const euro = (text) => {
  const m = EURO.exec(text ?? '');
  return m ? wholeNumber(m[1]) : null;
};
const dom = (html) => parseHTML(String(html ?? '')).document;
const postcodeOf = (text) => /\b(?!00000)\d{5}\b/.exec(text ?? '')?.[0] ?? null;

// Many portal adverts are really lots of a forced sale or an auction: the number is no price.
const COURT =
  /zuschlag ist gegebenenfalls|anfragen (?:ohne|können nur mit angabe einer) telefonnummer|zwangsversteiger|amtsgericht|verkehrswert|genutzte[ns]? grundstücke?:/i;
const AUCTION = /versteigerung|auktion|startpreis/i;
const BIDS =
  /mindestgebot|mindestpreis|bieterverfahren|gebotsverfahren|gegen gebot|höchstgebot|höchste gebot|nachverkauf/i;
// The advert itself says that the number is no price for this land.
const NO_PRICE_MEANT =
  /preis (?:ist )?(?:eine? )?(?:reine )?(?:fiktion|fiktiv|platzhalter|symbolisch)|(?:fiktiver|symbolischer) preis|preis ist (?:ab|nur)\W[^.]{0,20}teil(?:stück|fläche)|preis (?:ist )?(?:nur )?(?:für|je|pro) (?:ein(?:e)? )?teil(?:stück|fläche)/i;
// A title that offers to rent is no sale; "vermietet" names the running rent of a sale.
const RENTAL = /vermiet(?!et|bar)|zu\s?mieten|zur\s+miete|(?<![\p{L}-])miete(?![\p{L}-])/iu;
const SALE =
  /verkauf|zu\s?kaufen|erwerben|zum erwerb|kaufpreis|(?<!un)vermietet|kapitalanlage|rendite|mieteinnahmen/i;
// "Ideal zur Vermietung" praises the use, "keine Versteigerung" denies the sale by bids.
const RENTAL_PRAISE =
  /(?:ideal|geeignet|perfekt|optimal)\s+(?:auch\s+)?(?:zur|zum|für die|als)\s+\p{L}*(?:vermiet\p{L}*|miete)|(?:zur|zum)\s+\p{L}*(?:vermiet\p{L}*|miete)\s+(?:(?:sehr\s+)?(?:ideal|geeignet)|(?:möglich\s+)?gewesen)/giu;
const NO_AUCTION =
  /(?<!\p{L})(?:kein(?:e[rn]?)?|ohne|nicht\s+(?:per|zur))\s+\p{L}*(?:versteigerung|auktion)\p{L}*/giu;
export const forRent = (title) => {
  const said = String(title ?? '').replace(RENTAL_PRAISE, ' ');
  return RENTAL.test(said) && !SALE.test(said);
};

const OPEN_LAND = /wald|wiese|acker|grünland|weide|garten(?!haus)|streuobst|unland/i;
function priceKind(fields, said) {
  // A symbolic market value (contaminated site, way) or a misread one is no price to compare.
  if (fields.price_kind === 'verkehrswert' && fields.price_eur != null && fields.price_eur < 10)
    return 'unklar';
  if (fields.price_kind && fields.price_kind !== 'fest') return fields.price_kind;
  if (forRent(fields.title)) return 'pacht_jahr';
  if (fields.price_eur != null && fields.price_eur < 10) return 'unklar';
  if (NO_PRICE_MEANT.test(said)) return 'unklar';
  if (/erbbau|erbpacht/i.test(withoutNoLeasehold(said))) return 'erbbau';
  const sold = said.replace(NO_AUCTION, ' ');
  if (COURT.test(sold)) return 'verkehrswert';
  if (AUCTION.test(sold)) return 'start';
  if (BIDS.test(said)) return 'mindest';
  // One euro or a few hundred for a whole plot is a placeholder or a rate per square metre.
  // A small wood, meadow or garden really does change hands for a few hundred euros.
  const { price_eur: price, area_m2: size } = fields;
  return price != null &&
    (price < 300 ||
      (price < 1000 && price / (size || 1) < 2 && !OPEN_LAND.test(fields.title ?? '')) ||
      price / (size || 1) < 0.1)
    ? 'unklar'
    : 'fest';
}
function noteOf(fields, said) {
  const low = /zuschlag ist gegebenenfalls[^€]{0,40}?ab ([\d.]+) ?€/i.exec(said)?.[1];
  return [
    fields.note,
    low && `Zuschlag laut Anzeige ab ${low} € möglich.`,
    /miteigentumsanteil von 1\/|ideelle[rn]? |\b1\/[2-9] anteil|bruchteil/i.test(said) &&
      'Womöglich nur ein Anteil.',
  ]
    .filter(Boolean)
    .join(' ');
}

export function offer(fields) {
  const location = clean(fields.location).replace(/^00000\s*/, '');
  let postcode = postcodeOf(fields.postcode ?? location);
  const geo = postcode ? (postalLocation(postcode) ?? neighbourPostcode(postcode)) : null;
  let latitude = fields.latitude ?? geo?.latitude ?? null;
  let longitude = fields.longitude ?? geo?.longitude ?? null;
  // A postcode far from the state the source names: one of both is wrong, so no point is used.
  const conflict = Boolean(
    fields.state &&
    geo &&
    geo.state !== fields.state &&
    !stateNear(fields.state, geo.latitude, geo.longitude),
  );
  if (conflict) postcode = latitude = longitude = null;
  const free =
    fields.area_m2 >= 5
      ? null
      : freeArea(
          `${clean(fields.title)}. ${clean(fields.text)}. ${clean(fields.more)}`,
          fields.price_eur,
        );
  const area_m2 = fields.area_m2 >= 5 ? fields.area_m2 : free;
  const said = `${clean(fields.title)} ${clean(fields.text)}`;
  const note = [
    noteOf(fields, said),
    conflict && 'PLZ passt nicht zum Bundesland: Lage nicht verwendet.',
  ]
    .filter(Boolean)
    .join(' ');
  const kind = priceKind({ ...fields, area_m2 }, said);
  return {
    source: fields.source,
    url: fields.url,
    title: clean(fields.title),
    text: clean(fields.text).slice(0, 3000),
    location: location || null,
    postcode,
    state: fields.state ?? geo?.state ?? (latitude ? stateAt(latitude, longitude) : null),
    ...(conflict ? { place_conflict: true } : {}),
    price_eur: fields.price_eur ?? null,
    price_kind: kind,
    area_m2,
    ...(free ? { area_unsure: true } : {}),
    ...(fields.category ? { category: fields.category } : {}),
    deadline: fields.deadline ?? null,
    age: fields.age ?? null,
    latitude,
    longitude,
    ...(fields.bid_eur ? { bid_eur: fields.bid_eur } : {}),
    ...(note ? { note } : {}),
  };
}

export function diiaList(html, url) {
  const items = [...dom(html).querySelectorAll('li.object-list-item[id^="object-"]')];
  if (!items.length) throw new Error('DIIA: Objektliste nicht erkannt.');
  return items.flatMap((li) => {
    const link = li.querySelector('h2 a[href]');
    if (!link) return [];
    const text = clean(li.textContent);
    const money = (label) => euro(new RegExp(`([\\d.]+ EUR)\\s*${label}`).exec(text)?.[1]);
    const day = /Zuschlag am (\d\d)\.(\d\d)\.(\d{4})/.exec(text);
    const part = (name) => clean(li.querySelector(`.${name}`)?.textContent);
    return [
      offer({
        source: 'diia',
        url: new URL(link.getAttribute('href'), url).href,
        title: link.textContent,
        text: '',
        location: `${part('postal-code')} ${part('locality')}`,
        price_eur: money('Startpreis'),
        price_kind: 'start',
        bid_eur: money('Höchstgebot'),
        area_m2: sqm(/Grundstücks(?:größe|fläche)\D{0,3}([\d.]+\s*m²)/.exec(text)?.[1]),
        deadline: day ? `${day[3]}-${day[2]}-${day[1]}` : null,
      }),
    ];
  });
}

// Several auctions run at once, but the list shows twenty lots of the next one only, and its page
// numbers work by form alone. The filters of the same page work by address, so every auction is
// read by kind of property; houses and flats are left out.
const DIIA_RUNNING = 'https://www.diia.de/?page=objectListRunning&thema=auctions';
const DIIA_KINDS = ['estateTypeLand', 'estateTypeEtc', 'estateTypeBusiness'];
const DIIA_FULL = 20;
export const diiaAuctions = (html) =>
  [
    ...String(html ?? '').matchAll(/<option\s[^>]*value="(\d+)"[^>]*>\s*Auktion am [^<]{5,40}/g),
  ].map((m) => m[1]);
export const diiaListURL = (auction, kind) => {
  const url = new URL(DIIA_RUNNING);
  url.searchParams.set('a_searchData::auctionId__searchSelectAuctionId', auction);
  url.searchParams.set('a_searchData::estateType__equal', kind);
  return url.href;
};

export async function diiaRunning(read) {
  const first = await read.get(DIIA_RUNNING, (html, url) => ({
    lots: diiaList(html, url),
    auctions: diiaAuctions(html),
  }));
  if (!first) return [];
  const byURL = new Map(first.lots.map((o) => [o.url, o]));
  if (!first.auctions.length && first.lots.length >= DIIA_FULL)
    read.limit?.('DIIA: Auswahl der Auktionen nicht erkannt, nur die erste Seite gelesen.');
  for (const auction of first.auctions)
    for (const kind of DIIA_KINDS) {
      // A kind without lots in this auction is an empty list, not a changed page.
      const lots = await read.get(diiaListURL(auction, kind), (html, url) =>
        /Keine Einträge vorhanden/.test(html) ? [] : diiaList(html, url),
      );
      for (const o of lots ?? []) if (!byURL.has(o.url)) byURL.set(o.url, o);
      if (lots?.length >= DIIA_FULL)
        read.limit?.(`DIIA: Auktion ${auction} hat mehr Lose, als die Liste auf einmal zeigt.`);
    }
  return [...byURL.values()];
}

// Once bids stand, the running bid is the price; the start price stays for the record.
export function applyBids(lot, detail) {
  const bid = detail.bid_eur ?? lot.bid_eur;
  if (bid && bid >= lot.price_eur) {
    Object.assign(lot, { start_eur: lot.price_eur, price_eur: bid, bid_eur: bid });
    if (detail.bids) lot.bids = detail.bids;
  }
  if (detail.bid_step_eur) lot.bid_step_eur = detail.bid_step_eur;
  if (detail.correction) lot.correction = `Korrektur der Quelle: ${detail.correction}`;
  const notes = [
    detail.dealers_only && 'Gebote laut Seite nur für inländische Händler.',
    lot.correction,
  ].filter(Boolean);
  if (notes.length) lot.note = [lot.note, ...notes].filter(Boolean).join(' ');
}

export function diiaDetail(html) {
  // The running bid stands in the page's script, its number next to the link to the history.
  const current = /var bidExists = true;/.test(html)
    ? Number(/var jsStartwertN = ([\d.]+);/.exec(html)?.[1]) || null
    : null;
  const document = dom(html);
  const bids = Number(/\d+/.exec(document.querySelector('#bidCount')?.textContent ?? '')?.[0]);
  const step = Number(document.querySelector('#hiddenObjectBidstep')?.getAttribute('value'));
  // Hidden error boxes are templates of the page, not facts about this lot.
  document
    .querySelectorAll(
      'template,[id$="ErrorMessage"],.alertBox[style*="display: none"],.alertBox[style*="display:none"]',
    )
    .forEach((x) => x.remove());
  const correction = [...document.querySelectorAll('.datenaenderungBody p')]
    .map((p) => clean(p.textContent))
    .filter(Boolean)
    .join(' ');
  const main = document.querySelector('main') ?? document.body;
  main.querySelectorAll('script,style,nav,footer,.object-list-item').forEach((x) => x.remove());
  const text = clean(main.textContent);
  // The pin of the object page is the only exact place a lot gives.
  const pin = /google\.[a-z]+\/maps\/?\?q=(-?\d+\.\d{4,}),(-?\d+\.\d{4,})/.exec(html);
  return {
    text,
    ...(pin && { map_point: { lat: Number(pin[1]), lon: Number(pin[2]) } }),
    dealers_only: /nur für inländische Händler/i.test(text),
    ...(current && { bid_eur: current }),
    ...(bids && { bids }),
    ...(step && { bid_step_eur: step }),
    ...(correction && { correction: correction.slice(0, 600) }),
  };
}

export function bimaOffers(json, url) {
  const bought = bimaPage(json, url, null, new Date().toISOString()).candidates;
  const byId = new Map(json.data.map((d) => [`bima:${d.id}`, d.attributes]));
  const sale = bought.map((c) => {
    const a = byId.get(c.id);
    return offer({
      source: 'bima',
      url: c.source_url,
      title: c.title,
      text: a.description_note,
      location: c.location,
      state: c.state,
      price_eur: a.price_on_application ? null : a.display_price,
      price_kind: /Startpreis|Auktion|Versteigerung|diia\.de|dga-ag\.de/i.test(
        `${a.title} ${a.description_note}`,
      )
        ? 'start'
        : /Mindestgebot/i.test(a.description_note ?? '')
          ? 'mindest'
          : a.price_on_application || !a.display_price
            ? 'anfrage'
            : 'fest',
      area_m2: /plot/.test(a.display_area_attribute_name ?? '') ? a.display_area : null,
    });
  });
  const lease = json.data
    .filter((d) => d.attributes.commercialization_type === 'LEASE')
    .map(({ id, attributes: a }) =>
      offer({
        source: 'bima',
        url: `https://apis.bundesimmobilien.de/immo/real_estate_offers/${id}`,
        title: a.title ?? a.offer_id,
        text: a.description_note,
        location: `${a.postcode ?? ''} ${a.city ?? ''}`,
        price_eur: a.display_price_attribute_name === 'lease_per_year' ? a.display_price : null,
        price_kind: 'pacht_jahr',
        area_m2: a.display_area_attribute_name === 'plot_area' ? a.display_area : null,
      }),
    );
  return [...sale, ...lease];
}

export function lgsaCards(html, url) {
  return [...dom(html).querySelectorAll('a.grundstueckTeaser')].map((a) => {
    const text = clean(a.querySelector('.text')?.textContent);
    const price = clean(/(?:Kaufpreis|Mindestgebot|Orientierungspreis):?(.*)$/.exec(text)?.[0]);
    return offer({
      source: 'lgsa',
      url: new URL(a.getAttribute('href'), url).href,
      title: `${clean(a.querySelector('.titel')?.textContent)}: ${clean(/Fläche:(.*?)(?:Kaufpreis|Mindestgebot|Orientierungspreis|$)/.exec(text)?.[1])}`,
      text,
      location: a.querySelector('.ort')?.textContent,
      state: 'st',
      price_eur: euro(price),
      price_kind: /Mindestgebot|Gebot|Orientierung/i.test(price) ? 'mindest' : 'fest',
      area_m2: sqm(text),
    });
  });
}

export function hlgCards(html) {
  return [...dom(html).querySelectorAll('.line_bottom')].flatMap((el) => {
    const link = el.querySelector('a[href*="#objekt"]');
    const name = clean(el.querySelector('h2')?.textContent);
    if (!link || !name) return [];
    const text = clean(el.textContent);
    const size = sqm(/Bauplätze ab:\s*([\d.]+\s*m²)/.exec(text)?.[1]);
    const rate = deNumber(/Preise ab:\s*([\d.,]+)\s*€\/m²/.exec(text)?.[1]);
    return [
      offer({
        source: 'hlg',
        url: link.getAttribute('href'),
        title: `Bauplatz ${name}`,
        text,
        location: el.querySelector('p strong')?.textContent,
        state: 'he',
        price_eur: size && rate ? Math.round(size * rate) : null,
        area_m2: size,
        note: 'Ab-Angaben eines Baugebiets, kein bestimmter Platz.',
      }),
    ];
  });
}

export function immoweltCards(html, url) {
  return [
    ...dom(html).querySelectorAll('[data-testid="serp-core-classified-card-testid"]'),
  ].flatMap((el) => {
    const link = el.querySelector('a[href*="/expose/"]');
    if (!link) return [];
    const head = link.getAttribute('title') ?? '';
    const field = (id) => clean(el.querySelector(`[data-testid="${id}"]`)?.textContent);
    return [
      offer({
        source: 'immowelt',
        url: new URL(link.getAttribute('href'), url).href.split('?')[0],
        title: head,
        text: field('cardmfe-description-text-test-id'),
        location: field('cardmfe-description-box-address').replace(/^(.*)\((\d{5})\)$/, '$2 $1'),
        price_eur: euro(head),
        area_m2: sqm(head),
      }),
    ];
  });
}

// The same object with several cards: same place and price, sizes within one percent.
export function oneEach(offers) {
  const kept = [];
  const place = (o) => o.postcode ?? o.location;
  for (const o of offers) {
    const twin = kept.find(
      (k) =>
        k.url === o.url ||
        (place(o) &&
          place(k) === place(o) &&
          o.price_eur &&
          k.price_eur === o.price_eur &&
          o.area_m2 &&
          Math.abs(k.area_m2 - o.area_m2) <= o.area_m2 * 0.01),
    );
    if (!twin) kept.push(o);
    else if (twin.url !== o.url) (twin.also ??= []).push(o.url);
  }
  return kept;
}

export function sueddeutscheCards(html, url) {
  return withAge(portalCards(html)).map((c) =>
    offer({
      ...c,
      source: 'sueddeutsche',
      url: c.url.replace('https://www.immobilo.de', new URL(url).origin),
      age: c.age_days,
      ...(url.includes('garage-stellplatz') ? { category: 'garage' } : {}),
    }),
  );
}

export function ohneMaklerCards(html, url) {
  return [...dom(html).querySelectorAll('a[data-om-id][data-om-type="SELL"]')].map((a) => {
    const pin = [...a.querySelectorAll('span')].find((s) => /^\s*\d{5}\s/.test(s.textContent));
    return offer({
      source: 'ohne-makler',
      url: new URL(a.getAttribute('href'), url).href,
      title: a.querySelector('h4')?.textContent,
      location: pin?.textContent,
      price_eur: euro(a.querySelector('.text-primary-500')?.textContent),
      area_m2: sqm(a.querySelector('[title="Grundstücksfläche"]')?.textContent),
    });
  });
}

const MARKT_LAND = /Grundstücke|Wälder|Gewerbe|Garagen|Stellpl/i;
export function marktCards(html, url, today = new Date()) {
  const items = [...dom(html).querySelectorAll('.clsy-c-result-list-item')];
  return items.map((el) => {
    const field = (name) =>
      clean(el.querySelector(`.clsy-c-result-list-item__${name}`)?.textContent);
    const link = el.querySelector('h2 a');
    const category = [...el.querySelectorAll('.clsy-visually-hidden')]
      .map((x) => /Kategorie:\s*(.+)/.exec(x.textContent)?.[1])
      .find(Boolean);
    const title = clean(link?.textContent);
    const text = field('description');
    const date = /(\d\d)\.(\d\d)\.(\d{4})/.exec(field('date'));
    const days = date
      ? Math.max(0, Math.floor((today - Date.UTC(date[3], date[2] - 1, date[1])) / 86_400_000))
      : /gestern/i.test(field('date'))
        ? 1
        : /heute/i.test(field('date'))
          ? 0
          : null;
    return {
      ...offer({
        source: 'markt',
        url: new URL(link?.getAttribute('href') ?? '', url).href.split('?')[0],
        title,
        text,
        location: field('location'),
        price_eur: euro(field('price-amount')),
        price_kind: /pacht/i.test(title) ? 'pacht_jahr' : null,
        age: days,
      }),
      // Flats, houses and caravans share the list; only land categories are kept later.
      land: MARKT_LAND.test(category ?? ''),
    };
  });
}

const LAND_TITLE =
  /unbebaut|grundstück|acker|wald|wiese|bauplatz|bauland|garten|landwirt|grünland|garage|stellpl|(?<!\p{L})lager(?!haus)|halle(?!n?haus)/iu;
const BUILT_TITLE = /haus|wohn|(?<!lager)gebäude|(?<!un)bebaut/i;
// Built over with a garage, hall or store only: no house stands there.
const STORE_BUILT =
  /(?:mit\s+)?(?:(?:einer?[mnrs]?|zwei|drei|\d+)\s+)?(?:[\p{L}-]+\s+){0,2}?[\p{L}-]*(?:garagen?|carports?|(?<!verkaufs|wohn|turn|sport)hallen?|lager\p{L}*|schuppen|scheunen?)\s+(?:bebaute?[snm]?|bestandene[sn]?)(?!\p{L})/giu;
const DWELLS =
  /(?<!garten|geräte|gewächs|lager)(?:haus|häuser|haushälfte)|wohnung|wohngebäude|hofstelle|resthof/i;
export const withoutStores = (said) =>
  DWELLS.test(said) ? said : String(said).replace(STORE_BUILT, ' ');
const FARM_STORE = /scheune|schuppen|(?<!\p{L})stall(?:ung|gebäude)?(?!\p{L})/iu;
const HOME_BUILT = /haus|häuser|wohn|hofstelle|(?<!un)bebaut/i;
const OTHER = /^sonstiges$/i;
const LAND_SAID =
  /acker|wiese|wald|grünland|landwirtschaft|unbebaut|bauland|bauplatz|gartenland|garage|stellpl|(?<!\p{L})lager|halle|scheune|schuppen|(?<!\p{L})stall/iu;
export const otherIsLand = (text) => LAND_SAID.test(text ?? '') && !HOME_SAID.test(text ?? '');
export function zvnowCards(html, url) {
  return [...dom(html).querySelectorAll('a[href^="/zwangsversteigerungen/"]')].flatMap((a) => {
    const value = a.querySelector('p.font-bold');
    if (!value) return [];
    const [title, place] = [...a.querySelectorAll('p.truncate')].map((p) => clean(p.textContent));
    const href = a.getAttribute('href');
    const postcode = /-(\d{5})-/.exec(href)?.[1] ?? null;
    return [
      {
        ...offer({
          source: 'zvnow',
          url: new URL(href, url).href,
          title,
          location: `${postcode ?? ''} ${place?.split(',')[0] ?? ''}`,
          postcode,
          price_eur: euro(value.textContent),
          price_kind: 'verkehrswert',
          deadline: a.querySelector('time')?.getAttribute('datetime')?.slice(0, 10),
        }),
        land:
          (LAND_TITLE.test(title) && !BUILT_TITLE.test(withoutStores(title))) ||
          (FARM_STORE.test(title) && !HOME_BUILT.test(title)) ||
          OTHER.test(title),
        // "Sonstiges" says nothing: the words of the lot page decide.
        ...(OTHER.test(title) && { other: true }),
      },
    ];
  });
}

export const zvnowArea = (html) =>
  sqm(
    /Grundstück(?:sfläche|sgröße)?\s*([\d.]+(?:,\d+)?\s*m²)/.exec(dom(html).body.textContent)?.[1],
  );

const BUILT_LOT = /haus|wohn|gebäude|halle|(?<!un)bebaut/i;
const SEPARATE_PLOTS =
  /baupl(?:a|ä)tze|baugrundstücke|bauparzellen|mehrere[nr]? (?:einzelne )?(?:bau)?grundstücke/i;
// Several parcels of one lot of land add up; houses and several single plots do not.
export function lotArea(said) {
  const lot = /Flurstücke\s+(.*?)(?=\s*(?:Zustand|Grundbuch)\b)(.*?)(?=\s*Grundbuch\b|$)/u.exec(
    said,
  );
  // Only the words on this lot: the rest of the page names houses of other lots.
  const words = lot?.[0].replace(/ohne Bauwerke|unbebaut\p{L}*/giu, ' ');
  if (!lot || BUILT_LOT.test(words) || SEPARATE_PLOTS.test(words)) return null;
  const sizes = [
    ...lot[1].matchAll(/Flur\s*\d+\s*-\s*\d+(?:\/\d+)?(\s+halb)?\s+([\d.]+(?:,\d+)?)\s*m²/gu),
  ];
  // A half parcel may be named with its whole size.
  if (sizes.length < 2 || sizes.some((m) => m[1])) return null;
  return Math.round(
    sizes.reduce((sum, m) => sum + Number(m[2].replaceAll('.', '').replace(',', '.')), 0),
  );
}

// One entry of the register: "Au, Flur 9, Flurstück 72 Nr. 21 1.388 m²".
const ENTRY =
  /\s*([\p{L}][\p{L} .()-]*?),(?:\s*Flur\s*(\d+),)?\s*Flurstück\s*(\d+(?:\/\d+)?)(?:\s+Nr\.\s*[\d/]+)?(?:\s+([\d.]+(?:,\d+)?)\s*m²)?/uy;
const SHARE = /anteil|bruchteil|miteigentum|(?<!\p{L})halb|hälfte/iu;
const metres = (s) => Number(s.replaceAll('.', '').replace(',', '.'));

// The parcels of the "Bestandsverzeichnis". The list the site's AI draws up may hold parcels of
// other lots. Null unless every entry is read and has its size; shares and houses stay with the
// old way.
export function registerParcels(said) {
  const block =
    /Bestandsverzeichnis\s+(.*?)(?=\s*(?:Lage(?!\s*,)|Zusammenfassung)(?!\p{L})|$)/u.exec(
      said,
    )?.[1];
  if (!block) return null;
  const found = [];
  const entry = new RegExp(ENTRY);
  for (let m; (m = entry.exec(block));) {
    if (!m[4]) return null;
    found.push({ district: m[1], section: m[2] ?? null, number: m[3], area_m2: metres(m[4]) });
    if (entry.lastIndex >= block.trimEnd().length) break;
  }
  const whole = found.length && entry.lastIndex >= block.trimEnd().length;
  const twice =
    new Set(found.map((p) => `${p.district}|${p.section}|${p.number}`)).size < found.length;
  return whole && !twice ? found : null;
}

const germanDate = (m) => m && `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
// What the court's notice says, from the summary of the page.
function noticeOf(said) {
  const summary = said.slice(Math.max(0, said.lastIndexOf('Zusammenfassung')));
  const amount = (s) => (s ? metres(s) : null);
  const value = /Verkehrswert\s+([\d.]+(?:,\d+)?)\s*€/.exec(summary)?.[1];
  const limits = /Wertgrenzen\s+([\d.]+(?:,\d+)?)\s*€\s+([\d.]+(?:,\d+)?)\s*€/.exec(summary);
  const file = /Aktenzeichen\s+((?:\d+\s*)?K\s*\d+\s*\/\s*\d{4})/.exec(summary)?.[1];
  const notice = {
    file_number: file?.replace(/\s+/g, ''),
    court: /Amtsgericht\s+Amtsgericht\s+([\p{L}().\s-]+?)\s+Aktenzeichen/u.exec(summary)?.[1],
    value_eur: amount(value),
    half_eur: amount(limits?.[1]),
    seven_tenths_eur: amount(limits?.[2]),
    // The page writes month before day.
    deadline: germanDate(/Termin\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(summary)),
    partition: /Aufhebung der Gemeinschaft|Teilungsversteigerung/i.test(summary) || null,
    let: /(?<!nicht )(?<!un)(?:vermietet|verpachtet)/i.test(said) || null,
  };
  const known = Object.entries(notice).filter(([, v]) => v != null);
  return known.length ? Object.fromEntries(known) : null;
}

// Detail page of a forced sale: size, parcel, and the appraiser's words up to the land register.
export function zvnowDetail(html) {
  const page = parseAppraisalPage(html);
  // Always set: a stored page without it was read before these facts were kept.
  const facts = {
    ...(page?.land_value_eur_m2 && { land_value_eur_m2: page.land_value_eur_m2 }),
    burdens: burdenKinds(page?.encumbrances),
  };
  const detail = registerDetail(html);
  const parcels = !detail.area_m2 && noticeParcels(page?.court_text);
  if (parcels) {
    detail.area_m2 = parcels.reduce((sum, p) => sum + p.area_m2, 0);
    detail.basis = 'gerichtstext';
    detail.text = parcels
      .map(
        (p) =>
          `Flurstück ${p.number}${p.section ? `, Flur ${p.section}` : ''}${p.district ? `, ${p.district}` : ''} (${p.area_m2.toLocaleString('de-DE')} m²${p.use ? `, ${p.use}` : ''}).`,
      )
      .join(' ')
      .slice(0, 1500);
  }
  // Always set, like the facts: a stored page without it was read before the split was made.
  const singles = page?.singles ?? null;
  return { ...detail, facts, singles, ...(singles && { value_eur: page.market_value_eur }) };
}
function registerDetail(html) {
  const document = dom(html);
  document.querySelectorAll('script,style').forEach((x) => x.remove());
  // Neighbouring elements have no space between them in the plain text.
  const said = clean(document.body.innerHTML.replace(/<[^>]+>/g, ' '));
  const notice = noticeOf(said);
  const parcels = registerParcels(said);
  const state = /Zustand\s+(.*?)(?=\s*Grundbuch(?!\p{L})|$)/u.exec(said)?.[1] ?? '';
  const words =
    `${/Bestandsverzeichnis(.*?)(?:Zusammenfassung|$)/u.exec(said)?.[1]} ${state}`.replace(
      /ohne Bauwerke|unbebaut\p{L}*/giu,
      ' ',
    );
  if (parcels && !SHARE.test(words) && !BUILT_LOT.test(words) && !SEPARATE_PLOTS.test(words)) {
    const rows = parcels.map((p) =>
      p.section
        ? `${p.district}, Flur ${p.section} - ${p.number} ${p.area_m2.toLocaleString('de-DE')} m².`
        : `Flurstück ${p.number}, ${p.district} (${p.area_m2.toLocaleString('de-DE')} m²).`,
    );
    return {
      area_m2: Math.round(parcels.reduce((sum, p) => sum + p.area_m2, 0)),
      text: [...rows, state].join(' ').trim().slice(0, 1500),
      basis: 'bestandsverzeichnis',
      notice,
    };
  }
  const lot =
    /Flurstücke\s+([\p{L} .-]+?),\s*Flur\s*(\d+)\s*-\s*(\d+(?:\/\d+)?)\s+[\d.,]+\s*m²\s*(.*?)(?=\s*Grundbuch\b|$)/u.exec(
      said,
    );
  return {
    // A headline above the sum says that not every parcel was read.
    area_m2: Math.max(lotArea(said) ?? 0, zvnowArea(html) ?? 0) || null,
    text: lot ? `Flurstück ${lot[3]}, Flur ${lot[2]}, ${lot[1]}. ${lot[4]}`.slice(0, 1500) : '',
    basis: 'seite',
    notice,
  };
}

const PILOT_LAND =
  /unbebaut|baureif|bauland|bauplatz|land- und forst|acker|wald|garten|stellplatz|garage|gewerblich genutztes grundstück|gewerbefläche|gewerbegrundstück|lagerplatz|lagerfläche/i;
const PILOT_BUILT = /haus|wohnung|wohnen|hofstelle|gebäude(?! und freifläche)/i;
// Further kinds of land, stores and halls; nothing to live in and no share or unit.
const NOT_LAND_KIND =
  /teileigentum|erbbau|wohn(?!baufläche)|büro|gaststätte|laden|hotel|villa|anwesen|hofstelle|hofreite|(?:vier|drei)seit|resthof|yacht|wasserkraft|pv-|pflegeheim|appartment|anteil|gebäude|(?<!garten|gewächs|geräte|lager)(?:haus|häuser)/i;
const STORE_KIND = /lager|halle|garage|carport|schuppen|scheune/i;
const MORE_LAND =
  /landwirtschaft|grünland|baugrundstück|bauerwartungsland|wohnbaufläche|brachland|freifläche|forst|weinberg|baumwiese|ödland|arrondierung|lager|halle/i;
// "Grundstück" and "Sonstiges" say nothing: the court's words must not name a home.
const HOME_SAID =
  /wohnhaus|wohnhäuser|wohngebäude|wohnung|familienhaus|reihenhaus|bauernhaus|haushälfte|resthof|hofstelle/i;
export function pilotKind(kind, said = '') {
  if (PILOT_LAND.test(kind) && !PILOT_BUILT.test(kind)) return true;
  if (NOT_LAND_KIND.test(kind)) return false;
  if (/(?<!un)bebaut/i.test(kind) && !STORE_KIND.test(kind)) return false;
  if (MORE_LAND.test(kind)) return true;
  if (!/grundstück|sonstiges/i.test(kind) || HOME_SAID.test(said)) return false;
  return (
    !/sonstiges/i.test(kind) ||
    /grundstück|fläche|flurstück|acker|wiese|wald|garage|stellplatz|garten/i.test(`${kind} ${said}`)
  );
}

// Repeated dates without value limits are read whatever the valuation: land, garages, yards and
// stores, never anything to live in.
export const LAPSED = { up_to_eur: 250_000 };
const OPEN_KIND =
  /unbebaut|baureif|bauland|bauplatz|land- und forst|landwirtschaft|acker|wiese|wald|garten|stellplatz|garage|gewerblich genutztes grundstück|gewerbefläche|gewerbegrundstück|lagerplatz|lagerfläche|lagergebäude/i;
const DWELLING =
  /(?<!garten|geräte|gewächs)(?:haus|häuser)|wohn|hofstelle|hofreite|resthof|hofbebauung|teileigentum|einheit|büro|loft/i;
export const openKind = (kind, text = '') =>
  OPEN_KIND.test(kind) &&
  !DWELLING.test(kind) &&
  !/bebaut mit [^.]{0,60}(?:wohn|familien)haus/i.test(text);
export const isLapsedLot = (o) =>
  o.source === 'zvg-pilot' &&
  o.price_kind === 'verkehrswert' &&
  o.price_eur > 0 &&
  o.price_eur <= LAPSED.up_to_eur &&
  /Wertgrenzen laut Quelle weggefallen/.test(o.note ?? '') &&
  openKind(String(o.title).split(':')[0]);

export const SINGLE = 'Einzelausgebot (§ 63 ZVG), beim Gericht bestätigen.';
const money = (n) => `${n.toLocaleString('de-DE', { useGrouping: 'always' })} €`;

const courtOf = (url) =>
  /(?:\d{4}-)(?:(?:amts|land)gericht-)?(\p{L}[\p{L}-]*)(?:#.*)?$/u.exec(url ?? '')?.[1];
// The site looks places up by name alone: an unknown one lands in the middle of Germany, a common
// name in the wrong region. The postcode decides, without one the other lots of the same court.
export function settlePoints(offers, lots) {
  const courts = new Map();
  for (const lot of lots) {
    const centre = lot.postcode && postalLocation(lot.postcode);
    const court = courtOf(lot.url);
    if (centre && court) courts.set(court, [...(courts.get(court) ?? []), centre]);
  }
  for (const o of offers) {
    if (o.latitude == null) continue;
    const centre = o.postcode && postalLocation(o.postcode);
    if (centre) {
      if (distanceKm(o, centre) > 25)
        Object.assign(o, { latitude: centre.latitude, longitude: centre.longitude });
      continue;
    }
    const near = courts.get(courtOf(o.url)) ?? [];
    const lost =
      distanceKm(o, { latitude: 51.165691, longitude: 10.451526 }) < 1 ||
      (near.length > 2 && near.every((p) => distanceKm(o, p) > 60));
    if (lost)
      Object.assign(o, {
        latitude: null,
        longitude: null,
        place_conflict: true,
        note: [o.note, 'Lage unklar: Ortsname liegt weit weg vom Gericht oder fehlt.']
          .filter(Boolean)
          .join(' '),
      });
  }
  return offers;
}

// `drop` hears of every lot that is left out, with the stage.
export function pilotOffers(items, today = new Date().toISOString().slice(0, 10), drop = () => {}) {
  const offers = items.flatMap((item) => {
    const lot = parseCourtLot(item);
    const kind = item.objektart ?? '';
    const said = `${item.beschreibung ?? ''} ${item.detaillierteBeschreibung ?? ''}`;
    const out = (stage, reason) => {
      const title = `${kind}: ${item.titel ?? ''}`;
      drop(
        stage,
        { url: lot.url, title, location: lot.location, price_eur: lot.valuation_eur },
        reason,
      );
      return [];
    };
    const open = lot.limits_lapsed && openKind(kind, said);
    if (!open && !pilotKind(kind, `${item.titel ?? ''} ${said}`))
      return out('art', `Objektart ${kind || 'fehlt'}.`);
    if (lot.auction_date && lot.auction_date < today) return out('termin', 'Termin vorbei.');
    const split = splitLot(item, lot.valuation_eur);
    const notes = [
      lot.limits_lapsed && 'Wiederholter Termin: Wertgrenzen laut Quelle weggefallen.',
      lot.earlier_bid_below_half && 'Früherer Termin: Zuschlag nach § 85a ZVG versagt.',
    ];
    const fields = {
      source: 'zvg-pilot',
      url: lot.url,
      title: `${kind}: ${item.titel ?? ''}`,
      location: lot.location,
      postcode: lot.postcode,
      state: lot.state === 'unknown' ? null : lot.state,
      deadline: lot.auction_date,
      latitude: lot.latitude,
      longitude: lot.longitude,
    };
    const whole = (price) => (price ? 'verkehrswert' : 'anfrage');
    if (split?.parts)
      return split.parts.map((part, i) => {
        const one = offer({
          ...fields,
          url: `${lot.url}#los-${i + 1}`,
          title: `${part.unbuilt ? 'unbebautes Grundstück' : fields.title} (Einzelgrundstück ${part.label})`,
          text: part.parcel ?? '',
          price_eur: part.value_eur,
          price_kind: whole(part.value_eur),
          area_m2: part.area_m2,
          note: [
            SINGLE,
            `Eines von ${split.parts.length} Grundstücken des Verfahrens, zusammen ${money(split.total_eur)}.`,
            ...notes,
          ]
            .filter(Boolean)
            .join(' '),
        });
        // A size in the title or text belongs to the whole case.
        one.area_m2 = part.area_m2;
        one.eur_m2 = null;
        delete one.area_unsure;
        return {
          ...one,
          appraisal: null,
          lot_total_eur: split.total_eur,
          ...(lot.land_m2 && { lot_area_m2: lot.land_m2 }),
          ...(lot.valuation_eur && { lot_source_eur: lot.valuation_eur }),
        };
      });
    const total = statedTotal(item, lot.valuation_eur);
    const value = total ?? lot.valuation_eur;
    return [
      {
        ...offer({
          ...fields,
          text: `${item.beschreibung ?? ''} ${item.bruchteil && !isUnitShare(item.bruchteil) ? `Bruchteil ${item.bruchteil}.` : ''}`,
          price_eur: value,
          price_kind: whole(value),
          area_m2: lot.land_m2,
          // Read for the size only; court texts are not kept in full.
          more: `${item.detaillierteBeschreibung ?? ''} ${item.hinweis ?? ''}`,
          note: [
            !value && 'Verkehrswert fehlt in der Quelle.',
            total && 'Gesamtwert aus dem Gerichtstext; die Quelle zählt ihn doppelt.',
            ...notes,
            split?.hint,
          ]
            .filter(Boolean)
            .join(' '),
        }),
        appraisal: appraisalOf(item),
      },
    ];
  });
  return settlePoints(offers, items.map(parseCourtLot));
}

const PARKING = new Set([97, 99, 101, 137]);
// The figure as shown: "numeric" loses the decimal comma ("24.776,64 €" becomes 2477664).
const shown = (item) =>
  deNumber(/\d[\d.]*(?:,\d+)?/.exec(item?.value ?? '')?.[0] ?? '') ?? item?.numeric ?? null;
// Parking and land also stand in the house group; without living space the title names them.
const IN_HOUSES = [
  [/stellpl|stellfläche|duplex|parkbox|parkplatz/i, 'Stellplatz'],
  [/garage(?!n?(?:haus|hof))/i, 'Garage'],
  [/(?<!\p{L})wald(?!straße|rand|weg|nähe|blick|siedlung|hof)|forstfläche/iu, 'Wald'],
  [/(?<!\p{L})(?:streuobst)?wiese(?!n(?:straße|weg|grund))|grünland/iu, 'Wiese'],
  [/(?<!\p{L})acker|ackerland|landwirtschaftsfläche/iu, 'Acker'],
];
const HOME_TITLE =
  /(?<!park)haus|häuser|wohn|bungalow|villa|zimmer|apartment|(?:mit|inkl\.?|inklusive|samt|\+)\s+(?:\p{L}+\s+){0,2}?(?:garagen?|stellpl)/iu;
export const isParkingOffer = (o) =>
  /stellpl|stellfläche|duplex|parkbox|parkplatz|garage/i.test(o.title);
// Plots, commerce or parking and investments, and what the house group hides of them.
export function sparkasseOffers(json, drop = () => {}) {
  return json.estates.flatMap((e) => {
    const group = e.estateTypeGroupingId;
    const fact = (name) => e.mainFacts?.find((f) => f.name === name);
    const title = clean(e.title);
    const house =
      group === 396 && !shown(fact('livingSpace')) && !HOME_TITLE.test(title)
        ? IN_HOUSES.find(([re]) => re.test(title))?.[1]
        : undefined;
    const url = `https://immobilien.sparkasse.de/expose/${e.id}.html`;
    const price = shown(e.priceData);
    if (!house && ![397, 398, 404].includes(group)) {
      if (group === 396)
        drop('haus', { title, url, location: e.subtitle, price_eur: price }, 'Haus-Gruppe.');
      return [];
    }
    const label =
      house ??
      (group === 397
        ? 'Grundstück'
        : PARKING.has(e.estateSubTypeId)
          ? 'Stellplatz'
          : group === 404
            ? 'Gewerbe'
            : 'Anlage');
    return [
      offer({
        source: 'sparkasse',
        url,
        title: new RegExp(label, 'i').test(title) ? title : `${label}: ${title}`,
        text: /^ZV\b/.test(title) ? 'Zwangsversteigerung' : '',
        location: e.subtitle,
        price_eur: price,
        price_kind: price ? null : 'anfrage',
        area_m2: shown(fact('propertySpace')),
        latitude: e.lat ?? null,
        longitude: e.lng ?? null,
      }),
    ];
  });
}

// The lists of all offers up to the budget, at most eight pages.
export async function sparkasseList(read, { budget_eur }) {
  const offers = [];
  let pages = 1;
  for (let page = 1; page <= Math.min(pages, 8); page++) {
    const url = `https://immobilien.sparkasse.de/api/immobilien-api/estates?offerType=2&maxPrice=${budget_eur}&page=${page}&pageSize=100&size=100&limit=100`;
    const got = await read.get(
      url,
      (text) => {
        const json = JSON.parse(text);
        return { pages: json.pageCount, rows: sparkasseOffers(json, read.drop) };
      },
      { ...STRICT, timeout_ms: 45_000 },
    );
    if (!got) break;
    pages = got.pages;
    offers.push(...got.rows);
  }
  if (pages > 8) read.limit(`Grenze von 8 Seiten erreicht: ${pages} Seiten vorhanden.`);
  return offers;
}

export const SPARKASSE = { details: 80, pause_ms: 2000, reuse_days: 30 };
const EXPOSE_WORDS =
  /provision|courtage|pacht|miete|erschlie|abriss|bungalow|datsche|bebau|baulast/i;
// Sentences that name a person or a way to reach one are not kept.
const CONTACT =
  /(?<!\p{L})(?:Herrn?|Frau|Ansprechpartner\p{L}*|Telefon|Tel\.|Mobil|E-Mail)(?!\p{L})|@|www\./u;
const withoutContacts = (text) =>
  noPhone(
    clean(text)
      .split(/(?<=[.!?])\s+(?=\p{Lu})/u)
      .filter((sentence) => !CONTACT.test(sentence))
      .join(' '),
  );
// "€ 2.380,00 %" is a sum: a share of that size does not exist.
function commissionLine({ value, numeric }) {
  const sum = shown({ value, numeric });
  if (sum > 100 && !/^[^€]*%\s*$/.test(value ?? ''))
    return `Käuferprovision: ${Math.round(sum)} €.`;
  if (/keine/i.test(value)) return 'Keine Käuferprovision.';
  return `Käuferprovision: ${clean(value)}.`;
}

// The page of one offer: commission, rent and the seller's words. No contact data.
export function sparkasseDetail(html) {
  const data = /<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s.exec(html)?.[1];
  const estate = data && JSON.parse(data).props?.pageProps?.estate;
  if (!estate) throw new Error('Exposé nicht lesbar.');
  const facts = [];
  const words = [];
  for (const section of estate.frontendItems ?? [])
    for (const content of section.contents ?? [])
      for (const item of content.data ?? []) {
        const { name, label = '', value, numeric } = item;
        if (content.type === 'attributeTable') {
          if (name === 'salesCommission' && value) facts.unshift(commissionLine(item));
          else if (name === 'rentCold' && numeric > 0) {
            const rent = shown(item);
            facts.push(
              `Miete: ${String(rent).replace('.', ',')} € ${rent < 200 ? 'monatlich' : '(Zeitraum nicht genannt)'}.`,
            );
          } else if (/erschlie|pacht|hausgeld|bebau|zustand/i.test(label) && value)
            facts.push(`${label}: ${value}.`);
        } else if (typeof item.content === 'string') {
          if (/^(?:estate|equipment)Description$/.test(name)) words.push(item.content);
          else
            words.push(
              ...item.content.split(/(?<=[.!?])\s+|\n+/).filter((x) => EXPOSE_WORDS.test(x)),
            );
        }
      }
  const street = [estate.address?.street, estate.address?.streetNumber].filter(Boolean).join(' ');
  return {
    text: [...facts, withoutContacts(words.join(' '))].join(' ').slice(0, 3000),
    street: street || null,
  };
}

// The offer again with what its own page says.
export function withExpose(o, { text, street }, day) {
  const location = street && o.location && !o.location.includes(street);
  const full = offer({
    source: o.source,
    url: o.url,
    title: o.title,
    text,
    location: location ? `${street}, ${o.location}` : o.location,
    price_eur: o.price_eur,
    price_kind: o.price_kind === 'anfrage' ? 'anfrage' : null,
    area_m2: o.area_m2,
    latitude: o.latitude,
    longitude: o.longitude,
  });
  if (/bungalow|datsche|abriss/i.test(`${o.title} ${text}`))
    full.note = [full.note, 'Exposé nennt Bungalow, Datsche oder Abriss.']
      .filter(Boolean)
      .join(' ');
  return { ...full, detail_at: day };
}

// Reads the pages of offers within the budget; a result holds for a month.
export async function sparkasseExposes(
  offers,
  read,
  { budget_eur, fetcher, pauseMs, earlier = [], today, max = SPARKASSE.details },
) {
  const own = reader('sparkasse', { fetcher, pauseMs: pauseMs && SPARKASSE.pause_ms });
  const known = new Map(earlier.map((o) => [o.url, o]));
  const fresh = (day) => (Date.parse(today) - Date.parse(day)) / 86_400_000 <= SPARKASSE.reuse_days;
  let asked = 0;
  let unread = 0;
  const full = new Map();
  for (const o of [...offers].sort((a, b) => isParkingOffer(b) - isParkingOffer(a))) {
    const wanted =
      !/Zwangsversteigerung/.test(o.text) &&
      (o.price_kind === 'anfrage' || (o.price_eur > 0 && o.price_eur <= budget_eur));
    const old = known.get(o.url);
    if (wanted && old?.detail_at && fresh(old.detail_at) && old.price_eur === o.price_eur) {
      full.set(o, { ...withExpose(o, { text: old.text }, old.detail_at), location: old.location });
      continue;
    }
    let detail = null;
    if (wanted && asked < max) {
      asked++;
      detail = await own.get(o.url, sparkasseDetail, ONE_PAGE);
    } else if (wanted) unread++;
    if (detail) full.set(o, withExpose(o, detail, today));
  }
  read.errors.push(...own.errors);
  if (unread) read.limit(`Grenze von ${max} Exposés erreicht: ${unread} nicht gelesen.`);
  return offers.map((o) => full.get(o) ?? o);
}

export function blbCards(html, url) {
  return [...dom(html).querySelectorAll('article')].flatMap((el) => {
    const link = el.querySelector('a[href*="pressemitteilung"]');
    const title = clean(el.querySelector('h2')?.textContent);
    const price = /Kaufpreisvorstellung:?\s*([\d.]+)(?:,\d\d)?\s*(?:EUR|€)/.exec(el.textContent);
    if (!link || !title || !price) return [];
    const place = /\bin\s+(.+)$/.exec(title)?.[1] ?? null;
    return [
      offer({
        source: 'blb-brandenburg',
        url: new URL(link.getAttribute('href'), url).href,
        title,
        location: place,
        state: 'br',
        price_eur: Number(price[1].replaceAll('.', '')),
        price_kind: 'mindest',
        note: 'Kaufpreisvorstellung des Landes, Verkauf gegen Gebot.',
      }),
    ];
  });
}

// The seller's shop page on Kleinanzeigen: the adverts are data inside one attribute.
export function zfmAds(html, url) {
  const island = dom(html).querySelector('astro-island[props*="initialAds"]');
  if (!island) throw new Error('ZFM: Anzeigenliste nicht erkannt.');
  const ads = JSON.parse(island.getAttribute('props')).initialAds[1].ads[1];
  return ads.map(([, ad]) => {
    const field = (name) => ad[name]?.[1] ?? '';
    const title = noPhone(field('title'));
    const where = clean(field('location'));
    const sa = /sachsen-anhalt/i.test(where);
    const said = `${title} ${noPhone(field('description'))}`;
    return offer({
      source: 'zfm-sachsen',
      url: new URL(field('url'), url).href,
      title,
      text: noPhone(field('description')),
      location: where.replace(/^[^-]+(?:-Anhalt)? - /, ''),
      state: sa ? 'st' : 'sn',
      price_eur: euro(field('price')),
      price_kind: /bieterverfahren|gebot/i.test(said) ? 'mindest' : null,
      area_m2: sqm((ad.tags?.[1] ?? []).map(([, t]) => t).join(' ')),
    });
  });
}

export function lmbvList(html) {
  return [...dom(html).querySelectorAll('.medialink a[href*="/immobilie/"]')].map((a) =>
    a.getAttribute('href'),
  );
}
const LAND_NAMES = { Sachsen: 'sn', Brandenburg: 'br', 'Sachsen-Anhalt': 'st', Thüringen: 'th' };
export function lmbvDetail(html, url) {
  const document = dom(html);
  document.querySelectorAll('script,style,nav,header,footer').forEach((x) => x.remove());
  const said = clean(document.body.innerHTML.replace(/<[^>]+>/g, ' ').replace(/\u00ad/g, ''));
  const title = clean(document.querySelector('h1')?.textContent).replace(/\u00ad/g, '');
  const size = /Größe:\s*([\d.]+)\s*(m²|ha)/.exec(said);
  const land = /Land:\s*([\p{L}-]+)/u.exec(said)?.[1];
  const district = /Gemarkung:\s*([\p{L} .-]+?)\s+(?:Flur|Nutzung)/u.exec(said)?.[1];
  const low = /Mindestgebot\D{0,40}?([\d.]+)(?:,\d\d|,-)?\s*(?:EUR|€|Euro)/i.exec(said)?.[1];
  const price = low ? Number(low.replaceAll('.', '')) : null;
  return offer({
    source: 'lmbv',
    url,
    title,
    text: duties(said).join(', '),
    location: district ?? /\bin\s+(.+)$/.exec(title)?.[1],
    state: LAND_NAMES[land] ?? null,
    price_eur: price,
    price_kind: price ? 'mindest' : 'anfrage',
    area_m2: size ? Number(size[1].replaceAll('.', '')) * (size[2] === 'ha' ? 10_000 : 1) : null,
  });
}

// Auction house, the railway and the state development company of Thuringia: unbuilt land only.
// Only facts are kept from their pages: no descriptions, no contact persons.
export const DETAILS = { max: 12, up_to_eur: 50_000 };
// Said on a page and worth knowing before a bid; `duties` adds the burdens.
const SITE_FACTS = [
  [/hochwasser|HQ ?(?:100|häufig|mittel|selten)/i, 'Hochwassergefahr genannt'],
  [/biotop|vogelschutz|naturschutz|landschaftsschutz/i, 'Schutzgebiet oder Biotop genannt'],
  [/eisenbahnrechtlich/i, 'bahnrechtliche Widmung möglich, Freistellung offen'],
  [/(?<!nicht |un)verpachtet/i, 'verpachtet'],
  [/kein Fahrrecht/i, 'kein Fahrrecht'],
  [/Dienstbarkeit/i, 'Dienstbarkeit im Grundbuch'],
  [/§ ?34/, 'Innenbereich § 34 laut Anbieter'],
  [/Wohnbaufläche/i, 'Wohnbaufläche im Flächennutzungsplan'],
  [/Gartengrundstück/i, 'Nutzung als Garten'],
];
const siteFacts = (said) => [
  ...SITE_FACTS.filter(([re]) => re.test(said)).map(([, label]) => label),
  ...duties(said).filter((label) => label !== 'Aufgeld oder Provision'),
];
// Buyer's premium of the auction, the same steps as at the DGA houses.
const PREMIUM_NOTE = 'Auktion: Aufgeld 17,85 % bis 19.999 €, ab 20.000 € 11,9 %.';
const isoDay = (text) => {
  const m = /(\d\d)\.(\d\d)\.(\d{4})/.exec(text ?? '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const stateNamed = (name) =>
  LANDS.find(([, slug]) => slug === clean(name).toLowerCase().replaceAll('ü', 'ue'))?.[0] ?? null;
// The text of an element with a space between the blocks.
const blockText = (el) => clean(el?.innerHTML.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' '));

// Reads the offer pages within reach of the budget, the priced ones first.
async function offerPages(read, offers, parse) {
  const wanted = offers
    .filter((o) => !(o.price_eur > DETAILS.up_to_eur))
    .sort((a, b) => (a.price_eur == null) - (b.price_eur == null));
  if (wanted.length > DETAILS.max)
    read.limit(`Grenze von ${DETAILS.max} Detailseiten erreicht (${wanted.length}).`);
  const full = new Map();
  for (const o of wanted.slice(0, DETAILS.max)) {
    const found = await read.get(o.url, (html) => parse(html, o), ONE_PAGE);
    if (found) full.set(o, found);
  }
  return offers.map((o) => full.get(o) ?? o);
}

const IAD = 'https://www.ia-deutschland.de/auktionsobjekte/';
function iadOffer({ url, title, location, price_eur, area_m2, text = '' }) {
  const after = /nachauktion/i.test(title) && 'Nachauktion: in der Auktion ohne Zuschlag.';
  return {
    ...offer({
      source: 'iad',
      url,
      title,
      text,
      location,
      price_eur,
      price_kind: price_eur ? 'mindest' : 'anfrage',
      area_m2,
      note: [after, PREMIUM_NOTE].filter(Boolean).join(' '),
    }),
    auction: true,
  };
}
export function iadList(html, url, drop = () => {}) {
  const cards = [...dom(html).querySelectorAll('.inx-property-list-item')];
  if (!cards.length) throw new Error('IAD: Objektliste nicht erkannt.');
  return cards.flatMap((el) => {
    const link = el.querySelector('.inx-property-list-item__title a[href]');
    if (!link) return [];
    const part = (name) => clean(el.querySelector(`.inx-property-list-item__${name}`)?.textContent);
    const at = new URL(link.getAttribute('href'), url);
    at.search = '';
    const lot = iadOffer({
      url: at.href,
      title: link.textContent,
      location: part('location'),
      price_eur: euro(part('property-price')),
      area_m2: sqm(el.querySelector('[title="Grundstücksfläche"]')?.parentElement.textContent),
    });
    const type = part('property-type');
    if (
      !/grundstück|acker|wald|wiese|forst|freizeit|garten|fläche/i.test(type) ||
      /haus|wohnung|hotel|erbbau|genutzte immobilie/i.test(lot.title)
    ) {
      drop('haus', lot, 'Gebäude, Wohnung oder Erbbaurecht laut Art oder Titel.');
      return [];
    }
    return [lot];
  });
}
export function iadDetail(html, lot) {
  const document = dom(html);
  const main = document.querySelector('.inx-single-property__main-content');
  if (!main) throw new Error('IAD: Objektseite nicht erkannt.');
  const head = (name) =>
    clean(main.querySelector(`.inx-single-property__head-${name}`)?.textContent);
  // After the facts follow the conditions of the house, the same on every page.
  const said = blockText(main).split(/Sonstiges |Bei diesem Objekt handelt/)[0];
  const cadastral = /Katasterangaben:?\s*(.{5,300}?)(?=\s*(?:Grundstücksgröße|Flächen |$))/.exec(
    said,
  )?.[1];
  const value = /Bodenrichtwert[^€]{0,40}?([\d.,]+)\s*(?:EUR|€)\s*\/\s*m²/.exec(said)?.[1];
  const size = main.querySelector('[title="Grundstücksfläche"]')?.closest('div').parentElement;
  return iadOffer({
    url: lot.url,
    title: lot.title,
    location: head('location') || lot.location,
    price_eur: euro(head('primary-price')) ?? lot.price_eur,
    area_m2: sqm(size?.textContent) ?? lot.area_m2,
    text: [
      cadastral && `Katasterangaben: ${cadastral}`,
      value && `Bodenrichtwert laut Anbieter ${value} €/m²`,
      ...siteFacts(said),
    ]
      .filter(Boolean)
      .join(', '),
  });
}

const DB = 'https://dbimmobilien.deutschebahn.com/dbimmobilien/Immobilienangebote/';
const dbId = (url) => /-(\d+)(?:\?|$)/.exec(url)?.[1];
function dbOffer({ auction, price_eur, ...fields }) {
  return {
    ...offer({
      source: 'bahn',
      ...fields,
      price_eur,
      price_kind: !price_eur ? 'anfrage' : auction ? 'mindest' : null,
      note: [auction && PREMIUM_NOTE, fields.note].filter(Boolean).join(' '),
    }),
    ...(auction && { auction: true }),
  };
}
export function dbList(html, url, drop = () => {}) {
  const cards = [...dom(html).querySelectorAll('article.m-teaser-estate')];
  if (!cards.length && !/Gefundene Immobilien/.test(html))
    throw new Error('DB Immobilien: Angebotsliste nicht erkannt.');
  return cards.flatMap((el) => {
    const link = el.querySelector('a[href]');
    if (!link) return [];
    const fact = (label) =>
      clean(
        [...el.querySelectorAll('.m-teaser-estate__fact')]
          .find((x) => x.querySelector('dt')?.textContent.includes(label))
          ?.querySelector('dd')?.textContent,
      );
    const badges = [...el.querySelectorAll('.m-teaser-estate__badge')].map((x) =>
      clean(x.textContent),
    );
    const row = dbOffer({
      url: new URL(link.getAttribute('href'), url).href,
      title: el.querySelector('h3')?.textContent,
      location: fact('Stadt').replace(/,\s*DEU$/, ''),
      state: stateNamed(fact('Bundesland')),
      price_eur: euro(fact('Kaufpreis')),
    });
    if (!badges.includes('Kauf')) drop('art', row, 'Mietangebot, kein Kauf.');
    else if (!badges.includes('Grundstück')) drop('haus', row, 'Kein unbebautes Grundstück.');
    else return [row];
    return [];
  });
}
export function dbDetail(html, lot) {
  const document = dom(html);
  const facts = new Map(
    [...document.querySelectorAll('tr')].map((tr) =>
      [...tr.querySelectorAll('td')].slice(0, 2).map((td) => clean(td.textContent)),
    ),
  );
  if (!facts.has('Objektart')) throw new Error('DB Immobilien: Objektseite nicht erkannt.');
  document.querySelectorAll('script,style,nav,header,footer').forEach((x) => x.remove());
  const said = blockText(document.body).split(/RECHTLICHER HINWEIS/)[0];
  const auction = lot.auction || /Auktions-?\s?(?:limit|Aufgeld)/i.test(said);
  return dbOffer({
    auction,
    url: lot.url,
    title: lot.title,
    location: `${facts.get('PLZ') ?? ''} ${facts.get('Ort') ?? ''}`,
    state: stateNamed(facts.get('Bundesland')) ?? lot.state,
    price_eur: euro(facts.get('Kaufpreis')) ?? lot.price_eur,
    area_m2: sqm(facts.get('Grundstücksfläche')),
    deadline: isoDay(facts.get('Ausschreibungsende')),
    text: [parcelWords(said), ...siteFacts(said)].filter(Boolean).join(', '),
    // "Nein" to "free of commission".
    note: !auction && facts.get('Provisionsfrei') === 'Nein' ? 'Käuferprovision fällt an.' : null,
  });
}

const LEG = 'https://www.leg-thueringen.de/immobilien/immobilienangebote/kaufangebote/';
const BUILDING = /haus|wohnung|gebäude|halle(?![\p{L}])|büro/iu;
export function legList(html, url, drop = () => {}) {
  const cards = [...dom(html).querySelectorAll('.uk-card-body')].filter((el) =>
    el.querySelector('.uk-h4 a[href]'),
  );
  if (!cards.length) throw new Error('LEG Thüringen: Angebotsliste nicht erkannt.');
  return cards.flatMap((el) => {
    const link = el.querySelector('.uk-h4 a');
    const [where, category] = [...el.querySelectorAll('.uk-grid .uk-width-expand')].map((x) =>
      clean(x.textContent),
    );
    const said = blockText(el);
    const size = /(?:Nutz|Grundstücks)fläche:\s*(.*?)\s*Preis:/.exec(said)?.[1] ?? '';
    const price_eur = euro(/Preis:\s*(.*)$/.exec(said)?.[1]);
    const row = offer({
      source: 'leg-thueringen',
      url: new URL(link.getAttribute('href'), url).href,
      title: link.textContent,
      text: [category, ...siteFacts(said)].filter(Boolean).join(', '),
      location: where?.replace(/\s*\([^()]*\)$/, ''),
      state: 'th',
      price_eur,
      price_kind: price_eur ? null : 'anfrage',
      area_m2: /\d\s*-\s*\d/.test(size) ? null : sqm(size),
    });
    if (
      /büro|hallen/i.test(category) ||
      BUILDING.test(row.title) ||
      (/wohnen/i.test(category) && !/grundstück|bauplatz|fläche/i.test(row.title))
    )
      drop('haus', row, 'Gebäude oder Wohnung laut Art oder Titel.');
    // "653 - 15.500 m²" against bids: a business park, no certain plot.
    else if (!price_eur && /\d\s*-\s*\d/.test(size))
      drop('art', row, 'Baugebiet mit Teilflächen im Bietverfahren, kein bestimmtes Grundstück.');
    else return [row];
    return [];
  });
}
export function legDetail(html, lot, today = new Date().toISOString().slice(0, 10)) {
  const document = dom(html);
  const main = document.querySelector('main.immo-show');
  if (!main) throw new Error('LEG Thüringen: Objektseite nicht erkannt.');
  const items = [...main.querySelectorAll('li')].map((x) => clean(x.textContent));
  const item = (label) =>
    items
      .find((x) => x.startsWith(`${label}:`))
      ?.slice(label.length + 1)
      .trim();
  // The contact person stands behind the description.
  main.querySelectorAll('#ap-container, form').forEach((x) => x.remove());
  const said = blockText(main).split(/Ihr Ansprechpartner(?! Karte)|E-Mail schreiben/)[0];
  // The leading zero of the postcode is missing: "7552 Gera".
  const place = item('Ort')?.replace(/^(\d{4})(?!\d)/, '0$1');
  const parcel = /^Gemarkung\s+(.+?),\s*(Flur\s*\d+),\s*(?:Flurstücke?:?\s*)?(\d.*)$/.exec(
    item('Flurstück') ?? '',
  );
  const changed = isoDay(/zuletzt geändert am:\s*([\d.]+)/.exec(said)?.[1]);
  const old = changed && changed < `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`;
  const price_eur = euro(item('Preis')) ?? lot.price_eur;
  return offer({
    source: 'leg-thueringen',
    url: lot.url,
    title: lot.title,
    // The list card and the page can name the same fact.
    text: [
      ...new Set([
        parcel
          ? `Gemarkung ${parcel[1]}, ${parcel[2]}, Flurstück ${parcel[3]}`
          : parcelWords(`Flurstück ${item('Flurstück') ?? ''}`),
        ...lot.text.split(', '),
        ...siteFacts(said),
      ]),
    ]
      .filter(Boolean)
      .join(', '),
    location: place ?? lot.location,
    state: 'th',
    price_eur,
    price_kind: price_eur ? null : 'anfrage',
    area_m2: sqm(item('Grundstücksfläche')) ?? lot.area_m2,
    note: old ? `Seite zuletzt am ${changed.split('-').reverse().join('.')} geändert.` : null,
  });
}

// Classified adverts for land: the first page of each state and word. robots.txt allows no
// price filter.
export const KLEINANZEIGEN = {
  terms: ['wald', 'acker', 'wiese', 'garten', 'lagerplatz'],
  max_requests: 80,
  // "/s-grundstuecke-garten/sachsen/c207l3799" plus the word.
  url: (term, path) => `https://www.kleinanzeigen.de${path.replace('/c207', `/${term}/k0c207`)}`,
};
// A lease or the transfer fee of an allotment is no purchase of land.
const LEASE =
  /pachtgarten|kleingarten|ablöse|zu\s?verpachten|\bverpachte\b|zur pacht|pachtgrundstück|pachtland|zu\s?vermieten|\bvermiete\b/i;
const OWNED = /eigentum|eigenland|notar|grundbuch|pachtfrei|keine? pacht/i;
// Sellers enter hectares into the square-metre field: "1,85 m²".
function cardArea(size, said) {
  if (size == null || size >= 100) return size;
  const hectares = [...said.matchAll(/(?<![\d.,])(\d+(?:,\d+)?)\s*(?:ha(?!\p{L})|hektar)/giu)];
  if (hectares.some((m) => Number(m[1].replace(',', '.')) === size)) return size * 10_000;
  return Number.isInteger(size) && !/hektar|\d\s*ha\b/i.test(said) ? size : null;
}
export function classifiedPlots(html, term) {
  return classifiedCards(html).map((c) => {
    const shown = c.area_m2 == null ? '' : String(c.area_m2).replace('.', ',');
    // Without the field itself, so that it is not read again as a size from the text.
    const said = shown ? c.text.replaceAll(`${shown} m²`, '') : c.text;
    const area_m2 = cardArea(c.area_m2, `${c.title} ${said}`);
    return {
      ...offer({
        source: 'kleinanzeigen',
        url: c.url,
        title: c.title,
        text: area_m2 === c.area_m2 ? c.text : said,
        location: c.location,
        price_eur: c.price_eur,
        area_m2,
      }),
      term,
      ...(LEASE.test(`${c.title} ${said}`) && !OWNED.test(said) ? { land: false } : {}),
    };
  });
}

// One page after the other with a pause. Errors are kept; a refusal stops the source.
export function reader(source, { fetcher = fetchPublic, pauseMs = 600 } = {}) {
  const errors = [];
  let stopped = false;
  let asked = 0;
  // `detail`: one page about one offer; its failure says nothing about the source.
  const get = async (url, parse, { detail = false, ...options } = {}) => {
    if (stopped) return null;
    if (asked++ && pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    try {
      const r = await fetcher(url, options);
      if (r.robots?.allowed === false) throw new Error('robots.txt schließt die Seite aus.');
      return await parse(r.text ?? '', url, r);
    } catch (e) {
      const error = String(e.message || e).slice(0, 200);
      stopped = REFUSED.test(error);
      errors.push({
        source,
        url,
        error: stopped ? `${error} Quelle abgebrochen.` : error,
        ...(detail && !stopped && e.code !== 'BLOCKED' && { detail }),
      });
      return null;
    }
  };
  // A reached limit means unread offers: it belongs in the report.
  const limit = (error) => errors.push({ source, limit: true, error });
  // Follows numbered pages until one brings nothing new.
  // `patience`: pages without anything new in a row that end the list.
  const paged = async (urlOf, parse, max, full = 10, onLimit = null, patience = 1) => {
    const seen = new Map();
    let more = max <= 0;
    let stale = 0;
    for (let n = 1; n <= max; n++) {
      const rows = await get(urlOf(n), parse);
      const fresh = rows?.filter((x) => !seen.has(x.url)) ?? [];
      fresh.forEach((x) => seen.set(x.url, x));
      stale = fresh.length ? 0 : stale + 1;
      if (stale >= patience || rows?.length < full) break;
      more = n === max && fresh.length > 0;
    }
    if (more && onLimit) onLimit();
    else if (more) limit(`Grenze von ${max} Seiten erreicht: ${urlOf(max)}`);
    return [...seen.values()];
  };
  const requests = () => asked;
  // Entries a source itself leaves out, for the account of the report.
  const dropped = [];
  const drop = (stage, row, reason) => dropped.push({ stage, row, reason });
  return { get, paged, limit, requests, errors, drop, dropped };
}

// Farm and forest land is a list of its own.
export const IMMOWELT_CATEGORIES = ['grundstueck', 'landwirtschaft'];
export async function immoweltLists(read, categories) {
  const offers = [];
  for (const category of categories)
    for (const [i, [, slug]] of LANDS.entries())
      offers.push(
        ...((await read.get(
          `https://www.immowelt.de/suche/kaufen/${category}/${slug}/ad04de${i + 1}`,
          immoweltCards,
          STRICT,
        )) ?? []),
      );
  return counted(read, offers);
}

function counted(read, offers) {
  const kept = oneEach(offers);
  const left = new Set(kept);
  for (const o of offers) if (!left.has(o)) read.drop?.('doppel', o, 'Gleiche Anzeige zweimal.');
  return kept;
}

export const ZVNOW = { pages: 25, requests: 260, per_page: 40 };
const LGSA = 'https://www.lgsa.de/de/grundstuecke/';
const HLG = 'https://www.wunschgrundstueck.de/webservices/cors_api/hlg.php';

export const SOURCES = {
  async diia(read, { sales = { lots: {} }, today = new Date().toISOString().slice(0, 10) } = {}) {
    // One request for the ended lots: results for the collection and lots nobody bid on.
    collect(sales, (await read.get(ENDED_URL, diiaEnded, { detail: true })) ?? []);
    const lots = await diiaRunning(read);
    for (const lot of lots) {
      const detail = await read.get(lot.url, diiaDetail, { detail: true });
      if (!detail) continue;
      // The page starts with the bidding tool; access and rights are named in the description.
      const at = detail.text.search(/Zum Aufruf|Zusammenfassung/);
      lot.text = detail.text.slice(Math.max(0, at), Math.max(0, at) + 3000);
      if (detail.map_point) lot.map_point = detail.map_point;
      applyBids(lot, detail);
    }
    const unsold = afterSale(sales, { today, running: lots });
    for (const lot of unsold) {
      const detail = await read.get(lot.url, diiaDetail, { detail: true });
      if (detail?.map_point) lot.map_point = detail.map_point;
    }
    return [...lots, ...unsold];
  },
  async bima(read) {
    const offers = [];
    for (let offset = 0; offset < 2000; offset += 100) {
      const url = `https://apis.bundesimmobilien.de/immo/real_estate_offers/search?q=*&page_size=100&offset=${offset}`;
      const page = await read.get(url, (text) => {
        const json = JSON.parse(text);
        return { total: json.meta?.total, rows: bimaOffers(json, url) };
      });
      if (!page) break;
      offers.push(...page.rows);
      if (offset + 100 >= page.total) break;
      if (offset + 100 >= 2000) read.limit(`Grenze von 2000 Angeboten erreicht (${page.total}).`);
    }
    return offers;
  },
  async lgsa(read) {
    const lists = [
      'bebaute-und-unbebaute-grundstuecke',
      'freie-baugrundstuecke',
      'wald-und-jagd',
      'landwirtschaft',
    ];
    const offers = [];
    for (const list of lists)
      offers.push(...((await read.get(`${LGSA}${list}/`, lgsaCards)) ?? []));
    return offers;
  },
  // The server answers the last page but one with the first: only two pages without anything new in
  // a row end the list, and short pages (5, 10 or 25 are offered) lose the fewest plots to it.
  hlg: (read) => read.paged((n) => `${HLG}?anzperseite=5&seite=${n}`, hlgCards, 20, 0, null, 2),
  async 'zvg-pilot'(read, { fetcher, pauseMs }) {
    const { items, errors } = await courtLots({ fetcher, pauseMs: Math.min(pauseMs, 250) });
    read.errors.push(...errors.map((e) => ({ source: 'zvg-pilot', ...e })));
    return pilotOffers(items, undefined, read.drop);
  },
  async zvnow(read) {
    const offers = [];
    // Deeper lists, but never more requests than this in one run.
    let left = ZVNOW.requests;
    const cut = [];
    const parse = (html, url) => zvnowCards(html, url);
    for (const [i, [state, slug]] of LANDS.entries()) {
      const code = `lan_${String(i + 1).padStart(2, '0')}000000`;
      const before = read.requests();
      const rows = await read.paged(
        (n) => `https://www.zvnow.de/zwangsversteigerungen/in/${code}/${slug}?page=${n}`,
        parse,
        Math.min(ZVNOW.pages, left),
        ZVNOW.per_page,
        () => cut.push(left > 0 ? `${slug} (teilweise)` : slug),
      );
      left -= read.requests() - before;
      offers.push(...rows.map((x) => ({ ...x, state })));
    }
    if (cut.length)
      read.limit(
        `Grenze von ${ZVNOW.requests} Abrufen und ${ZVNOW.pages} Seiten je Land erreicht. Nicht vollständig gelesen: ${cut.join(', ')}.`,
      );
    return offers;
  },
  // Only the first page of each state: the site pages by script and ignores a page number.
  immowelt: (read) => immoweltLists(read, IMMOWELT_CATEGORIES),
  async sueddeutsche(read, { budget_eur }) {
    const offers = [];
    for (const [, slug] of LANDS)
      for (const list of ['grundstueck', 'garage-stellplatz'])
        offers.push(
          ...(await read.paged(
            (n) =>
              `https://immobilienmarkt.sueddeutsche.de/suche/kaufen-${list}-in-${slug}?pt=${budget_eur}&page=${n}`,
            sueddeutscheCards,
            10,
          )),
        );
    return offers;
  },
  async 'ohne-makler'(read, { budget_eur }) {
    const url = `https://www.ohne-makler.net/immobilien/grundstueck-kaufen/?price_max=${budget_eur}`;
    return (await read.get(url, ohneMaklerCards)) ?? [];
  },
  markt: (read, { budget_eur }) =>
    read.paged(
      (n) => `https://www.markt.de/immobilien/kaufen/?maxPrice=${budget_eur}&page=${n}`,
      marktCards,
      45,
      1,
    ),
  async sparkasse(read, context) {
    const offers = counted(read, await sparkasseList(read, context));
    return sparkasseExposes(offers, read, context);
  },
  async 'blb-brandenburg'(read, { budget_eur }) {
    const url =
      'https://blb.brandenburg.de/blb/de/aufgaben/facilitymanagement/liegenschaftsmanagement/immobilienangebote/';
    const offers = (await read.get(url, blbCards, STRICT)) ?? [];
    // Size and duties are only on the page of each offer.
    const wanted = offers.filter((x) => x.price_eur <= budget_eur);
    if (wanted.length > 6) read.limit(`Grenze von 6 Detailseiten erreicht (${wanted.length}).`);
    for (const o of wanted.slice(0, 6)) {
      const said = await read.get(
        o.url,
        (html) => clean(dom(html).body.innerHTML.replace(/<[^>]+>/g, ' ')),
        STRICT,
      );
      if (!said) continue;
      const size = /Grundstück(?:sgröße|sfläche|sfläche von)?\D{0,40}?([\d.]+)\s*m²/.exec(said);
      o.area_m2 = size ? Number(size[1].replaceAll('.', '')) : sqm(said);
      o.text = duties(said).join(', ');
    }
    return offers;
  },
  // One request per run.
  async 'zfm-sachsen'(read) {
    const url =
      'https://www.kleinanzeigen.de/pro/staatsbetrieb-sib-gb-zentrales-flaechenmanagement-sachsen';
    return (await read.get(url, zfmAds, STRICT)) ?? [];
  },
  async lmbv(read) {
    const url = 'https://www.lmbv.de/aufgaben/immobilien/immobilienangebote/';
    const offers = [];
    const links = (await read.get(url, lmbvList, STRICT)) ?? [];
    if (links.length > 10) read.limit(`Grenze von 10 Angebotsseiten erreicht (${links.length}).`);
    for (const link of links.slice(0, 10)) {
      const found = await read.get(link, lmbvDetail, ONE_PAGE);
      if (found) offers.push(found);
    }
    return offers;
  },
  async iad(read) {
    const list = (html, url) => iadList(html, url, read.drop);
    return offerPages(read, (await read.get(IAD, list, STRICT)) ?? [], iadDetail);
  },
  async bahn(read) {
    const running = await read.get(`${DB}auktionen`, (html, url) => dbList(html, url), STRICT);
    const auctions = new Set((running ?? []).map((o) => dbId(o.url)));
    const list = (html, url) => dbList(html, url, read.drop);
    const offers = (await read.get(`${DB}aktuelle-immobilienangebote`, list, STRICT)) ?? [];
    const marked = offers.map((o) =>
      auctions.has(dbId(o.url)) ? dbOffer({ ...o, note: null, auction: true }) : o,
    );
    return offerPages(read, marked, dbDetail);
  },
  async 'leg-thueringen'(read, { today }) {
    const offers = [];
    for (let n = 1, more = true; more && n <= 6; n++) {
      const page = await read.get(
        n > 1 ? `${LEG}seitekaufen-${n}/` : LEG,
        (html, url) => ({
          rows: legList(html, url, read.drop),
          more: html.includes(`seitekaufen-${n + 1}/`),
        }),
        STRICT,
      );
      offers.push(...(page?.rows ?? []));
      more = page?.more;
      if (more && n === 6) read.limit('Grenze von 6 Listenseiten erreicht.');
    }
    return offerPages(read, offers, (html, lot) => legDetail(html, lot, today));
  },
  gemeinde: (read, context) => townOffers(read, context),
  // Last: an offer that another source also has keeps that entry. At most 80 requests.
  async kleinanzeigen(read, { fetcher, pauseMs }) {
    const own = reader('kleinanzeigen', { fetcher, pauseMs: pauseMs && 2000 });
    const found = new Map();
    const lists = KLEINANZEIGEN.terms.flatMap((term) => REGIONS.map((r) => [term, r.path]));
    if (lists.length > KLEINANZEIGEN.max_requests)
      read.limit(
        `Grenze von ${KLEINANZEIGEN.max_requests} Abrufen erreicht: ${lists.length - KLEINANZEIGEN.max_requests} Listen nicht gelesen.`,
      );
    for (const [term, path] of lists.slice(0, KLEINANZEIGEN.max_requests)) {
      const parse = (html) => classifiedPlots(html, term);
      const rows = await own.get(KLEINANZEIGEN.url(term, path), parse, STRICT);
      for (const row of rows ?? []) if (!found.has(row.url)) found.set(row.url, row);
    }
    read.errors.push(...own.errors);
    return [...found.values()];
  },
};

// Each town is its own host: a refusal ends only that town. A few towns at a time.
export async function townOffers(
  read,
  { fetcher, pauseMs = 600, towns = TOWNS, today = new Date().toISOString().slice(0, 10) },
) {
  const offers = [];
  // `pages`: further pages of a list; `details`: more offer pages than usual for a long list.
  const one = async ({ town, state, url, pages = [], details }) => {
    const own = reader('gemeinde', { fetcher, pauseMs });
    const context = { town, state, url, today, details };
    const page = await own.get(url, (html) => townPage(html, context), STRICT);
    if (page) {
      const known = new Set(page.follow.map(([link]) => link));
      for (const next of pages) {
        const more = await own.get(
          new URL(next, url).href,
          (html) => townPage(html, context),
          ONE_PAGE,
        );
        page.follow.push(
          ...(more?.follow ?? []).filter(([link]) => !known.has(link) && known.add(link)),
        );
      }
      if (page.cut)
        own.limit(
          `${town}: Grenze von Unterseiten oder Dateien erreicht, ${page.cut} ausgelassen.`,
        );
      const found = [...page.inline];
      const files = [...page.listed];
      for (const [link, label] of page.follow) {
        const read = (html) => {
          const at = { ...context, url: link, label };
          const detail = townDetail(html, at);
          return { detail, files: detail ? [] : townFiles(html, at) };
        };
        const got = await own.get(link, read, ONE_PAGE);
        if (got?.detail) found.push(got.detail);
        for (const file of got?.files ?? [])
          if (files.length < TOWN.files && !files.some((f) => f.url === file.url)) files.push(file);
      }
      const listed = [];
      for (const file of files) {
        const readFile = async (text, _, r) => {
          const pages =
            r.bytes && /^%PDF/.test(Buffer.from(r.bytes.slice(0, 5)).toString('latin1'));
          if (!pages) return file;
          const said = await pdfPages(r.bytes, (n) =>
            Array.from({ length: Math.min(n, TOWN.file_pages) }, (__, i) => i + 1),
          );
          return townFile(said.join('\n'), file, context) ?? 'past';
        };
        const got = await own.get(file.url, readFile, { ...ONE_PAGE, max_bytes: TOWN.file_bytes });
        if (got !== 'past') listed.push(...[got ?? file].flat());
      }
      // Overview and offer page can name the same land: then only the entry with a price stays.
      const priced = new Set(found.filter((o) => o.price_eur).map((o) => o.area_m2));
      const kept = found.filter((o) => o.price_eur || !o.area_m2 || !priced.has(o.area_m2));
      offers.push(
        ...[...kept, ...listed].map((o) => {
          const { note, ...rest } = o;
          return { ...offer(rest), note };
        }),
      );
    }
    read.errors.push(...own.errors);
  };
  for (let i = 0; i < towns.length; i += 6) await Promise.all(towns.slice(i, i + 6).map(one));
  return offers;
}
