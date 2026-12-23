// Regression test suite for Phase 2 bugfixes (C1-C16, B1-B6, N1-N11, I2).
// Runs 100% offline using mocked fetch and in-memory SQLite (:memory:).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { localDatabase } from '../scripts/local-db.mjs';
import { publicIP, publicURL, allowedByRobots, fetchPublic } from '../src/network.mjs';
import { portalPage } from '../src/portal-adapters.mjs';
import { canonicalURL, mergeListing, recordKey } from '../src/market-identity.mjs';
import { acquisitionSQL } from '../src/acquisition-sql.mjs';
import {
  STATES,
  acquisitionEstimate,
  germanDate,
  passesLandFilters,
  validateSearch,
} from '../src/core.mjs';
import { scout } from '../src/scout.mjs';
import { inventoryRows, repairInventory } from '../src/market-inventory.mjs';
import { normalizeOffer, offerQuality } from '../src/offer-policy.mjs';
import { requestDocument, repairSearch } from '../src/search-maintenance.mjs';
import {
  createSearchJob,
  enqueueTasks,
  listSearchResults,
  runSearchJob,
  saveRecords,
} from '../src/search-jobs.mjs';
import { listingMarkdown, markdownContext } from '../src/markdown-context.mjs';
import { searchLand } from '../src/sources.mjs';
import { propertyGeography } from '../src/offer-semantics.mjs';
import { marketHistory } from '../src/history.mjs';
import { backgroundSettings } from '../src/background.mjs';
import { areaEvidence, unlabeledPriceHints } from '../src/prices.mjs';
import { postalLocation } from '../src/geography.mjs';
import { mediation } from '../src/intermediation.mjs';
import { importDocument, linkEvidence, resolveEvidence } from '../src/evidence.mjs';
import { calculateAuction, calculateResale } from '../src/finance.mjs';
import { NORMALIZATION_VERSION } from '../src/versions.mjs';

const NOW = '2026-10-10T10:00:00.000Z';
const EMPTY_JOB = {
  include_catalog: false,
  include_auctions: false,
  include_classifieds: false,
  include_discovery: false,
  discover_sitemaps: false,
};

function withDb(fn) {
  const db = localDatabase(':memory:');
  const ctx = { userId: 'test-user', env: { DB: db } };
  return Promise.resolve()
    .then(() => fn({ db, ctx }))
    .finally(() => db.close());
}

// ---------------------------------------------------------------------------
// C1: IPv6 SSRF blocking, dual-stack A+AAAA DNS validation, fail-closed 3xx
// ---------------------------------------------------------------------------
test('C1: publicIP blocks special/private IPv6 ranges and allows valid global unicast', () => {
  const blockedIPv6 = [
    '2002:7f00:0001::',
    '2001:0db8::1',
    '2001::1',
    'fc00::1',
    'fe80::1',
    '::ffff:169.254.169.254',
    '::1',
    '2001:2::1',
    '2001:10::1',
    '2001:20::1',
  ];
  for (const ip of blockedIPv6) {
    assert.equal(publicIP(ip), false, `expected ${ip} to be blocked`);
  }
  assert.equal(publicIP('2001:4860:4860::8888'), true);
  assert.equal(publicIP('2a00:1450:4001:827::200e'), true);
});

test('C1: publicDNS queries both A and AAAA and rejects dual-stack host with private AAAA', async (t) => {
  const dnsTypes = [];
  t.mock.method(globalThis, 'fetch', async (raw) => {
    const u = new URL(raw);
    if (u.hostname === 'cloudflare-dns.com') {
      const type = u.searchParams.get('type');
      dnsTypes.push(type);
      if (type === 'A') return Response.json({ Answer: [{ type: 1, data: '93.184.216.34' }] });
      if (type === 'AAAA') return Response.json({ Answer: [{ type: 28, data: 'fc00::1' }] });
    }
    return new Response('User-agent: *\nAllow: /');
  });

  await assert.rejects(
    fetchPublic('https://dualstack-c1-regression.example/parcel'),
    /keine ausschließlich öffentliche Zieladresse/,
  );
  assert.ok(dnsTypes.includes('A'));
  assert.ok(dnsTypes.includes('AAAA'));
});

