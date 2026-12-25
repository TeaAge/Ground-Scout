// Plot offers on town websites. One reader for running text, whatever the content system.
// Only figures, the heading and duty keywords are kept: no names, no telephone numbers.
import { parseHTML } from 'linkedom';
import { clean } from './core.mjs';

export const TOWN = { details: 6, files: 8, page_files: 2, file_pages: 6, file_bytes: 15_000_000 };

const PLOT =
  /grundst[üu]c?k|bauplatz|bauplätze|bauland|baugrund|flurst|gartenland|gartenfläche|wiese|acker|waldfläche|garage|stellplatz|gewerbefläche|baufläche|gemarkung/i;
const NOT_AN_OFFER =
  /stellenausschreib|stellenangebot|\bVOB\b|\bUVgO\b|vergabeverfahren|(?<!(?:laut|gemäß|nach) )bebauungsplan|flächennutzungsplan|grundsteuer|verpacht|\bpacht|vermiet|mietobjekt|zu mieten|laden|büro|praxis|formular|richtlinie|lageplan|datenschutz|bewerbungsbogen|bodenrichtwert|gutachterausschuss|\bsatzung|(?:gestaltungs|gebühren|beitrags)satzung|vergabekriterien|zwangsversteigerung|untersuchung|beurteilung|angebotsschreiben|übersichtsplan|allgemeine grundsätze|vergabe de[sr] |wurden? \d+ /i;
const BUILT =
  /(?<!un)bebaute|bebaut mit|bestands(?:hallen?|gebäude)|gebäude(?!-? ?und frei)|\bkita\b|(?:wohn|mehrfamilien|einfamilien|zweifamilien|geschäfts|reihen)haus(?! ?grundst)|eigentumswohnung|gaststätte|schulgebäude|\bschule\b|bahnhofsgebäude/i;
const UNBUILT = /unbebaut|baugrundstück|bauplatz|bauplätze|bauland|wiese|gartenland/i;
const GONE = /\b(?:verkauft|vergeben|reserviert)\b/i;
const OPEN_END = /ohne (?:abgabe)?frist|fortlaufend|bis auf weiteres|dauerausschreibung/i;
const MONTHS = 'januar februar märz april mai juni juli august september oktober november dezember';

export const DUTIES = [
  [/bau(?:ungs)?verpflichtung|bauzwang|baupflicht|bebauungsfrist/i, 'Bauverpflichtung'],
  [/wiederkaufsrecht|rückübertragung/i, 'Wiederkaufsrecht'],
  [/mehrerlös/i, 'Mehrerlösklausel'],
  [/aneignungsrecht|herrenlos/i, 'Aneignungsrecht, herrenlos'],
  [/kampfmittel/i, 'Kampfmittel'],
  [/bodendenkmal/i, 'Bodendenkmal'],
  [/\baufgeld|käuferprovision|courtage/i, 'Aufgeld oder Provision'],
  [/altlast/i, 'Altlast'],
  [/erbbau|erbpacht/i, 'Erbbaurecht'],
  [/höchstgebot|meistbietend|bieterverfahren/i, 'Verkauf gegen Gebot'],
  [/nicht bebaubar|baulich nicht (?:mehr )?nutzbar/i, 'nicht bebaubar'],
  [/gartenland/i, 'Gartenland'],
  [/grünfläche/i, 'Grünfläche'],
  [/im außenbereich/i, 'im Außenbereich'],
  [/stellplatzbaulast/i, 'Stellplatzbaulast'],
  [/abriss|abbruch|rückbau/i, 'Abriss oder Rückbau'],
];
// "Eine Bauverpflichtung besteht nicht" names no duty.
const DENIED = [
  /(?<!\p{L})(?:keine?r?|ohne)\s+(?:\p{L}+\s+){0,2}?(?:bau\p{L}*pflicht\p{L}*|bauzwang|altlast\p{L}*|wiederkaufsrecht\p{L}*|\p{L}*provision|courtage)/giu,
  /(?:bau\p{L}*pflicht\p{L}*|bauzwang|altlasten|wiederkaufsrecht)\s+(?:besteht|bestehen|ist|sind)\s+(?:\p{L}+\s+)?nicht(?:\s+(?:bekannt|vorgesehen|vereinbart))?/giu,
];
export const withoutDenied = (text) =>
  DENIED.reduce((left, re) => left.replace(re, ' '), String(text ?? ''));
