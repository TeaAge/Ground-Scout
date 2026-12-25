import test from 'node:test';
import assert from 'node:assert/strict';
import { localDatabase } from '../scripts/local-db.mjs';
import {
  createSearchJob,
  runSearchJob,
  getSearchJob,
  listSearchResults,
  getSearchListing,
  getSearchTasks,
  importSearchURLs,
  importRenderedPage,
  controlSearchJob,
  retrySearchJob,
  deleteSearchJob,
  snapshotSearchJob,
  exportSearchContext,
  enqueueTasks,
  listSearchDocuments,
  getSearchDocument,
} from '../src/search-jobs.mjs';
import { parseDiscovery, sitemapEntries } from '../src/discovery.mjs';
import { mediation } from '../src/intermediation.mjs';
import { landArea, parsePublicPage } from '../src/crawler.mjs';
import { recordKey, mergeListing } from '../src/market-identity.mjs';
import { bimaPage, classifiedDetail } from '../src/adapters.mjs';
import { parseSales, validateSearch, acquisitionEstimate } from '../src/core.mjs';
import {
  retrieveDiscovery,
  discoveryCapabilities,
  providerURL,
} from '../src/discovery-provider.mjs';
import { forgetRefusals } from '../src/network.mjs';
import { pdfOfferCandidates } from '../src/pdf-offers.mjs';
const base = 'https://www.berlin.de/gs3-test/';
const empty = {
  include_catalog: false,
  include_auctions: false,
  include_classifieds: false,
  include_discovery: false,
  discover_sitemaps: false,
};
const page = (name, price, extra = '') =>
  '<html><body><main><h1>Baugrundstück ' +
  name +
  '</h1><p>Grundstücksfläche: 500 m² Kaufpreis: ' +
  price +
  ' EUR. Ort 10115 Berlin.</p>' +
  extra +
  '</main></body></html>';
async function fixture(fn, fetcher) {
  const original = globalThis.fetch,
    DB = localDatabase(),
    ctx = { userId: 'alice', env: { DB } },
    foreign = { userId: 'bob', env: { DB } };
  // Every fixture is its own run.
  forgetRefusals();
  globalThis.fetch = async (raw, opts) => {
    const u = String(raw);
    if (u.includes('cloudflare-dns.com'))
      return Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] });
    if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    return fetcher(u, opts);
  };
  try {
    await fn(ctx, foreign, DB);
  } finally {
    globalThis.fetch = original;
    DB.close();
  }
}
test('Durable frontier survives steps, paginates beyond five pages and retains budget-exceeding listings', async () =>
  fixture(
    async (ctx) => {
      const j = await createSearchJob(
        { ...empty, seed_urls: [base + 'pages/1'], max_requests: 50 },
        ctx,
      );
      let status = j;
      for (let n = 0; n < 4; n++)
        status = await runSearchJob({ job_id: j.job_id, request_budget: 2 }, ctx);
      assert.equal(status.records.total, 8);
      assert.equal(status.frontier.queued, 0);
      assert.equal(status.market_complete, false);
      const all = await listSearchResults({ job_id: j.job_id, limit: 100 }, ctx);
      assert.equal(all.total, 8);
      assert.equal(
        (await listSearchResults({ job_id: j.job_id, selection: 'budget' }, ctx)).total,
        0,
      );
      assert.ok(all.items.every((r) => r.asking_price_eur === 30000));
    },
    async (u) => {
      const n = Number(u.split('/').pop());
      return new Response(
        page(
          'Seite ' + n,
          30000,
          n < 8 ? '<a rel="next" href="' + base + 'pages/' + (n + 1) + '">Nächste Seite</a>' : '',
        ),
      );
    },
  ));
test('Search engine results become source tasks and cross-domain broker offers remain annotated', async () =>
  fixture(
    async (ctx) => {
      const j = await createSearchJob({ ...empty }, ctx);
      await enqueueTasks(
        j.job_id,
        [
          {
            url: 'https://html.duckduckgo.com/html/?q=gs3unique',
            kind: 'discovery',
            query: 'Grundstück',
          },
        ],
        ctx,
      );
      let r = await runSearchJob({ job_id: j.job_id, request_budget: 3 }, ctx);
      assert.equal(r.records.total, 1);
      const offers = await listSearchResults({ job_id: j.job_id }, ctx);
      assert.equal(offers.items[0].intermediation.broker_indicated, true);
      assert.equal(offers.items[0].asking_price_eur, 5000);
      assert.equal(r.broker_filter_active, false);
    },
    async (u) =>
      new Response(
        u.includes('duckduckgo')
          ? '<html><body><div class="result"><a class="result__a" href="https://x.remax.de/grundstueck/gs3">Baugrundstück zum Verkauf</a></div></body></html>'
          : page('Makler', 5000, '<p>Immobilienmakler, Käuferprovision: 3,57 %</p>'),
      ),
  ));
