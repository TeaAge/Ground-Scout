// Buyer's commission named in an advert. It is part of the cost and lowers the highest price.

// Used where a commission is announced without an amount.
export const TYPICAL_PCT = 3.57;

const AMOUNT = String.raw`(\d{1,3}(?:\.\d{3})+|\d{3,6})(?:,(?:\d\d|-{1,2}))?`;
const PERCENT = String.raw`(\d{1,2}(?:[.,]\d{1,3})?)\s*(?:%|Prozent)`;
const WORD = /(?<!verkäufer)(?<!innen)(?:provision(?!sfrei)|courtage(?!frei))/giu;
const FREE =
  /provisionsfrei|courtagefrei|(?:keine?|ohne|entfällt)\s+(?:\p{L}+\s+){0,2}?(?:käufer|makler|vermittlungs)?-?(?:provision|courtage)|(?:provision|courtage)\s*[:-]?\s*(?:keine|entfällt|0\s*(?:€|%))/iu;
const ANNOUNCED =
  /(?:zzgl\.?|zuzüglich|plus)\s+(?:\p{L}+\s+){0,2}?\p{L}*(?:provision|courtage)|provisionspflichtig|(?<!\p{L})mit\s+(?:käufer|makler)?(?:provision|courtage)|(?:käufer|makler)(?:provision|courtage)\s*(?:fällt\s+an|wird\s+fällig)/iu;
const MINIMUM = new RegExp(
  `(?:mindestprovision|mindestcourtage|mindestens|mind\\.|min\\.)[^\\d%]{0,30}${AMOUNT}\\s*(?:€|eur)`,
  'iu',
);
// What follows these words is another cost.
const OTHER_COST = /grunderwerb|notar|kaufpreis|miete|hausgeld|pacht/iu;
const toNumber = (text) => Number(text.replaceAll('.', '').replace(',', '.'));
const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;

// null: nothing said. `eur` is 0 for a sale without commission.
export function commissionOf(text, price) {
  const said = String(text ?? '').replace(/\s+/g, ' ');
  const percents = [];
  const sums = [];
  let minimum = 0;
  for (const m of said.matchAll(WORD)) {
    const end = m.index + m[0].length;
    const after = said.slice(end, end + 110).split(OTHER_COST)[0];
    const before = said.slice(Math.max(0, m.index - 45), m.index);
    const pct =
      new RegExp(`^[^%€]{0,70}?(?<![\\d.,])${PERCENT}`, 'iu').exec(after)?.[1] ??
      new RegExp(`(?<![\\d.,])${PERCENT}[^%€.]{0,30}$`, 'iu').exec(before)?.[1];
    if (pct && toNumber(pct.replace('.', ',')) >= 0.5 && toNumber(pct.replace('.', ',')) <= 15)
      percents.push(toNumber(pct.replace('.', ',')));
    const low = MINIMUM.exec(after)?.[1];
    if (low) minimum = Math.max(minimum, toNumber(low));
    const sum =
      new RegExp(`^[^%\\d]{0,60}?(?:€\\s*${AMOUNT}|${AMOUNT}\\s*(?:€|eur))`, 'iu').exec(after) ??
      new RegExp(`(?:€\\s*${AMOUNT}|${AMOUNT}\\s*(?:€|eur(?:o)?))\\s*$`, 'iu').exec(before);
    const value = sum && toNumber(sum[1] ?? sum[2]);
    if (value >= 100 && value <= 30_000 && value !== price && value !== low) sums.push(value);
  }
  const percent = percents.length ? Math.max(...percents) : null;
  const fixed = Math.max(0, minimum, ...sums) || null;
  if (percent == null && fixed == null) {
    if (FREE.test(said)) return { eur: 0, label: 'keine' };
    if (!ANNOUNCED.test(said) || !(price > 0)) return null;
    const eur = Math.round((price * TYPICAL_PCT) / 100);
    return { eur, percent: TYPICAL_PCT, label: `${euro(eur)} (Höhe nicht genannt, angesetzt)` };
  }
  if (!(price > 0) && fixed == null) return null;
  const eur = Math.round(Math.max(((percent ?? 0) * (price ?? 0)) / 100, fixed ?? 0));
  const by = [
    percent != null && `${percent.toLocaleString('de-DE')} %`,
    percent != null && fixed && `mindestens ${euro(fixed)}`,
  ].filter(Boolean);
  return {
    eur,
    ...(percent != null && { percent }),
    ...(fixed && { fixed_eur: fixed }),
    label: by.length ? `${euro(eur)} (${by.join(', ')})` : euro(eur),
  };
}

// Auctions carry their own premium, forced sales none.
export function feeOf(offer) {
  if (['start', 'verkehrswert', 'pacht_jahr', 'erbbau'].includes(offer.price_kind)) return null;
  if (/(?:diia|dga-ag)\.de/.test(offer.url ?? '')) return null;
  return commissionOf(
    `${offer.title ?? ''}. ${offer.details ?? ''} ${offer.text ?? ''} ${offer.note ?? ''}`,
    offer.price_eur,
  );
}

// The highest price whose commission still fits under the highest cost without one.
export function lessFee(max, fee) {
  if (max == null || !fee?.eur) return max;
  const byShare = max / (1 + (fee.percent ?? 0) / 100);
  return Math.max(0, Math.floor(Math.min(byShare, max - (fee.fixed_eur ?? 0)) / 100) * 100);
}