export const duties = (text) => {
  const said = withoutDenied(text);
  return DUTIES.filter(([re]) => re.test(said)).map(([, label]) => label);
};

// linkedom writes some characters back as entities.
const plain = (text) =>
  text
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');

export const noPhone = (text) =>
  clean(plain(String(text ?? '')))
    .replace(/^(?:zum exposé|datei in neuem fenster öffnen:)\s*/i, '')
    .replace(/(?:tel(?:efon)?\.?:?\s*)?\b0\d{2,5}\s*[/ -]\s*\d{3,}[\d -]*/gi, '');

const number = (text) => Number(text.replaceAll('.', '').replace(/,(\d+)?-*$/, '.$1'));
const AMOUNT = String.raw`(\d{1,3}(?:\.\d{3})+|\d+)(,\d{1,2}-*|,-+)?`;
const CURRENCY = String.raw`(?:€|EUR\b|Euro\b)`;
const PER_SQM = String.raw`\s*(?:\/|je|pro)\s*(?:m²|m2\b|qm\b|Quadratmeter)`;
const LABEL = String.raw`(mindestgebot|mindestkaufpreis|mindestpreis|kaufpreisvorstellung|kaufpreis|verkaufspreis|angebotspreis|verkehrswert|preis)`;
const PRICED = new RegExp(
  String.raw`${LABEL}(?:(?!kosten|gebühr|richtwert)[^\d€]){0,80}?(?:${CURRENCY}\s*)?${AMOUNT}\s*(?:${CURRENCY})(?!${PER_SQM})`,
  'i',
);
const RATED = new RegExp(String.raw`${AMOUNT}\s*(?:${CURRENCY})${PER_SQM}`, 'gi');
const SIZE = String.raw`(\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?\s*(?:m²|m2\b|qm\b)`;
// "für 42.200,- €" is a price where the same sentence names the land.
const FOR_PRICE = new RegExp(String.raw`\bfür\s+${AMOUNT}\s*(?:${CURRENCY})(?!${PER_SQM})`, 'i');
const priceFor = (said) => {
  const sentence = said
    .split(/(?<!\b(?:ca|Nr|gem|bzw|inkl|zzgl))[.;!?]\s|\n/)
    .find(
      (s) =>
        FOR_PRICE.test(s) &&
        /grundst[üu]c?k|fläche|bauplatz|m²|\bqm\b/i.test(s) &&
        !/kosten|gebühr|förder|zuschuss|beitr/i.test(s),
    );
  const m = sentence && FOR_PRICE.exec(sentence);
  return m ? number(`${m[1]}${m[2] ?? ''}`) : null;
};
// Between a size and a price of the same plot no next plot starts and none is "auf Anfrage".
const NEXT_PLOT =
  /(?:preise?\b|\/ ?qm\b)\W{0,12}auf anfrage|(?:grundstücks|bauplatz)gr(?:ö|oe)(?:ß|ss)e/i;
// A house named at the top of a block: "Einfamilienhaus Musterstraße 4", also over two lines.
const HOUSE_AT = /^(?:\S+\.\d{4} )?(?:ein|zwei|mehr)familienhaus [\p{L}. -]+ \d+\b/iu;
const NAMED_SIZE = new RegExp(
  String.raw`(?:grundstücks(?:größe|fläche)|größe|fläche|groß)[^\d]{0,40}?${SIZE}`,
  'i',
);