test('Source blocks are visible, host is not hammered, retry is explicit, and unknown format is not empty success', async () =>
  fixture(
    async (ctx) => {
      const j = await createSearchJob(
        { ...empty, seed_urls: [base + 'blocked/1', base + 'blocked/2'] },
        ctx,
      );
      const r = await runSearchJob({ job_id: j.job_id, request_budget: 10 }, ctx);
      assert.equal(r.requests_attempted, 1);
      assert.equal(r.frontier.blocked, 2);
      assert.equal((await retrySearchJob({ job_id: j.job_id }, ctx)).requeued, 0);
      assert.equal(
        (await retrySearchJob({ job_id: j.job_id, include_blocked: true }, ctx)).requeued,
        2,
      );
    },
    async () => new Response('', { status: 403 }),
  ));
test('Budgets pause without discarding open work and raising limits continues from the same frontier', async () =>
  fixture(
    async (ctx) => {
      const j = await createSearchJob(
        { ...empty, seed_urls: [base + 'budget/1', base + 'budget/2'], max_requests: 1 },
        ctx,
      );
      const a = await runSearchJob({ job_id: j.job_id, request_budget: 5 }, ctx);
      assert.equal(a.status, 'budget_paused');
      assert.equal(a.frontier.queued, 1);
      await controlSearchJob({ job_id: j.job_id, action: 'increase_limits', max_requests: 3 }, ctx);
      const b = await runSearchJob({ job_id: j.job_id }, ctx);
      assert.equal(b.records.total, 2);
      assert.equal(b.requests_attempted, 2);
    },
    async (u) => new Response(page(u.split('/').pop(), 5000)),
  ));
test('Ownership protects jobs, task URLs, results, documents, mutation, snapshots and exports', async () =>
  fixture(
    async (a, b) => {
      const j = await createSearchJob({ ...empty, seed_urls: [base + 'owner'] }, a);
      await runSearchJob({ job_id: j.job_id }, a);
      for (const fn of [
        getSearchJob,
        runSearchJob,
        getSearchTasks,
        listSearchResults,
        exportSearchContext,
        snapshotSearchJob,
      ])
        await assert.rejects(fn({ job_id: j.job_id }, b), /Eigener Suchlauf/);
      await assert.rejects(
        importSearchURLs({ job_id: j.job_id, urls: [{ url: base + 'foreign' }] }, b),
      );
      await assert.rejects(controlSearchJob({ job_id: j.job_id, action: 'pause' }, b));
      assert.equal((await deleteSearchJob({ job_id: j.job_id }, b)).deleted, false);
      assert.equal((await getSearchJob({ job_id: j.job_id }, a)).records.total, 1);
      const snap = await snapshotSearchJob({ job_id: j.job_id }, a);
      assert.equal(snap.snapshot.total_items, 1);
    },
    async () => new Response(page('Eigentum', 5000)),
  ));
test('Only one step claims a job at once; pause stops further pages', async () =>
  fixture(
    async (ctx) => {
      const j = await createSearchJob(
        { ...empty, seed_urls: [base + 'concurrent/1', base + 'concurrent/2'] },
        ctx,
      );
      const first = runSearchJob({ job_id: j.job_id, request_budget: 1 }, ctx);
      await new Promise((r) => setTimeout(r, 25));
      const second = await runSearchJob({ job_id: j.job_id }, ctx);
      assert.equal(second.step.reason, 'another_step_running');
      await first;
      await controlSearchJob({ job_id: j.job_id, action: 'pause' }, ctx);
      assert.equal((await runSearchJob({ job_id: j.job_id }, ctx)).step.reason, 'paused');
    },
    async (u) => {
      await new Promise((r) => setTimeout(r, 100));
      return new Response(page(u.split('/').pop(), 5000));
    },
  ));
