// zvg-pilot links appraisals and notices of a lot free of charge (/api/document/ is allowed by its
// robots.txt). Only facts are kept: the text itself can name persons. A fact counts only where it
// is said of the property; general explanations, doubts and contradictions give null.
import { isLapsedLot, reader } from './market-sources.mjs';
import { isHouse } from './market-scan.mjs';
import { halfFits } from './lapsed-lots.mjs';
import { fetchPublic } from './network.mjs';
import { pdfPages } from './pdf-text.mjs';

export const COURT_DOCUMENTS = {
  lots: 40,
  pause_ms: 2000,
  reuse_days: 30,
  pages: 60,
  max_bytes: 15_000_000,
  timeout_ms: 60_000,
  // Less text than this is a scanned picture.
  scan_chars: 200,
};

const PROTECTED = [
  ['Landschaftsschutzgebiet', /Landschaftsschutzgebiet/i],
  ['Naturschutzgebiet', /Naturschutzgebiet/i],
  ['FFH', /(?<!\p{L})FFH(?!\p{L})|(?:Fauna-Flora|Flora-Fauna)-Habitat/u],
  ['Vogelschutzgebiet', /Vogelschutzgebiet/i],
  ['Biotop', /biotop/i],
  ['Wasserschutzgebiet', /wasserschutz(?:gebiet|zone)/i],
];
// General explanations and suppositions say nothing about this property.
const GENERAL =
  /(?<!\p{L})(?:umfasst|grundsätzlich|typisch|versteht|verstanden|gemeinhin|in der Regel|Grundsatz|kann|darf|dürfen|wenn|sofern|falls|sollten?|wäre|würde|eventuell\p{L}*|unterstellt)(?!\p{L})/iu;
const NOT = /(?<!\p{L})(?:nicht|kein\p{L}*|außerhalb|ohne|nein)(?!\p{L})/iu;
const PART = /Teilfläche|Teilbereich|teilweise|zum Teil|rückwärtig|Baureihe/i;