export function deadlineOf(said, today) {
  const dates = [];
  const re = /(\d{1,2})\.\s?(\d{1,2}\.|[A-Za-zä]{3,9})\s?(20\d\d)/g;
  for (const m of said.matchAll(re)) {
    const month = m[2].endsWith('.')
      ? Number(m[2].slice(0, -1))
      : MONTHS.split(' ').indexOf(m[2].toLowerCase()) + 1;
    if (!month || month > 12) continue;
    const near = said.slice(Math.max(0, m.index - 110), m.index + m[0].length + 60);
    if (
      !/frist|bis (?:zum|spätestens|\w+tag)|bis\s*:?\s*\d|einzureichen|angebotsabgabe|abzugeben|einsendeschluss|eingegangen/i.test(
        near,
      )
    )
      continue;
    dates.push(`${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  }
  const last = dates.sort().at(-1) ?? null;
  const past = Boolean(last && last < today);
  const open = OPEN_END.test(said);
  // A passed date on an offer that stays open is no deadline any more.
  return { deadline: past && open ? null : last, expired: past && !open };
}

// The parcels as "Gemarkung X, Flur 2, Flurstück 7", so the register can be asked for them.
export function parcelWords(said) {
  const flat = said.replace(/\s+/g, ' ');
  const numbers = new Set(
    [
      ...flat.matchAll(
        /Flurst(?:ück(?:e[ns]?|s)?|\.)(?:\s*-?Nr\.?)?:?\s*(\d+(?:\/\d+)?(?:\s?[a-z](?!\p{L}))?)(?![\d.])/gu,
      ),
    ].map((m) => m[1]),
  );
  const districts = new Set(
    [...flat.matchAll(/Gemarkung:?\s+(\p{Lu}[\p{L}-]{2,})/gu)]
      .map((m) => m[1])
      .filter((name) => !/^(?:Flur|Flurstück|Größe)/.test(name)),
  );
  // Several districts: which parcel lies where is a guess.
  if (!numbers.size || numbers.size > 4 || districts.size !== 1) return null;
  const sections = new Set([...flat.matchAll(/\bFlur:?\s+(\d{1,3})\b/g)].map((m) => m[1]));
  const section = sections.size === 1 ? `, Flur ${[...sections][0]}` : '';
  return `Gemarkung ${[...districts][0]}${section}, Flurstück ${[...numbers].join(', ')}`;
}

// The words that say a house may be built, unless the same sentence denies it.
const BUILD_WORDS =
  /(?:im geltungsbereich (?:des|eines) rechts(?:wirksamen|kräftigen|gültigen) bebauungsplan\p{L}*|(?:nach|gemäß|gem\.) § ?34 (?:baugb|baugesetzbuch\p{L}*) (?:zu )?bebaubar|innerhalb (?:der|des) im zusammenhang bebauten orts|(?:baugrundstück|zur bebauung)[^.;]{0,90}(?:laut|gemäß|nach) (?:dem )?bebauungsplan)/iu;
export function buildWords(said) {
  const sentences = said.replace(/\s+/g, ' ').split(/(?<!Abs|Nr|gem|ca|bzw)[.;]\s/);
  const hit = sentences.find(
    (s) => BUILD_WORDS.test(s) && !/\b(?:nicht|kein\w*|außerhalb)\b/i.test(s),
  );
  if (!hit) return null;
  return /bebauungsplan/i.test(hit) ? 'Bauland im Bebauungsplan' : 'Bauland, laut Text bebaubar';
}

// Turns one stretch of text into an offer, or null if it is none.
export function readBlock({ title, text }, { town, state, url, today }) {
  // "Flur-Flurstück 1-80/2" is one parcel, not a range.
  let head = noPhone(title)
    .replace(/Flur-Flurstück:?\s*(\d{1,3})-(\d+(?:\/\d+)?)/, 'Flur $1, Flurstück $2')
    .slice(0, 140);
  // "Öffentliche Ausschreibung" alone does not say which land it is.
  const where = /(?:^|\n)(?:Lage|Anschrift|Grundstück):?\s+([^\n]{5,70})/.exec(text)?.[1];
  if (/ausschreibung/i.test(head) && where) head = `${noPhone(where)}: ${head}`.slice(0, 140);
  const said = `${head}\n${text}`;
  const published = /^(\d\d\.\d\d\.20\d\d)\b/.exec(text)?.[1];
  if (!PLOT.test(said) || NOT_AN_OFFER.test(head) || GONE.test(head)) return null;
  if (/\bist (?:bereits )?(?:verkauft|vergeben)\b/i.test(text)) return null;
  if (HOUSE_AT.test(text.split('\n').slice(0, 3).join(' '))) return null;
  if (
    /bebaut mit|mit bestands(?:hallen|gebäude)|\bbaujahr:? (?:ca\. )?(?:1[6-9]|20)\d\d/i.test(
      said,
    ) ||
    (BUILT.test(head) && !UNBUILT.test(head))
  )
    return null;
  // A whole sentence without a word for land is no heading of an offer.
  if (head.length > 60 && head.endsWith('.') && !PLOT.test(head)) return null;
  const { deadline, expired } = deadlineOf(said, today);
  if (expired) return null;
  const size = NAMED_SIZE.exec(said) ?? new RegExp(SIZE, 'i').exec(said);
  const area = size ? number(size[1]) : null;
  const priced = PRICED.exec(said);
  const apart = (at) => size && NEXT_PLOT.test(said.slice(size.index + size[0].length, at));
  let mixed = false;
  let zone = null;
  const rates = [...said.matchAll(RATED)]
    .filter((m) => {
      const before = said
        .slice(Math.max(0, m.index - 70), m.index)
        .split(/(?<!mind|ca|zzgl|inkl)[.;]\s/i)
        .at(-1);
      // The land value of the zone is no price, even under the heading "Mindestgebot".
      if (/richtwert/i.test(before)) {
        zone ??= number(`${m[1]}${m[2] ?? ''}`);
        return false;
      }
      return /preis|gebot/i.test(before) || !/erschlie|pacht|miete|richtwert|beitr/i.test(before);
    })
    .filter((m) => !apart(m.index) || !(mixed = true))
    .map((m) => number(`${m[1]}${m[2] ?? ''}`));
  let price =
    priced && !apart(priced.index) ? number(`${priced[2]}${priced[3] ?? ''}`) : priceFor(said);
  // A year or a plot number after the word "Preis" is no price.
  if (price !== null && price < 100) price = null;
  const rate = rates.length === 1 && !mixed ? rates[0] : null;
  if (!price && rate && area) price = Math.round(rate * area);
  if (!area && !price) return null;
  const bids =
    /mindestgebot|höchstgebot|gegen gebot|bieterverfahren|meistbietend|mindestens|\bmind\./i;
  const notes = [
    rates.length && !priced
      ? `Laut Seite ${rates.map((r) => r.toLocaleString('de-DE')).join(' / ')} €/m².`
      : null,
    zone && `Bodenrichtwert laut Seite ${zone.toLocaleString('de-DE')} €/m².`,
    published && `Veröffentlicht am ${published}.`,
    ...duties(said),
  ].filter(Boolean);
  return {
    source: 'gemeinde',
    url,
    title: `${town}: ${head}`,
    text: [
      /Flurst/.test(head) && /Gemarkung/.test(head) ? null : parcelWords(said),
      buildWords(said),
      ...duties(said),
    ]
      .filter(Boolean)
      .join(', '),
    location: town,
    state,
    price_eur: price,
    price_kind: !price
      ? 'anfrage'
      : // A town hardly sells below its appraisal: a floor, not the value of a forced sale.
        /verkehrswert/i.test(priced?.[1] ?? '') || bids.test(said)
        ? 'mindest'
        : 'fest',
    area_m2: area,
    deadline,
    note: notes.join(', '),
  };
}

// The page as lines of text, cut into stretches at headings.
export function pageParts(html) {
  const source = String(html ?? '');
  const empty = { base: null, heading: '', blocks: [], links: [], text: '' };
  // A PDF or another file behind a link is no page.
  if (/^(?:\s*%PDF|PK\W)/.test(source) || !/<[a-z!]/i.test(source)) return empty;
  const { document } = parseHTML(source);
  if (!document.documentElement) return empty;
  // The page itself can carry "cookie" in its class.
  const whole = [document.documentElement, document.body];
  document
    .querySelectorAll(
      'script,style,noscript,svg,nav,header:not([class*="entry"]),footer,aside,form,select,[class*="breadcrumb"],[class*="cookie"],[id*="cookie"]',
    )
    .forEach((x) => whole.includes(x) || x.remove());
  // Some themes keep only the headline in <main>.
  const main = document.querySelector('main') ?? document.querySelector('#content');
  const length = (x) => clean(x?.textContent).length;
  const root =
    length(main) < 40 && length(document.body) > length(main)
      ? document.body
      : (main ?? document.body);
  if (!root) return empty;
  const lines = plain(
    root.innerHTML
      .replace(/<\/?h[1-5]\b[^>]*>/gi, (tag) => (tag[1] === '/' ? '\n' : '\n## '))
      .replace(/<\/?(?:p|div|li|tr|table|ul|ol|article|section)\b[^>]*>|<br\s*\/?>/gi, '\n')
      .replace(/<\/?t[dh]\b[^>]*>/gi, ' ')
      .replace(/<!--[\s\S]*?-->|<[^>]*>/g, ''),
  )
    .split('\n')
    .map((l) => clean(l))
    .filter(Boolean);
  // A heading tag around further tags leaves its mark alone on a line.
  for (let i = lines.length - 2; i >= 0; i--)
    if (lines[i] === '##' && /^(?:stadtteil|ortsteil|baugebiet|wohngebiet)\b/i.test(lines[i + 1]))
      lines.splice(i, 2, `## ${lines[i + 1]}`);
  const blocks = [];
  for (const line of lines) {
    const starts =
      line.startsWith('## ') ||
      /^(?:\d\d\.\d\d\.\d{4}\b|(?:öffentliche )?ausschreibung\b.{0,90}$)/i.test(line);
    if (starts || !blocks.length) blocks.push({ title: line.replace(/^## /, ''), lines: [] });
    blocks.at(-1).lines.push(line.replace(/^## /, ''));
  }
  // A heading that is only a date or "Ausschreibung" belongs to the words below it.
  for (const b of blocks)
    if (/^[\d.\s]*$|^(?:öffentliche )?ausschreibung\.?$/i.test(b.title))
      b.title = b.lines.find((l) => PLOT.test(l)) ?? b.title;
  const links = [...root.querySelectorAll('a[href]')].map((a) => ({
    text: clean(a.innerHTML.replace(/<[^>]+>/g, ' ') || a.getAttribute('title')),
    href: a.getAttribute('href'),
  }));
  return {
    base: document.querySelector('base[href]')?.getAttribute('href') ?? null,
    heading: clean(document.querySelector('h1')?.textContent),
    blocks: blocks.map((b) => ({ title: b.title, text: b.lines.join('\n') })),
    links,
    text: lines.join('\n').replace(/^## /gm, ''),
  };
}

const sameHost = (a, b) => a.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '');
const OFFER_LINK =
  /grundst[üu]|bauplatz|baugrund|bauland|flurst|verkauf|expos|ausschreibung|gewerbefläche|garage|stellplatz/i;

// In a table the heading of a house stands above the line of its parcel.
const HOUSE_OVER = /^(?:ein|zwei|mehr)familienhaus\s+[\p{L}. -]+\s\d+\s?[a-z]?$/imu;

// A file by its path or by what the address asks for, as in "?file=a.pdf".
const isFile = (url) =>
  /\.(?:pdf|docx?)$/i.test(url.pathname) ||
  /Ext=(?:PDF|DOCX?)|\.(?:pdf|docx?)(?:&|$)/i.test(url.search);

// The links of a page as addresses, without session numbers.
function linksOf(page, context) {
  const base = new URL(context.url);
  // Some sites write all links relative to their front page.
  const root = page.base ? new URL(page.base, base) : base;
  return page.links.flatMap((link) => {
    let url;
    try {
      url = new URL(link.href, root);
    } catch {
      return [];
    }
    url.hash = '';
    // Session numbers would make the same page a new one every day.
    for (const [key, value] of [...url.searchParams])
      if (/^[0-9a-f]{32}$/.test(value)) url.searchParams.delete(key);
    const words = `${link.text} ${decodeURIComponent(url.pathname).replace(/[-_/]+/g, ' ')}`;
    return url.protocol === 'https:' ? [{ url, words, text: link.text }] : [];
  });
}

// Old folders are old offers.
const oldFile = (url) => /\/20(?:1\d|2[0-4])\//.test(decodeURIComponent(url.pathname + url.search));
const labelOf = (text) =>
  noPhone(text)
    .replace(/\(?\s*(?:PDF|DOCX?)\b[^)]*\)?/gi, '')
    .replace(/\s*\([\d.,]+\s*[KM]i?B\)/gi, '')
    .trim();

const fileOffer = (url, label, context) => ({
  source: 'gemeinde',
  url,
  title: `${context.town}: ${label.slice(0, 140)}`,
  text: duties(label).join(', '),
  location: context.town,
  state: context.state,
  price_eur: null,
  price_kind: 'anfrage',
  area_m2: new RegExp(SIZE, 'i').test(label) ? number(new RegExp(SIZE, 'i').exec(label)[1]) : null,
  note: 'Angaben stehen in einer Datei, nicht gelesen.',
});

// Files of an offer page that itself gives neither size nor price.
export function townFiles(html, context) {
  const page = pageParts(html);
  const head = page.heading || context.label || '';
  if (!PLOT.test(head) || NOT_AN_OFFER.test(head) || GONE.test(head)) return [];
  if (BUILT.test(head) && !UNBUILT.test(head)) return [];
  const files = linksOf(page, context).filter(
    ({ url, words }) =>
      isFile(url) && !oldFile(url) && ![NOT_AN_OFFER, GONE].some((re) => re.test(words)),
  );
  return [...new Set(files.map((f) => f.url.href))]
    .slice(0, TOWN.page_files)
    .map((url) => fileOffer(url, noPhone(head), context));
}

// Offers named on the overview page, the pages it links to, and the files it offers.
export function townPage(html, context) {
  const page = pageParts(html);
  const base = new URL(context.url);
  const inline = [];
  // Tables with one plot per line.
  const lines = page.text.split('\n');
  const isRow = (l) => /Flurst|Kaufpreis/i.test(l) && /\d\s*(?:m²|qm\b)/.test(l);
  const rows = lines.flatMap((l, i) => {
    if (!isRow(l)) return [];
    // Price and "verkauft" often stand on the line below the plot.
    const below = lines[i + 1] ?? '';
    const own = !isRow(below) && /€|EUR\b|verkauft|reserviert|vergeben/i.test(below);
    const above = lines.slice(lines.slice(0, i).findLastIndex(isRow) + 1, i).slice(-6);
    if (HOUSE_OVER.test(above.join('\n'))) return [];
    return [{ title: l, text: own ? `${l}\n${below}` : l }];
  });
  const table = rows.length >= 3;
  const said = [];
  for (const block of table ? rows : page.blocks) {
    if (table && GONE.test(block.text)) continue;
    const found = readBlock(block, context);
    if (!found) continue;
    said.push(`${block.title}\n${block.text}`);
    inline.push({ ...found, url: `${context.url}#angebot-${inline.length + 1}` });
  }
  const follow = new Map();
  const files = new Map();
  for (const link of linksOf(page, context)) {
    const { url, words } = link;
    if (!OFFER_LINK.test(words) || NOT_AN_OFFER.test(words)) continue;
    if (isFile(url)) {
      // The link text names the land; a bare file name has it on the line above.
      let label = labelOf(link.text);
      if (!PLOT.test(label) && /\.(?:pdf|docx?)\b/i.test(link.text)) {
        const at = lines.findIndex((l) => l.includes(link.text));
        if (at > 0) label = labelOf(lines[at - 1]);
      }
      if (oldFile(url) || GONE.test(label) || BUILT.test(label) || !PLOT.test(label)) continue;
      if (NOT_AN_OFFER.test(label)) continue;
      files.set(url.href, label);
    } else if (
      sameHost(url, base) &&
      url.href !== base.href &&
      !/drucken|contact|sitemap|[?&]modus=/.test(url.href)
    ) {
      // Only pages below this one or with an address that names an offer.
      if (
        /verkauf|angebot|grundst|bauplatz|baugrund|immobilie|ausschreibung/i.test(
          decodeURIComponent(url.href),
        )
      )
        follow.set(url.href, link.text);
    }
  }
  // A file about a district that the page itself already describes adds nothing.
  const told = (label) => {
    const district = /Gemarkung\s+(\p{Lu}[\p{L}-]+)/u.exec(label)?.[1];
    // Its own link text on the page does not count.
    return district && said.some((text) => text.replaceAll(label, '').includes(district));
  };
  const open = [...files].filter(([, label]) => !told(label));
  const listed = open.slice(0, TOWN.files).map(([url, label]) => fileOffer(url, label, context));
  const most = context.details ?? TOWN.details;
  const cut = Math.max(0, open.length - TOWN.files) + Math.max(0, follow.size - most);
  return { inline, listed, follow: [...follow].slice(0, most), ...(cut && { cut }) };
}

// The page of one offer.
export function townDetail(html, context) {
  const page = pageParts(html);
  // Some sites head every page with the name of the town.
  const own = /^(?:große kreisstadt|stadt|gemeinde|amt)\b[^:]{0,40}$/i.test(page.heading);
  const title = (own ? null : page.heading) || context.label || page.blocks[0]?.title || '';
  if (/wohngebäude|wohnhaus|das gebäude/i.test(page.text) && !UNBUILT.test(title)) return null;
  return readBlock({ title, text: page.text }, context);
}

// Lines of a price list such as "Parzelle 1 1.011 60.660 EUR".
const PARCEL_ROW =
  /^\s*(Parzelle\s+\d+[a-z]?)\s+(\d{1,3}(?:\.\d{3})+|\d+)(?:\s*m²)?\s+(\d{1,3}(?:\.\d{3})+|\d{4,})(?:,\d\d|,-+)?\s*(?:€|EUR|Euro)\s*$/gim;

// The file behind a listed offer. Null: the date has passed or it is no offer; the listed entry
// itself where the file says nothing more; several offers for a list of parcels.
export function townFile(text, listed, context) {
  if (String(text ?? '').trim().length < 100)
    return { ...listed, note: 'Datei ohne lesbaren Text (Scan).' };
  if (deadlineOf(text, context.today).expired) return null;
  const label = listed.title.replace(`${context.town}: `, '');
  const parcels = [...text.matchAll(PARCEL_ROW)].map(([, name, area, price]) => {
    const head = `${label}, ${name}`;
    const own = `Größe ${area} m², Kaufpreis ${price} €\n${text}`;
    const one = readBlock({ title: head, text: own }, context);
    const url = `${listed.url}#${name.toLowerCase().replace(/\s+/g, '-')}`;
    return one && { ...one, url, note: `Aus der Preisliste der Datei gelesen. ${one.note}` };
  });
  if (parcels.length > 1) return parcels.filter(Boolean);
  const found = readBlock({ title: label, text }, { ...context, url: listed.url });
  if (!found) return { ...listed, note: 'Datei gelesen, kein Preis und keine Fläche gefunden.' };
  const part = /teilfläche|flurstücksteil|\(teilweise\)/i.test(`${label} ${text}`);
  return {
    ...found,
    area_m2: found.area_m2 ?? listed.area_m2,
    note: [
      'Aus der Datei der Gemeinde gelesen.',
      part && 'Teilfläche: Vermessung und Kosten klären.',
      found.note,
    ]
      .filter(Boolean)
      .join(' '),
  };
}