test('Exact FID aliases deduplicate but conflicting area remains unresolved', async () => {
  const a = {
      title: 'Baugrundstück',
      source_url: 'https://www.berlin.de/x?FID=10.20.1&ModID=7',
      area_m2: 814,
      issues: [],
      source_text: 'Grundstück 814 m²',
    },
    b = { ...a, source_url: 'https://www.berlin.de/y?FID=10.20.1&ModID=255', area_m2: 855 };
  assert.equal(await recordKey(a), await recordKey(b));
  const m = mergeListing(a, b);
  assert.equal(m.conflicts[0].field, 'area_m2');
  assert.equal(m.confirmed_undervaluation, false);
});
test('Year is never concatenated with subsequent area and recommendations cannot supply a false total', () => {
  assert.equal(landArea('Stand 2020. Grundstücksfläche 200 m²'), 200);
  assert.equal(landArea('2020 200 m²'), 200);
  const p = parsePublicPage(
    '<html><body><main><h1>Baugrundstück A</h1><p>Kaufpreis: 15 EUR/m²</p><h2>Das könnte Sie auch interessieren</h2><p>Grundstück B Fläche 1117 m² Kaufpreis 20000 EUR</p></main></body></html>',
    base + 'mixed',
  );
  assert.equal(p.candidates[0].area_m2, null);
  assert.equal(p.candidates[0].price_eur, null);
  const geo = parsePublicPage(page('Adresse', 18000), base + 'address');
  assert.equal(geo.candidates[0].state, 'be');
  assert.match(geo.candidates[0].location, /10115 Berlin/);
});
test('Marketplace domain is not a broker proof; claimed commission stays unverified', () => {
  assert.equal(
    mediation('Verkauf von privat', 'https://www.immobilienscout24.de/expose/1').broker_indicated,
    false,
  );
  const m = mediation('Maklerprovision: 3,57 %', 'https://www.berlin.de/x');
  assert.equal(m.commission_percent_claim, 3.57);
  assert.equal(m.commission_verified, false);
  assert.equal(m.profitability_verified, false);
});
test('BImA public JSON records explicit land area and pagination, without confusing rentals with sales', () => {
  const p = { id: 'bima', name: 'BImA' },
    r = bimaPage(
      {
        data: [
          {
            id: '1',
            attributes: {
              title: 'Baugrundstück',
              commercialization_type: 'BUY',
              display_price: 10000,
              display_price_attribute_name: 'purchase_price',
              display_area: 600,
              display_area_attribute_name: 'plot_area',
              description_note: 'Grundstück kaufen',
            },
          },
          { id: '2', attributes: { title: 'Grundstück mieten', commercialization_type: 'RENT' } },
        ],
        meta: { offset: 0, total: 10 },
      },
      'https://apis.bundesimmobilien.de/immo/real_estate_offers/search?offset=0',
      p,
      new Date().toISOString(),
    );
  assert.equal(r.candidates.length, 1);
  assert.equal(r.candidates[0].area_m2, 600);
  assert.equal(r.next.length, 1);
  assert.ok(r.next[0].url.includes('offset=2'));
});
test('Discovery does not accept article spam and sitemap parsing preserves offer URLs only', () => {
  const p = parseDiscovery(
    '<html><body><div class="result"><a class="result__a" href="https://www.berlin.de/grundstueck/a">Baugrundstück</a></div><div class="result"><a class="result__a" href="https://example.org/ratgeber/grundstueck">Grundstück kaufen Tipps</a></div></body></html>',
    'https://html.duckduckgo.com/html/',
  );
  assert.equal(p.links.length, 1);
  const s = sitemapEntries(
    '<urlset><url><loc>https://www.berlin.de/grundstueck/a</loc></url><url><loc>https://www.berlin.de/datenschutz</loc></url></urlset>',
    base,
  );
  assert.equal(s.entries.length, 1);
});

