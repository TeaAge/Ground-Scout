// Deterministic cross-portal duplicate and cluster hints without auto-merging.
// Always marks identity_verified: false so users verify whether two listings refer to the same parcel.

import { extractParcelClaims } from './parcels.mjs';

const STOP_WORDS = new Set([
  'grundstück',
  'grundstueck',
  'baugrundstück',
  'baugrundstueck',
  'fläche',
  'flaeche',
  'land',
  'kaufen',
  'verkauf',
  'zum',
  'zur',
  'und',
  'oder',
  'mit',
  'für',
  'fuer',
  'von',
  'aus',
  'bei',
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
  'ein',
  'eine',
  'einem',
  'einer',
  'eur',
  'euro',
  'ca',
  'top',
  'lage',
  'schönes',
  'schoenes',
  'großes',
  'grosses',
  'kleines',
  'provisionsfrei',
  'provision',
  'zwangsversteigerung',
  'verkehrswert',
  'amtsgericht',
  'garage',
  'stellplatz',
]);

function postalOf(r) {
  const direct = r?.geo?.postal_code || r?.postal_code || null;
  if (direct && /^\d{5}$/.test(String(direct))) return String(direct);
  const m = String(r?.location || '').match(/\b(\d{5})\b/);
  return m ? m[1] : null;
}

function caseNumbersOf(r) {
  const text = [r?.case_number, r?.title, r?.location, r?.description, r?.source_text]
    .filter(Boolean)
    .join('\n');
  const out = new Set();
  for (const m of text.matchAll(/\b0*(\d{1,4})\s*K\s*0*(\d{1,5})\s*\/\s*(\d{2,4})\b/gi)) {
    const dept = String(Number(m[1]));
    const num = String(Number(m[2]));
    let year = m[3];
    if (year.length === 2) {
      const y = Number(year);
      year = String(y >= 70 ? 1900 + y : 2000 + y);
    }
    out.add(`${dept}K${num}/${year}`);
  }
  return out;
}

function tokenize(text) {
  const tokens = String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
  return new Set(tokens);
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}

function parcelKeysOf(r) {
  const claims = extractParcelClaims(
    [r?.title, r?.location, r?.description, r?.source_text].filter(Boolean).join('\n'),
  );
  const keys = new Set();
  for (const item of claims.items) {
    if (item.flurstueck) {
      keys.add(
        `${(item.gemarkung || '').toLowerCase()}|${(item.flur || '').toLowerCase()}|${item.flurstueck}`,
      );
      keys.add(`flst:${item.flurstueck}`);
    } else if (item.gemarkung) {
      keys.add(`gmkg:${item.gemarkung.toLowerCase()}`);
    }
  }
  for (const m of r?.parcel_mentions || []) {
    const cleaned = String(m || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) keys.add(`mention:${cleaned}`);
  }
  return keys;
}

function areaCompatible(a, b, toleranceRatio = 0.05, toleranceM2 = 15) {
  if (!(typeof a === 'number' && a > 0 && typeof b === 'number' && b > 0)) return false;
  const diff = Math.abs(a - b);
  return diff <= toleranceM2 || diff / Math.max(a, b) <= toleranceRatio;
}

