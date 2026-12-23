// Portal and seller parsers (KIP, DIIA, DB, Kleinanzeigen), stable listing identity, PDF handling,
// default search partitioning, Markdown projection, legacy repair and the MCP catalog.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localDatabase } from '../scripts/local-db.mjs';
import { portalPage } from '../src/portal-adapters.mjs';
import { salesPage } from '../src/adapters.mjs';
import { classifiedDetail } from '../src/adapters.mjs';
import { parseSales } from '../src/core.mjs';
import { allowedByRobots } from '../src/network.mjs';
import { recordKey, canonicalURL } from '../src/market-identity.mjs';
import { normalizeOffer, documentPurpose } from '../src/offer-policy.mjs';
import { prepareListing, renderContext, projectPacket } from '../src/llm-context.mjs';
import {
  createSearchJob,
  runSearchJob,
  enqueueTasks,
  saveRecords,
  listSearchResults,
  getSearchTasks,
  getSearchJob,
  snapshotSearchJob,
} from '../src/search-jobs.mjs';
import { repairSearch, requestDocument, acceptDiscovery } from '../src/search-maintenance.mjs';
import { scout } from '../src/scout.mjs';
import { TOOLS, PRIMARY_TOOLS } from '../src/tools.mjs';
import worker from '../src/worker.mjs';
const now = '2026-10-08T12:00:00Z',
  profile = { id: 'fixture', name: 'Fixture', category: 'marketplace' },
  html = (n) => readFileSync('tests/fixtures/portals/' + n + '.html', 'utf8');