test('Wanted and rental ads cannot become cheap offers; ambiguous unit and placeholder prices stay open', () => {
  const ad = (id, title, price) =>
    '<article data-adid="' +
    id +
    '" data-href="/s-anzeige/a/' +
    id +
    '"><h2>' +
    title +
    '</h2><p>' +
    price +
    '</p><span>10115 Berlin</span><span>500 m²</span></article>';
  const r = parseSales(
    ad(1, 'Suche große Wiese', '100 €') +
      ad(2, 'Grundstück zu vermieten', '100 €') +
      ad(3, 'NEUES Baugebiet', '125 €') +
      ad(4, 'Baugrundstück Privat', '1 € VB') +
      ad(5, 'Baugrundstück', '5000 €'),
  );
  assert.equal(r.length, 3);
  assert.equal(r[0].price_eur, null);
  assert.equal(r[1].price_eur, null);
  assert.equal(r[2].price_eur, 5000);
  assert.equal(acquisitionEstimate(r[0], validateSearch({})).budget_status, 'unknown');
});
test('Classified detail fields isolate the object from recommendations and preserve uncertain price units', () => {
  const html = (title, price) =>
    '<html><body><h1 id="viewad-title">' +
    title +
    '</h1><p id="viewad-price">' +
    price +
    '</p><div id="viewad-main-info">Grundstück kaufen</div><div id="viewad-description-text">Verkauf Baugrundstück, Käuferprovision: 3,57 %</div><div id="viewad-details">Grundstücksfläche 500 m²</div><p id="viewad-locality">10115 Berlin</p><aside>Grundstück 99999 m² 999 EUR</aside></body></html>';
  const p = { id: 'ka', name: 'Kleinanzeigen' },
    r = classifiedDetail(
      html('Baugrundstück A', '20 €/m²'),
      'https://www.kleinanzeigen.de/s-anzeige/gs3/2345678910',
      p,
      new Date().toISOString(),
    );
  assert.equal(r.area_m2, 500);
  assert.equal(r.price_eur, 10000);
  assert.equal(r.intermediation.commission_percent_claim, 3.57);
  assert.doesNotMatch(r.source_text, /99999/);
  assert.equal(
    classifiedDetail(html('Suche Baugrundstück', '100 €'), base, p, new Date().toISOString()),
    null,
  );
  const ambiguous = classifiedDetail(
    html('Freie Bauplätze', '125 €'),
    base,
    p,
    new Date().toISOString(),
  );
  assert.equal(ambiguous.price_eur, null);
  assert.equal(ambiguous.price_kind, 'unknown');
  const merged = mergeListing({ ...r, price_eur: 125, extraction_stage: 'index' }, ambiguous);
  assert.equal(merged.price_eur, null);
  assert.equal(merged.previous_price_claim_eur, 125);
});
test('Large parsed pages keep all records through durable storage batches even after HTTP and host budgets end', async () =>
  fixture(
    async (ctx) => {
      const j = await createSearchJob(
        {
          ...empty,
          read_details: false,
          max_requests: 1,
          max_pages_per_host: 1,
          seed_urls: [base + 'large-batch'],
        },
        ctx,
      );
      await runSearchJob({ job_id: j.job_id, request_budget: 1 }, ctx);
      assert.equal((await getSearchJob({ job_id: j.job_id }, ctx)).records.total, 50);
      const queued = await getSearchTasks({ job_id: j.job_id, kind: 'record_batch' }, ctx);
      assert.equal(queued.total, 2);
      const final = await runSearchJob({ job_id: j.job_id, request_budget: 5 }, ctx);
      assert.equal(final.records.total, 80);
      assert.equal(final.requests_attempted, 1);
      assert.equal(
        (await listSearchResults({ job_id: j.job_id, limit: 100 }, ctx)).items.length,
        80,
      );
    },
    async () =>
      new Response(
        '<html><body>' +
          Array.from(
            { length: 80 },
            (_, i) =>
              '<article><h2>Baugrundstück Objekt ' +
              i +
              '</h2><p>Grundstücksfläche 500 m² Kaufpreis 5000 EUR</p></article>',
          ).join('') +
          '</body></html>',
      ),
  ));
test('Regional, area, text and postal filters apply to result views while collected raw objects are retained', async () =>
  fixture(
    async (ctx, b, db) => {
      const j = await createSearchJob(
        {
          ...empty,
          filters: { state: 'be', min_area_m2: 400, postal_prefix: '101', locality: 'Berlin' },
          seed_urls: [base + 'geo-berlin', base + 'geo-munich', base + 'geo-small'],
        },
        ctx,
      );
      await runSearchJob({ job_id: j.job_id }, ctx);
      assert.equal((await getSearchJob({ job_id: j.job_id }, ctx)).records.total, 3);
      const r = await listSearchResults({ job_id: j.job_id }, ctx);
      assert.equal(r.total, 1);
      assert.equal(r.items[0].state, 'be');
      assert.match(r.items[0].title, /geo-berlin/);
      assert.equal(
        (
          await db
            .prepare('SELECT count(*) AS n FROM search_listings WHERE job_id=?')
            .bind(j.job_id)
            .first()
        ).n,
        3,
      );
    },
    async (u) =>
      new Response(
        page(u.split('/').pop(), 5000)
          .replace('10115 Berlin', u.endsWith('munich') ? '80331 München' : '10115 Berlin')
          .replace('500 m²', u.endsWith('small') ? '100 m²' : '500 m²'),
      ),
  ));