function keyOf(r) {
  return r?.market_listing_key || r?.listing_key || r?.id || r?.source_url || '';
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

export function duplicatesForRecord(target, peers, options = {}) {
  if (!target || target.offer_quality?.excluded_from_sale_views) {
    return {
      identity_verified: false,
      possible_duplicate_keys: [],
      direct_vs_broker_hint: false,
    };
  }
  const targetKey = keyOf(target);
  const targetPostal = postalOf(target);
  const targetArea =
    typeof target.area_m2 === 'number' && target.area_m2 > 0 ? target.area_m2 : null;
  const targetTokens = tokenize(`${target.title || ''} ${target.location || ''}`);
  const targetParcels = parcelKeysOf(target);
  const targetCases = caseNumbersOf(target);
  const targetBroker = !!target.intermediation?.broker_indicated;
  const targetHost = hostOf(target.source_url);
  const maxMatches = options.max_matches || 10;

  const matches = [];
  for (const peer of peers || []) {
    if (!peer || peer.offer_quality?.excluded_from_sale_views) continue;
    const peerKey = keyOf(peer);
    if (!peerKey || peerKey === targetKey) continue;
    if (peer.source_url && target.source_url && peer.source_url === target.source_url) continue;

    const peerPostal = postalOf(peer);
    if (!targetPostal || !peerPostal || targetPostal !== peerPostal) continue;

    const peerArea = typeof peer.area_m2 === 'number' && peer.area_m2 > 0 ? peer.area_m2 : null;
    const areaMatch = targetArea && peerArea ? areaCompatible(targetArea, peerArea) : false;
    const exactArea =
      targetArea && peerArea
        ? Math.abs(targetArea - peerArea) / Math.max(targetArea, peerArea) <= 0.01
        : false;

    const peerParcels = parcelKeysOf(peer);
    const sharedParcels = [...targetParcels].filter((k) => peerParcels.has(k));
    const peerCases = caseNumbersOf(peer);
    const sharedCases = [...targetCases].filter((k) => peerCases.has(k));
    const titleSim = jaccard(targetTokens, tokenize(`${peer.title || ''} ${peer.location || ''}`));

    const reasons = [];
    if (sharedCases.length) {
      reasons.push(
        `Gleiche PLZ ${targetPostal} + übereinstimmendes Aktenzeichen (${sharedCases[0]})`,
      );
    }
    if (sharedParcels.length && (!targetArea || !peerArea || areaMatch)) {
      reasons.push(`Gleiche PLZ ${targetPostal} + übereinstimmende Flurstücks-/Gemarkungsangabe`);
    }
    if (areaMatch && titleSim >= 0.45) {
      reasons.push(
        `Gleiche PLZ ${targetPostal} + ähnliche Fläche (${targetArea} m² vs. ${peerArea} m²) + Titelähnlichkeit (${Math.round(titleSim * 100)} %)`,
      );
    } else if (exactArea && target.state && peer.state && target.state === peer.state) {
      reasons.push(
        `Gleiche PLZ ${targetPostal} + nahezu identische Fläche (${targetArea} m² vs. ${peerArea} m²)`,
      );
    }
    if (!reasons.length) continue;

    const peerBroker = !!peer.intermediation?.broker_indicated;
    const peerHost = hostOf(peer.source_url);
    const crossPortal = Boolean(targetHost && peerHost && targetHost !== peerHost);
    const directVsBroker = targetBroker !== peerBroker;

    matches.push({
      listing_key: peerKey,
      source_url: peer.source_url || null,
      provider: peer.provider || peerHost || null,
      title: peer.title || null,
      area_m2: peerArea,
      price_eur: typeof peer.price_eur === 'number' ? peer.price_eur : null,
      price_kind: peer.price_kind || 'unknown',
      broker_indicated: peerBroker,
      cross_portal: crossPortal,
      direct_vs_broker: directVsBroker,
      reason: reasons.join('; '),
      identity_verified: false,
      auto_merged: false,
    });
  }

  matches.sort(
    (a, b) =>
      Number(b.direct_vs_broker) - Number(a.direct_vs_broker) ||
      Number(b.cross_portal) - Number(a.cross_portal),
  );
  const trimmed = matches.slice(0, maxMatches);
  return {
    identity_verified: false,
    possible_duplicate_keys: trimmed,
    direct_vs_broker_hint: trimmed.some((m) => m.direct_vs_broker),
  };
}

export function detectDuplicateClusters(records, options = {}) {
  const byKey = new Map();
  const list = (records || []).filter((r) => r && !r.offer_quality?.excluded_from_sale_views);
  for (const r of list) {
    const k = keyOf(r);
    if (!k) continue;
    byKey.set(k, duplicatesForRecord(r, list, options));
  }
  return byKey;
}