const empty = {
  include_catalog: false,
  include_discovery: false,
  include_auctions: false,
  include_classifieds: false,
  discover_sitemaps: false,
};
const raw = (id = 1, extra = {}) => ({
  id: 'ka:' + id,
  source_url: 'https://www.kleinanzeigen.de/s-anzeige/test/' + id + '-207',
  listing_identity: 'object_url',
  title: 'Baugrundstück',
  location: '10115 Berlin',
  state: 'be',
  provider: 'Kleinanzeigen',
  source: 'sale',
  price_kind: 'asking_price',
  price_eur: 10000,
  area_m2: 500,
  building_status: 'indicated',
  solar_status: 'needs_review',
  issues: [],
  source_text: 'Baugrundstück 500 m² Kaufpreis 10.000 EUR',
  fetched_at: now,
  ...extra,
});
async function fixture(fn, fetcher) {
  const DB = localDatabase(),
    ctx = { userId: 'alice', env: { DB } },
    other = { userId: 'bob', env: { DB } },
    old = globalThis.fetch;
  globalThis.fetch = fetcher || (async () => new Response('<html><body>no index</body></html>'));
  try {
    return await fn(ctx, other, DB);
  } finally {
    DB.close();
    globalThis.fetch = old;
  }
}
test('Real KIP cards bind each price/area/location to its own object and keep multiple purchase options open', () => {
  const p = portalPage(html('kip'), 'https://www.kip.net/berlin/bauen/grundstuecke', profile, now);
  assert.equal(p.candidates.length, 2);
  assert.equal(p.candidates[0].price_eur, 335000);
  assert.equal(p.candidates[0].area_m2, 523);
  assert.equal(p.candidates[1].price_eur, null);
  assert.equal(p.candidates[1].area_m2, 363);
  assert.notEqual(p.candidates[0].source_url, p.candidates[1].source_url);
});
test('Real KIP detail isolates object fields, reads commission and flags missing servicing and shared access', () => {
  const p = portalPage(
      html('kip_detail'),
      'https://www.kip.net/berlin/bauen/Grundst%C3%BCck_G1350965',
      profile,
      now,
    ),
    r = p.candidates[0];
  assert.equal(r.price_eur, 335000);
  assert.equal(r.area_m2, 523);
  assert.equal(r.intermediation.commission_percent_claim, 7.14);
  assert.ok(r.issues.some((s) => /Erschließung/.test(s)));
  assert.ok(r.issues.some((s) => /Zufahrt/.test(s)));
  assert.doesNotMatch(r.source_text, /Anrede:|Vorname|Ihre Nachricht/);
});
test('A title unit price is not a total purchase price; detail rental fields quarantine previously plausible index cards', () => {
  const r = parseSales(
    '<article data-adid="99" data-href="/s-anzeige/land/99-207"><h2>Baugrundstück Preis je m²</h2><p>115 €</p><span>1000 m²</span><span>10115 Berlin</span></article>',
  )[0];
  assert.equal(r.price_eur, 115000);
  const html =
      '<html><h1 id="viewad-title">Freifläche Lagerfläche 1000m²</h1><p id="viewad-price">1500 €</p><div id="viewad-description-text">Grundstück, Lagerfläche</div><div id="viewad-details">Art: Mieten Grundstücksfläche 1000 m²</div></html>',
    detail = classifiedDetail(
      html,
      'https://www.kleinanzeigen.de/s-anzeige/flaeche/99887766-207',
      profile,
      now,
    );
  assert.equal(normalizeOffer(detail).offer_quality.excluded_from_sale_views, true);
  assert.equal(detail.price_eur, null);
});
test('Real DIIA cards are voluntary auctions, not affordable court valuations or rent offers', async () => {
  const p = portalPage(
    html('diia'),
    'https://www.diia.de/?page=objectListRunning&thema=auctions',
    profile,
    now,
  );
  assert.equal(p.candidates.length, 2);
  const r = normalizeOffer(p.candidates[0]);
  assert.equal(r.minimum_offer_eur, 5000);
  assert.equal(r.price_eur, null);
  assert.equal(r.source, 'sale');
  assert.equal(r.auction_type, 'voluntary');
  assert.equal(r.offer_quality.excluded_from_sale_views, false);
  const packet = (await prepareListing(r)).packet;
  assert.equal(packet.facts.minimum_offer.value, 5000);
  assert.equal(packet.facts.asking_price.value, null);
  assert.equal(packet.budget.screening_status, 'unknown');
});
test('Real DB map markers provide unique detail URLs and never merge the map into a plot', () => {
  const p = portalPage(html('db'), 'https://www.bahnliegenschaften.de/immobilien/', profile, now);
  assert.equal(p.candidates.length, 2);
  assert.ok(p.candidates.every((r) => r.source_url.includes('/detailseite/')));
  assert.equal(new Set(p.candidates.map((r) => r.source_url)).size, 2);
  assert.ok(p.candidates.every((r) => r.price_eur === null));
});
test('Real Kleinanzeigen card fixture excludes sought properties while retaining price and unit uncertainty', () => {
  const p = salesPage(
    html('ka_sale'),
    'https://www.kleinanzeigen.de/s-grundstuecke-garten/c207',
    profile,
    now,
  );
  assert.ok(p.candidates.length >= 5);
  assert.ok(p.candidates.every((r) => !/gesucht|suche /i.test(r.title)));
  assert.equal(p.total_available_records, 4058);
});
test('salesPage drops robots-disallowed pagination/filter links and parseSales excludes leases/rentals without dropping leased sales', () => {
  const listHtml = `
    <html><body>
      <article data-adid="101" data-href="/s-anzeige/acker-verpachtet/101-207-1">
        <h3>Ackerland (verpachtet) zu verkaufen</h3>
        <span>14467 Potsdam</span><p>5.000 m²</p><p>15.000 €</p>
      </article>
      <article data-adid="102" data-href="/s-anzeige/flaeche-verpachten/102-207-1">
        <h3>Pachteinnahmen sichern – Fläche für Photovoltaik verpachten</h3>
        <span>14467 Potsdam</span><p>10.000 m²</p><p>3.900 € VB</p>
      </article>
      <article data-adid="103" data-href="/s-anzeige/wiese-mieten/103-207-1">
        <h3>Wiese in Stadtrandlage</h3>
        <script type="application/ld+json">{"title":"Wiese in Stadtrandlage","description":"Ich möchte meine Wiese verpachten."}</script>
        <span>14467 Potsdam</span><p>1.000 m²</p><p>200 €</p>
      </article>
      <a rel="next" href="/s-grundstuecke-garten/seite:2/c207">Nächste</a>
      <a href="/s-grundstuecke-garten/seite:6/c207">6</a>
      <a href="/s-grundstuecke-garten/anzeige:angebote/seite:3/c207+grundstuecke_garten.art_s:kaufen">3</a>
      <a href="/s-grundstuecke-garten/preis:0:20000/seite:4/c207">4</a>
    </body></html>`;
  const parsed = salesPage(
    listHtml,
    'https://www.kleinanzeigen.de/s-grundstuecke-garten/c207',
    profile,
    now,
  );
  assert.equal(parsed.candidates.length, 1);
  assert.equal(parsed.candidates[0].id, 'ka:101');
  assert.deepEqual(
    parsed.next.map((n) => n.url),
    ['https://www.kleinanzeigen.de/s-grundstuecke-garten/seite:2/c207'],
  );
});
test('Stable object IDs unify changing slugs and titles without merging different properties', async () => {
  const r = raw(123456789);
  assert.equal(
    await recordKey(r),
    await recordKey({
      ...r,
      title: 'Anderer Titel',
      source_url: 'https://www.kleinanzeigen.de/s-anzeige/neuer-slug/123456789-207-999',
    }),
  );
  assert.notEqual(await recordKey(r), await recordKey(raw(123456788)));
  const a = 'https://www.zvg-portal.de/?button=showAnhang&file_id=22&land_abk=be',
    b = 'https://www.zvg-portal.de/index.php?land_abk=be&file_id=22&button=showAnhang';
  assert.equal(canonicalURL(a), canonicalURL(b));
});
test('Default search partitions all 16 states, has no keyword dependency, uses robots-allowed Kleinanzeigen URLs, and does not fetch search-engine tasks without an API', async () =>
  fixture(async (ctx) => {
    const j = await createSearchJob(
      { ...empty, include_classifieds: true, include_discovery: true },
      ctx,
    );
    const r = await getSearchTasks({ job_id: j.job_id, kind: 'classifieds', limit: 100 }, ctx);
    const kaRobots = [
      'User-agent: *',
      'Disallow: /*/anzeige:angebote',
      'Disallow: /*/s-anzeige:angebote',
      'Disallow: /*/preis:*',
      'Disallow: /*grundstuecke_garten.art_s*',
      'Disallow: /*seite:6*',
    ].join('\n');
    assert.equal(r.total, 17);
    assert.ok(r.tasks.every((t) => !t.url.includes('k0c207')));
    assert.ok(
      r.tasks.every(
        (t) =>
          !/anzeige:angebote|\/preis:|grundstuecke_garten\.art_s/i.test(t.url) &&
          allowedByRobots(kaRobots, new URL(t.url).pathname),
      ),
    );
    assert.equal(j.document_policy, 'on_demand');
    const q = await scout({ action: 'discovery', parameters: { job_id: j.job_id } }, ctx);
    assert.equal(q.tasks.length, 4);
    assert.ok(q.tasks.every((t) => typeof t.query === 'string' && t.query.length));
    assert.equal(j.requests_attempted, 0);
    assert.equal(j.agent_queries_pending, 192);
  }));
