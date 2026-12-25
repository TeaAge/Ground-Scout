// Several plots in one court case: the single values named in the court's words. Only a split that
// a stated total or the value of the source confirms is used; anything else gives a hint.
const MONEY =
  /(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d\d|-+))?(?:\s*(?:€|EUR(?!\p{L})|Euro)|(?<=,\d\d)(?=\s*\())/gu;
// Shares and parts of a house have values too, but none of them is a plot of its own.
const NOT_PLOTS =
  /anteil(?!ig genutzt)|ideell|sondereigentum|teileigentum|wohnungseigentum|(?<!\p{L})WEG(?!\p{L})|zubehör|wertaufteilung|wohnhaus|wohnhäuser|wohngebäude|wohnung|haushälfte/iu;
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

export const SPLIT_HINT =
  'Mehrere Werte im Text, Einzelwerte nicht sicher zugeordnet: beim Gericht oder im Gutachten klären.';

export function splitLot(item, valuation_eur = null) {
  const texts = ['detaillierteBeschreibung', 'beschreibung', 'hinweis'].map((key) =>
    String(item[key] ?? '').replace(/\s+/g, ' '),
  );
  const text = texts.find((t) => [...t.matchAll(MONEY)].length >= 2);
  if (!text || !/verkehrswert|einzelwert/i.test(text)) return null;
  const hint = { hint: SPLIT_HINT };
  if (item.bruchteil || NOT_PLOTS.test(texts.join(' ')) || OTHER_SUM.test(text)) return hint;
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
      : parts.every((p) => /verkehrswert/i.test(p.segment));
  if (!confirmed) return hint;
  return {
    total_eur: Math.round((totals[0] ?? sum) * 100) / 100,
    parts: parts.map(({ label, value_eur, segment }) => {
      const own = facts(segment);
      const number = /(\d+)\D*$/.exec(label)?.[1];
      const other = own.area_m2 || !number ? {} : described(text, number);
      return {
        label: /^\d/.test(label) ? `Nr. ${label}` : label,
        value_eur,
        area_m2: own.area_m2 ?? other.area_m2 ?? null,
        parcel:
          own.parcel ?? (label.startsWith('Flurstück') ? `${label}.` : (other.parcel ?? null)),
      };
    }),
  };
}
