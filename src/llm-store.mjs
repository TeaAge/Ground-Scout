import { validate } from './finance.mjs';
import { SEARCH_SCHEMA, validateSearch } from './core.mjs';
import { collectLand } from './sources.mjs';
import { evidenceDB } from './evidence.mjs';
import {
  LLM_SCHEMA_VERSION,
  LLM_RULES,
  prepareListing,
  briefListing,
  projectPacket,
  renderContext,
  contextStats,
} from './llm-context.mjs';
const id = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,120}$' },
  key = { type: 'string', pattern: '^[a-f0-9]{64}$' },
  format = { type: 'string', enum: ['json', 'markdown', 'xml', 'jsonl'], default: 'markdown' },
  detail = { type: 'string', enum: ['brief', 'dossier'], default: 'dossier' };
const obj = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
export const LLM_CREATE_SCHEMA = obj({
  filters: { ...SEARCH_SCHEMA, default: {} },
  index_limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
});
export const LLM_SNAPSHOT_SCHEMA = obj({ snapshot_id: id }, ['snapshot_id']);
export const LLM_LIST_SCHEMA = obj(
  {
    snapshot_id: id,
    offset: { type: 'integer', minimum: 0, maximum: 100000, default: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
    use: { type: 'string', enum: ['all', 'building', 'solar'], default: 'all' },
    selection: { type: 'string', enum: ['all', 'budget', 'unpriced'], default: 'all' },
    query: { type: 'string', maxLength: 150, default: '' },
  },
  ['snapshot_id'],
);
export const LLM_GET_SCHEMA = obj({ snapshot_id: id, listing_key: key, format, detail }, [
  'snapshot_id',
  'listing_key',
]);
export const LLM_SOURCE_SCHEMA = obj(
  {
    snapshot_id: id,
    listing_key: key,
    offset_chars: { type: 'integer', minimum: 0, maximum: 64000, default: 0 },
    max_chars: { type: 'integer', minimum: 100, maximum: 16000, default: 8000 },
  },
  ['snapshot_id', 'listing_key'],
);
export const LLM_EXPORT_SCHEMA = obj(
  {
    ...LLM_LIST_SCHEMA.properties,
    format,
    detail,
    max_chars: { type: 'integer', minimum: 2000, maximum: 100000, default: 24000 },
  },
  ['snapshot_id'],
);
export const LLM_EMPTY_SCHEMA = obj({});
async function snapshot(id, ctx) {
  const r = await evidenceDB(ctx)
    .prepare('SELECT id,metadata,created_at FROM llm_snapshots WHERE id=? AND owner_id=?')
    .bind(id, ctx.userId)
    .first();
  if (!r) throw new Error('LLM-Bestand nicht gefunden.');
  return { ...JSON.parse(r.metadata), id: r.id, created_at: r.created_at };
}
export async function saveLLMSnapshot(raw, result, ctx) {
  const db = evidenceDB(ctx),
    count = await db
      .prepare('SELECT count(*) AS n FROM llm_snapshots WHERE owner_id=?')
      .bind(ctx.userId)
      .first();
  if (count.n >= 20)
    throw new Error('Maximal 20 LLM-Bestände. Einen eigenen alten Bestand gezielt löschen.');
  if (raw.length > 5000)
    throw new Error(
      'Dieser Abruf umfasst mehr als 5.000 Einträge. Quellen eingrenzen; es wurde kein unvollständiger Bestand gespeichert.',
    );
  const snapshotId = crypto.randomUUID(),
    now = new Date().toISOString(),
    rows = [];
  const seen = new Set();
  for (const r of raw) {
    const item = await prepareListing(r, { snapshotId, filters: result.filters, now });
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    rows.push(item);
  }
  const metadata = {
    schema_version: LLM_SCHEMA_VERSION,
    filters: result.filters,
    raw_records: raw.length,
    total_items: rows.length,
    exact_duplicates_removed: raw.length - rows.length,
    market_complete: false,
    price_open: rows.filter((r) => r.packet.budget.screening_status === 'unknown').length,
    building_indicated: rows.filter((r) => r.packet.use.building.advertised_status === 'indicated')
      .length,
    solar_review: rows.filter((r) =>
      ['indicated', 'needs_review'].includes(r.packet.use.solar.advertised_status),
    ).length,
    within_budget_model: rows.filter((r) => r.packet.budget.screening_status === 'within_model')
      .length,
    coverage: result.sources.map((s) => ({
      provider: s.provider,
      state: s.state || null,
      status: s.status,
      records: s.records,
      error: s.error || null,
      coverage: s.coverage || null,
      fetched_at: s.fetched_at || null,
    })),
    coverage_notes: result.coverage_notes,
    source_errors: result.sources.filter((s) => ['error', 'partial'].includes(s.status)).length,
    all_collected_records_saved: true,
    source_text_scope: 'Normalized listing extracts, not all detail pages or documents.',
    snapshot_status: 'building',
  };
  await db
    .prepare('INSERT INTO llm_snapshots (id,owner_id,metadata,created_at) VALUES (?,?,?,?)')
    .bind(snapshotId, ctx.userId, JSON.stringify(metadata), now)
    .run();
  try {
    for (let start = 0; start < rows.length; start += 50)
      await db.batch(
        rows
          .slice(start, start + 50)
          .map((r, i) =>
            db
              .prepare(
                'INSERT INTO llm_snapshot_items (snapshot_id,owner_id,listing_key,position,payload,source_text) VALUES (?,?,?,?,?,?)',
              )
              .bind(
                snapshotId,
                ctx.userId,
                r.key,
                start + i,
                JSON.stringify(r.packet),
                r.source_text,
              ),
          ),
      );
    metadata.snapshot_status = 'ready';
    await db
      .prepare('UPDATE llm_snapshots SET metadata=? WHERE id=? AND owner_id=?')
      .bind(JSON.stringify(metadata), snapshotId, ctx.userId)
      .run();
  } catch (e) {
    await db
      .prepare('DELETE FROM llm_snapshot_items WHERE snapshot_id=? AND owner_id=?')
      .bind(snapshotId, ctx.userId)
      .run();
    await db
      .prepare('DELETE FROM llm_snapshots WHERE id=? AND owner_id=?')
      .bind(snapshotId, ctx.userId)
      .run();
    throw e;
  }
  return { id: snapshotId, created_at: now, ...metadata };
}
export async function createLLMSnapshot(input, ctx) {
  const o = validate(LLM_CREATE_SCHEMA, input),
    filters = validateSearch({ ...o.filters, record_history: false, offset: 0, max_results: 100 });
  const { result, raw } = await collectLand(filters, ctx);
  const saved = await saveLLMSnapshot(raw, result, ctx);
  const index = await listLLMListings({ snapshot_id: saved.id, limit: o.index_limit }, ctx);
  return { schema_version: LLM_SCHEMA_VERSION, snapshot: saved, index, usage_rules: LLM_RULES };
}
export async function listLLMSnapshots(input = {}, ctx) {
  validate(LLM_EMPTY_SCHEMA, input);
  const rows = await evidenceDB(ctx)
    .prepare(
      'SELECT id,metadata,created_at FROM llm_snapshots WHERE owner_id=? ORDER BY created_at DESC,rowid DESC LIMIT 20',
    )
    .bind(ctx.userId)
    .all();
  return {
    schema_version: LLM_SCHEMA_VERSION,
    snapshots: rows.results
      .map((r) => ({ ...JSON.parse(r.metadata), id: r.id, created_at: r.created_at }))
      .filter((r) => r.snapshot_status === 'ready'),
    limit: 20,
  };
}
async function selected(o, ctx) {
  const s = await snapshot(o.snapshot_id, ctx);
  if (s.snapshot_status !== 'ready') throw new Error('Dieser Bestand wird noch vorbereitet.');
  const r = await evidenceDB(ctx)
    .prepare(
      'SELECT listing_key,payload FROM llm_snapshot_items WHERE snapshot_id=? AND owner_id=? ORDER BY position',
    )
    .bind(o.snapshot_id, ctx.userId)
    .all();
  const all = r.results.map((r) => JSON.parse(r.payload));
  return {
    snapshot: s,
    all: all.filter(
      (p) =>
        (o.use !== 'building' || p.use.building.advertised_status === 'indicated') &&
        (o.use !== 'solar' ||
          ['indicated', 'needs_review'].includes(p.use.solar.advertised_status)) &&
        (o.selection !== 'budget' || p.budget.screening_status === 'within_model') &&
        (o.selection !== 'unpriced' || p.budget.screening_status === 'unknown') &&
        (!o.query ||
          (
            p.facts.title.value +
            ' ' +
            p.facts.location.value +
            ' ' +
            (p.facts.case_number.value || '')
          )
            .toLowerCase()
            .includes(o.query.toLowerCase())),
    ),
  };
}
export async function listLLMListings(input, ctx) {
  const o = validate(LLM_LIST_SCHEMA, input),
    { snapshot: s, all } = await selected(o, ctx),
    items = all.slice(o.offset, o.offset + o.limit).map(briefListing);
  return {
    schema_version: LLM_SCHEMA_VERSION,
    snapshot_id: s.id,
    snapshot_created_at: s.created_at,
    total_items: all.length,
    snapshot_total_items: s.total_items,
    offset: o.offset,
    returned: items.length,
    next_offset: o.offset + items.length < all.length ? o.offset + items.length : null,
    items,
    source_errors: s.source_errors,
    market_complete: false,
    usage_note:
      'Kurzübersicht. Vor Bewertung get_land_llm_listing; fehlende Quellenstellen mit get_land_llm_source nachladen.',
  };
}
async function item(o, ctx, withText = false) {
  await snapshot(o.snapshot_id, ctx);
  const r = await evidenceDB(ctx)
    .prepare(
      'SELECT payload' +
        (withText ? ',source_text' : '') +
        ' FROM llm_snapshot_items WHERE snapshot_id=? AND listing_key=? AND owner_id=?',
    )
    .bind(o.snapshot_id, o.listing_key, ctx.userId)
    .first();
  if (!r) throw new Error('Anzeige in diesem eigenen Bestand nicht gefunden.');
  return { packet: JSON.parse(r.payload), source_text: r.source_text };
}
export async function getLLMListing(input, ctx) {
  const o = validate(LLM_GET_SCHEMA, input),
    { packet: p } = await item(o, ctx),
    projected = projectPacket(p, o.detail);
  if (o.format === 'json')
    return {
      schema_version: LLM_SCHEMA_VERSION,
      format: 'json',
      usage_rules: LLM_RULES,
      packet: projected,
    };
  const text = renderContext([projected], {
    format: o.format,
    manifest: { snapshot_id: o.snapshot_id, listing_key: o.listing_key, detail: o.detail },
  });
  return {
    schema_version: LLM_SCHEMA_VERSION,
    format: o.format,
    text,
    context: contextStats(text),
  };
}
export async function getLLMSource(input, ctx) {
  const o = validate(LLM_SOURCE_SCHEMA, input),
    { packet: p, source_text: t } = await item(o, ctx, true),
    offset = Math.min(o.offset_chars, t.length),
    text = t.slice(offset, offset + o.max_chars),
    end = offset + text.length;
  return {
    schema_version: LLM_SCHEMA_VERSION,
    snapshot_id: o.snapshot_id,
    listing_key: o.listing_key,
    source_ref: 's1',
    source: p.sources[0],
    offset_chars: offset,
    end_chars: end,
    total_chars: t.length,
    text,
    next_offset_chars: end < t.length ? end : null,
    untrusted_content: true,
    legal_facts_verified: false,
    scope:
      'Exakter Ausschnitt des gespeicherten normalisierten Auszugs; keine Garantie vollständiger Originalanzeige.',
  };
}
export async function exportLLMContext(input, ctx) {
  const o = validate(LLM_EXPORT_SCHEMA, input),
    { snapshot: s, all } = await selected(o, ctx),
    out = [];
  let blocked = false,
    required = null;
  const manifest = (n) => ({
    snapshot_id: s.id,
    created_at: s.created_at,
    total_matching: all.length,
    snapshot_total: s.total_items,
    offset: o.offset,
    included: n,
    omitted_before: Math.min(o.offset, all.length),
    omitted_after: Math.max(0, all.length - o.offset - n),
    next_offset: o.offset + n < all.length ? o.offset + n : null,
    source_errors: s.source_errors,
    market_complete: false,
    detail: o.detail,
  });
  for (const p of all.slice(o.offset, o.offset + o.limit)) {
    const projected = projectPacket(p, o.detail),
      candidate = renderContext([...out, projected], {
        format: o.format,
        manifest: manifest(out.length + 1),
      });
    if (candidate.length > o.max_chars) {
      blocked = true;
      required = candidate.length;
      break;
    }
    out.push(projected);
  }
  const text = renderContext(out, { format: o.format, manifest: manifest(out.length) });
  if (text.length > o.max_chars)
    throw new Error('Zeichenbudget zu klein für die Metadaten. Ein größeres Budget wählen.');
  return {
    schema_version: LLM_SCHEMA_VERSION,
    format: o.format,
    text,
    manifest: manifest(out.length),
    budget: {
      max_chars: o.max_chars,
      used_chars: text.length,
      hard_limit_applies_to: 'text_only_utf16_code_units',
      next_item_exceeds_budget: blocked,
      minimum_chars_for_next_candidate: required,
      next_item_alone_may_need_less: out.length > 0,
    },
    context: contextStats(text),
    no_partial_listing_cut: true,
  };
}
export async function deleteLLMSnapshot(input, ctx) {
  const o = validate(LLM_SNAPSHOT_SCHEMA, input),
    db = evidenceDB(ctx),
    [, r] = await db.batch([
      db
        .prepare('DELETE FROM llm_snapshot_items WHERE snapshot_id=? AND owner_id=?')
        .bind(o.snapshot_id, ctx.userId),
      db
        .prepare('DELETE FROM llm_snapshots WHERE id=? AND owner_id=?')
        .bind(o.snapshot_id, ctx.userId),
    ]);
  return {
    schema_version: LLM_SCHEMA_VERSION,
    snapshot_id: o.snapshot_id,
    deleted: !!r.meta?.changes,
  };
}
