// Several plots in one court case: the single values named in the court's words. Only a split that
// a stated total or the value of the source confirms is used; anything else gives a hint.
const MONEY =
  /(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d\d|-+))?(?:\s*(?:€|EUR(?!\p{L})|Euro)|(?<=,\d\d)(?=\s*\())/gu;
// Shares and parts of a house have values too, but none of them is a plot of its own.
const NOT_PLOTS =
  /anteil(?!ig genutzt)|ideell|sondereigentum|teileigentum|wohnungseigentum|zubehör|wertaufteilung|wohnhaus|wohnhäuser|wohngebäude|wohnung|haushälfte/iu;
// Written in capitals only: "Weg" is a path.
const OWNERS = /(?<!\p{L})WEG(?!\p{L})/u;
const OTHER_SUM = /bodenrichtwert|abt(?:eilung|\.)|miete|pacht|grundschuld|gebot(?!\p{L})|kosten/i;
const TOTAL = /(?:gesamt\p{L}*|insgesamt|zusammen|summe)[^;|()]{0,50}$/iu;
const AFTER = /^\s*\(([^()]{0,45}?(?:Nr\.?|BV)\s*\d+[^()]{0,12})\)/i;
// A named number of the register wins over a parcel number, that one over a plain list number.
const LABELS = [
  /(?:lfd\.?\s*Nr\.?(?:\s*des\s+Bestandsverzeichnisses)?|Objekt)\s*(\d+)/giu,
  /(?:Flurstück|Flst\.?)\s*(\d+(?:\/\d+)?)/giu,
  /(?<!\p{L})Nr\.\s*(\d+)/giu,
  /(?<=^|[:;]\s*)(\d{1,2})\.(?=\s)/gu,
];
const SIZES = /(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?\s*(?:m²|m2(?!\d)|qm(?!\p{L}))/gu;
const amount = (whole, part) =>
  Number(`${whole.replaceAll('.', '')}.${/^\d/.test(part ?? '') ? part : 0}`);
const close = (a, b) => Math.abs(a - b) <= Math.max(2, b * 0.01);

function facts(segment) {
  const sizes = [...segment.matchAll(SIZES)];
  const parcel =
    /Flur\s*(\d+)\s*,?\s*(?:Nr\.?|Flurstück)\s*(\d+(?:\/\d+)?)/i.exec(segment) ??
    /(?:Flurstück|Flst\.?)\s*()(\d+(?:\/\d+)?)/i.exec(segment);
  return {
    area_m2: sizes.length === 1 ? Number(sizes[0][1].replaceAll('.', '')) : null,
    parcel: parcel ? `Flurstück ${parcel[2]}${parcel[1] ? `, Flur ${parcel[1]}` : ''}.` : null,
  };
}

// Where the value list carries no size, the text about the same number may.
function described(text, number) {
  const found = [
    ...text.matchAll(
      new RegExp(
        String.raw`(?:(?:lfd\.?\s*Nr\.?|Grundstück\s+Nr\.?|Objekt)\s*${number}(?![\d\/])|(?<![\d.,])${number}\.(?=\s+\p{Lu}))([^€]{0,160}?)(?=lfd\.?\s*Nr|Objekt\s*\d|\s\d\.\s|Verkehrswert|$)`,
        'gu',
      ),
    ),
  ]
    .map((m) => facts(m[1]))
    .filter((f) => f.area_m2 || f.parcel);
  return found.length === 1 ? found[0] : {};
}

// Without any sum, a list headed "Verkehrswerte" that counts 1, 2, 3 and so on is complete.
const numbered = (text, parts) =>
  /verkehrswerte(?:\s+je\s+lfd\.?\s*Nr\.?)?\s*:\s*(?:lfd\.?\s*)?Nr\.?\s*1\s/i.test(text) &&
  parts.every((p, i) => p.label === `Nr. ${i + 1}`);

// The source adds the total to the single values; the total in the court's words is right.
export function statedTotal(item, valuation_eur) {
  for (const key of ['detaillierteBeschreibung', 'beschreibung', 'hinweis']) {
    const text = String(item[key] ?? '').replace(/\s+/g, ' ');
    for (const m of text.matchAll(MONEY)) {
      const value = amount(m[1], m[2]);
      if (/gesamt\p{L}*[^;|()\d]{0,50}$/iu.test(text.slice(0, m.index)))
        if (close(2 * value, valuation_eur)) return value;
    }
  }
  return null;
}

export const SPLIT_HINT =
  'Mehrere Werte im Text, Einzelwerte nicht sicher zugeordnet: beim Gericht oder im Gutachten klären.';

export function splitLot(item, valuation_eur = null) {
  const texts = ['detaillierteBeschreibung', 'beschreibung', 'hinweis'].map((key) =>
    String(item[key] ?? '').replace(/\s+/g, ' '),
  );
  const text = texts.find((t) => [...t.matchAll(MONEY)].length >= 2);
  if (!text || !/verkehrswert|einzelwert/i.test(text)) return null;
  const hint = { hint: SPLIT_HINT };
  const all = texts.join(' ');
  if (item.bruchteil || NOT_PLOTS.test(all) || OWNERS.test(all) || OTHER_SUM.test(text))
    return hint;
  const parts = [];
  const totals = [];
  let from = 0;
  for (const m of text.matchAll(MONEY)) {
    const value = amount(m[1], m[2]);
    // A label in brackets behind the sum before belongs to that sum.
    const before = text.slice(from, m.index).replace(/^\s*\([^()]*\)/, '');
    const after = AFTER.exec(text.slice(m.index + m[0].length));
    from = m.index + m[0].length;
    if (/^\s*(?:\/|je\s|pro\s)\s*(?:m²|qm)/i.test(text.slice(from))) return hint;
    let label = after?.[1].trim();
    let segment = '';
    if (!label) {
      for (const pattern of LABELS) {
        const found = [...before.matchAll(pattern)].at(-1);
        if (!found) continue;
        label = `Nr. ${found[1]}`;
        if (pattern === LABELS[1]) label = `Flurstück ${found[1]}`;
        segment = before.slice(found.index);
        break;
      }
    }
    if (TOTAL.test(before)) totals.push(value);
    else if (label) parts.push({ label, value_eur: value, segment });
    else return hint;
  }
  if (parts.length < 2 || new Set(parts.map((p) => p.label)).size !== parts.length) return hint;
  const sum = parts.reduce((all, p) => all + p.value_eur, 0);
  const confirmed = totals.length
    ? totals.every((t) => close(sum, t))
    : valuation_eur
      ? close(sum, valuation_eur)
      : parts.every((p) => /verkehrswert/i.test(p.segment)) || numbered(text, parts);
  if (!confirmed) return hint;
  return {
    total_eur: Math.round((totals[0] ?? sum) * 100) / 100,
    parts: parts.map(({ label, value_eur, segment }) => {
      const own = facts(segment);
      const number = /(\d+)\D*$/.exec(label)?.[1];
      const other = own.area_m2 || !number ? {} : described(text, number);
      const open = new RegExp(
        String.raw`Grundstück\s+(?:lfd\.?\s*)?Nr\.?\s*${number}\s+um\s+ein\s+unbebautes`,
        'i',
      ).test(text);
      return {
        ...(open && { unbuilt: true }),
        label: /^\d/.test(label) ? `Nr. ${label}` : label,
        value_eur,
        area_m2: own.area_m2 ?? other.area_m2 ?? null,
        parcel:
          own.parcel ?? (label.startsWith('Flurstück') ? `${label}.` : (other.parcel ?? null)),
      };
    }),
  };
}

// The plots of one proceeding from the detail page of zvnow. Its value list is made by machine
// and may hold parcels of others, so every plot must also stand in the register's own list, and
// the single values must add up to the value of the whole case. Null where anything is open.
export function singlePlots(details, market_value, court_text = '') {
  const listed = details?.grundbesitz;
  const register = details?.grundbuch?.bestand;
  if (!Array.isArray(listed) || !Array.isArray(register) || listed.length < 2) return null;
  const word = (s) =>
    String(s ?? '')
      .trim()
      .toLowerCase();
  const flur = (s) => word(s).replace(/^0+(?=\d)/, '');
  const agree = (a, b) => !a || !b || a === b;
  const numbers = new Set();
  const entries = new Set();
  const plots = [];
  for (const x of listed) {
    const number = word(x?.flurstueck);
    const [area_m2, value_eur] = [Number(x?.['größe']), Number(x?.verkehrswert)];
    // The field name is misspelt at the source.
    if (!number || !(area_m2 > 0) || !(value_eur > 0) || x.miteiegntumsanteil) return null;
    const key = `${word(x.gemarkung)}|${flur(x.flur)}|${number}`;
    const found = register.filter(
      (r) =>
        word(r?.flurstueck) === number &&
        agree(flur(r.flur), flur(x.flur)) &&
        agree(word(r.gemarkung), word(x.gemarkung)) &&
        Math.abs(Number(r['größe']) - area_m2) <= area_m2 * 0.02,
    );
    if (numbers.has(key) || found.length !== 1 || found[0].miteiegntumsanteil) return null;
    numbers.add(key);
    // Parcels under one number of the register are one plot and are not offered apart.
    const entry = found[0].laufende_nummer;
    if (entry != null) {
      if (entries.has(String(entry))) return null;
      entries.add(String(entry));
    }
    plots.push({
      district: x.gemarkung ? String(x.gemarkung).trim() : null,
      section: flur(x.flur) || null,
      number: String(x.flurstueck).trim(),
      area_m2,
      value_eur,
      entry: entry ?? null,
    });
  }
  const sum = plots.reduce((total, p) => total + p.value_eur, 0);
  if (Math.abs(sum - Number(market_value)) > Number(market_value) * 0.02) return null;
  const words = plotWords(court_text, plots);
  return plots.map(({ entry, ...p }, i) => ({ ...p, ...plotUse(words[i]) }));
}

// What the court says about each plot: the words after its parcel number, else after its running
// number, which counts only where every plot has exactly one such entry.
const ENTRY = /\blfd\.?\s*Nr\.?\s*(\d{1,3})\b/gi;
function plotWords(court_text, plots) {
  const text = String(court_text ?? '').replace(/\s+/g, ' ');
  const cut = (marks) =>
    new Map(marks.map((m, i) => [m[1], text.slice(m.index + m[0].length, marks[i + 1]?.index)]));
  const numbered = [...text.matchAll(ENTRY)];
  const once = (marks) => new Set(marks.map((m) => m[1])).size === marks.length;
  const complete =
    once(numbered) &&
    numbered.length === plots.length &&
    plots.every((p) => numbered.some((m) => m[1] === String(p.entry)));
  const parcels = [
    ...text.matchAll(/\b(?:Flurstück|Flurst\.|Flst\.?)\s*(?:Nr\.?\s*)?(\d+(?:\/\d+)?)/gi),
  ];
  const own = once(parcels) ? cut(parcels) : new Map();
  const entries = complete ? cut(numbered) : new Map();
  return plots.map((p) => own.get(p.number) ?? entries.get(String(p.entry)) ?? '');
}

const USES = [
  [
    'wald',
    /\bWald(?:fläche|grundstück|bestand|parzelle)?\b|Forstfläche|Bestockung|Kiefernbestand/i,
  ],
  ['gruen', /Grünland|\bWiesen?\b|Weideland/i],
  ['acker', /Acker(?:land|fläche)?\b/i],
];
const BUILT_ON =
  /(?<!un)bebaut mit|Wohnhaus|Einfamilien|Bauernhaus|Hofstelle|Scheune|Stallgebäude/i;
// The use named first is the main one: "überwiegend Grünland, im Norden Wald".
function plotUse(words) {
  if (BUILT_ON.test(words)) return { built: true };
  const [first] = USES.map(([use, pattern]) => ({ use, at: words.search(pattern) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at);
  return first ? { use: first.use } : {};
}
