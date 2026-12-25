// Reads public classified lists and detail pages for the investment hunt.
// robots.txt is always respected by fetchPublic; blocked pages are reported, not bypassed.
import { parseHTML } from 'linkedom';
import { AMOUNT, clean, deNumber, wholeNumber } from './core.mjs';
import { postalLocation } from './geography.mjs';
import { fetchPublic } from './network.mjs';

const BASE = 'https://www.kleinanzeigen.de';

const PRICE = new RegExp(String.raw`(?<![\d.])(${AMOUNT})\s*€`);
const priceOf = (text) => {
  const m = PRICE.exec(text || '');
  return m ? wholeNumber(m[1]) || null : null;
};

export function classifiedURL({ category, code, term, page = 1 }) {
  return `${BASE}/s-${category}/${page > 1 ? `seite:${page}/` : ''}${term}/k0c${code}`;
}

export function classifiedCards(html) {
  const { document } = parseHTML(String(html || ''));
  return [...document.querySelectorAll('article[data-adid]')].flatMap((el) => {
    el.querySelectorAll('script,style,svg').forEach((x) => x.remove());
    const href = el.getAttribute('data-href');
    if (!href) return [];
    const parts = [...el.querySelectorAll('h2,h3,p,span')].map((x) => clean(x.textContent));
    const place = parts.find((t) => /^\d{5}\s+\p{L}/u.test(t)) || null;
    const area = parts.find((t) => /^\d[\d.,\s]*m²(?:\s*·.*)?$/.test(t));
    const priceText = parts.find((t) => /^\d[\d.\s]*€(?:\s*VB)?$/.test(t)) || '';
    const geo = place ? postalLocation(place) : null;
    return [
      {
        id: el.getAttribute('data-adid'),
        url: new URL(href, BASE).href,
        title: clean(el.querySelector('h2,h3')?.textContent),
        text: clean(parts.join(' ')),
        price_eur: priceOf(priceText),
        negotiable: /VB/.test(priceText),
        area_m2: area ? deNumber(area.split('m²')[0]) : null,
        location: place,
        state: geo?.state ?? null,
        latitude: geo?.latitude ?? null,
        longitude: geo?.longitude ?? null,
      },
    ];
  });
}

// immobilo.de repeats the offers of many portals; its list already carries the advert's text.
const PORTAL = 'https://www.immobilo.de';
export const portalURL = (state, page = 1, budget = 30000) =>
  `${PORTAL}/kaufen/grundstueck/${state}?${new URLSearchParams({ pf: '1000', pt: String(budget), sf: '250', page: String(page) })}`;

export function portalCards(html) {
  const { document } = parseHTML(String(html || ''));
  return [...document.querySelectorAll('.js-serp-item')].flatMap((el) => {
    const button = el.querySelector('.js-bookmark-btn');
    const data = (name) => clean(button?.getAttribute(`data-${name}`));
    if (!data('url')) return [];
    const location = data('address');
    const geo = postalLocation(/\b\d{5}\b.*/.exec(location)?.[0] ?? '');
    const [lat, lon] = (el.getAttribute('data-lat-lng') ?? '').split(',').map(Number);
    const source = el.querySelector('a[itemprop="clickout"]')?.getAttribute('href');
    return [
      {
        id: data('id'),
        url: source ? source.replace(/[?&]utm_.*$/, '') : new URL(data('url'), PORTAL).href,
        title: data('title'),
        text: clean(
          [...el.querySelectorAll('[class*="js-show-more-item"]')]
            .map((x) => x.textContent)
            .join(' '),
        ),
        price_eur: priceOf(data('price').replace(/,\d\d\b/, '')),
        negotiable: false,
        // "1.043" and "165,568" group thousands; "82,5" is a decimal.
        area_m2: /^\d{1,3}([.,]\d{3})+$/.test(data('space'))
          ? Number(data('space').replace(/[.,]/g, ''))
          : Number(data('space').replace(',', '.')) || null,
        location: location || null,
        state: geo?.state ?? null,
        latitude: lat || (geo?.latitude ?? null),
        longitude: lon || (geo?.longitude ?? null),
        // Read from a list: photos, plans and the note "sold" were not seen.
        brief: true,
      },
    ];
  });
}