test('Observed commission participates in the budget model and missing price never fits', async () =>
  fixture(
    async (ctx) => {
      const j = await createSearchJob(
        {
          ...empty,
          filters: { budget_eur: 20000, reserve_eur: 0 },
          seed_urls: [base + 'commission'],
        },
        ctx,
      );
      await runSearchJob({ job_id: j.job_id }, ctx);
      const all = await listSearchResults({ job_id: j.job_id }, ctx);
      assert.equal(all.total, 1);
      assert.equal(all.items[0].costs.broker_percent_model, 10);
      assert.equal(all.items[0].costs.budget_status, 'over_budget');
      assert.equal(
        (await listSearchResults({ job_id: j.job_id, selection: 'budget' }, ctx)).total,
        0,
      );
      assert.equal(
        acquisitionEstimate({ source: 'sale', price_eur: null }, validateSearch({})).budget_status,
        'unknown',
      );
    },
    async () =>
      new Response(page('Provision', 18000, '<p>Immobilienmakler, Käuferprovision: 10 %</p>')),
  ));
test('Browser capture remains a submitted claim; stable listing keys and owner checks protect dossiers', async () =>
  fixture(
    async (a, b) => {
      const j = await createSearchJob({ ...empty }, a),
        capture = {
          job_id: j.job_id,
          url: base + 'rendered',
          html: page('Browser', 5000),
          captured_at: new Date().toISOString(),
          capture_complete: true,
        };
      await assert.rejects(importRenderedPage(capture, b), /Eigener Suchlauf/);
      const imported = await importRenderedPage(capture, a);
      assert.equal(imported.content_retrieval_verified, false);
      assert.equal(imported.legal_facts_verified, false);
      const all = await listSearchResults({ job_id: j.job_id, format: 'raw' }, a),
        r = all.items[0];
      assert.equal(r.source_capture_origin, 'user_submitted_browser_html');
      assert.equal(r.provenance.retrieval_verified, false);
      assert.equal(r.fetched_at, null);
      assert.equal(r.source_text_complete, false);
      assert.equal(
        (
          await getSearchListing(
            { job_id: j.job_id, listing_key: r.market_listing_key, format: 'raw' },
            a,
          )
        ).record.title,
        'Baugrundstück Browser',
      );
      await assert.rejects(
        getSearchListing({ job_id: j.job_id, listing_key: r.market_listing_key }, b),
      );
      const old = {
          ...r,
          source_capture_origin: undefined,
          source_text: 'Retrieved source',
          source_text_complete: true,
          extraction_stage: 'detail',
          price_eur: 10000,
          price_kind: 'asking_price',
        },
        fake = { ...r, price_eur: null, price_kind: 'unknown' };
      assert.equal(mergeListing(old, fake).price_eur, 10000);
      assert.equal(mergeListing(old, fake).source_text, 'Retrieved source');
    },
    async () => new Response(page('unused', 5000)),
  ));
test('Unreadable public index is review instead of a falsely complete empty source', async () =>
  fixture(
    async (ctx) => {
      const j = await createSearchJob({ ...empty, seed_urls: [base + 'unreadable-format'] }, ctx),
        r = await runSearchJob({ job_id: j.job_id }, ctx);
      assert.equal(r.records.total, 0);
      assert.equal(r.frontier.review, 1);
      assert.equal(
        (await getSearchTasks({ job_id: j.job_id, status: 'review' }, ctx)).tasks[0].report.reason,
        'no_offer_or_followup_extracted',
      );
      assert.equal(r.market_complete, false);
    },
    async () =>
      new Response('<html><body><div id="app">Bitte JavaScript aktivieren</div></body></html>'),
  ));
