// Price-drop, freshness, and market-velocity watchlist over owner-isolated inventory, events, and observations.
// Strictly preserves domain invariants: sale_confirmed: false, undervaluation_verified: false,
// and excludes ambiguous, periodic, unconfirmed, or non-asking prices from drop rankings.

import { validate } from './finance.mjs';
import { evidenceDB } from './evidence.mjs';
import { NORMALIZATION_VERSION } from './versions.mjs';

const object = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export const WATCHLIST_SCHEMA = object({
  use: { type: 'string', enum: ['all', 'building', 'solar'], default: 'all' },
  min_drop_percent: { type: 'number', minimum: 0, maximum: 95, default: 0 },
  stale_days: { type: 'integer', minimum: 1, maximum: 3650, default: 30 },
  since: { type: 'string', maxLength: 40 },
  limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
  format: { type: 'string', enum: ['markdown', 'json'], default: 'markdown' },
});

const round2 = (n) => Math.round(n * 100) / 100;
const DAY_MS = 86400000;

function isConfirmedAskingPrice(obj) {
  if (!obj) return false;
  if (!(typeof obj.price_eur === 'number' && Number.isFinite(obj.price_eur) && obj.price_eur > 0))
    return false;
  const kind = String(obj.price_kind || '');
  if (!/^asking_price/.test(kind)) return false;
  if (obj.price_unit_ambiguous || obj.price_review_required || obj.price_refresh_required)
    return false;
  if (obj.object_selection_required || obj.periodic_price_only) return false;
  if (obj.offer_quality?.excluded_from_sale_views) return false;
  return true;
}

function matchesUse(r, use) {
  if (use === 'building') return r.building_status === 'indicated';
  if (use === 'solar') return ['indicated', 'needs_review'].includes(r.solar_status);
  return true;
}

function staleBucket(days) {
  if (days >= 90) return '90+_tage';
  if (days >= 60) return '60_89_tage';
  if (days >= 30) return '30_59_tage';
  return 'unter_30_tage';
}

function formatMoney(v) {
  if (v == null) return 'offen';
  return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 }).format(v) + ' EUR';
}

function renderWatchlistMarkdown(data) {
  const lines = [
    '# Watchlist (Preisrückgänge, Langläufer & Neuzugänge)',
    `Nutzung: ${data.filters.use} · Langläufer ab: ${data.filters.stale_days} Tagen · Neuzugänge seit: ${data.filters.since}`,
    'Hinweis: Eigene Beobachtungen sind unvollständig (`market_complete: false`). Erste Sichtung ist kein Inseratsbeginn, ein Preisrückgang bestätigt weder Unterbewertung (`undervaluation_verified: false`) noch Verkaufsabschluss (`sale_confirmed: false`). Mehrdeutige oder unbestätigte Preise sind aus Preisrückgangs-Rankings ausgeschlossen.',
    '',
    `## Beobachtete Kaufpreissenkungen (${data.price_drops.length})`,
  ];
  if (!data.price_drops.length) {
    lines.push('- Keine bestätigten Kaufpreissenkungen im gewählten Filter beobachtet.');
  } else {
    for (const item of data.price_drops) {
      lines.push(
        `- **${item.title}** (${item.location || 'Ort offen'}) · ${formatMoney(item.initial_asking_price_eur)} → ${formatMoney(item.latest_asking_price_eur)} (−${formatMoney(item.price_drop_eur)} / −${item.price_drop_percent} %) · ID: \`${item.listing_key}\` · Quelle: ${item.source_url}`,
      );
    }
  }
  lines.push('', `## Langläufer ab ${data.filters.stale_days} Tagen (${data.long_running.length})`);
  if (!data.long_running.length) {
    lines.push('- Keine aktiven Langläufer im gewählten Zeitraum.');
  } else {
    for (const item of data.long_running) {
      lines.push(
        `- **${item.title}** (${item.location || 'Ort offen'}) · beobachtet seit ${item.observed_days} Tagen (${item.bucket}) · Angebot: ${formatMoney(item.price_eur)} (${item.price_kind}) · ID: \`${item.listing_key}\``,
      );
    }
  }
  lines.push('', `## Neuzugänge seit ${data.filters.since} (${data.new_arrivals.length})`);
  if (!data.new_arrivals.length) {
    lines.push('- Keine neuen Einträge seit dem gewählten Zeitstempel.');
  } else {
    for (const item of data.new_arrivals) {
      lines.push(
        `- **${item.title}** (${item.location || 'Ort offen'}) · erste Sichtung: ${item.first_seen} · Angebot: ${formatMoney(item.price_eur)} (${item.price_kind}) · ID: \`${item.listing_key}\``,
      );
    }
  }
  return lines.join('\n') + '\n';
}

