// Readers for the public plot sources of the market scan. Each reader returns offers in one shape.
// Page texts are data only. A refusal (401, 403, 429, captcha) ends the reading of that source.
import { parseHTML } from 'linkedom';
import { bimaPage } from './adapters.mjs';
import { clean, deNumber } from './core.mjs';
import { courtLots, parseCourtLot } from './court-flats.mjs';
import { postalLocation } from './geography.mjs';
import { portalCards } from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import { withAge } from './offer-age.mjs';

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

const REFUSED = /\b(?:401|403|429)\b|captcha/i;
const area = (text) => {
  const m = /(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?\s*(?:m²|m2\b|qm\b)/i.exec(text ?? '');
  return m ? Number(`${m[1].replaceAll('.', '')}.${m[2] ?? 0}`) || null : null;
};
const euro = (text) => {
  const m = /(\d{1,3}(?:\.\d{3})+|\d+)(?:,\d\d)?\s*(?:€|EUR)/i.exec(text ?? '');
  return m ? Number(m[1].replaceAll('.', '')) : null;
};
const dom = (html) => parseHTML(String(html ?? '')).document;
const postcodeOf = (text) => /\b(?!00000)\d{5}\b/.exec(text ?? '')?.[0] ?? null;

// Many portal adverts are really lots of a forced sale or an auction: the number is no price.
const COURT =
  /zuschlag ist gegebenenfalls|anfragen ohne telefonnummer|zwangsversteiger|amtsgericht|verkehrswert|genutztes grundstück:/i;
const AUCTION = /versteigerung|auktion|startpreis/i;
const BIDS = /mindestgebot|bieterverfahren|gebotsverfahren|gegen gebot|höchstgebot/i;
function priceKind(fields, said) {
  if (fields.price_kind && fields.price_kind !== 'fest') return fields.price_kind;
  if (fields.price_eur != null && fields.price_eur < 10) return 'unklar';
  if (/erbbau|erbpacht/i.test(said)) return 'erbbau';
  if (COURT.test(said)) return 'verkehrswert';
  if (AUCTION.test(said)) return 'start';
  if (BIDS.test(said)) return 'mindest';
  // One euro or a few hundred for a whole plot is a placeholder or a rate per square metre.
  const { price_eur: price, area_m2: size } = fields;
  return price != null &&
    (price < 300 || (price < 1000 && price / (size || 1) < 2) || price / (size || 1) < 0.1)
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
  const postcode = postcodeOf(fields.postcode ?? location);
  const geo = postcode ? postalLocation(postcode) : null;
  const said = `${clean(fields.title)} ${clean(fields.text)}`;
  const note = noteOf(fields, said);
  return {
    source: fields.source,
    url: fields.url,
    title: clean(fields.title),
    text: clean(fields.text).slice(0, 3000),
    location: location || null,
    postcode,
    state: fields.state ?? geo?.state ?? null,
    price_eur: fields.price_eur ?? null,
    price_kind: priceKind(fields, said),
    area_m2: fields.area_m2 >= 5 ? fields.area_m2 : null,
    deadline: fields.deadline ?? null,
    age: fields.age ?? null,
    latitude: fields.latitude ?? geo?.latitude ?? null,
    longitude: fields.longitude ?? geo?.longitude ?? null,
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
        area_m2: area(/Grundstücks(?:größe|fläche)\D{0,3}([\d.]+\s*m²)/.exec(text)?.[1]),
        deadline: day ? `${day[3]}-${day[2]}-${day[1]}` : null,
      }),
    ];
  });
}

export function diiaDetail(html) {
  const document = dom(html);
  const main = document.querySelector('main') ?? document.body;
  main.querySelectorAll('script,style,nav,footer,.object-list-item').forEach((x) => x.remove());
  const text = clean(main.textContent);
  return {
    text,
    dealers_only: /nur für inländische Händler/i.test(text),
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
      area_m2: area(text),
    });
  });
}

export function hlgCards(html) {
  return [...dom(html).querySelectorAll('.line_bottom')].flatMap((el) => {
    const link = el.querySelector('a[href*="#objekt"]');
    const name = clean(el.querySelector('h2')?.textContent);
    if (!link || !name) return [];
    const text = clean(el.textContent);
    const size = area(/Bauplätze ab:\s*([\d.]+\s*m²)/.exec(text)?.[1]);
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
        area_m2: area(head),
      }),
    ];
  });
}

export function sueddeutscheCards(html, url) {
  return withAge(portalCards(html)).map((c) =>
    offer({
      ...c,
      source: 'sueddeutsche',
      url: c.url.replace('https://www.immobilo.de', new URL(url).origin),
      age: c.age_days,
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
      area_m2: area(a.querySelector('[title="Grundstücksfläche"]')?.textContent),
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
        area_m2: area(`${title} ${text}`),
        age: days,
      }),
      // Flats, houses and caravans share the list; only land categories are kept later.
      land: MARKT_LAND.test(category ?? ''),
    };
  });
}

const LAND_TITLE = /unbebaut|grundstück|acker|wald|wiese|bauplatz|bauland|garten|landwirt/i;
const BUILT_TITLE = /haus|wohn|gebäude|halle|(?<!un)bebaut/i;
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
        land: LAND_TITLE.test(title) && !BUILT_TITLE.test(title),
      },
    ];
  });
}

