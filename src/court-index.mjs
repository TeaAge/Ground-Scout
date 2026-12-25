// Court lots whose list names no size: the index of zvnow.de holds a page for most proceedings.
// Postcode and file number, or postcode and court value, find the lot's own page; the page then
// joins the offers as a second entry of the same lot and is merged like any other copy.
import { APPRAISAL_INDEX, caseKey } from './appraisals.mjs';
import { proceedingOf } from './court-copies.mjs';
import { openKind, reader, SINGLE, zvnowDetail } from './market-sources.mjs';

export const COURT_INDEX = { pages: 40, per_postcode: 8, single_pages: 40 };

const PAGE = /<loc>(https:\/\/www\.zvnow\.de\/zwangsversteigerungen\/([^<.]+)\.[^<]+)<\/loc>/g;
// Addresses say what is sold; homes, shops and shares are not asked.
const HOME_PAGE =
  /(?:familien|reihen|doppel|wohn|ferien|wochenend|geschafts|fachwerk|bauern)-?haus|hauser|doppelhaushalfte|wohnung|zimmer|gewerbeeinheit|teileigentum|hotel|gaststatte/;

// Postcode to addresses of pages that may show land.
export function landPages(index) {
  const pages = new Map();
  for (const [, url, slug] of String(index ?? '').matchAll(PAGE)) {
    const at = /-(\d{5})(?=-|$)/.exec(slug);
    if (!at || at[1] === '00000' || HOME_PAGE.test(slug.slice(0, at.index))) continue;
    if (!pages.has(at[1])) pages.set(at[1], []);
    pages.get(at[1]).push(url);
  }
  return pages;
}

const pilotCase = (o) => {
  const m = /zvg-pilot\.de\/objekt\/([0-9]*)K([0-9]+)-(\d{4})/.exec(o.url ?? '');
  return m && caseKey(`${m[1]} K ${m[2]}/${m[3]}`);
};
// A court that leaves out its department still means the same case at the same place.
const sameCase = (a, b) => {
  if (!a || !b) return false;
  const [x, y] = [a.split('-'), b.split('-')];
  return x[1] === y[1] && x[2] === y[2] && (x[0] === y[0] || x[0] === '0' || y[0] === '0');
};
export function fitsPage(o, page) {
  const number = pilotCase(o);
  if (number) return sameCase(number, caseKey(page.notice?.file_number));
  return Boolean(page.notice?.value_eur) && Math.abs(page.notice.value_eur - o.price_eur) <= 1;
}

const NUMBERED = /zvg-pilot\.de\/objekt\/[0-9]*K[0-9]+-\d{4}-([a-z0-9-]+)/;

