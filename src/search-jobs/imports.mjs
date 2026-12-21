// Adding work from outside the crawler: URL lists and rendered pages.
import { evidenceDB, textHash } from '../evidence.mjs';
import { validate } from '../finance.mjs';
import { publicURL } from '../network.mjs';
import { documentPurpose, followOfferLink } from '../offer-policy.mjs';
import { parseOfferPage } from '../page-router.mjs';
import { JOB_IMPORT_SCHEMA, PAGE_CAPTURE_SCHEMA } from './schemas.mjs';
import { enqueueTasks, jobRow, now, profileFor, saveRecords } from './store.mjs';

export async function importSearchURLs(input, ctx) {
  const o = validate(JOB_IMPORT_SCHEMA, input),
    job = await jobRow(o.job_id, ctx);
  o.urls = o.urls.map((v) => validate(JOB_IMPORT_SCHEMA.properties.urls.items, v));
  const tasks = o.urls.map((v) => {
    const u = publicURL(v.url).href;
    return {
      url: u,
      kind: v.kind,
      profile: {
        ...profileFor(u, v.title, v.discovered_via || null),
        source_type_origin: 'user_declared',
      },
      priority: 10,
      seed: true,
      explicit_document_request: v.kind === 'pdf',
      discovery: {
        origin: 'user_or_model_submitted_url',
        discovered_via: v.discovered_via || null,
        link_content_verified: false,
      },
    };
  });
  const result = await enqueueTasks(job.id, tasks, ctx);
  await evidenceDB(ctx)
    .prepare(
      'UPDATE search_jobs SET status=?,updated_at=? WHERE id=? AND owner_id=? AND lease_token IS NULL AND status!=?',
    )
    .bind('ready', now(), job.id, ctx.userId, 'paused')
    .run();
  return {
    job_id: job.id,
    ...result,
    source_authority_verified: false,
    usage_note:
      'Eingetragene URLs werden erst in run_land_search_job tatsächlich gelesen; Titel und Herkunft sind Angaben, kein Nachweis.',
  };
}
export async function importRenderedPage(input, ctx) {
  const o = validate(PAGE_CAPTURE_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    u = publicURL(o.url).href,
    profile = { ...profileFor(u), source_type_origin: 'user_declared' };
  if (o.html.length < 30) throw new Error('Ein tatsächlicher HTML-/DOM-Auszug erforderlich.');
  if (o.captured_at && !Number.isFinite(Date.parse(o.captured_at)))
    throw new Error('Ungültiger behaupteter Aufnahmezeitpunkt.');
  const p = parseOfferPage(o.html, u, profile, now()),
    records = p.candidates.map((r) => ({
      ...r,
      fetched_at: null,
      submitted_at: now(),
      captured_at_claim: o.captured_at || null,
      source_capture_origin: 'user_submitted_browser_html',
      source_text_basis: 'submitted_rendered_dom',
      source_text_complete: false,
      capture_complete_claim: o.capture_complete,
      extraction_stage: 'submitted_browser',
      provenance: {
        url: u,
        extractor: 'submitted_rendered_dom',
        origin: 'user_submitted',
        retrieval_verified: false,
      },
    }));
  await saveRecords(job.id, records, ctx);
  const next = [
    ...p.links
      .filter((l) => followOfferLink(l) && (l.same_origin || job.config.follow_external))
      .map((l) => ({
        url: l.url,
        kind: 'page',
        profile: profileFor(l.url),
        depth: 1,
        priority: 45,
      })),
    ...(job.config.read_pdfs
      ? p.documents
          .filter((d) => documentPurpose(d).purpose !== 'general_information')
          .map((d) => ({ url: d.url, kind: 'pdf', profile, priority: 70 }))
      : []),
  ];
  const queued = await enqueueTasks(job.id, next, ctx);
  return {
    job_id: job.id,
    observed_submitted_records: records.length,
    ...queued,
    origin: 'user_submitted_browser_html',
    content_retrieval_verified: false,
    legal_facts_verified: false,
    source_hash: await textHash(o.html),
    notice:
      'Übergebener DOM-Inhalt wurde geparst, nicht unabhängig abgerufen. Er kann vom Nutzer oder Modell stammen und bleibt unverifiziert. Keine Aufwertung zu einem Behördennachweis.',
  };
}