export const zvnowArea = (html) =>
  area(
    /Grundstück(?:sfläche|sgröße)?\s*([\d.]+(?:,\d+)?\s*m²)/.exec(dom(html).body.textContent)?.[1],
  );

const PILOT_LAND =
  /unbebaut|baureif|bauland|bauplatz|land- und forst|acker|wald|garten|stellplatz|garage/i;
const PILOT_BUILT = /haus|wohnung|wohnen|hofstelle|gebäude(?! und freifläche)/i;
export function pilotOffers(items, today = new Date().toISOString().slice(0, 10)) {
  return items.flatMap((item) => {
    const lot = parseCourtLot(item);
    const kind = item.objektart ?? '';
    if (!PILOT_LAND.test(kind) || PILOT_BUILT.test(kind)) return [];
    if (lot.auction_date && lot.auction_date < today) return [];
    return [
      offer({
        source: 'zvg-pilot',
        url: lot.url,
        title: `${kind}: ${item.titel ?? ''}`,
        text: `${item.beschreibung ?? ''} ${item.bruchteil ? `Bruchteil ${item.bruchteil}.` : ''}`,
        location: lot.location,
        postcode: lot.postcode,
        state: lot.state === 'unknown' ? null : lot.state,
        price_eur: lot.valuation_eur,
        price_kind: 'verkehrswert',
        area_m2: lot.land_m2,
        deadline: lot.auction_date,
        latitude: lot.latitude,
        longitude: lot.longitude,
      }),
    ];
  });
}

// One page after the other with a pause. Errors are kept; a refusal stops the source.
export function reader(source, { fetcher = fetchPublic, pauseMs = 600 } = {}) {
  const errors = [];
  let stopped = false;
  let asked = 0;
  const get = async (url, parse, options = {}) => {
    if (stopped) return null;
    if (asked++ && pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    try {
      const r = await fetcher(url, options);
      if (r.robots?.allowed === false) throw new Error('robots.txt schließt die Seite aus.');
      return parse(r.text ?? '', url);
    } catch (e) {
      const error = String(e.message || e).slice(0, 200);
      stopped = REFUSED.test(error);
      errors.push({ source, url, error: stopped ? `${error} Quelle abgebrochen.` : error });
      return null;
    }
  };
  // Follows numbered pages until one brings nothing new.
  const paged = async (urlOf, parse, max, full = 10) => {
    const seen = new Map();
    for (let n = 1; n <= max; n++) {
      const rows = await get(urlOf(n), parse);
      const fresh = rows?.filter((x) => !seen.has(x.url)) ?? [];
      fresh.forEach((x) => seen.set(x.url, x));
      if (!fresh.length || rows.length < full) break;
    }
    return [...seen.values()];
  };
  return { get, paged, errors };
}

const LGSA = 'https://www.lgsa.de/de/grundstuecke/';
const HLG = 'https://www.wunschgrundstueck.de/webservices/cors_api/hlg.php';

export const SOURCES = {
  async diia(read) {
    const url = 'https://www.diia.de/?page=objectListRunning&thema=auctions';
    const lots = (await read.get(url, diiaList)) ?? [];
    for (const lot of lots) {
      const detail = await read.get(lot.url, diiaDetail);
      if (!detail) continue;
      lot.text = detail.text.slice(0, 3000);
      if (detail.dealers_only) lot.note = 'Gebote laut Seite nur für inländische Händler.';
    }
    return lots;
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
  hlg: (read) => read.paged((n) => `${HLG}?seite=${n}`, hlgCards, 8),
  async 'zvg-pilot'(read, { fetcher, pauseMs }) {
    const { items, errors } = await courtLots({ fetcher, pauseMs: Math.min(pauseMs, 250) });
    read.errors.push(...errors.map((e) => ({ source: 'zvg-pilot', ...e })));
    return pilotOffers(items);
  },
  async zvnow(read) {
    const offers = [];
    for (const [i, [state, slug]] of LANDS.entries()) {
      const code = `lan_${String(i + 1).padStart(2, '0')}000000`;
      const rows = await read.paged(
        (n) => `https://www.zvnow.de/zwangsversteigerungen/in/${code}/${slug}?page=${n}`,
        zvnowCards,
        8,
      );
      offers.push(...rows.map((x) => ({ ...x, state })));
    }
    return offers;
  },
  // Only the first page of each state: the site pages by script and ignores a page number.
  async immowelt(read) {
    const offers = [];
    for (const [i, [, slug]] of LANDS.entries())
      offers.push(
        ...((await read.get(
          `https://www.immowelt.de/suche/kaufen/grundstueck/${slug}/ad04de${i + 1}`,
          immoweltCards,
          { robots_policy: 'respect' },
        )) ?? []),
      );
    return offers;
  },
  async sueddeutsche(read, { budget_eur }) {
    const offers = [];
    for (const [, slug] of LANDS)
      offers.push(
        ...(await read.paged(
          (n) =>
            `https://immobilienmarkt.sueddeutsche.de/suche/kaufen-grundstueck-in-${slug}?pt=${budget_eur}&page=${n}`,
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
};