// One statement each; table cells without a full stop stay together.
const sentences = (flat) => flat.split(/(?<=[.!?;])\s+(?=[\p{Lu}„"0-9§])|\s*[·•▪ú\f]\s*/u);
const clauses = (s) => s.split(/(?<!\p{L})(?:aber|jedoch|sondern|allerdings)(?!\p{L})/iu);

const OUTSIDE = [
  /(?:Grundstück|Flurstück|Bewertungsobjekt|Wertermittlungsobjekt|Objekt|Fläche|(?<!\p{L})Es(?!\p{L}))[^.]{0,120}?(?<!\p{L})(?:liegt|liegen|befindet sich|befinden sich|ist|sind)\s[^.]{0,80}?(?<!nicht )im (?:planungsrechtlichen |baurechtlichen )?Außenbereich/iu,
  /(?:(?<![Aa]n)lage|gelegen)(?!\p{L})[^.]{0,80}?(?<!nicht )im (?:planungsrechtlichen |baurechtlichen )?Außenbereich/iu,
  /(?:Zulässigkeit|Bebaubarkeit)[^.]{0,60}(?:ergibt sich aus|richtet sich nach|nach) § ?35/iu,
];
const INSIDE = [
  /(?:Grundstück|Flurstück|Objekt|lage(?!\p{L}))[^.]{0,120}?(?:im (?:unbeplanten )?Innenbereich|im Geltungsbereich (?:eines|des) [^.]{0,60}?Bebauungsplan)/iu,
  /(?:Zulässigkeit|Bebaubarkeit)[^.]{0,80}?nach § ?34/iu,
  /(?:Grundstück|Flurstück|Objekt)[^.]{0,60}?(?:ist|sind|handelt es sich um) [^.]{0,30}?baureifes Land/iu,
];
const NO_RIGHT =
  /(?<!\p{L})(?:nicht (?:selbst(?:st)?ändig )?bebaubar|unbebaubar|keine? (?:Baugrundstück|Baulandfläche|Bauland|Baurecht)(?![\p{L}-])|Bebauung[^.]{0,40}?(?:nicht (?:zulässig|möglich|genehmigungsfähig)|unzulässig))/iu;

const WATER =
  'Überschwemmungsgebiet|überschwemmungsgefährdet|HQ ?100|Hochwasser(?:gefahren|risiko)?(?:gebiet|bereich|zone)';
const DRY = new RegExp(
  String.raw`(?<!\p{L})(?:nicht|kein\p{L}*|außerhalb)\s[^.]{0,60}?(?:${WATER})`,
  'iu',
);
const WET_SAID = [
  new RegExp(
    String.raw`(?:liegt|liegen|befindet sich|befinden sich|gelegen|lage)(?!\p{L})[^.]{0,120}?(?:im|in einem|in der|innerhalb)\s[^.]{0,60}?(?:${WATER})`,
    'iu',
  ),
  /als Überschwemmungsgebiet[^.]{0,40}?(?:gekennzeichnet|festgesetzt|ausgewiesen)/iu,
  /amtlich ausgewiesene[mnr]? Hochwasser/iu,
];

const NO_ACCESS =
  /(?<!\p{L})(?:keine? (?:eigene |gesicherte |direkte )?(?:Zufahrt|Zuwegung)(?!\p{L})|(?:Zufahrt|Zuwegung) (?:ist |besteht )?nicht (?:vorhanden|gegeben|gesichert|möglich)|(?:ist|sind) (?:verkehrlich |wegemäßig )?(?:noch )?nicht erschlossen|nur über fremde Grundstücke)/iu;
const ACCESS = [
  /Anfahrbarkeit:? gegeben/iu,
  /(?:Grundstück|Flurstück|Zuwegung|(?<!\p{L})Es(?!\p{L}))[^.]{0,80}?über [^.]{0,60}?wege\p{L}* zu erreichen/iu,
  /(?<!nicht )(?<!\p{L})zufahrbar/iu,
];

const LET = /ver(?:mietet|pachtet)/iu;
const LEASED = [
  /(?<!\p{L})(?:ist|sind|wird|werden)\s(?:[^.]{0,50}?\s)?ver(?:mietet|pachtet)/iu,
  /(?:Pachtvertrag|Mietvertrag|Pachtverhältnis|Mietverhältnis) (?:besteht|liegt vor)/iu,
];
const NOT_LEASED =
  /nicht (?:mehr )?ver(?:mietet|pachtet)|weder vermietet noch verpachtet|(?<!\p{L})(?:kein\p{L}* (?:(?:Miet|Pacht)-? ?(?:und|oder|\/) ?)?(?:Miet|Pacht)(?:vertrag|verträge|verhältnis)\p{L}*)(?![^.]*bekannt)/iu;

const NO_BURDEN =
  /keine(?:rlei)? (?:\p{L}+ )?Baulast|Baulast\p{L}*[^.]{0,80}?(?:keine (?:Eintragung|wertbeeinflussend)|nicht (?:eingetragen|vorhanden))/iu;
const BURDEN =
  /eingetragene[nr]? Baulast|Baulast(?:en)? (?:ist|sind) eingetragen|(?:ist|sind) (?:eine |zwei |folgende )?Baulast(?:en)? eingetragen/iu;

const LAND_REFORM =
  /(?:laufende[sn]?|anhängige[sn]?) (?:Flurneuordnungs|Flurbereinigungs|Bodenordnungs)verfahren|(?:Flurneuordnungs|Flurbereinigungs|Bodenordnungs)verfahren[^.]{0,80}?(?:noch nicht abgeschlossen|läuft|anhängig)/iu;
const CONTAMINATED =
  /(?:besteht|liegt) (?:ein )?(?:Altlast(?:en)?verdacht|Verdacht auf Altlasten)|als (?:Altlast(?:en)?verdachtsfläche|altlast(?:en)?verdächtige Fläche) (?:geführt|erfasst|eingetragen)|im Altlasten(?:kataster|verzeichnis) (?:geführt|erfasst|eingetragen)/iu;
// Unexploded ammunition: "gesichert", "wahrscheinlich" or a listed suspicion, not a general caution.
const AMMUNITION =
  /Kampfmittelverdachts?fläche|Kampfmittelverdacht (?:besteht|liegt vor)|(?:Vorhandensein|Vorkommen) von Kampfmitteln[^.]{0,60}?(?:gesichert|wahrscheinlich)|mit Kampfmitteln (?:belastet|zu rechnen)/iu;
// A listed building can hardly be pulled down, its upkeep is the owner's duty.
const LISTED =
  /denkmalgeschützte[nrms]? (?:ehemalige[nrms]? )?\p{L}*(?:gebäude|haus|stall|scheune|speicher|hof)|(?:Gebäude|Objekt|Grundstück) (?:steht|stehen) unter Denkmalschutz|als (?:Bau|Einzel|Kultur)denkmal (?:eingetragen|gelistet|geführt)/iu;
const NO_SEWER =
  /keine (?:zentrale )?(?:Abwasser(?:leitung|entsorgung|beseitigung|anschluss)|Kanalisation|Kanalanschluss)|Abwasser(?:entsorgung|beseitigung):? keine(?!\p{L})|nicht an (?:die|das) (?:öffentliche )?(?:Kanalisation|Kanalnetz|Abwassernetz) angeschlossen/iu;
const NEIGHBOURS =
  /(?:handelt es sich|Grundstück|Flurstück)[^.]{0,60}?(?:um eine|ist eine|stellt eine) Arrondierungsfläche/iu;

const euros = (text) => Number(text.replace(/\.(?=\d{3})/g, '').replace(',', '.'));
const only = (values) => (new Set(values).size === 1 ? values[0] : null);
// true or false as said; silence and contradiction are null.
const either = (yes, no) => (yes === no ? null : yes);

const LAND_VALUE = [
  /Bodenrichtwert(?: von| beträgt|:) ?(?:rd\. |ca\. )?(\d{1,4}(?:[.,]\d{1,2})?) ?(?:€|EUR|Euro) ?\/ ?(?:m²|m2|qm)/giu,
  /Bodenrichtwert für (?:baureifes Land|Bauland|Wohnbauland)[^0-9€]{0,40}?beträgt[^0-9€]{0,60}?(\d{1,4}(?:,\d{1,2})?) ?(?:€|EUR|Euro) ?\/ ?(?:m²|m2|qm)/giu,
  // A value set as a figure of its own below the sentence about the value map.
  /Bodenrichtwertkarte[^0-9€]{0,60}?(\d{1,4}(?:,\d{1,2})?) ?€ ?\/ ?m²/giu,
];

function landValue(flat) {
  const found = LAND_VALUE.flatMap((p) =>
    [...flat.matchAll(p)]
      .filter(
        (m) => !/angepasst|vorläufig|früher/i.test(flat.slice(Math.max(0, m.index - 40), m.index)),
      )
      .map((m) => euros(m[1])),
  );
  return only(found.filter((x) => x > 0));
}

function yearlyRent(said) {
  const found = [];
  for (const s of said) {
    if (
      !/pacht|miete/i.test(s) ||
      /marktüblich|ortsüblich|angesetzt|erzielbar|fiktiv|€ ?\/ ?(?:m²|ha|qm)/i.test(s)
    )
      continue;
    for (const m of s.matchAll(/(\d{1,3}(?:\.\d{3})+|\d+)(,\d\d)? ?(?:€|EUR|Euro)/giu)) {
      const sum = euros(`${m[1]}${m[2] ?? ''}`);
      const near = s.slice(Math.max(0, m.index - 60), m.index + m[0].length + 30);
      if (/monatlich|im Monat|pro Monat|je Monat/i.test(near))
        found.push(Math.round(sum * 1200) / 100);
      else if (/jährlich|Jahres|im Jahr|pro Jahr|je Jahr|p\. ?a\./i.test(near)) found.push(sum);
      else found.push(null);
    }
  }
  return only(found);
}

// Bulleted protected areas below "kartiert wie folgt", as map services print them.
function listedAreas(lines) {
  const found = [];
  let open = false;
  for (const [i, line] of lines.entries()) {
    const bullet = /^\s*[ú•▪*–-]/u.test(line);
    const joined = `${lines[i - 1] ?? ''} ${line}`.replace(/\s+/g, ' ');
    if (open && bullet) {
      if (!NOT.test(line))
        found.push(...PROTECTED.filter(([, p]) => p.test(line)).map(([name]) => name));
    } else if (!bullet && /folgt/i.test(line) && /kartiert wie folgt/i.test(joined))
      open = !NOT.test(`${lines[i - 2] ?? ''} ${joined}`);
    else if (!bullet && /folgende[nr]? Schutzgebiet/i.test(line)) open = !NOT.test(joined);
    else if (line.trim()) open = false;
  }
  return found;
}

function saidAreas(said) {
  const found = [];
  for (const clause of said.flatMap(clauses)) {
    if (
      GENERAL.test(clause) ||
      /Gemeinde|Stadtgebiet|Landkreis|Region|Umgebung|Nachbar/i.test(clause)
    )
      continue;
    for (const [name, pattern] of PROTECTED) {
      const at = pattern.exec(clause)?.index;
      if (at == null) continue;
      const before = clause.slice(0, at);
      if (
        /(?:liegt|liegen|befindet sich|befinden sich|gelegen|lage|Schutzgebiete?:?)(?!\p{L})[^.]{0,120}$/iu.test(
          before,
        ) &&
        /(?:(?<!\p{L})(?:im|in einem|in einer|innerhalb|Teil eines|Teil des)(?!\p{L})|Schutzgebiete?:)[^.]{0,60}$/iu.test(
          before,
        ) &&
        !NOT.test(before) &&
        !/angrenz|grenzt|Nähe/i.test(clause) &&
        !/^[^.;,]{0,40}?(?<!\p{L})(?:nicht|nein|keine?)(?!\p{L})/iu.test(clause.slice(at))
      )
        found.push(name);
    }
  }
  return found;
}

export function documentFacts(text) {
  const raw = String(text ?? '')
    .replaceAll('\u0000', '')
    .replaceAll('\uffff', '')
    .replace(/(\p{Ll})-[ \t]*\n[ \t]*(?!und |oder )(\p{Ll})/gu, '$1$2');
  const flat = raw.replace(/[^\S\f]+/g, ' ').trim();
  const said = sentences(flat);
  const facts = said.filter((s) => !GENERAL.test(s));
  const any = (patterns, list = facts) =>
    list.some((s) => [patterns].flat().some((p) => p.test(s)));
  const whole = facts.filter((s) => !PART.test(s));
  const outside = any(
    OUTSIDE,
    whole.filter(
      (s) => !/Innenbereich|(?:grenzt|angrenzend|anschließend)[^.]{0,80}Außenbereich/i.test(s),
    ),
  );
  const no_right_to_build = any(
    NO_RIGHT,
    whole.filter((s) => !/nicht ausgeschlossen|Einschätzung offen/i.test(s)),
  );
  const inside =
    !outside &&
    !no_right_to_build &&
    any(
      INSIDE,
      whole.filter((s) => !NOT.test(s) && !/vermutlich|wohl|unklar|Außenbereich/i.test(s)),
    );
  const water = facts.flatMap(clauses);
  const flood = either(
    water.some((s) => !DRY.test(s) && WET_SAID.some((p) => p.test(s))),
    water.some((s) => DRY.test(s)),
  );
  // "No access" outweighs nothing: both said is a doubt.
  const access = either(
    any(
      ACCESS,
      facts.filter((s) => !NO_ACCESS.test(s)),
    ),
    any(NO_ACCESS),
  );
  const leased = either(
    any(
      LEASED,
      facts.filter((s) => !NOT.test(s)),
    ),
    any(NOT_LEASED),
  );
  const burden = either(
    any(
      BURDEN,
      facts.filter((s) => !NOT.test(s)),
    ),
    any(NO_BURDEN),
  );
  // Several proceedings in one paper: what holds for one plot may not hold for this one.
  const several =
    new Set([...flat.matchAll(/(?<!\d)\d{1,3} K (\d{1,4}\/\d{2})(?!\d)/g)].map((m) => m[1])).size >
    1;
  return {
    chars: flat.length,
    scan: flat.length < COURT_DOCUMENTS.scan_chars,
    outside,
    inside,
    no_right_to_build,
    protected: [...new Set([...listedAreas(raw.split(/[\n\f]/)), ...saidAreas(said)])],
    flood,
    access: several ? null : access,
    leased: several ? null : leased,
    rent_eur_year:
      several || !leased
        ? null
        : yearlyRent(
            facts.filter(
              (s) => LET.test(s) || /(?:Jahres|Monats)(?:pacht|miete)|Pachtzins/i.test(s),
            ),
          ),
    land_value_eur_m2: several ? null : landValue(flat),
    burden,
    land_reform: any(
      LAND_REFORM,
      facts.filter((s) => !/(?<!\p{L})kein/iu.test(s)),
    ),
    contaminated: any(
      CONTAMINATED,
      facts.filter((s) => !NOT.test(s)),
    ),
    // Table cells run together, so only a denial right before the word counts.
    ammunition: said.some((s) => {
      const at = AMMUNITION.exec(s);
      return (
        Boolean(at) &&
        !/unwahrscheinlich/i.test(at[0]) &&
        !/(?<!\p{L})(?:kein\p{L}*|nicht als)\s+(?:\p{L}+\s+)?$/iu.test(s.slice(0, at.index))
      );
    }),
    listed: any(
      LISTED,
      facts.filter((s) => !NOT.test(s) && !/Nachbar|Umgebung|angrenz/i.test(s)),
    ),
    no_sewer: any(NO_SEWER),
    neighbours_only: any(
      NEIGHBOURS,
      facts.filter((s) => !NOT.test(s)),
    ),
  };
}

// Two papers of one lot: what only one says holds, a contradiction does not.
export function mergeFacts(a, b) {
  if (!b) return a;
  const [long, short] = a.chars >= b.chars ? [a, b] : [b, a];
  const out = { ...long };
  for (const key of ['flood', 'access', 'leased', 'rent_eur_year', 'land_value_eur_m2', 'burden'])
    out[key] =
      long[key] == null
        ? short[key]
        : short[key] == null || short[key] === long[key]
          ? long[key]
          : null;
  for (const key of [
    'outside',
    'no_right_to_build',
    'land_reform',
    'contaminated',
    'ammunition',
    'listed',
    'no_sewer',
    'neighbours_only',
  ])
    out[key] = long[key] || short[key];
  out.inside = (long.inside || short.inside) && !out.outside && !out.no_right_to_build;
  out.scan = long.scan && short.scan;
  out.protected = [...new Set([...long.protected, ...short.protected])];
  return out;
}

const num = (n) => n.toLocaleString('de-DE');
export const DOCUMENT_LINE = /^Gutachten(?::| nur als Bild)/;
export function documentWarnings(facts) {
  if (!facts || facts.none) return [];
  if (facts.scan) return ['Gutachten nur als Bild: selbst lesen.'];
  return [
    facts.outside ? 'Außenbereich, kein Baurecht.' : facts.no_right_to_build && 'kein Baurecht.',
    facts.flood === true && 'Hochwasser: Grundstück laut Gutachten gefährdet.',
    facts.contaminated && 'Altlastenverdacht.',
    facts.ammunition && 'Kampfmittelverdacht.',
    facts.listed && 'Gebäude unter Denkmalschutz, Abbruch kaum erlaubt.',
    facts.access === false && 'keine Zufahrt.',
    facts.burden === true && 'Baulast eingetragen.',
    ...(facts.protected ?? []).map((name) => `${name === 'FFH' ? 'FFH-Gebiet' : name}.`),
    facts.land_reform && 'laufende Flurneuordnung.',
    facts.no_sewer && 'kein Abwasseranschluss.',
    facts.neighbours_only && 'Arrondierungsfläche, Käufer wohl nur der Nachbar.',
    facts.leased === true &&
      `vermietet oder verpachtet${facts.rent_eur_year ? ` (${num(facts.rent_eur_year)} € im Jahr)` : ''}.`,
    facts.land_value_eur_m2 && `Bodenrichtwert ${num(facts.land_value_eur_m2)} €/m² (ungeprüft).`,
  ]
    .filter(Boolean)
    .map((line) => `Gutachten: ${line}`);
}

// No bid figure at all.
export const documentBlocks = (o) =>
  ['flood', 'contaminated', 'ammunition'].some((key) => o?.court_document?.[key] === true);
// No value of building land.
export const documentDenies = (o) =>
  Boolean(o?.court_document?.outside || o?.court_document?.no_right_to_build);
// The lines that belong beside a checked parcel.
export const documentCautions = (o) =>
  documentWarnings(o?.court_document).filter((w) =>
    /Außenbereich|Baurecht|Hochwasser|Altlasten|Kampfmittel|Denkmal|Zufahrt|Baulast/.test(w),
  );

const BIDDING = /Höchst|knapp|besteht/;
// Puts the facts onto the offer. It only ever takes away; applying it twice changes nothing.
export function applyDocument(o) {
  const lines = documentWarnings(o.court_document);
  if (!lines.length) return o;
  o.reasons = [...(o.reasons ?? []).filter((r) => !DOCUMENT_LINE.test(r)), ...lines];
  const blocked = documentBlocks(o);
  const denied = documentDenies(o);
  const check = o.parcel_check;
  const built_value =
    denied && check?.use === 'bau' && /^Baulandrichtwert/.test(check.value_basis ?? '');
  if (blocked || built_value || (denied && ['bauplatz', 'sonstiges'].includes(o.kind))) {
    if ('max_price_eur' in o) o.max_price_eur = null;
    if (BIDDING.test(o.status ?? '')) o.status = 'nicht prüfbar';
  }
  if (!check) return o;
  const add = (list = []) => [
    ...list.filter((r) => !DOCUMENT_LINE.test(r)),
    ...documentCautions(o),
  ];
  o.parcel_check = { ...check, warnings: add(check.warnings), reasons: add(check.reasons) };
  if (blocked || built_value) {
    o.parcel_check.max_bid_eur = null;
    if (blocked) delete o.parcel_check.if_buildable_eur;
    if (o.parcel_check.status !== 'abgelehnt') o.parcel_check.status = 'nicht prüfbar';
  }
  return o;
}

const pageOf = (o) => o.url.split('#')[0];
// Slugs naming the local court redirect to zvg-portal.de: they are not even asked for.
export function documentSlug(url) {
  const slug = /^https:\/\/www\.zvg-pilot\.de\/objekt\/([\w-]+)$/.exec(url.split('#')[0])?.[1];
  return slug && !/amtsgericht/i.test(slug) ? slug : null;
}
// The paper describes the whole case: access, rent and value are not those of one plot.
const partOf = (facts) =>
  facts.none
    ? facts
    : { ...facts, access: null, leased: null, rent_eur_year: null, land_value_eur_m2: null };

// Reads the papers of court lots and stores the facts on every entry of the same address.
export async function addCourtDocuments(
  offers,
  {
    budget_eur,
    earlier = [],
    fetcher = fetchPublic,
    pauseMs = COURT_DOCUMENTS.pause_ms,
    today,
    errors,
    limit = COURT_DOCUMENTS.lots,
    log = () => {},
    readPages = pdfPages,
  },
) {
  const lots = new Map();
  for (const o of offers)
    if (o.source === 'zvg-pilot' && documentSlug(o.url))
      lots.set(pageOf(o), [...(lots.get(pageOf(o)) ?? []), o]);
  const put = (url, facts) =>
    lots
      .get(url)
      .forEach((o) => (o.court_document = o.url.includes('#los-') ? partOf(facts) : facts));
  const done = new Set();
  for (const o of earlier) {
    const facts = o.court_document;
    const url = pageOf(o);
    if (
      !facts ||
      !lots.has(url) ||
      !((Date.parse(today) - Date.parse(facts.read_at)) / 86_400_000 <= COURT_DOCUMENTS.reuse_days)
    )
      continue;
    // Facts of a single plot lack what the whole page says; the whole entry wins.
    if (!done.has(url) || !o.url.includes('#los-')) put(url, facts);
    done.add(url);
  }
  const rank = (o) =>
    !(o.deadline?.slice(0, 10) >= today) || isHouse(o) || !(o.price_eur > 0)
      ? null
      : o.price_eur <= budget_eur
        ? 0
        : halfFits(o, budget_eur)
          ? 1
          : isLapsedLot(o)
            ? 2
            : null;
  const open = [...lots]
    .filter(([url]) => !done.has(url))
    .map(([url, list]) => ({ url, o: list[0], rank: rank(list[0]) }))
    .filter((x) => x.rank != null)
    .sort((a, b) => a.rank - b.rank || a.o.deadline.localeCompare(b.o.deadline));
  // A paper that does not exist is an answer, not a fault.
  const read = reader('zvg-pilot Dokumente', {
    pauseMs,
    fetcher: async (url, options) => {
      try {
        return await fetcher(url, options);
      } catch (e) {
        if (e.status === 404) return { missing: true };
        throw e;
      }
    },
  });
  const facts = async (_, url, r) => {
    if (r.missing) return { none: true };
    if (!r.bytes || String.fromCharCode(...r.bytes.subarray(0, 4)) !== '%PDF')
      throw new Error('Kein PDF.');
    const pages = await readPages(r.bytes, (n) =>
      Array.from({ length: Math.min(n, COURT_DOCUMENTS.pages) }, (_, i) => i + 1),
    );
    return documentFacts(pages.join('\f'));
  };
  const document = (url, n) =>
    read.get(`https://www.zvg-pilot.de/api/document/${documentSlug(url)}/${n}`, facts, {
      detail: true,
      robots_policy: 'respect',
      reject_redirect: true,
      max_bytes: COURT_DOCUMENTS.max_bytes,
      timeout_ms: COURT_DOCUMENTS.timeout_ms,
    });
  let count = 0;
  for (const { url } of open.slice(0, limit)) {
    const first = await document(url, 0);
    if (!first) continue;
    let found = first;
    if (!first.none) {
      const second = await document(url, 1);
      // A second paper that could not be read leaves the lot for the next run.
      if (!second) continue;
      if (!second.none) found = mergeFacts(first, second);
    }
    put(url, { ...found, read_at: today });
    count++;
  }
  errors.push(...read.errors);
  if (open.length > limit)
    errors.push({
      source: 'zvg-pilot Dokumente',
      limit: true,
      error: `Grenze von ${limit} Losen erreicht: ${open.length - limit} Lose ohne Gutachten.`,
    });
  log(`Gutachten: ${count} Lose gelesen, ${done.size} frühere übernommen`);
  return { requests: read.requests(), read: count };
}