test('C1: 3xx redirect without Location header fails closed', async (t) => {
  t.mock.method(globalThis, 'fetch', async (raw) => {
    const u = new URL(raw);
    if (u.hostname === 'cloudflare-dns.com') {
      const type = u.searchParams.get('type');
      return Response.json({
        Answer: type === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [],
      });
    }
    if (u.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /');
    return new Response(null, { status: 302 });
  });

  await assert.rejects(
    fetchPublic('https://redirect-noloc-c1.example/offer'),
    /Weiterleitung ohne Zieladresse/,
  );
});

// ---------------------------------------------------------------------------
// C2: KIP adapter unit-price €/m² & fixed-EUR Käuferprovision
// ---------------------------------------------------------------------------
test('C2: KIP adapter never turns €/m² into total price and keeps fixed EUR commission as fixed EUR', () => {
  const detailHtml = `
    <html><body>
      <h1>Baugrundstück am Wald</h1>
      <div class="exposeInfoBox">
        <h2>80331 München</h2>
        <div class="exposeInfoBoxRow">
          <div class="exposeInfoBoxKey">Fläche (ca.)</div>
          <div class="exposeInfoBoxValue">600 m²</div>
        </div>
        <div class="exposeInfoBoxRow">
          <div class="exposeInfoBoxKey">Kaufpreis</div>
          <div class="exposeInfoBoxValue">150 €/m²</div>
        </div>
        <div class="exposeInfoBoxRow">
          <div class="exposeInfoBoxKey">Käuferprovision</div>
          <div class="exposeInfoBoxValue">2.500 € inkl. MwSt.</div>
        </div>
      </div>
    </body></html>`;

  const detailParsed = portalPage(
    detailHtml,
    'https://www.kip.net/bayern/test_G12345',
    { id: 'kip', name: 'KIP', category: 'marketplace' },
    NOW,
  );
  assert.equal(detailParsed.candidates.length, 1);
  const detail = detailParsed.candidates[0];
  assert.equal(detail.area_m2, 600);
  assert.equal(detail.price_kind, 'asking_price_per_m2');
  assert.equal(detail.price_per_m2, 150);
  assert.equal(detail.price_eur, 90000);
  assert.equal(detail.display_price_eur_claim, 150);
  assert.equal(detail.intermediation.commission_fixed_eur_claim, 2500);
  assert.equal(detail.intermediation.commission_percent_claim, null);

  const indexHtml = `
    <html><body>
      <div class="list-element">
        <h3><a href="/bayern/test_G98765">Baugrundstück Sonnenhang</a></h3>
        <h4>80331 München</h4>
        <dl><dd>Größe</dd><dt>600 m²</dt></dl>
        <dl><dd>Kaufpreis</dd><dt>150 €/m²</dt></dl>
      </div>
      <div class="list-element">
        <h3><a href="/bayern/test_G98766">Baugrundstück ohne Fläche</a></h3>
        <h4>80331 München</h4>
        <dl><dd>Kaufpreis</dd><dt>150 €/m²</dt></dl>
      </div>
    </body></html>`;

  const indexParsed = portalPage(
    indexHtml,
    'https://www.kip.net/bayern/bauen/grundstuecke',
    { id: 'kip', name: 'KIP', category: 'marketplace' },
    NOW,
  );
  assert.equal(indexParsed.candidates.length, 2);
  assert.equal(indexParsed.candidates[0].price_kind, 'asking_price_per_m2');
  assert.equal(indexParsed.candidates[0].price_eur, 90000);
  assert.equal(indexParsed.candidates[1].price_kind, 'asking_price_per_m2');
  assert.equal(indexParsed.candidates[1].price_eur, null);
});

// ---------------------------------------------------------------------------
// C3: mergeListing preserving non-asking detail listings on re-observation
// ---------------------------------------------------------------------------
test('C3: mergeListing preserves court_valuation, minimum_offer, and guide_value on re-observation', () => {
  const cases = [
    {
      price_kind: 'court_valuation',
      valuation_eur: 45000,
      source: 'auction',
      source_url: 'https://www.zvg-portal.de/index.php?button=showZvg&zvg_id=11&land_abk=be',
    },
    {
      price_kind: 'minimum_offer',
      minimum_offer_eur: 12000,
      source: 'sale',
      source_url: 'https://www.diia.de/index.php?page=auctionObjectDetail&loadObjectId=22',
    },
    {
      price_kind: 'guide_value',
      reference_value_eur: 19000,
      source: 'sale',
      source_url: 'https://apis.bundesimmobilien.de/immo/real_estate_offers/33',
    },
  ];

  for (const c of cases) {
    const oldDetail = {
      id: 'obj:' + c.price_kind,
      title: 'Grundstück',
      source: c.source,
      source_url: c.source_url,
      price_eur: null,
      price_kind: c.price_kind,
      valuation_eur: c.valuation_eur ?? null,
      minimum_offer_eur: c.minimum_offer_eur ?? null,
      reference_value_eur: c.reference_value_eur ?? null,
      extraction_stage: 'detail',
      fetched_at: '2026-10-01T10:00:00.000Z',
    };
    const newerIndex = {
      ...oldDetail,
      extraction_stage: 'index',
      fetched_at: '2026-10-10T10:00:00.000Z',
    };
    const merged = mergeListing(oldDetail, newerIndex);
    assert.equal(merged.price_kind, c.price_kind);
    assert.equal(merged.price_eur, null);
    assert.ok(!merged.price_refresh_required, `${c.price_kind} must not require refresh`);
  }
});

// ---------------------------------------------------------------------------
// C4 / I4: selection='budget' and acquisitionSQL exclusions + ceil() parity
// ---------------------------------------------------------------------------
test('C4/I4: selection=budget and acquisitionSQL exclude flagged listings and match acquisitionEstimate ceil() parity', () =>
  withDb(async ({ db, ctx }) => {
    const filters = validateSearch({
      budget_eur: 12252,
      reserve_eur: 1000,
      purchase_fee_min_eur: 750,
      purchase_broker_percent: 0,
    });
    // In bw (5% transfer tax), p = 10001 => 10001 + 500.05 + 750 + 1000 = 12251.05 => ceil = 12252.
    const makeRecord = (suffix, overrides = {}) => ({
      id: 'c4:' + suffix,
      title: 'Baugrundstück ' + suffix,
      location: '70173 Stuttgart',
      state: 'bw',
      source: 'sale',
      provider: 'Test',
      source_url: 'https://example-c4.de/lot/' + suffix,
      listing_identity: 'object_url',
      extraction_stage: 'detail',
      price_eur: 10001,
      price_kind: 'asking_price',
      area_m2: 500,
      fetched_at: NOW,
      source_text: 'Baugrundstück 500 m² in 70173 Stuttgart, Kaufpreis 10.001 EUR.',
      issues: [],
      ...overrides,
    });

    const fitExact = makeRecord('fit');
    assert.equal(acquisitionEstimate(fitExact, filters).screening_total_eur, 12252);

    // Budget 12251 must reject 12252 (testing ceil(12251.05) = 12252 > 12251).
    const tightJob = await createSearchJob(
      { ...EMPTY_JOB, filters: { ...filters, budget_eur: 12251 } },
      ctx,
    );
    await saveRecords(tightJob.job_id, [fitExact], ctx, false);
    const tightRes = await listSearchResults({ job_id: tightJob.job_id, selection: 'budget' }, ctx);
    assert.equal(tightRes.total, 0);

    // Budget 12252 includes fitExact and excludes all 5 blocked states.
    const job = await createSearchJob({ ...EMPTY_JOB, filters }, ctx);
    const excludedCases = [
      makeRecord('reserved', { reserved: true }),
      makeRecord('unit-ambig', { price_unit_ambiguous: true }),
      makeRecord('price-review', { price_review_required: true }),
      makeRecord('price-refresh', { price_refresh_required: true }),
      makeRecord('obj-select', {
        object_selection_required: true,
        source_text:
          '2 Flurstücke in 70173 Stuttgart, Teilkauf möglich, 10.001 EUR oder 12.000 EUR.',
      }),
    ];
    await saveRecords(job.job_id, [fitExact, ...excludedCases], ctx, false);
    // Ensure legacy/un-cleared asking_price in DB columns doesn't leak through selection='budget'.
    await db
      .prepare('UPDATE search_listings SET asking_price=10001 WHERE job_id=? AND owner_id=?')
      .bind(job.job_id, ctx.userId)
      .run();

    const budgetRes = await listSearchResults({ job_id: job.job_id, selection: 'budget' }, ctx);
    assert.equal(budgetRes.total, 1);
    assert.equal(budgetRes.items[0].title, 'Baugrundstück fit');

    const sqlModel = acquisitionSQL(filters);
    const sqlRows = (
      await db
        .prepare(
          'SELECT title, (' +
            sqlModel.sql +
            ') AS est FROM search_listings WHERE job_id=? ORDER BY title',
        )
        .bind(...sqlModel.args, job.job_id)
        .all()
    ).results;
    const byTitle = Object.fromEntries(sqlRows.map((r) => [r.title, r.est]));
    assert.equal(byTitle['Baugrundstück fit'], 12252);
    assert.equal(byTitle['Baugrundstück reserved'], null);
    assert.equal(byTitle['Baugrundstück unit-ambig'], null);
    assert.equal(byTitle['Baugrundstück price-review'], null);
    assert.equal(byTitle['Baugrundstück price-refresh'], null);
    assert.equal(byTitle['Baugrundstück obj-select'], null);
  }));

// ---------------------------------------------------------------------------
// C5: groundscout facade preserving index sort='price', export detail='dossier', format='json'
// ---------------------------------------------------------------------------
test('C5: groundscout facade preserves index sort=price, export detail=dossier, and explicit format=json overrides', () =>
  withDb(async ({ ctx }) => {
    const j = await createSearchJob(EMPTY_JOB, ctx);
    await saveRecords(
      j.job_id,
      [
        {
          id: 'c5:high',
          title: 'Grundstück Teuer',
          location: '80331 München',
          state: 'by',
          source: 'sale',
          provider: 'Test',
          source_url: 'https://example-c5.de/high',
          listing_identity: 'object_url',
          extraction_stage: 'detail',
          price_eur: 15000,
          price_kind: 'asking_price',
          area_m2: 500,
          fetched_at: NOW,
          source_text: 'Grundstück Teuer 500 m² in 80331 München Kaufpreis 15.000 EUR.',
          issues: [],
        },
        {
          id: 'c5:low',
          title: 'Grundstück Günstig',
          location: '80331 München',
          state: 'by',
          source: 'sale',
          provider: 'Test',
          source_url: 'https://example-c5.de/low',
          listing_identity: 'object_url',
          extraction_stage: 'detail',
          price_eur: 5000,
          price_kind: 'asking_price',
          area_m2: 400,
          fetched_at: NOW,
          source_text: 'Grundstück Günstig 400 m² in 80331 München Kaufpreis 5.000 EUR.',
          issues: [],
        },
      ],
      ctx,
      false,
    );

    const idxJson = await scout(
      { action: 'index', parameters: { job_id: j.job_id, format: 'json' } },
      ctx,
    );
    assert.equal(idxJson.format, 'json');
    const idxPayload = JSON.parse(idxJson.text);
    assert.equal(idxPayload.listings.length, 2);
    assert.equal(idxPayload.listings[0].summary.title, 'Grundstück Günstig');
    assert.equal(idxPayload.listings[1].summary.title, 'Grundstück Teuer');
    assert.equal(idxPayload.listings[0].facts, undefined);

    const expJson = await scout(
      { action: 'export', parameters: { job_id: j.job_id, format: 'json', max_chars: 100000 } },
      ctx,
    );
    assert.equal(expJson.format, 'json');
    const expPayload = JSON.parse(expJson.text);
    assert.equal(expPayload.listings.length, 2);
    assert.ok(
      expPayload.listings[0].facts,
      'export default detail=dossier must include full facts',
    );
    assert.equal(expPayload.listings[0].facts.title.value, 'Grundstück Günstig');
  }));

// ---------------------------------------------------------------------------
// C6: repairInventory re-keying legacy rows whose canonical listing_key changed
// ---------------------------------------------------------------------------
test('C6: repairInventory re-keys legacy rows whose canonical listing_key changed and clears needs_repair', () =>
  withDb(async ({ db, ctx }) => {
    const legacyUrl = 'https://www.example-c6.de/lot/42?utm_source=old&b=2&a=1';
    const legacyPayload = {
      id: 'c6:legacy',
      title: 'Baugrundstück Alt',
      location: '80331 München',
      source: 'sale',
      provider: 'Test',
      source_url: legacyUrl,
      listing_identity: 'object_url',
      price_eur: 10000,
      price_kind: 'asking_price',
      area_m2: 400,
      fetched_at: NOW,
      source_text: 'Baugrundstück 400 m² Kaufpreis 10.000 EUR',
      normalization_version: 1,
    };
    const oldWrongKey = '0'.repeat(64);
    await db
      .prepare(
        'INSERT INTO market_inventory (owner_id,listing_key,payload,origin,fingerprint,first_seen,last_seen,last_source_at,last_job_id,sightings,change_count) VALUES (?,?,?,?,?,?,?,?,?,1,0)',
      )
      .bind(
        ctx.userId,
        oldWrongKey,
        JSON.stringify(legacyPayload),
        'retrieved',
        '1'.repeat(64),
        NOW,
        NOW,
        NOW,
        'legacy-job',
      )
      .run();
    await db
      .prepare(
        'INSERT INTO market_events (id,owner_id,listing_key,job_id,event_type,origin,source_at,received_at,fingerprint,payload) VALUES (?,?,?,?,?,?,?,?,?,?)',
      )
      .bind(
        'ev-c6-1',
        ctx.userId,
        oldWrongKey,
        'legacy-job',
        'first_seen',
        'retrieved',
        NOW,
        NOW,
        '1'.repeat(64),
        '{}',
      )
      .run();

    const before = await inventoryRows({ format: 'json' }, ctx);
    assert.equal(before.status, 'needs_repair');

    const rep = await repairInventory({ limit: 40 }, ctx);
    assert.equal(rep.processed, 1);
    assert.equal(rep.projections_updated, 1);

    const after = await inventoryRows({ format: 'json' }, ctx);
    assert.notEqual(after.status, 'needs_repair');
    assert.equal(after.items.length, 1);
    const expectedKey = await recordKey(normalizeOffer(legacyPayload));
    assert.equal(after.items[0].listing_key, expectedKey);
    assert.equal(after.items[0].record.normalization_version, NORMALIZATION_VERSION);

    const ev = await db
      .prepare('SELECT listing_key FROM market_events WHERE owner_id=? AND id=?')
      .bind(ctx.userId, 'ev-c6-1')
      .first();
    assert.equal(ev.listing_key, expectedKey);
  }));

// ---------------------------------------------------------------------------
// C7: normalizeOffer preserving newly classified issues, per_ar guard, display_price_eur_claim
// ---------------------------------------------------------------------------
test('C7: normalizeOffer preserves reclassified issues on area_conflict/symbolic price, guards per_ar, preserves display_price_eur_claim', () => {
  // 1) area_conflict keeps newly classified risk issues (e.g. Hang / Gefälle, Erschließung fehlt)
  const conflictRecord = normalizeOffer({
    id: 'c7:conflict',
    title: 'Baugrundstück Hanglage',
    source: 'sale',
    source_url: 'https://example-c7.de/1',
    area_m2: 300,
    price_eur: 15000,
    price_kind: 'asking_price',
    source_text: 'Baugrundstück ab 600 m², unerschlossen, starke Hanglage, Kaufpreis 15.000 EUR.',
    issues: [],
  });
  assert.equal(conflictRecord.area_conflict, true);
  assert.equal(conflictRecord.price_eur, null);
  assert.ok(conflictRecord.issues.some((i) => /Hang \/ Gefälle/.test(i)));
  assert.ok(conflictRecord.issues.some((i) => /Erschließung fehlt/.test(i)));
  assert.ok(conflictRecord.issues.some((i) => /Flächenwiderspruch/.test(i)));

  // 2) symbolic price keeps newly classified issues and preserves display_price_eur_claim
  const symbolicRecord = normalizeOffer({
    id: 'c7:symbolic',
    title: 'Grundstück Symbolpreis',
    source: 'sale',
    source_url: 'https://example-c7.de/2',
    price_eur: 1,
    price_kind: 'asking_price',
    source_text: 'Grundstück Außenbereich § 35, unerschlossen, Kaufpreis 1 EUR.',
    issues: [],
  });
  assert.equal(symbolicRecord.price_eur, null);
  assert.equal(symbolicRecord.price_kind, 'unknown');
  assert.equal(symbolicRecord.display_price_eur_claim, 1);
  assert.ok(symbolicRecord.issues.some((i) => /Außenbereich/.test(i)));
  assert.ok(symbolicRecord.issues.some((i) => /Erschließung fehlt/.test(i)));
  assert.ok(symbolicRecord.issues.some((i) => /Symbolischer Preis/.test(i)));

  // Re-normalizing preserves display_price_eur_claim
  const reNormalized = normalizeOffer(symbolicRecord);
  assert.equal(reNormalized.display_price_eur_claim, 1);

  // 3) per_ar guard: asking_price_per_ar < 100 is not misclassified as symbolic price
  const perAr = normalizeOffer({
    id: 'c7:ar',
    title: 'Wiese 50 €/Ar',
    source: 'sale',
    source_url: 'https://example-c7.de/3',
    area_m2: 100,
    price_per_ar_eur: 50,
    price_kind: 'asking_price_per_ar',
    source_text: 'Wiese 100 m², Kaufpreis 50 EUR/Ar.',
    issues: [],
  });
  assert.equal(perAr.price_kind, 'asking_price_per_ar');
  assert.equal(perAr.price_eur, 50);
  assert.equal(perAr.display_price_eur_claim, 50);
  assert.equal(offerQuality(perAr).symbolic_price, false);
  assert.ok(!perAr.issues.some((i) => /Symbolischer Preis/.test(i)));
});

// ---------------------------------------------------------------------------
// C8: requestDocument updates deferred PDF payload and rejects private URLs
// ---------------------------------------------------------------------------
test('C8: requestDocument activates deferred PDF with explicit_document_request=true and rejects private URLs', () =>
  withDb(async ({ db, ctx }) => {
    const j = await createSearchJob({ ...EMPTY_JOB, read_pdfs: false }, ctx);
    const pdfUrl = 'https://www.example-c8.de/docs/expose.pdf?utm_source=x';
    await enqueueTasks(j.job_id, [{ kind: 'pdf', url: pdfUrl, page_start: 1 }], ctx);
    await db
      .prepare("UPDATE search_tasks SET status='deferred' WHERE job_id=? AND owner_id=?")
      .bind(j.job_id, ctx.userId)
      .run();

    await assert.rejects(
      requestDocument({ job_id: j.job_id, url: 'https://127.0.0.1/secret.pdf' }, ctx),
      /nicht abrufbar/,
    );
    await assert.rejects(
      requestDocument({ job_id: j.job_id, url: 'https://localhost/secret.pdf' }, ctx),
      /nicht abrufbar/,
    );
    await assert.rejects(
      requestDocument({ job_id: j.job_id, url: 'http://example-c8.de/plain.pdf' }, ctx),
      /HTTPS-Adresse/,
    );

    await requestDocument({ job_id: j.job_id, url: pdfUrl }, ctx);
    const task = await db
      .prepare("SELECT status,payload FROM search_tasks WHERE job_id=? AND kind='pdf'")
      .bind(j.job_id)
      .first();
    assert.equal(task.status, 'queued');
    assert.equal(JSON.parse(task.payload).explicit_document_request, true);

    // repairSearch must not re-defer explicitly requested PDF tasks
    await repairSearch({ job_id: j.job_id, upgrade_document_policy: true }, ctx);
    const afterRepair = await db
      .prepare("SELECT status FROM search_tasks WHERE job_id=? AND kind='pdf'")
      .bind(j.job_id)
      .first();
    assert.equal(afterRepair.status, 'queued');
  }));

// ---------------------------------------------------------------------------
// C9: robots.txt disallow errors classified as 'blocked' rather than 'error'
// ---------------------------------------------------------------------------
test('C9: robots.txt disallow classifies search task as blocked instead of error', (t) =>
  withDb(async ({ db, ctx }) => {
    t.mock.method(globalThis, 'fetch', async (raw) => {
      const u = new URL(raw);
      if (u.hostname === 'cloudflare-dns.com') {
        const type = u.searchParams.get('type');
        return Response.json({
          Answer: type === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [],
        });
      }
      if (u.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /private/');
      return new Response('should not fetch disallowed page');
    });

    const j = await createSearchJob(
      {
        ...EMPTY_JOB,
        filters: { robots_policy: 'respect' },
        seed_urls: ['https://robots-c9-blocked.example/private/lot-1'],
      },
      ctx,
    );
    const run = await runSearchJob({ job_id: j.job_id, request_budget: 2 }, ctx);
    assert.equal(run.frontier.blocked, 1);
    assert.equal(run.frontier.error, 0);
    const task = await db
      .prepare('SELECT status,report FROM search_tasks WHERE job_id=?')
      .bind(j.job_id)
      .first();
    assert.equal(task.status, 'blocked');
    assert.match(JSON.parse(task.report).error, /robots\.txt/);
  }));

// ---------------------------------------------------------------------------
// C10: markdown-context keeps underscores in URLs unescaped
// ---------------------------------------------------------------------------
test('C10: markdown-context preserves underscores in URLs without backslash escaping', () => {
  const zvgUrl = 'https://www.zvg-portal.de/index.php?button=showZvg&zvg_id=12345&land_abk=be';
  const docUrl =
    'https://www.zvg-portal.de/index.php?button=showAnhang&zvg_id=12345&land_abk=be&file_id=9';
  const packet = {
    market_listing_key: 'a'.repeat(64),
    summary: {
      title: 'Grundstück_Test *Titel*',
      location: '10115 Berlin',
      area_m2: 500,
      asking_price_eur: null,
      court_valuation_eur: 18000,
      minimum_offer_eur: null,
      guide_value_eur: null,
      price_kind: 'court_valuation',
      building: 'unknown',
      solar: 'needs_review',
      budget_model: 'unknown',
      intermediation: { broker_indicated: false },
      source_url: zvgUrl,
      acquisition_subject: 'unverified_land_purchase',
      issues: [],
    },
    sources: [{ listing_url: zvgUrl, fetched_at: NOW }],
    linked_documents: [{ title: 'Gutachten_1', url: docUrl, purpose: 'appraisal' }],
  };
  const briefMd = listingMarkdown(packet);
  assert.ok(briefMd.includes('Quelle: ' + zvgUrl), 'brief Quelle URL must keep underscores');
  assert.ok(!briefMd.includes('zvg\\_id'));
  assert.ok(!briefMd.includes('land\\_abk'));
  assert.ok(briefMd.includes('Grundstück\\_Test \\*Titel\\*'), 'prose must still escape markdown');

  const fullMd = markdownContext([
    {
      identity: { listing_key: 'a'.repeat(64) },
      facts: {
        title: { value: 'Grundstück_Full' },
        location: { value: '10115 Berlin' },
        area: { value: 500 },
        asking_price: { value: null },
        court_valuation: { value: 18000 },
        minimum_offer: { value: null },
        guide_value: { value: null },
      },
      price: { kind: 'court_valuation', acquisition_subject: 'unverified_land_purchase' },
      use: {
        building: { advertised_status: 'unknown' },
        solar: { advertised_status: 'needs_review' },
      },
      budget: { screening_status: 'unknown', screening_total_eur: null },
      risk_signals: { intermediation: { broker_indicated: false }, items: [] },
      sources: [{ listing_url: zvgUrl, fetched_at: NOW }],
      attention: [],
      critical_unknowns: [{ id: 'ownership' }],
      timing: { date: null },
      parcel_references: {
        geoportal_links: [
          { label: 'Geoportal_BE', url: 'https://gdi.berlin.de/map_view?layer_id=1' },
        ],
      },
      linked_documents: [{ title: 'Gutachten_PDF', url: docUrl, purpose: 'appraisal' }],
    },
  ]);
  assert.ok(fullMd.includes('Quelle: ' + zvgUrl));
  assert.ok(fullMd.includes(docUrl));
  assert.ok(fullMd.includes('https://gdi.berlin.de/map_view?layer_id=1'));
  assert.ok(!fullMd.includes('zvg\\_id'));
  assert.ok(!fullMd.includes('layer\\_id'));
});

// ---------------------------------------------------------------------------
// C11: searchLand({ source: 'sale' }) & passesLandFilters exclude auctions
// ---------------------------------------------------------------------------
test('C11: passesLandFilters and searchLand({ source: "sale" }) exclude auction records', async (t) => {
  const auctionRecord = {
    id: 'ka:999',
    title: 'Zwangsversteigerung Grundstück',
    source: 'auction',
    location: '80331 München',
    state: 'by',
    valuation_eur: 12000,
    price_eur: null,
    area_m2: 400,
    building_status: 'indicated',
    solar_status: 'needs_review',
    issues: [],
  };
  const saleOpts = validateSearch({ source: 'sale', budget_eur: 50000 });
  assert.equal(passesLandFilters(auctionRecord, saleOpts), false);

  const kaAuctionHtml = `
    <html><body>
      <article data-adid="999" data-href="/s-anzeige/zwangsversteigerung-grundstueck/999-207-1">
        <h2>Zwangsversteigerung Baugrundstück</h2>
        <p>12.000 €</p>
        <span>80331 München</span>
        <span>400 m²</span>
        <script type="application/ld+json">{"title":"Zwangsversteigerung Baugrundstück","description":"Verkehrswert 12.000 EUR Termin 14.10.2026"}</script>
      </article>
      <article data-adid="1000" data-href="/s-anzeige/baugrundstueck-kauf/1000-207-1">
        <h2>Baugrundstück Privatverkauf</h2>
        <p>12.000 €</p>
        <span>80331 München</span>
        <span>400 m²</span>
        <script type="application/ld+json">{"title":"Baugrundstück Privatverkauf","description":"Schönes Baugrundstück 400 m² Kaufpreis 12.000 EUR"}</script>
      </article>
    </body></html>`;

  t.mock.method(globalThis, 'fetch', async (raw) => {
    const u = new URL(raw);
    if (u.hostname === 'cloudflare-dns.com')
      return Response.json({ Answer: [{ type: 1, data: '93.184.216.34' }] });
    if (u.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /');
    return new Response(kaAuctionHtml);
  });

  const res = await searchLand({
    source: 'sale',
    budget_eur: 50000,
    include_public_sources: false,
    include_registered_sources: false,
    include_classifieds: true,
    sale_pages: 1,
    sale_terms: ['baugrundstueck'],
    record_history: false,
  });
  assert.ok(res.results.every((r) => r.source === 'sale'));
  assert.ok(!res.results.some((r) => r.id === 'ka:999'));
  assert.ok(!res.unpriced_candidates.some((r) => r.source === 'auction'));
});

// ---------------------------------------------------------------------------
// C12: offer-semantics allows German border plots, quarantines foreign plots
// ---------------------------------------------------------------------------
test('C12: propertyGeography allows German border plots and quarantines foreign plots', () => {
  const base = {
    source_url: 'https://example-c12.de/1',
    location: '79761 Waldshut-Tiengen',
    publisher_location_claim: '79761 Waldshut-Tiengen',
  };

  for (const borderText of [
    'Baugrundstück nahe Schweiz in 79761 Waldshut-Tiengen, 500 m², Kaufpreis 15.000 €.',
    'Grundstück Nähe Österreich im Allgäu, 600 m², Kaufpreis 12.000 €.',
    'Baugrundstück bei Frankreich im Saarland, 700 m², Kaufpreis 18.000 €.',
  ]) {
    const geo = propertyGeography(base, borderText);
    assert.notEqual(geo.germany_scope_status, 'outside_germany_claim', borderText);
    const q = offerQuality({ ...base, title: 'Baugrundstück', source_text: borderText });
    assert.equal(q.excluded_from_sale_views, false, borderText);
  }

  for (const [text, expectedCountry] of [
    ['Verkäufer aus Italien verkauft schönes Grundstück in Italien, 800 m², 10.000 €.', 'IT'],
    ['Sonniges Baugrundstück in der Schweiz zu verkaufen, 500 m², 15.000 €.', 'CH'],
    ['Grundstück liegt in Frankreich, 600 m², Kaufpreis 14.000 €.', 'FR'],
  ]) {
    const geo = propertyGeography(base, text);
    assert.equal(geo.germany_scope_status, 'outside_germany_claim', text);
    assert.equal(geo.property_country_claim, expectedCountry, text);
    const q = offerQuality({ ...base, title: 'Grundstück', source_text: text });
    assert.equal(q.excluded_from_sale_views, true, text);
    assert.equal(q.kind, 'foreign_object', text);
  }
});

// ---------------------------------------------------------------------------
// C13: saveRecords writes normalized records to market_observations
// ---------------------------------------------------------------------------
test('C13: saveRecords persists normalized records to market_observations so 1 EUR placeholders and rentals do not pollute asking_price history', () =>
  withDb(async ({ ctx }) => {
    const j = await createSearchJob(EMPTY_JOB, ctx);
    const placeholder = {
      id: 'c13:placeholder',
      title: 'Grundstück 1 € VB',
      location: '80331 München',
      source: 'sale',
      provider: 'Kleinanzeigen',
      source_url: 'https://www.kleinanzeigen.de/s-anzeige/test-lot/111111-207-1',
      price_eur: 1,
      price_kind: 'asking_price',
      area_m2: 500,
      fetched_at: NOW,
      source_text: 'Grundstück 500 m², Kaufpreis 1 € VB.',
    };
    const rental = {
      id: 'c13:rental',
      title: 'Gartengrundstück zu vermieten',
      location: '80331 München',
      source: 'sale',
      provider: 'Kleinanzeigen',
      source_url: 'https://www.kleinanzeigen.de/s-anzeige/mietgarten/222222-207-1',
      price_eur: 150,
      price_kind: 'asking_price',
      area_m2: 300,
      fetched_at: NOW,
      source_text: 'Gartengrundstück 300 m² zu vermieten, 150 € pro Monat.',
    };

    await saveRecords(j.job_id, [placeholder, rental], ctx, true);

    const keyP = await recordKey(normalizeOffer(placeholder));
    const histP = await marketHistory({ listing_id: keyP }, ctx);
    assert.equal(histP.observations.length, 1);
    assert.equal(histP.observations[0].price_eur, null);
    assert.equal(histP.observations[0].price_kind, 'unknown');

    const keyR = await recordKey(normalizeOffer(rental));
    const histR = await marketHistory({ listing_id: keyR }, ctx);
    assert.equal(histR.observations.length, 1);
    assert.equal(histR.observations[0].price_eur, null);
    assert.notEqual(histR.observations[0].price_kind, 'asking_price');
  }));

// ---------------------------------------------------------------------------
// C14: job status not becoming 'exhausted' while waiting_agent tasks remain open
// ---------------------------------------------------------------------------
test('C14: runSearchJob sets status=needs_attention rather than exhausted when waiting_agent tasks remain open', () =>
  withDb(async ({ ctx }) => {
    const j = await createSearchJob(EMPTY_JOB, ctx);
    await enqueueTasks(
      j.job_id,
      [
        {
          kind: 'agent_discovery',
          url: 'https://duckduckgo.com/?q=baugrundstueck+bayern',
          query: 'baugrundstueck bayern',
        },
      ],
      ctx,
    );
    const afterRun = await runSearchJob({ job_id: j.job_id, request_budget: 2 }, ctx);
    assert.equal(afterRun.frontier.waiting_agent, 1);
    assert.equal(afterRun.status, 'needs_attention');
    assert.notEqual(afterRun.status, 'exhausted');
    assert.equal(afterRun.execution_summary.state, 'agent_research_pending');
    assert.equal(afterRun.search_work_complete, false);
  }));

// ---------------------------------------------------------------------------
// C15 / I3: cross-job detail hydration from fresh market_inventory
// ---------------------------------------------------------------------------
test('C15/I3: cross-job detail hydration reuses fresh retrieved detail from market_inventory and preserves fetched_at', (t) =>
  withDb(async ({ ctx }) => {
    const indexUrl = 'https://www.kip.net/bayern/bauen/grundstuecke';
    const detailUrl = 'https://www.kip.net/bayern/hydriertes-grundstueck_G555111';
    const indexHtml = `
      <html><body>
        <div class="list-element">
          <h3><a href="/bayern/hydriertes-grundstueck_G555111">Baugrundstück Hydrierung</a></h3>
          <h4>80331 München</h4>
          <dl><dd>Größe</dd><dt>600 m²</dt></dl>
          <dl><dd>Kaufpreis</dd><dt>15.000 €</dt></dl>
        </div>
      </body></html>`;
    const detailHtml = `
      <html><body>
        <h1>Baugrundstück Hydrierung</h1>
        <div class="exposeInfoBox">
          <h2>80331 München</h2>
          <div class="exposeInfoBoxRow"><div class="exposeInfoBoxKey">Fläche (ca.)</div><div class="exposeInfoBoxValue">600 m²</div></div>
          <div class="exposeInfoBoxRow"><div class="exposeInfoBoxKey">Kaufpreis</div><div class="exposeInfoBoxValue">15.000 €</div></div>
        </div>
      </body></html>`;

    const fetchedUrls = [];
    t.mock.method(globalThis, 'fetch', async (raw) => {
      const u = new URL(raw);
      if (u.hostname === 'cloudflare-dns.com')
        return Response.json({ Answer: [{ type: 1, data: '93.184.216.34' }] });
      if (u.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /');
      fetchedUrls.push(u.href);
      if (u.href === indexUrl) return new Response(indexHtml);
      if (u.href === detailUrl) return new Response(detailHtml);
      return new Response('', { status: 404 });
    });

    // Job A fetches index + detail and populates market_inventory
    const jobA = await createSearchJob(
      { ...EMPTY_JOB, read_details: true, seed_urls: [indexUrl] },
      ctx,
    );
    await runSearchJob({ job_id: jobA.job_id, request_budget: 5 }, ctx);
    assert.ok(fetchedUrls.includes(detailUrl), 'Job A should fetch detail page');
    const key = await recordKey({ source_url: detailUrl, listing_identity: 'object_url' });
    const jobAListing = (
      await listSearchResults({ job_id: jobA.job_id, format: 'raw' }, ctx)
    ).items.find((x) => x.market_listing_key === key);
    const originalFetchedAt = jobAListing.fetched_at;
    assert.equal(jobAListing.extraction_stage, 'detail');

    // Job B runs later on the same index URL (reset fetchedUrls to track Job B network fetches)
    fetchedUrls.length = 0;
    const jobB = await createSearchJob(
      { ...EMPTY_JOB, read_details: true, seed_urls: [indexUrl] },
      ctx,
    );
    await runSearchJob({ job_id: jobB.job_id, request_budget: 5 }, ctx);
    assert.ok(
      !fetchedUrls.includes(detailUrl),
      'Job B should hydrate detail from market_inventory',
    );
    const dbTask = await ctx.env.DB.prepare('SELECT report FROM search_tasks WHERE job_id=?')
      .bind(jobB.job_id)
      .first();
    const taskReport = JSON.parse(dbTask.report);
    assert.equal(taskReport.detail_hydrated_from_inventory, 1);
    assert.equal(taskReport.detail_refresh_skipped_fresh, 1);

    const jobBListing = (
      await listSearchResults({ job_id: jobB.job_id, format: 'raw' }, ctx)
    ).items.find((x) => x.market_listing_key === key);
    assert.equal(jobBListing.hydrated_from_inventory, true);
    assert.equal(jobBListing.fetched_at, originalFetchedAt);
    assert.equal(jobBListing.extraction_stage, 'detail');
  }));

// ---------------------------------------------------------------------------
// B1 / B3 / B4: compactStatus background, backgroundSettings total_time_budget_ms, unlabeledPriceHints
// ---------------------------------------------------------------------------
test('B1/B3/B4: compactStatus includes background; backgroundSettings bounds total_time_budget_ms; unlabeledPriceHints rules', () =>
  withDb(async ({ ctx }) => {
    // B1: compactStatus via scout start/status includes background
    const started = await scout(
      { action: 'start', parameters: { ...EMPTY_JOB, background: true } },
      ctx,
    );
    assert.deepEqual(started.background.enabled, true);
    const status = await scout({ action: 'status', parameters: { job_id: started.job_id } }, ctx);
    assert.equal(status.background.enabled, true);
    assert.ok('notice' in status.background);

    // B3: backgroundSettings total_time_budget_ms default & clamping
    assert.equal(backgroundSettings({}).total_time_budget_ms, 28000);
    assert.equal(
      backgroundSettings({ BACKGROUND_TOTAL_TIME_BUDGET_MS: '500' }).total_time_budget_ms,
      2000,
    );
    assert.equal(
      backgroundSettings({ BACKGROUND_TOTAL_TIME_BUDGET_MS: '999999' }).total_time_budget_ms,
      120000,
    );

    // B4: unlabeledPriceHints allows Maklerfrei and zzgl. MwSt, checks title, suppresses with valuation_eur
    assert.equal(
      unlabeledPriceHints('Maklerfrei, Grundstück 600 m², 18.500 € zzgl. MwSt.').price_hint_eur,
      18500,
    );
    assert.equal(
      unlabeledPriceHints('Provisionsfrei: Baugrundstück 14.000 € zzgl. MwSt').price_hint_eur,
      14000,
    );

    const fromTitle = normalizeOffer({
      id: 'b4:title',
      title: 'Baugrundstück 16.500 €',
      source: 'sale',
      source_url: 'https://example-b4.de/1',
      source_text: 'Schönes Grundstück 500 m² in 80331 München.',
      issues: [],
    });
    assert.equal(fromTitle.price_hint_eur, 16500);

    const withValuation = normalizeOffer({
      id: 'b4:val',
      title: 'Grundstück Versteigerung 16.500 €',
      source: 'auction',
      source_url: 'https://example-b4.de/2',
      valuation_eur: 25000,
      price_kind: 'court_valuation',
      source_text: 'Verkehrswert 25.000 €, Betrag 16.500 €.',
      issues: [],
    });
    assert.deepEqual(withValuation.price_hints, []);
    assert.equal(withValuation.price_hint_eur, null);
  }));

// ---------------------------------------------------------------------------
// N3 / N6 / N8 / N10 / I2: Robots, dates, PLZ, areaEvidence, intermediation, evidence, finance, seeds
// ---------------------------------------------------------------------------
test('N3: allowedByRobots collapses multiple stars and honors end-only $ anchor', () => {
  const robots = 'User-agent: *\nDisallow: /***/secret/*.pdf$\nAllow: /public/*.html$';
  assert.equal(allowedByRobots(robots, '/a/b/secret/doc.pdf'), false);
  assert.equal(allowedByRobots(robots, '/a/b/secret/doc.pdf?download=1'), true);
  assert.equal(allowedByRobots('User-agent: *\nDisallow: /a**b', '/a/foo/b/c'), false);
  assert.equal(allowedByRobots('User-agent: *\nDisallow: /a$b', '/a$b/c'), false);
  assert.equal(allowedByRobots('User-agent: *\nDisallow: /a$b', '/a'), true);
});

test('N6: germanDate rejects invalid calendar dates like 99.99.2026 and accepts valid dates', () => {
  assert.equal(germanDate('99.99.2026'), null);
  assert.equal(germanDate('31.02.2026'), null);
  assert.equal(germanDate('00.05.2026'), null);
  assert.equal(germanDate('29.02.2025'), null);
  assert.equal(germanDate('29.02.2024'), '2024-02-29');
  assert.equal(germanDate('14. Oktober 2026'), '2026-10-14');
});

test('N8: postalLocation skips non-PLZ 5-digit numbers before finding valid postal code', () => {
  const loc = postalLocation('15000 EUR, 80331 München');
  assert.ok(loc);
  assert.equal(loc.postal_code, '80331');
  assert.equal(loc.state, 'by');
  assert.equal(postalLocation('00000 Nirgendwo'), null);
});

test('areaEvidence converts ha and Ar in minimum and range descriptions', () => {
  const minHa = areaEvidence('Grundstück ab 1,5 ha zu verkaufen', 12000);
  assert.equal(minHa.area_min_m2, 15000);
  assert.equal(minHa.area_kind, 'conflicting');
  assert.equal(minHa.area_conflict, true);

  const rangeAr = areaEvidence('Parzellen 20 Ar bis 35 Ar verfügbar');
  assert.equal(rangeAr.area_kind, 'range');
  assert.equal(rangeAr.area_min_m2, 2000);
  assert.equal(rangeAr.area_max_m2, 3500);
});

test('intermediation parses "beträgt 3,57 %" and "3,57 %, min. 2.500 €" without false combination conflict', () => {
  const m1 = mediation('Die Käuferprovision beträgt 3,57 % inkl. MwSt.', 'https://example.de/1');
  assert.equal(m1.broker_indicated, true);
  assert.equal(m1.commission_percent_claim, 3.57);
  assert.equal(m1.commission_fixed_eur_claim, null);

  const m2 = mediation(
    '3,57 % Käuferprovision, Provision min. 2.500 € inkl. MwSt.',
    'https://example.de/2',
  );
  assert.equal(m2.commission_percent_claim, 3.57);
  assert.equal(m2.commission_fixed_eur_claim, 2500);
  assert.equal(m2.commission_combination_unknown, false);

  const m3 = mediation('Käuferprovision: 3,57 %, min. 2.500 € inkl. MwSt.', 'https://example.de/3');
  assert.equal(m3.commission_percent_claim, 3.57);
  assert.equal(m3.commission_combination_unknown, false);
});

test('evidence linkEvidence and resolveEvidence match quotes across newlines and whitespace', () =>
  withDb(async ({ ctx }) => {
    const doc = await importDocument(
      {
        name: 'Gutachten Auszug',
        text: 'Das Flurstück 12/3 liegt\nim Innenbereich\n   nach § 34 BauGB.',
        source_url: 'https://www.example-evidence.de/gutachten.pdf',
      },
      ctx,
    );
    const claim = await linkEvidence(
      {
        document_id: doc.id,
        check_id: 'permission',
        statement: 'Innenbereich gemäß Gutachtenauszug',
        quote: 'Das Flurstück 12/3 liegt im Innenbereich nach § 34 BauGB.',
      },
      ctx,
    );
    assert.equal(claim.quote_presence_verified, true);
    const resolved = await resolveEvidence({ evidence: [{ evidence_id: claim.id }] }, ctx);
    assert.equal(resolved.size, 1);
    assert.equal(resolved.get(claim.id).quote_presence_verified, true);
  }));

test('N10: finance calculateResale floors maxPrice without exceeding budget and calculateAuction rejects reserve >= budget', () => {
  const resale = calculateResale({
    purchase_eur: 10000,
    sale_eur: 35000,
    state: 'bw',
    budget_eur: 15000,
    reserve_eur: 3000,
    purchase_broker_percent: 3.57,
    loan_eur: 5000,
  });
  const checkAtBudgetMax = calculateResale({
    purchase_eur: resale.max_purchase_for_budget_eur,
    sale_eur: 35000,
    state: 'bw',
    budget_eur: 15000,
    reserve_eur: 3000,
    purchase_broker_percent: 3.57,
    loan_eur: Math.min(5000, resale.max_purchase_for_budget_eur),
  });
  assert.ok(
    checkAtBudgetMax.scenarios.base.peak_equity_with_reserve_eur <= 15000,
    'floored max_purchase_for_budget_eur must stay <= budget_eur',
  );

  assert.throws(
    () =>
      calculateAuction({
        valuation_eur: 20000,
        cash_bid_eur: 10000,
        budget_eur: 5000,
        reserve_eur: 5000,
      }),
    /Reserve muss kleiner als das Budget sein/,
  );
  assert.throws(
    () =>
      calculateAuction({
        valuation_eur: 20000,
        cash_bid_eur: 10000,
        budget_eur: 5000,
        reserve_eur: 6000,
      }),
    /Reserve muss kleiner als das Budget sein/,
  );
});

test('I2: discovery-seeds.json has valid https URLs, valid state codes, and no typo/spam domains', () => {
  const seeds = JSON.parse(
    readFileSync(new URL('../src/discovery-seeds.json', import.meta.url), 'utf8'),
  );
  assert.ok(Array.isArray(seeds) && seeds.length > 0);
  const validStates = new Set([...Object.keys(STATES), 'all']);
  const bannedHosts = new Set(['w-ww.diia.de', 'select-smart.de']);
  for (const [idx, seed] of seeds.entries()) {
    assert.equal(typeof seed.title, 'string', `seed[${idx}] title`);
    assert.ok(seed.title.trim().length > 0, `seed[${idx}] non-empty title`);
    const u = publicURL(seed.url);
    assert.equal(u.protocol, 'https:', `seed[${idx}] https URL`);
    assert.ok(!/^w-ww\./i.test(u.hostname), `seed[${idx}] typo prefix on ${u.hostname}`);
    assert.ok(!bannedHosts.has(u.hostname), `seed[${idx}] banned host ${u.hostname}`);
    assert.ok(validStates.has(seed.state), `seed[${idx}] valid state: ${seed.state}`);
    assert.equal(canonicalURL(seed.url), u.href.replace(/([^?])$/, '$1'));
  }
});

test('BVVG /objekte/<slug>/ detail pages extract object candidates while /objekte/ and /objekte/page/2/ stay index pages', async () => {
  const { parseOfferPage } = await import('../src/page-router.mjs');
  const { objectPageURL } = await import('../src/offer-semantics.mjs');
  assert.equal(objectPageURL('https://www.bvvg.de/objekte/'), false);
  assert.equal(objectPageURL('https://www.bvvg.de/objekte/page/2/'), false);
  assert.equal(objectPageURL('https://www.bvvg.de/objekte/flaechen-in-zoehda/'), true);

  const detailHtml = `
    <html><body><main>
      <h1>Flächen in Zöhda</h1>
      <p>Bundesland Sachsen, Gemeinde 04687 Trebsen/Mulde, Gemarkung Zöhda</p>
      <p>Objektart Grundstück, Größe 48.826 m², Orientierungswert (Kauf) 3.260 EUR</p>
      <p>Ausschreibung endet am 18.02.2027, um 08:00 Uhr. Zum Kauf werden zwei Flurstücke angeboten.</p>
    </main></body></html>`;
  const parsed = parseOfferPage(
    detailHtml,
    'https://www.bvvg.de/objekte/flaechen-in-zoehda/',
    { id: 'bvvg', name: 'BVVG', category: 'public_seller' },
    NOW,
  );
  assert.equal(parsed.candidates.length, 1);
  assert.equal(parsed.candidates[0].title, 'Flächen in Zöhda');
  assert.equal(parsed.candidates[0].area_m2, 48826);
  assert.equal(parsed.candidates[0].reference_value_eur, 3260);
  assert.equal(parsed.candidates[0].state, 'sn');
});