// Second entries for lots without a size. `pages` keeps every page read for the next runs.
export async function indexCopies(
  offers,
  { budget_eur, today, pages = {}, fetcher, pauseMs, errors, max = COURT_INDEX.pages },
) {
  const listed = new Set(offers.flatMap((o) => [o.url, ...(o.also ?? [])]));
  const wanted = offers
    .filter(
      (o) =>
        o.price_kind === 'verkehrswert' &&
        o.source !== 'zvnow' &&
        !o.area_m2 &&
        !o.lot_total_eur &&
        // The page gives the whole yard, not the ground of one garage.
        o.kind !== 'garage' &&
        o.postcode &&
        o.price_eur > 0 &&
        o.price_eur <= budget_eur,
    )
    .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'));
  if (!wanted.length) return [];
  const read = reader('zvnow', { fetcher, pauseMs });
  const index = await read.get(APPRAISAL_INDEX, landPages, { detail: true });
  const rows = new Map();
  let left = max;
  let missed = 0;
  for (const o of wanted) {
    const urls = (index?.get(o.postcode) ?? []).slice(0, COURT_INDEX.per_postcode);
    const fits = [];
    for (const url of urls) {
      if (!pages[url]) {
        if (left <= 0) {
          missed++;
          break;
        }
        left--;
        const detail = await read.get(url, zvnowDetail, { detail: true });
        if (detail) pages[url] = { url, ...detail, read_at: today };
      }
      if (pages[url] && fitsPage(o, pages[url])) fits.push(pages[url]);
    }
    // Two pages with the same value at one place name no single lot.
    if (fits.length !== 1) continue;
    const [page] = fits;
    if (listed.has(page.url) || rows.has(page.url)) continue;
    // The address of zvg-pilot writes some courts with their region.
    const court = proceedingOf(o) && NUMBERED.exec(o.url)?.[1];
    rows.set(page.url, {
      source: 'zvnow',
      url: page.url,
      title: o.title,
      text: page.text ?? '',
      location: o.location,
      postcode: o.postcode,
      state: o.state,
      price_eur: page.notice.value_eur ?? o.price_eur,
      price_kind: 'verkehrswert',
      area_m2: /anteil/i.test(page.text ?? '') ? null : (page.area_m2 ?? null),
      area_basis: page.basis,
      deadline: page.notice.deadline ?? o.deadline ?? null,
      notice: court
        ? { ...page.notice, file_number: numberOf(o), court: court.replace(/-/g, ' ') }
        : page.notice,
      ...(page.facts && { facts: page.facts }),
      latitude: o.latitude,
      longitude: o.longitude,
      kind: o.kind,
      seen_at: today,
    });
  }
  errors.push(...read.errors);
  if (missed)
    errors.push({
      source: 'zvnow',
      limit: true,
      error: `Grenze von ${max} Seiten aus dem Verzeichnis erreicht: Fläche von ${missed} Losen nicht gesucht.`,
    });
  return [...rows.values()];
}
const numberOf = (o) => {
  const m = /\/objekt\/([0-9]*K[0-9]+)-(\d{4})-/.exec(o.url);
  return `${m[1]}/${m[2]}`;
};

// Addresses of farm, forest and unbuilt lots.
const LAND_PAGE =
  /land-und-forst|landwirt|forstw|wald|acker|wiese|grunland|unbebaut|baugrund|bauland|bauplatz|garten|weinberg|grundstuck|flache|sonstiges/;
const landPage = (url) => {
  const slug = /zvnow\.de\/zwangsversteigerungen\/([^<./]+)\./.exec(url ?? '')?.[1];
  return Boolean(slug) && LAND_PAGE.test(slug) && !HOME_PAGE.test(slug);
};
const whole = (n) => n.toLocaleString('de-DE', { useGrouping: 'always' });
const LAPSED_NOTES = [
  'Wiederholter Termin: Wertgrenzen laut Quelle weggefallen.',
  'Früherer Termin: Zuschlag nach § 85a ZVG versagt.',
];
const caseAt = (number, postcode) => {
  const key = caseKey(number);
  return key && postcode ? `${key} ${postcode}` : null;
};
// Every name under which one case may already be split.
const casesOf = (o, page) => {
  const pilot = /zvg-pilot\.de\/objekt\/([0-9]*)K([0-9]+)-(\d{4})/.exec(o.url);
  const number = pilot ? `${pilot[1]} K ${pilot[2]}/${pilot[3]}` : o.notice?.file_number;
  return [
    o.url.split('#')[0],
    proceedingOf(o),
    caseAt(number, o.postcode),
    caseAt(page?.notice?.file_number, o.postcode),
  ].filter(Boolean);
};

function singleRows(lot, page, today) {
  const { singles, value_eur } = page;
  const total = Math.round(singles.reduce((sum, p) => sum + p.value_eur, 0) * 100) / 100;
  const differs = lot.price_eur > 0 && Math.abs(lot.price_eur - value_eur) > value_eur * 0.02;
  const repeated = (p) => singles.filter((x) => x.number === p.number).length > 1;
  return singles.map((p, i) => ({
    source: lot.source,
    url: `${lot.url}#los-${i + 1}`,
    title: `${lot.title} (Einzelgrundstück Flurstück ${p.number}${repeated(p) && p.section ? `, Flur ${p.section}` : ''})`,
    text: `${p.district ? `Gemarkung ${p.district}, ` : ''}${p.section ? `Flur ${p.section}, ` : ''}Flurstück ${p.number} (${whole(p.area_m2)} m²).`,
    location: lot.location,
    postcode: lot.postcode,
    state: lot.state,
    latitude: lot.latitude,
    longitude: lot.longitude,
    price_eur: p.value_eur,
    price_kind: 'verkehrswert',
    area_m2: p.area_m2,
    area_basis: 'bestandsverzeichnis',
    deadline: lot.deadline ?? page.notice?.deadline ?? null,
    notice: page.notice ?? null,
    // The land value of the page is one figure for the whole case: only the burdens count.
    ...(page.facts && { facts: { burdens: page.facts.burdens } }),
    note: [
      SINGLE,
      `Eines von ${singles.length} Grundstücken des Verfahrens, zusammen ${whole(total)} €.`,
      differs && 'Gesamtwert der Quellen weicht ab.',
      ...LAPSED_NOTES.filter((n) => lot.note?.includes(n)),
    ]
      .filter(Boolean)
      .join(' '),
    single_of: lot.url,
    ...(p.use && { said_use: p.use }),
    ...(p.built && { said_built: true }),
    lot_total_eur: total,
    ...(lot.price_eur > 0 && { lot_source_eur: lot.price_eur }),
    seen_at: today,
  }));
}

