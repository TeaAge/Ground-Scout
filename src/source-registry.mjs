import { validate } from './finance.mjs';
import { evidenceDB } from './evidence.mjs';
import { publicURL } from './network.mjs';
import { SOURCE_CATALOG, catalogSource } from './source-catalog.mjs';
import { crawlSources } from './crawler.mjs';
import { recordObservations } from './history.mjs';
export const SOURCE_SAVE_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', maxLength: 120 },
    name: { type: 'string', maxLength: 150 },
    url: { type: 'string', maxLength: 2000 },
    category: {
      type: 'string',
      enum: [
        'court',
        'public_seller',
        'municipality',
        'direct_seller',
        'public_auction',
        'marketplace',
        'broker',
      ],
      default: 'direct_seller',
    },
    state: {
      type: 'string',
      enum: [
        'all',
        'bw',
        'by',
        'be',
        'br',
        'hb',
        'hh',
        'he',
        'mv',
        'ni',
        'nw',
        'rp',
        'sl',
        'sn',
        'st',
        'sh',
        'th',
      ],
      default: 'all',
    },
    enabled: { type: 'boolean', default: true },
    robots_policy: { type: 'string', enum: ['observe', 'respect'], default: 'observe' },
    max_pages: { type: 'integer', minimum: 1, maximum: 40, default: 8 },
    max_depth: { type: 'integer', minimum: 0, maximum: 4, default: 2 },
    listing_selector: { type: 'string', maxLength: 300, default: '' },
    link_selector: { type: 'string', maxLength: 300, default: '' },
    content_selector: { type: 'string', maxLength: 300, default: '' },
  },
  required: ['name', 'url'],
  additionalProperties: false,
};
export const SOURCE_ID_SCHEMA = {
  type: 'object',
  properties: { id: { type: 'string', maxLength: 120 } },
  required: ['id'],
  additionalProperties: false,
};
export const CRAWL_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', maxLength: 120 },
    page_budget: { type: 'integer', minimum: 1, maximum: 40, default: 8 },
    robots_policy: { type: 'string', enum: ['observe', 'respect'], default: 'observe' },
    refresh: { type: 'boolean', default: false },
    record_history: { type: 'boolean', default: true },
  },
  required: ['id'],
  additionalProperties: false,
};
export async function ownSources(context) {
  const r = await evidenceDB(context)
    .prepare(
      'SELECT id,config,created_at,updated_at FROM crawl_sources WHERE owner_id=? ORDER BY updated_at DESC LIMIT 2000',
    )
    .bind(context.userId)
    .all();
  return r.results.map((r) => ({
    ...JSON.parse(r.config),
    id: r.id,
    curated: false,
    source_type_origin: 'user_declared',
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
}
export async function listCrawlSources(input = {}, context) {
  if (Object.keys(input).length) throw new Error('Keine Parameter erwartet.');
  return {
    curated: SOURCE_CATALOG,
    registered: await ownSources(context),
    policy: {
      robots_default: 'observe',
      broker_portals_excluded: false,
      login_captcha_bypass: false,
      scope: 'bounded_public_sources',
      arbitrary_public_https_sources_supported: true,
    },
    notice:
      'Eigene Quellenkategorien sind Deklarationen. Gericht, Eigentum und Objektbezug sind dadurch nicht verifiziert.',
  };
}
export async function saveCrawlSource(input, context) {
  const o = validate(SOURCE_SAVE_SCHEMA, input),
    db = evidenceDB(context),
    url = publicURL(o.url).href;
  if (!o.name.trim()) throw new Error('Quellenname erforderlich.');
  if (o.id && catalogSource(o.id))
    throw new Error('Kuratierte Quellen können nicht überschrieben werden.');
  const id = o.id || crypto.randomUUID(),
    now = new Date().toISOString();
  if (o.id) {
    const old = await db
      .prepare('SELECT id FROM crawl_sources WHERE id=? AND owner_id=?')
      .bind(id, context.userId)
      .first();
    if (!old) throw new Error('Eigene Quelle nicht gefunden.');
  } else {
    const count = await db
      .prepare('SELECT count(*) AS n FROM crawl_sources WHERE owner_id=?')
      .bind(context.userId)
      .first();
    if (count.n >= 2000) throw new Error('Maximal 2.000 eigene Quellen.');
  }
  const config = { ...o, id, url, curated: false, source_type_origin: 'user_declared' };
  if (o.id)
    await db
      .prepare('UPDATE crawl_sources SET name=?,config=?,updated_at=? WHERE id=? AND owner_id=?')
      .bind(o.name.trim(), JSON.stringify(config), now, id, context.userId)
      .run();
  else
    await db
      .prepare(
        'INSERT INTO crawl_sources (id,owner_id,name,config,created_at,updated_at) VALUES (?,?,?,?,?,?)',
      )
      .bind(id, context.userId, o.name.trim(), JSON.stringify(config), now, now)
      .run();
  return { source: config, source_authority_verified: false, updated_at: now };
}
export async function deleteCrawlSource(input, context) {
  const o = validate(SOURCE_ID_SCHEMA, input),
    r = await evidenceDB(context)
      .prepare('DELETE FROM crawl_sources WHERE id=? AND owner_id=?')
      .bind(o.id, context.userId)
      .run();
  return { id: o.id, deleted: !!r.meta.changes };
}
export async function storeCrawlReports(reports, context) {
  if (!context?.userId || !context.env?.DB) return;
  const db = evidenceDB(context),
    now = new Date().toISOString();
  const statements = reports
    .filter((r) => r.pages.length)
    .map((r) => {
      const { candidates, ...summary } = r;
      return db
        .prepare(
          'INSERT INTO crawl_runs (id,owner_id,source_id,payload,created_at) VALUES (?,?,?,?,?)',
        )
        .bind(
          crypto.randomUUID(),
          context.userId,
          r.source_id,
          JSON.stringify({ ...summary, candidate_ids: candidates.map((c) => c.id) }),
          now,
        );
    });
  if (statements.length) await db.batch(statements);
  await db
    .prepare(
      'DELETE FROM crawl_runs WHERE owner_id=? AND id NOT IN (SELECT id FROM crawl_runs WHERE owner_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100)',
    )
    .bind(context.userId, context.userId)
    .run();
}
export async function crawlSource(input, context) {
  const o = validate(CRAWL_SCHEMA, input);
  evidenceDB(context);
  const profile = catalogSource(o.id) || (await ownSources(context)).find((s) => s.id === o.id);
  if (!profile) throw new Error('Quelle nicht gefunden.');
  const [report] = await crawlSources(
    [{ ...profile, max_pages: Math.min(profile.max_pages, o.page_budget) }],
    o,
  );
  await storeCrawlReports([report], context);
  let history = { status: 'disabled', saved: 0 };
  if (o.record_history) history = await recordObservations(report.candidates, context);
  return { ...report, history };
}
export async function getCrawlRuns(input = {}, context) {
  if (Object.keys(input).length) throw new Error('Keine Parameter erwartet.');
  const r = await evidenceDB(context)
    .prepare(
      'SELECT id,source_id,payload,created_at FROM crawl_runs WHERE owner_id=? ORDER BY created_at DESC,rowid DESC LIMIT 30',
    )
    .bind(context.userId)
    .all();
  return { runs: r.results.map((r) => ({ ...r, payload: JSON.parse(r.payload) })), limit: 30 };
}