test('Markdown is an evidence projection, not fenced verbose JSON, with a material character reduction', async () => {
  const p = (await prepareListing(raw())).packet,
    md = renderContext([p]),
    json = renderContext([p], { format: 'json' }),
    brief = renderContext([projectPacket(p, 'brief')]);
  assert.ok(md.startsWith('# GrundScout'));
  assert.ok(!md.includes('```json'));
  assert.ok(md.includes('EUR'));
  assert.ok(md.includes('Offen:'));
  assert.ok(md.includes('> [e'));
  assert.ok(md.length < json.length * 0.65);
  assert.ok(brief.length < md.length);
  assert.ok(md.includes(p.identity.listing_key));
});
test('PDF links remain an inventory and default search never fetches generic or object PDFs automatically', async () =>
  fixture(
    async (ctx) => {
      const j = await createSearchJob(
          { ...empty, seed_urls: ['https://www.berlin.de/gs4-pdf-links'] },
          ctx,
        ),
        r = await runSearchJob({ job_id: j.job_id, request_budget: 5 }, ctx);
      assert.equal(r.requests_attempted, 1);
      assert.equal(r.document_windows, 0);
      assert.equal((await getSearchTasks({ job_id: j.job_id, kind: 'pdf' }, ctx)).total, 0);
      const task = (await getSearchTasks({ job_id: j.job_id }, ctx)).tasks[0];
      assert.equal(task.report.deferred_documents.length, 2);
      assert.equal(
        documentPurpose({ url: 'https://www.berlin.de/Bietermerkblatt.pdf' }).purpose,
        'general_information',
      );
    },
    async (u) => {
      assert.ok(!String(u).includes('.pdf'));
      return new Response(
        '<html><body><main><h1>Baugrundstück</h1><p>Verkauf Grundstück 500 m² Kaufpreis 5000 EUR</p><a href="/Bietermerkblatt.pdf">Merkblatt</a><a href="/objekt-expose.pdf">Exposé</a></main></body></html>',
      );
    },
  ));
test('PDF aliases and different parents generate one fetch task; explicit request restores deferred work only for the owner', async () =>
  fixture(async (ctx, other) => {
    const j = await createSearchJob(empty, ctx),
      a = 'https://www.zvg-portal.de/?button=showAnhang&file_id=22&land_abk=be',
      b = 'https://www.zvg-portal.de/index.php?button=showAnhang&file_id=22&land_abk=be';
    await enqueueTasks(
      j.job_id,
      [
        { kind: 'pdf', url: a, parent_key: 'a' },
        { kind: 'pdf', url: b, parent_key: 'b' },
      ],
      ctx,
    );
    assert.equal((await getSearchTasks({ job_id: j.job_id, kind: 'pdf' }, ctx)).total, 1);
    await repairSearch({ job_id: j.job_id }, ctx);
    assert.equal(
      (await getSearchTasks({ job_id: j.job_id, kind: 'pdf' }, ctx)).tasks[0].status,
      'deferred',
    );
    await assert.rejects(requestDocument({ job_id: j.job_id, url: a }, other));
    await requestDocument({ job_id: j.job_id, url: a }, ctx);
    assert.equal(
      (await getSearchTasks({ job_id: j.job_id, kind: 'pdf' }, ctx)).tasks[0].status,
      'queued',
    );
  }));
