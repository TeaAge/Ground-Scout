// Reading results: tasks, listings, documents, snapshots and LLM exports.
import { acquisitionSQL } from '../acquisition-sql.mjs';
import { acquisitionEstimate } from '../core.mjs';
import { detectDuplicateClusters, duplicatesForRecord } from '../duplicates.mjs';
import { evidenceDB } from '../evidence.mjs';
import { validate } from '../finance.mjs';
import { LLM_RULES, prepareListing, projectPacket, renderContext } from '../llm-context.mjs';
import { listLLMListings, saveLLMSnapshot } from '../llm-store.mjs';
import { normalizeOffer } from '../offer-policy.mjs';
import { NORMALIZATION_VERSION } from '../versions.mjs';
import { getSearchJob } from './jobs.mjs';
import {
  JOB_DOCUMENT_SCHEMA,
  JOB_DOCUMENTS_SCHEMA,
  JOB_EXPORT_SCHEMA,
  JOB_FREEZE_LISTING_SCHEMA,
  JOB_GET_LISTING_SCHEMA,
  JOB_RESULTS_SCHEMA,
  JOB_SNAPSHOT_SCHEMA,
  JOB_TASK_SCHEMA,
} from './schemas.mjs';
import { jobRow } from './store.mjs';

export async function getSearchTasks(input, ctx) {
  const o = validate(JOB_TASK_SCHEMA, input);
  await jobRow(o.job_id, ctx);
  const db = evidenceDB(ctx),
    where =
      'job_id=? AND owner_id=?' +
      (o.status === 'all' ? '' : ' AND status=?') +
      (o.kind ? ' AND kind=?' : ''),
    args = [
      o.job_id,
      ctx.userId,
      ...(o.status === 'all' ? [] : [o.status]),
      ...(o.kind ? [o.kind] : []),
    ];
  const n = await db
      .prepare('SELECT count(*) AS n FROM search_tasks WHERE ' + where)
      .bind(...args)
      .first(),
    r = await db
      .prepare(
        'SELECT task_key,url,host,kind,status,attempts,report,payload,created_at,updated_at FROM search_tasks WHERE ' +
          where +
          ' ORDER BY priority,created_at,rowid LIMIT ? OFFSET ?',
      )
      .bind(...args, o.limit, o.offset)
      .all();
  return {
    job_id: o.job_id,
    total: n.n,
    offset: o.offset,
    next_offset: o.offset + r.results.length < n.n ? o.offset + r.results.length : null,
    tasks: r.results.map(({ payload, ...r }) => ({
      ...r,
      query: JSON.parse(payload).query || null,
      report: r.report ? JSON.parse(r.report) : null,
    })),
    market_complete: false,
  };
}
function resultWhere(o, ctx, filters) {
  let where = 'job_id=? AND owner_id=?',
    args = [o.job_id, ctx.userId];
  if (!o.include_non_sales)
    where += " AND COALESCE(json_extract(payload,'$.offer_quality.excluded_from_sale_views'),0)=0";
  if (!o.include_expired) where += ' AND expired=0';
  if (o.use === 'building') where += " AND building='indicated'";
  if (o.use === 'solar') where += " AND solar IN ('indicated','needs_review')";
  if (o.selection === 'unpriced') where += ' AND asking_price IS NULL';
  if (o.selection === 'review')
    where +=
      " AND (json_array_length(json_extract(payload,'$.issues'))>0 OR json_array_length(json_extract(payload,'$.conflicts'))>0)";
  if (filters.state !== 'all') {
    where +=
      ' AND (state=?' + (filters.include_unverified_regions ? ' OR state IS NULL' : '') + ')';
    args.push(filters.state);
  }
  if (filters.source !== 'all') {
    where += ' AND source=?';
    args.push(filters.source);
  }
  if (filters.min_area_m2) {
    where += ' AND area>=?';
    args.push(filters.min_area_m2);
  }
  if (filters.max_area_m2) {
    where += ' AND area<=?';
    args.push(filters.max_area_m2);
  }
  if (filters.locality) {
    where += ' AND instr(lower(location),lower(?))>0';
    args.push(filters.locality);
  }
  if (filters.postal_prefix) {
    const code = filters.postal_prefix + '[0-9]'.repeat(5 - filters.postal_prefix.length);
    where += ' AND (location GLOB ? OR location GLOB ?)';
    args.push(code + '*', '*[^0-9]' + code + '*');
  }
  if (filters.radius_km) {
    where += " AND json_extract(payload,'$.distance_km_approx')<=?";
    args.push(filters.radius_km);
  }
  for (const [key, operator] of [
    ['auction_after', '>='],
    ['auction_before', '<='],
  ])
    if (filters[key]) {
      where +=
        " AND (source!='auction' OR json_extract(payload,'$.auction_date')" + operator + '?)';
      args.push(filters[key]);
    }
  const risks = {
    partial: ['anteil'],
    forest: ['wald', 'forst'],
    access: ['wege', 'verkehrs', 'arrondierung', 'zufahrt'],
    leasehold: ['erbbaurecht'],
    contamination: ['bodenbelastung'],
    building_duty: ['baupflicht', 'wiederverkauf'],
  };
  for (const risk of filters.excluded_risks || []) {
    const terms = risks[risk];
    where +=
      " AND NOT EXISTS (SELECT 1 FROM json_each(json_extract(payload,'$.issues')) WHERE " +
      terms.map(() => 'lower(value) LIKE ?').join(' OR ') +
      ')';
    args.push(...terms.map((t) => '%' + t + '%'));
  }
  if (o.query) {
    where += " AND (title LIKE ? ESCAPE '\\' OR location LIKE ? ESCAPE '\\')";
    const q = '%' + o.query.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
    args.push(q, q);
  }
  // Coarse SQL budget filter is followed by the existing state-tax/cost model. All records remain in storage.
  if (o.selection === 'budget') {
    where +=
      " AND ((source=? AND asking_price IS NOT NULL AND asking_price<=?) OR (source=? AND COALESCE(json_extract(payload,'$.valuation_eur'),0)>0 AND json_extract(payload,'$.valuation_eur')<=?)) AND COALESCE(json_extract(payload,'$.price_unit_ambiguous'),0)=0 AND COALESCE(json_extract(payload,'$.price_review_required'),0)=0 AND COALESCE(json_extract(payload,'$.price_refresh_required'),0)=0 AND COALESCE(json_extract(payload,'$.object_selection_required'),0)=0 AND COALESCE(json_extract(payload,'$.reserved'),0)=0";
    args.push('sale', filters.budget_eur, 'auction', filters.budget_eur);
  }
  return { where, args };
}
export async function listSearchResults(input, ctx) {
  const o = validate(JOB_RESULTS_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    db = evidenceDB(ctx),
    { where, args } = resultWhere(o, ctx, job.config.filters),
    orders = {
      latest: 'last_seen DESC,listing_key',
      price: 'asking_price IS NULL,asking_price,listing_key',
      area: 'area IS NULL,area DESC,listing_key',
      issues: "json_array_length(json_extract(payload,'$.issues')),listing_key",
    };
  if (o.selection === 'budget' && (job.config.normalization_version || 0) < NORMALIZATION_VERSION)
    return {
      job_id: job.id,
      status: 'needs_repair',
      requires_normalization: true,
      total: 0,
      returned: 0,
      items: [],
      next_offset: null,
      market_complete: false,
      next_call: {
        name: 'groundscout',
        arguments: { action: 'repair', parameters: { job_id: job.id, limit: 40 } },
      },
    };
  let rows, next, total;
  if (o.selection === 'budget') {
    const model = acquisitionSQL(job.config.filters),
      costs = model.sql,
      costArgs = [...model.args, job.config.filters.budget_eur];
    const count = await db
      .prepare(
        'SELECT count(*) AS n FROM search_listings WHERE ' + where + ' AND (' + costs + ')<=?',
      )
      .bind(...args, ...costArgs)
      .first();
    total = count.n;
    const r = await db
      .prepare(
        'SELECT payload,listing_key,first_seen,last_seen FROM search_listings WHERE ' +
          where +
          ' AND (' +
          costs +
          ')<=? ORDER BY ' +
          orders[o.sort] +
          ' LIMIT ? OFFSET ?',
      )
      .bind(...args, ...costArgs, o.limit, o.offset)
      .all();
    rows = r.results;
  } else {
    const n = await db
      .prepare('SELECT count(*) AS n FROM search_listings WHERE ' + where)
      .bind(...args)
      .first();
    total = n.n;
    rows = (
      await db
        .prepare(
          'SELECT payload,listing_key,first_seen,last_seen FROM search_listings WHERE ' +
            where +
            ' ORDER BY ' +
            orders[o.sort] +
            ' LIMIT ? OFFSET ?',
        )
        .bind(...args, o.limit, o.offset)
        .all()
    ).results;
  }
  const parsedRecords = rows.map((row) => ({
    row,
    r: { ...normalizeOffer(JSON.parse(row.payload)), market_listing_key: row.listing_key },
  }));
  const duplicateMap = detectDuplicateClusters(parsedRecords.map((x) => x.r));
  const items = [];
  for (const { row, r } of parsedRecords) {
    const costs = acquisitionEstimate(r, job.config.filters);
    const duplicateHints = duplicateMap.get(row.listing_key) || {
      identity_verified: false,
      possible_duplicate_keys: [],
      direct_vs_broker_hint: false,
    };
    if (o.format === 'dossier') {
      const p = await prepareListing(r, {
        filters: job.config.filters,
        possible_duplicates: duplicateHints,
      });
      items.push({ market_listing_key: row.listing_key, packet: p.packet });
    } else if (o.format === 'raw')
      items.push({
        ...r,
        market_listing_key: row.listing_key,
        first_seen: row.first_seen,
        last_seen: row.last_seen,
        costs,
        duplicate_hints: duplicateHints,
      });
    else
      items.push({
        market_listing_key: row.listing_key,
        title: r.title,
        location: r.location,
        state: r.state,
        source: r.source,
        provider: r.provider,
        source_url: r.source_url,
        price_kind: r.price_kind,
        asking_price_eur: r.price_eur ?? null,
        valuation_eur: r.valuation_eur ?? null,
        minimum_offer_eur: r.minimum_offer_eur ?? null,
        guide_value_eur: r.reference_value_eur ?? null,
        // Unlabeled amounts: shown as hints only, never as a purchase price.
        price_hint_eur: r.price_hint_eur ?? null,
        price_hints: (r.price_hints || []).map((h) => h.amount),
        area_m2: r.area_m2,
        building: r.building_status,
        solar: r.solar_status,
        intermediation: r.intermediation,
        issues: r.issues,
        conflicts: r.conflicts || [],
        possible_duplicate_keys: duplicateHints.possible_duplicate_keys,
        direct_vs_broker_hint: duplicateHints.direct_vs_broker_hint,
        extraction_stage: r.extraction_stage || 'index',
        expired: r.expired || false,
        costs,
        first_seen: row.first_seen,
        last_seen: row.last_seen,
        investment_verified: false,
      });
  }
  next = o.offset + items.length < total ? o.offset + items.length : null;
  return {
    job_id: job.id,
    status: job.status,
    total,
    offset: o.offset,
    returned: items.length,
    next_offset: next,
    items,
    selection: o.selection,
    use: o.use,
    requires_normalization: (job.config.normalization_version || 0) < NORMALIZATION_VERSION,
    next_call:
      (job.config.normalization_version || 0) < NORMALIZATION_VERSION
        ? {
            name: 'groundscout',
            arguments: { action: 'repair', parameters: { job_id: job.id, limit: 40 } },
          }
        : null,
    market_complete: false,
    ordering_note:
      'Sortierung beobachteter Daten. Keine Prognose des Gewinns oder gesicherter Unterbewertung; Provision und offene Projektkosten können im Budgetmodell fehlen.',
  };
}
export async function getSearchListing(input, ctx) {
  const o = validate(JOB_GET_LISTING_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    db = evidenceDB(ctx),
    row = await db
      .prepare(
        'SELECT payload,first_seen,last_seen FROM search_listings WHERE job_id=? AND owner_id=? AND listing_key=?',
      )
      .bind(job.id, ctx.userId, o.listing_key)
      .first();
  if (!row) throw new Error('Anzeige in diesem eigenen Suchlauf nicht gefunden.');
  const raw = { ...normalizeOffer(JSON.parse(row.payload)), market_listing_key: o.listing_key };
  const postal =
    raw.geo?.postal_code ||
    raw.postal_code ||
    String(raw.location || '').match(/\b(\d{5})\b/)?.[1] ||
    null;
  let duplicateHints = {
    identity_verified: false,
    possible_duplicate_keys: [],
    direct_vs_broker_hint: false,
  };
  if (postal) {
    const peers = (
      await db
        .prepare(
          'SELECT listing_key, payload FROM search_listings WHERE job_id=? AND owner_id=? AND listing_key!=? AND instr(location, ?)>0 LIMIT 100',
        )
        .bind(job.id, ctx.userId, o.listing_key, postal)
        .all()
    ).results.map((p) => ({
      ...normalizeOffer(JSON.parse(p.payload)),
      market_listing_key: p.listing_key,
    }));
    duplicateHints = duplicatesForRecord(raw, peers);
  }
  return {
    requires_normalization: (job.config.normalization_version || 0) < NORMALIZATION_VERSION,
    next_call: {
      name: 'groundscout',
      arguments: {
        action:
          (job.config.normalization_version || 0) < NORMALIZATION_VERSION
            ? 'repair'
            : 'freeze_listing',
        parameters:
          (job.config.normalization_version || 0) < NORMALIZATION_VERSION
            ? { job_id: job.id, limit: 40 }
            : { job_id: job.id, listing_key: o.listing_key },
      },
    },
    job_id: job.id,
    market_listing_key: o.listing_key,
    first_seen: row.first_seen,
    last_seen: row.last_seen,
    ...(o.format === 'raw'
      ? { record: raw, duplicate_hints: duplicateHints }
      : o.format === 'markdown'
        ? {
            format: 'markdown',
            text: renderContext(
              [
                {
                  ...(
                    await prepareListing(raw, {
                      filters: job.config.filters,
                      possible_duplicates: duplicateHints,
                    })
                  ).packet,
                  market_listing_key: o.listing_key,
                },
              ],
              { manifest: { job_id: job.id, listing_key: o.listing_key } },
            ),
          }
        : {
            packet: (
              await prepareListing(raw, {
                filters: job.config.filters,
                possible_duplicates: duplicateHints,
              })
            ).packet,
          }),
    investment_verified: false,
  };
}
export async function listSearchDocuments(input, ctx) {
  const o = validate(JOB_DOCUMENTS_SCHEMA, input);
  await jobRow(o.job_id, ctx);
  const db = evidenceDB(ctx),
    n = await db
      .prepare('SELECT count(*) AS n FROM search_documents WHERE job_id=? AND owner_id=?')
      .bind(o.job_id, ctx.userId)
      .first(),
    r = await db
      .prepare(
        'SELECT document_key,source_url,page_start,payload FROM search_documents WHERE job_id=? AND owner_id=? ORDER BY source_url,page_start LIMIT ? OFFSET ?',
      )
      .bind(o.job_id, ctx.userId, o.limit, o.offset)
      .all();
  return {
    job_id: o.job_id,
    total: n.n,
    next_offset: o.offset + r.results.length < n.n ? o.offset + r.results.length : null,
    documents: r.results.map((r) => ({ ...r, metadata: JSON.parse(r.payload) })),
    untrusted_content: true,
  };
}
export async function getSearchDocument(input, ctx) {
  const o = validate(JOB_DOCUMENT_SCHEMA, input);
  await jobRow(o.job_id, ctx);
  const r = await evidenceDB(ctx)
    .prepare(
      'SELECT payload,text_content FROM search_documents WHERE job_id=? AND owner_id=? AND document_key=?',
    )
    .bind(o.job_id, ctx.userId, o.document_key)
    .first();
  if (!r) throw new Error('Eigenes Suchlauf-Dokument nicht gefunden.');
  const end = Math.min(r.text_content.length, o.offset_chars + o.max_chars);
  return {
    job_id: o.job_id,
    document_key: o.document_key,
    ...JSON.parse(r.payload),
    text: r.text_content.slice(o.offset_chars, end),
    offset_chars: o.offset_chars,
    total_chars: r.text_content.length,
    next_offset_chars: end < r.text_content.length ? end : null,
  };
}
export async function snapshotSearchJob(input, ctx) {
  const o = validate(JOB_SNAPSHOT_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    db = evidenceDB(ctx),
    r = await db
      .prepare(
        "SELECT payload FROM search_listings WHERE job_id=? AND owner_id=? AND COALESCE(json_extract(payload,'$.offer_quality.excluded_from_sale_views'),0)=0 ORDER BY listing_key LIMIT ? OFFSET ?",
      )
      .bind(job.id, ctx.userId, o.limit, o.offset)
      .all(),
    n = await db
      .prepare(
        "SELECT count(*) AS n FROM search_listings WHERE job_id=? AND owner_id=? AND COALESCE(json_extract(payload,'$.offer_quality.excluded_from_sale_views'),0)=0",
      )
      .bind(job.id, ctx.userId)
      .first(),
    summary = await getSearchJob({ job_id: job.id }, ctx);
  const raw = r.results.map((r) => JSON.parse(r.payload));
  const s = await saveLLMSnapshot(
    raw,
    {
      filters: job.config.filters,
      sources: [
        {
          provider: 'Gespeicherter deutschlandweiter Suchlauf',
          status: summary.unresolved_tasks ? 'partial' : 'ok',
          records: raw.length,
          coverage: summary,
        },
      ],
      coverage_notes: [
        'Ausschnitt ' +
          o.offset +
          ' bis ' +
          (o.offset + raw.length) +
          ' aus ' +
          n.n +
          ' beobachteten Anzeigen. Ein Suchlauf ist kein vollständiger Markt.',
      ],
    },
    ctx,
  );
  const index = await listLLMListings({ snapshot_id: s.id, limit: 20 }, ctx);
  return {
    snapshot: s,
    snapshot_scope: 'independent_search_slice',
    globally_frozen_job: false,
    index,
    job_id: job.id,
    job_total: n.n,
    offset: o.offset,
    included: raw.length,
    next_offset: o.offset + raw.length < n.n ? o.offset + raw.length : null,
    market_complete: false,
    next_call: index.items.length
      ? {
          name: 'groundscout',
          arguments: {
            action: 'plan',
            parameters: { snapshot_id: s.id, listing_key: index.items[0].listing_key },
          },
        }
      : null,
  };
}
export async function freezeSearchListing(input, ctx) {
  const o = validate(JOB_FREEZE_LISTING_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    row = await getSearchListing({ ...o, format: 'raw' }, ctx),
    snapshot = await saveLLMSnapshot(
      [normalizeOffer(row.record)],
      {
        filters: job.config.filters,
        sources: [{ provider: 'Ausgewählte gespeicherte Anzeige', status: 'partial', records: 1 }],
        coverage_notes: [
          'Einzelanzeige aus Suchlauf ' + job.id + '; kein vollständiger Suchlauf oder Markt.',
        ],
      },
      ctx,
    ),
    index = await listLLMListings({ snapshot_id: snapshot.id, limit: 1 }, ctx),
    key = index.items[0].listing_key;
  return {
    job_id: job.id,
    snapshot_id: snapshot.id,
    market_listing_key: o.listing_key,
    snapshot_listing_key: key,
    snapshot_scope: 'selected_listing',
    snapshot,
    market_complete: false,
    next_call: {
      name: 'groundscout',
      arguments: { action: 'plan', parameters: { snapshot_id: snapshot.id, listing_key: key } },
    },
  };
}
export async function exportSearchContext(input, ctx) {
  const o = validate(JOB_EXPORT_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    results = await listSearchResults(
      Object.fromEntries(
        Object.entries({ ...o, format: 'raw' }).filter(
          ([k]) => !['max_chars', 'detail'].includes(k),
        ),
      ),
      ctx,
    );
  const packets = [],
    manifest = (n) => ({
      job_id: job.id,
      job_updated_at: job.updated_at,
      total_matching: results.total,
      offset: o.offset,
      included: n,
      next_offset: o.offset + n < results.total ? o.offset + n : null,
      market_complete: false,
      live_order_may_change: true,
    });
  let minimum = null;
  if (results.status === 'needs_repair')
    return {
      ...results,
      format: 'markdown',
      text: '# Bestand zuerst aktualisieren\n\nÄltere Preis-/Flächenprojektionen müssen mit repair und dessen Cursor vollständig normalisiert werden. Dieser Abruf ist keine leere Angebotsliste.',
    };
  for (const r of results.items) {
    const p = await prepareListing(r, {
        filters: job.config.filters,
        possible_duplicates: r.duplicate_hints || null,
      }),
      packet = { ...projectPacket(p.packet, o.detail), market_listing_key: r.market_listing_key };
    const candidate = renderContext([...packets, packet], {
      format: o.format,
      manifest: manifest(packets.length + 1),
    });
    if (candidate.length > o.max_chars) {
      minimum = candidate.length;
      break;
    }
    packets.push(packet);
  }
  const text = renderContext(packets, { format: o.format, manifest: manifest(packets.length) });
  if (text.length > o.max_chars)
    throw new Error('Zeichenbudget kleiner als Kontextmetadaten; erhöhen.');
  return {
    format: o.format,
    text,
    manifest: manifest(packets.length),
    used_chars: text.length,
    max_chars: o.max_chars,
    minimum_chars_for_next_candidate: minimum,
    no_partial_listing_cut: true,
    usage_rules: LLM_RULES,
    stable_export_note:
      'Für reproduzierbare Verwertungspläne snapshot_land_search_job verwenden; der aktive Suchlauf kann neue Anzeigen aufnehmen.',
  };
}