// One row per plot for court cases of land whose whole value is above the budget or unknown, read
// from the case's page on zvnow. `lots` are the merged lots of the run.
export async function proceedingSingles(
  all,
  lots,
  { budget_eur, today, pages = {}, fetcher, pauseMs, errors, max = COURT_INDEX.single_pages },
) {
  const split = new Set(
    all.filter((o) => o.lot_total_eur).flatMap((o) => casesOf(o, pages[o.url.split('#')[0]])),
  );
  const listed = new Set(all.map((o) => o.url));
  const wanted = lots
    .filter(
      (o) =>
        ['zvg-pilot', 'zvnow'].includes(o.source) &&
        ['verkehrswert', 'anfrage'].includes(o.price_kind) &&
        !o.lot_total_eur &&
        !(o.price_eur > 0 && o.price_eur <= budget_eur) &&
        !(o.deadline && o.deadline.slice(0, 10) < today),
    )
    .map((o) => {
      const urls = [o.url, ...(o.also ?? [])];
      const own = urls.find(landPage);
      // Without a page of its own, only land of zvg-pilot is looked up in the index.
      const search =
        !urls.some((url) => url.includes('zvnow.de/')) &&
        Boolean(o.postcode && pilotCase(o)) &&
        openKind(String(o.title).split(':')[0]);
      return { o, own, search };
    })
    .filter(({ own, search }) => own || search)
    .sort((a, b) => (a.o.deadline ?? '9999').localeCompare(b.o.deadline ?? '9999'));
  if (!wanted.length) return [];
  const read = reader('zvnow', { fetcher, pauseMs });
  const index = wanted.some((w) => w.search)
    ? await read.get(APPRAISAL_INDEX, landPages, { detail: true })
    : null;
  let left = max;
  let missed = 0;
  const rows = [];
  for (const { o, own, search } of wanted) {
    if (casesOf(o).some((key) => split.has(key))) continue;
    const urls = own
      ? [own]
      : (index?.get(o.postcode) ?? []).filter(landPage).slice(0, COURT_INDEX.per_postcode);
    for (const url of urls) {
      // A stored page of another case is not read again.
      if (search && pages[url] && !fitsPage(o, pages[url])) continue;
      // One from before the split is read once more, within the same limit.
      if (!pages[url] || pages[url].singles === undefined) {
        if (left <= 0) {
          missed++;
          break;
        }
        left--;
        const detail = await read.get(url, zvnowDetail, { detail: true });
        if (!detail) continue;
        pages[url] = { url, ...detail, read_at: today };
      }
      const page = pages[url];
      if (search && !fitsPage(o, page)) continue;
      const keys = casesOf(o, page);
      if (page.singles && !keys.some((key) => split.has(key))) {
        keys.forEach((key) => split.add(key));
        rows.push(...singleRows(o, page, today).filter((row) => !listed.has(row.url)));
      }
      break;
    }
  }
  errors.push(...read.errors);
  if (missed)
    errors.push({
      source: 'zvnow',
      limit: true,
      error: `Grenze von ${max} Seiten für Einzelgrundstücke erreicht: ${missed} Verfahren nicht gelesen.`,
    });
  return rows;
}