export function classifiedOffer(html, url) {
  const { document } = parseHTML(String(html || ''));
  const heading = document.querySelector('#viewad-title');
  if (!heading) return null;
  const flags = [...heading.querySelectorAll('span')];
  const unavailable = flags
    .filter((x) => !/is-hidden/.test(x.className || ''))
    .map((x) => clean(x.textContent))
    .filter((x) => /reserviert|gelöscht|verkauft/i.test(x));
  flags.forEach((x) => x.remove());
  const body = document.querySelector('#viewad-description-text');
  body?.querySelectorAll('br').forEach((x) => x.replaceWith(' '));
  const details = [...document.querySelectorAll('.addetailslist--detail')]
    .map((x) => clean(x.textContent))
    .join('; ');
  const priceText = clean(document.querySelector('#viewad-price')?.textContent);
  const location = clean(document.querySelector('#viewad-locality')?.textContent);
  const geo = postalLocation(location);
  const street = clean(document.querySelector('#street-address')?.textContent).replace(/,$/, '');
  const meta = (name) =>
    Number(document.querySelector(`meta[property="og:${name}"]`)?.getAttribute('content')) || null;
  const area = /Grundstücksfläche\s*([\d.,]+)\s*m²|Fläche\s*([\d.,]+)\s*m²/.exec(details);
  return {
    url,
    title: clean(heading.textContent),
    text: clean(body?.textContent),
    details,
    price_eur: priceOf(priceText),
    negotiable: /VB/.test(priceText),
    // Struck-through price: nobody paid it.
    old_price_eur: priceOf(
      clean(document.querySelector('#viewad-price ~ [class*="old-price"]')?.textContent),
    ),
    area_m2: area ? deNumber(area[1] || area[2]) : null,
    location,
    state: geo?.state ?? null,
    latitude: geo?.latitude ?? null,
    longitude: geo?.longitude ?? null,
    // The page's own point is exact only when the seller gave a street.
    street: street || null,
    point: street && meta('latitude') ? { lat: meta('latitude'), lon: meta('longitude') } : null,
    published: clean(document.querySelector('#viewad-extra-info span')?.textContent) || null,
    unavailable: unavailable.join(', ') || null,
  };
}

// Sequential workers with a pause keep the load on the portal low.
export async function readPages(
  urls,
  parse,
  { fetcher = fetchPublic, workers = 3, pauseMs = 500 } = {},
) {
  const queue = [...urls];
  const pages = [];
  const errors = [];
  const work = async () => {
    while (queue.length) {
      const url = queue.shift();
      try {
        const r = await fetcher(url, {});
        pages.push({ url, value: parse(r.text || '', url), fetched_at: r.fetched_at });
      } catch (e) {
        const error = String(e.message || e).slice(0, 200);
        errors.push({ url, error });
        // A site that refuses once is left alone for the rest of the run.
        if (/\b(?:401|403|429)\b/.test(error)) {
          const host = new URL(url).host;
          for (let i = queue.length - 1; i >= 0; i--)
            if (new URL(queue[i]).host === host)
              errors.push({ url: queue.splice(i, 1)[0], error: `Nicht gelesen, ${host} sperrt.` });
        }
      }
      if (queue.length && pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    }
  };
  await Promise.all(Array.from({ length: workers }, work));
  return { pages, errors };
}

export function distanceKm(a, b) {
  if ([a?.latitude, a?.longitude, b?.latitude, b?.longitude].some((v) => v == null)) return null;
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return Math.round(12742 * Math.asin(Math.sqrt(h)) * 10) / 10;
}

export function quantile(values, q) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (pos - lo);
}

// Pages that answer but hold no advert: the layout changed or the site sends something else.
export const noCards = (source, list) =>
  list.pages.length && !list.errors.length && !list.pages.some((p) => p.value.length)
    ? [{ url: source, error: 'Keine Anzeigen erkannt (Seitenaufbau prüfen).' }]
    : [];