test('Bounded old-data repair merges aliases, quarantines rentals, opens symbolic prices and keeps raw histories/snapshots', async () =>
  fixture(async (ctx, other, db) => {
    const j = await createSearchJob(empty, ctx);
    for (let i = 0; i < 3; i++) {
      const r =
        i < 2
          ? raw(55, { title: i ? 'Neuer Titel' : 'Alter Titel', price_eur: 1 })
          : raw(66, { title: 'Grundstück zum Anpachten', price_eur: 3500 });
      await db
        .prepare(
          'INSERT INTO search_listings(job_id,owner_id,listing_key,title,location,source_url,source,building,solar,payload,first_seen,last_seen) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        )
        .bind(
          j.job_id,
          ctx.userId,
          String(i).repeat(64),
          r.title,
          r.location,
          r.source_url,
          r.source,
          r.building_status,
          r.solar_status,
          JSON.stringify(r),
          now,
          now,
        )
        .run();
    }
    await assert.rejects(repairSearch({ job_id: j.job_id }, other));
    let p = { job_id: j.job_id, limit: 1 },
      steps = 0;
    do {
      const r = await repairSearch(p, ctx);
      p = { ...p, after_rowid: r.next_after_rowid, through_rowid: r.through_rowid };
      steps++;
    } while (p.after_rowid !== null);
    assert.equal(steps, 3);
    const all = await listSearchResults({ job_id: j.job_id }, ctx);
    assert.equal(all.total, 1);
    assert.equal(all.items[0].asking_price_eur, null);
    assert.equal(
      (await listSearchResults({ job_id: j.job_id, include_non_sales: true }, ctx)).total,
      2,
    );
    const snap = await snapshotSearchJob({ job_id: j.job_id }, ctx);
    assert.equal(snap.snapshot.total_items, 1);
    assert.equal(snap.next_offset, null);
  }));
test('Agent discovery imports real links as unverified claims and cannot complete another owner task', async () =>
  fixture(async (ctx, other) => {
    const j = await createSearchJob(
        { ...empty, include_discovery: true, search_queries: ['gs4 discovery'] },
        ctx,
      ),
      q = await scout({ action: 'discovery', parameters: { job_id: j.job_id } }, ctx),
      t = q.tasks[0],
      input = {
        job_id: j.job_id,
        task_key: t.task_key,
        urls: [{ url: 'https://www.berlin.de/grundstueck-gs4' }],
        exhausted_query: true,
      };
    await assert.rejects(acceptDiscovery(input, other));
    const r = await acceptDiscovery(input, ctx);
    assert.equal(r.origin, 'agent_search_results');
    assert.equal(r.independent_query_verification, false);
    assert.equal(r.links_added, 1);
    const read = await getSearchJob({ job_id: j.job_id }, ctx);
    assert.equal(read.requests_attempted, 0);
    assert.equal(read.agent_queries_pending, j.agent_queries_pending - 1);
  }));
test('Primary MCP catalog is compact, advanced endpoint preserves every legacy function', async () => {
  const req = (path) =>
    new Request('https://fixture.test' + path, {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
  const primary = await (await worker.fetch(req('/mcp'))).json(),
    advanced = await (await worker.fetch(req('/mcp/advanced'))).json();
  assert.equal(primary.result.tools.length, PRIMARY_TOOLS.length);
  assert.equal(advanced.result.tools.length, TOOLS.length);
  assert.ok(primary.result.tools.some((t) => t.name === 'groundscout'));
  assert.ok(JSON.stringify(PRIMARY_TOOLS).length < JSON.stringify(TOOLS).length * 0.65);
});
test('Facade enforces per-action schemas and Markdown pagination includes every selected whole record', async () =>
  fixture(async (ctx) => {
    const j = await createSearchJob(empty, ctx);
    await saveRecords(
      j.job_id,
      Array.from({ length: 20 }, (_, i) => raw(100 + i, { title: 'Baugrundstück ' + i })),
      ctx,
    );
    await assert.rejects(
      scout({ action: 'listing', parameters: { job_id: j.job_id, listing_key: 'x' } }, ctx),
    );
    await assert.rejects(
      scout({ action: 'start', parameters: { filters: { verified: true } } }, ctx),
    );
    let offset = 0,
      total = 0;
    do {
      const r = await scout(
        { action: 'index', parameters: { job_id: j.job_id, offset, max_chars: 4000, limit: 100 } },
        ctx,
      );
      assert.ok(r.text.length <= 4000);
      assert.ok(r.manifest.included > 0);
      total += r.manifest.included;
      offset = r.manifest.next_offset;
    } while (offset !== null);
    assert.equal(total, 20);
  }));