export async function marketWatchlist(input, ctx) {
  const o = validate(WATCHLIST_SCHEMA, input || {});
  const db = evidenceDB(ctx);
  const nowMs = Date.now();
  const sinceIso = o.since
    ? new Date(o.since).toISOString()
    : new Date(nowMs - 7 * DAY_MS).toISOString();
  if (Number.isNaN(Date.parse(sinceIso))) throw new Error('Ungültiger Zeitstempel für since.');

  const legacy = await db
    .prepare(
      "SELECT count(*) AS n FROM market_inventory WHERE owner_id=? AND COALESCE(json_extract(payload,'$.normalization_version'),0)<?",
    )
    .bind(ctx.userId, NORMALIZATION_VERSION)
    .first();
  if (legacy?.n) {
    return {
      status: 'needs_repair',
      requires_normalization: true,
      legacy_records: legacy.n,
      sale_confirmed: false,
      undervaluation_verified: false,
      investment_ready: false,
      market_complete: false,
      price_drops: [],
      long_running: [],
      new_arrivals: [],
      format: o.format,
      text:
        '# Watchlist aktualisieren\n\n' +
        legacy.n +
        ' ältere Marktgedächtnis-Projektionen müssen zuerst repariert werden.',
      next_call: {
        name: 'groundscout',
        arguments: { action: 'repair_inventory', parameters: { limit: 40 } },
      },
    };
  }

  const invRows = (
    await db
      .prepare('SELECT * FROM market_inventory WHERE owner_id=? ORDER BY last_seen DESC LIMIT 1000')
      .bind(ctx.userId)
      .all()
  ).results;

  const eventRows = (
    await db
      .prepare(
        'SELECT listing_key, event_type, source_at, received_at, payload FROM market_events WHERE owner_id=? ORDER BY COALESCE(source_at, received_at) ASC, received_at ASC',
      )
      .bind(ctx.userId)
      .all()
  ).results;

  const eventsByKey = new Map();
  for (const ev of eventRows) {
    if (!eventsByKey.has(ev.listing_key)) eventsByKey.set(ev.listing_key, []);
    eventsByKey.get(ev.listing_key).push(ev);
  }

  const obsRows = (
    await db
      .prepare(
        'SELECT listing_id, source_url, observed_at, payload FROM market_observations WHERE owner_id=? ORDER BY observed_at ASC',
      )
      .bind(ctx.userId)
      .all()
  ).results;

  const obsByUrl = new Map();
  for (const ob of obsRows) {
    if (!ob.source_url) continue;
    if (!obsByUrl.has(ob.source_url)) obsByUrl.set(ob.source_url, []);
    obsByUrl.get(ob.source_url).push(ob);
  }

  const priceDrops = [];
  const longRunning = [];
  const newArrivals = [];
  const bucketCounts = { '30_59_tage': 0, '60_89_tage': 0, '90+_tage': 0 };
  let excludedAmbiguousFromDrops = 0;

  for (const row of invRows) {
    const r = JSON.parse(row.payload);
    if (r.offer_quality?.excluded_from_sale_views) continue;
    if (!matchesUse(r, o.use)) continue;

    const firstMs = Date.parse(row.first_seen || row.last_seen);
    const observedDays = Number.isFinite(firstMs)
      ? Math.max(0, Math.floor((nowMs - firstMs) / DAY_MS))
      : 0;

    if (!r.expired) {
      if (observedDays >= 90) bucketCounts['90+_tage']++;
      else if (observedDays >= 60) bucketCounts['60_89_tage']++;
      else if (observedDays >= 30) bucketCounts['30_59_tage']++;

      if (observedDays >= o.stale_days) {
        longRunning.push({
          listing_key: row.listing_key,
          title: r.title || 'Ohne Titel',
          location: r.location || null,
          state: r.state || null,
          area_m2: r.area_m2 ?? null,
          price_eur: r.price_eur ?? null,
          price_kind: r.price_kind || 'unknown',
          first_seen: row.first_seen,
          last_seen: row.last_seen,
          observed_days: observedDays,
          bucket: staleBucket(observedDays),
          sightings: row.sightings || 1,
          source_url: r.source_url || null,
          sale_confirmed: false,
          undervaluation_verified: false,
        });
      }

      if (row.first_seen && row.first_seen >= sinceIso) {
        newArrivals.push({
          listing_key: row.listing_key,
          title: r.title || 'Ohne Titel',
          location: r.location || null,
          state: r.state || null,
          area_m2: r.area_m2 ?? null,
          price_eur: r.price_eur ?? null,
          price_kind: r.price_kind || 'unknown',
          first_seen: row.first_seen,
          last_seen: row.last_seen,
          source_url: r.source_url || null,
          sale_confirmed: false,
          undervaluation_verified: false,
        });
      }
    }

    if (!isConfirmedAskingPrice(r)) {
      if (
        row.change_count > 0 ||
        (r.price_eur != null && !/^asking_price/.test(r.price_kind || ''))
      )
        excludedAmbiguousFromDrops++;
      continue;
    }

    const timeline = [];
    for (const ev of eventsByKey.get(row.listing_key) || []) {
      try {
        const p = JSON.parse(ev.payload);
        if (isConfirmedAskingPrice(p)) {
          timeline.push({ at: ev.source_at || ev.received_at, price: p.price_eur });
        }
      } catch {
        // Ignore malformed historical event payload
      }
    }
    for (const ob of obsByUrl.get(r.source_url) || []) {
      try {
        const p = JSON.parse(ob.payload);
        if (isConfirmedAskingPrice(p)) {
          timeline.push({ at: ob.observed_at, price: p.price_eur });
        }
      } catch {
        // Ignore malformed observation payload
      }
    }
    timeline.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
    if (!timeline.length) continue;

    const initialPrice = timeline[0].price;
    const latestPrice = r.price_eur;
    const dropEur = round2(initialPrice - latestPrice);
    if (dropEur > 0 && initialPrice > 0) {
      const dropPercent = round2((dropEur / initialPrice) * 100);
      if (dropPercent >= o.min_drop_percent) {
        priceDrops.push({
          listing_key: row.listing_key,
          title: r.title || 'Ohne Titel',
          location: r.location || null,
          state: r.state || null,
          area_m2: r.area_m2 ?? null,
          initial_asking_price_eur: initialPrice,
          latest_asking_price_eur: latestPrice,
          price_drop_eur: dropEur,
          price_drop_percent: dropPercent,
          price_kind: r.price_kind,
          first_seen: row.first_seen,
          last_seen: row.last_seen,
          observed_days: observedDays,
          source_url: r.source_url || null,
          expired: !!r.expired,
          sale_confirmed: false,
          undervaluation_verified: false,
        });
      }
    }
  }

  priceDrops.sort(
    (a, b) => b.price_drop_percent - a.price_drop_percent || b.price_drop_eur - a.price_drop_eur,
  );
  longRunning.sort((a, b) => b.observed_days - a.observed_days);
  newArrivals.sort((a, b) => String(b.first_seen).localeCompare(String(a.first_seen)));

  const result = {
    status: 'ok',
    filters: {
      use: o.use,
      min_drop_percent: o.min_drop_percent,
      stale_days: o.stale_days,
      since: sinceIso,
      limit: o.limit,
    },
    counts: {
      inventory_scanned: invRows.length,
      price_drops: priceDrops.length,
      long_running: longRunning.length,
      new_arrivals: newArrivals.length,
      excluded_ambiguous_or_unconfirmed_from_drops: excludedAmbiguousFromDrops,
      stale_buckets: bucketCounts,
    },
    price_drops: priceDrops.slice(0, o.limit),
    long_running: longRunning.slice(0, o.limit),
    new_arrivals: newArrivals.slice(0, o.limit),
    sale_confirmed: false,
    undervaluation_verified: false,
    investment_ready: false,
    market_complete: false,
    scope:
      'Eigene Marktbeobachtungen für Preisrückgänge, Verweildauer und Neuzugänge. Erste Sichtung ist kein Inseratsbeginn, ein Preisrückgang beweist keine Unterbewertung und Verschwinden keinen Verkauf.',
    format: o.format,
  };
  if (o.format === 'markdown') result.text = renderWatchlistMarkdown(result);
  return result;
}
