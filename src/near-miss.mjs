// Offers that fail closely. The verdict and the decision rule stay as they are.
import { DECISION_RULE } from './investment-models.mjs';

const SHARE = 0.65;
const POINTS = 3;
const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
const num = (n) => n.toLocaleString('de-DE');
const safe = (s) => String(s ?? '').replace(/[|[\]\r\n]+/g, ' ');

// Null unless one return misses by a few points or the highest price is close to the asked one.
export function nearMiss({ verdict, price_eur, max_price_eur, model }) {
  if (['PASS', 'AFTER_APPROVAL', 'UNKNOWN'].includes(verdict) || !(price_eur > 0)) return null;
  const checks = [
    ['Planfall', model?.base?.irr_after_labour_pct, DECISION_RULE.base_irr_min_pct],
    ['schlechter Fall', model?.stress?.irr_after_labour_pct, DECISION_RULE.stress_irr_min_pct],
  ];
  const short = checks.filter(([, got, need]) => got != null && !(got >= need));
  const narrow = short.length === 1 && short[0][1] >= short[0][2] - POINTS;
  const close = max_price_eur >= SHARE * price_eur;
  if (!narrow && !close) return null;
  const missing = short.map(
    ([name, got, need]) => `${name} ${num(got)} % statt mindestens ${need} %`,
  );
  if (!missing.length && max_price_eur < price_eur)
    missing.push(`Preis ${euro(price_eur - max_price_eur)} über dem Höchstpreis`);
  return {
    max_price_eur: max_price_eur ?? null,
    missing: missing.join(', ') || 'Beleg durch tatsächliche Preise oder Unterlagen',
  };
}

function deadline(c) {
  if (c.units?.length) return c.units.map((u) => u.auction_date).join(', ');
  if (c.deadline ?? c.offer?.deadline) return c.deadline ?? c.offer.deadline;
  return c.strategy === 'auction_land' ? 'Nachverkauf, meist 2 Monate ab Auktion' : 'keine genannt';
}

// Auction lots name the state only; the register knows the place, the area and the land value.
function facts(c) {
  const parcels = c.evidence?.cadastre?.parcels ?? [];
  const named = parcels.find((p) => p.district)?.district;
  const value = c.evidence?.land_value;
  const area = parcels.reduce((sum, p) => sum + (p.area_m2 ?? 0), 0);
  return {
    location:
      named && !c.location?.includes(named)
        ? `${/^\d{5}/.exec(c.location ?? '')?.[0] ?? ''} ${named}`.trim()
        : c.location,
    area_m2: c.area_m2 ?? (area || undefined),
    compare:
      c.compare ??
      (value?.eur_m2
        ? { text: `Richtwert ${num(value.eur_m2)} €/m²${value.use ? ` (${value.use})` : ''}` }
        : undefined),
  };
}

export const nearMisses = (candidates) =>
  candidates.flatMap((c) => {
    const near = nearMiss(c);
    return near ? [{ ...c, ...facts(c), missing: near.missing }] : [];
  });

export function nearMissLines(candidates) {
  return candidates.flatMap((c) => {
    const near = nearMiss(c);
    return near
      ? [
          `- [${safe(c.title).slice(0, 80)}](${c.url}): Preis ${euro(c.price_eur)}, Höchstpreis ${near.max_price_eur ? euro(near.max_price_eur) : 'keiner'}; fehlt: ${near.missing}; Frist: ${deadline(c)}.`,
        ]
      : [];
  });
}

// Results of the investment searches for the market report: newest file first, one per address.
// `checked` tells what a check by hand found; this file also runs in the browser, which has none.
export function investSection(runs, { today, days = 7, checked = () => null } = {}) {
  const seen = new Set();
  const found = [...runs]
    .filter((r) => (Date.parse(today) - Date.parse(r.date)) / 86_400_000 <= days)
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((r) => r.candidates)
    .filter((c) => c.strategy && c.url && !seen.has(c.url) && seen.add(c.url));
  const good = found.filter((c) => ['PASS', 'AFTER_APPROVAL', 'BID_LIMIT'].includes(c.verdict));
  const open = found.filter((c) => c.verdict === 'UNKNOWN' && c.strategy === 'auction_land');
  const lines = [
    ...good.map(
      (c) =>
        `- ${c.verdict === 'BID_LIMIT' ? 'nur bis Höchstpreis' : 'besteht'}: [${safe(c.title).slice(0, 80)}](${c.url}): Preis ${euro(c.price_eur)}${c.max_price_eur ? `, Höchstpreis ${euro(c.max_price_eur)}` : ''}.`,
    ),
    ...open.map(
      (c) =>
        `- nicht prüfbar: [${safe(c.title).slice(0, 80)}](${c.url}): ${euro(c.price_eur)}. ${checked(c) ?? 'Von Hand ansehen.'}`,
    ),
  ];
  return {
    urls: seen,
    lines,
    near: nearMissLines(found.filter((c) => !good.includes(c))),
    near_list: nearMisses(found.filter((c) => !good.includes(c))),
  };
}