test('Optional search API sends the secret only as a header and reports result ceilings honestly', async () =>
  fixture(
    async () => {
      const env = {
          LAND_SEARCH_PROVIDER: 'brave',
          LAND_SEARCH_BRAVE_KEY: 'fixture-secret-not-real',
        },
        task = {
          provider: 'brave',
          query: 'Grundstück Test',
          url: providerURL('gs3-test-ceiling', 'brave', 9),
        },
        r = await retrieveDiscovery(task, { robots_policy: 'observe' }, env);
      assert.equal(r.parsed.links.length, 1);
      assert.equal(r.parsed.next.length, 0);
      assert.equal(r.parsed.provider_result_limit_reached, true);
      assert.doesNotMatch(
        JSON.stringify({ parsed: r.parsed, capabilities: discoveryCapabilities(env) }),
        /fixture-secret-not-real/,
      );
    },
    async (u, opts) => {
      assert.equal(opts.headers['X-Subscription-Token'], 'fixture-secret-not-real');
      return Response.json({
        query: { more_results_available: true },
        web: {
          results: [
            {
              url: base + 'grundstueck/api',
              title: 'Baugrundstück Verkauf',
              description: 'Grundstück',
            },
          ],
        },
      });
    },
  ));
test('PDF notices require bounded parcel or area evidence; ordinary appraisal text is not a new offer', () => {
  const d = {
    url: base + 'notices.pdf',
    fetched_at: new Date().toISOString(),
    metadata: { complete: false, page_start: 1, page_end: 10, bytes_sha256: 'a'.repeat(64) },
    text: 'Verkehrswertgutachten Grundstück 500 m² Verkehrswert 20000 EUR',
  };
  assert.equal(pdfOfferCandidates(d).length, 0);
  const r = pdfOfferCandidates({
    ...d,
    text: 'Verkauf eines Grundstücks. Flurstück Nr. 123/4. Grundstücksgröße: 500 m² Kaufpreis: 5000 EUR.',
  });
  assert.equal(r.length, 1);
  assert.equal(r[0].record_kind, 'pdf_notice_candidate');
  assert.equal(r[0].source_text_complete, false);
  assert.equal(r[0].permission_verified, false);
});
function pagedPDF(pages) {
  const font = pages + 3,
    objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [' +
        Array.from({ length: pages }, (_, i) => i + 3 + ' 0 R').join(' ') +
        '] /Count ' +
        pages +
        ' >>',
    ];
  for (let i = 0; i < pages; i++)
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ' +
        font +
        ' 0 R >> >> /Contents ' +
        (font + 1 + i) +
        ' 0 R >>',
    );
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (let i = 0; i < pages; i++) {
    const stream =
      'BT /F1 12 Tf 50 700 Td (PDF page ' +
      (i + 1) +
      ' public notice. Access remains unverified.) Tj ET';
    objects.push('<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
  }
  let out = '%PDF-1.4\n',
    offsets = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += i + 1 + ' 0 obj\n' + o + '\nendobj\n';
  });
  const start = Buffer.byteLength(out);
  out +=
    'xref\n0 ' +
    (objects.length + 1) +
    '\n0000000000 65535 f \n' +
    offsets.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' +
    (objects.length + 1) +
    ' /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF';
  return new TextEncoder().encode(out);
}
test('Durable PDF continuation reads beyond the old 25-page ceiling and preserves every page window', async () =>
  fixture(
    async (a, b) => {
      const j = await createSearchJob({ ...empty, seed_urls: [base + '27-pages.pdf'] }, a),
        r = await runSearchJob({ job_id: j.job_id, request_budget: 5 }, a);
      assert.equal(r.document_windows, 3);
      assert.equal(r.records.total, 0);
      const docs = await listSearchDocuments({ job_id: j.job_id }, a);
      assert.equal(docs.total, 3);
      const windows = [];
      for (const d of docs.documents) {
        const v = await getSearchDocument(
          { job_id: j.job_id, document_key: d.document_key, max_chars: 16000 },
          a,
        );
        assert.equal(v.metadata.total_pages, 27);
        assert.match(v.metadata.bytes_sha256, /^[a-f0-9]{64}$/);
        windows.push(v);
      }
      assert.equal(
        windows.reduce((n, w) => n + w.metadata.extracted_pages, 0),
        27,
      );
      assert.match(windows.at(-1).text, /PDF page 27/);
      await assert.rejects(
        getSearchDocument({ job_id: j.job_id, document_key: docs.documents[0].document_key }, b),
      );
    },
    async () => new Response(pagedPDF(27), { headers: { 'content-type': 'application/pdf' } }),
  ));
