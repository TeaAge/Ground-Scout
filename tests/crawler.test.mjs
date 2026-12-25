import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePublicPage, priceEvidence, crawlSources, readDocument } from '../src/crawler.mjs';
import { fetchData, fetchPublic, forgetRefusals, publicURL, publicIP } from '../src/network.mjs';
import {
  listCrawlSources,
  saveCrawlSource,
  deleteCrawlSource,
  crawlSource,
  getCrawlRuns,
} from '../src/source-registry.mjs';
import { rankAndFilter, validateSearch } from '../src/core.mjs';
import { localDatabase } from '../scripts/local-db.mjs';
const profile = {
  id: 'test',
  name: 'Gemeinde',
  category: 'municipality',
  state: 'sn',
  curated: true,
  listing_selector: '.offer',
  url: 'https://www.berlin.de/test',
};
test('Public source parser isolates objects, hectares and minimum offers', () => {
  const html =
    '<html><body><div class="offer"><h2><a href="/objekt/a">Obhausen-Einzelfläche</a></h2><p>Objektart Acker und Grünland Größe 1,4578 ha Orientierungswert (Kauf) nach Gebot</p></div><div class="offer"><h2>Baugrundstück B</h2><p>Grundstücksgröße: 500 m² Mindestkaufpreis: 10.000 EUR</p></div><div class="offer"><h2>Baugrundstück C</h2><p>Grundstücksgröße: 600 m² Kaufpreis: 12.000 EUR</p><a href="/expose.pdf">Exposé</a></div></body></html>';
  const r = parsePublicPage(html, profile.url, profile);
  assert.equal(r.candidates.length, 3);
  const [a, b, c] = r.candidates;
  assert.equal(a.area_m2, 14578);
  assert.equal(a.price_eur, null);
  assert.equal(a.price_kind, 'offer_required');
  assert.equal(a.provenance.url, profile.url);
  assert.equal(b.minimum_offer_eur, 10000);
  assert.equal(b.price_eur, null);
  assert.equal(c.price_eur, 12000);
  assert.equal(c.documents.length, 1);
  assert.equal(c.source_url, profile.url);
  assert.equal(c.permission_verified, false);
  assert.equal(rankAndFilter(r.candidates, validateSearch({ source: 'sale' })).length, 1);
  assert.equal(
    priceEvidence('Kaufpreis 12.000 EUR; Kaufpreis 25.000 EUR', 500).price_kind,
    'ambiguous',
  );
  assert.equal(priceEvidence('Orientierungswert (Kauf) 3393 EUR', 500).price_eur, null);
});
test('Listing IDs survive page ordering and generic category pages produce no object', () => {
  const a = '<div class="offer"><h2>Baugrundstück A</h2><p>Kaufpreis 10.000 EUR</p></div>',
    b = '<div class="offer"><h2>Baugrundstück B</h2><p>Kaufpreis 12.000 EUR</p></div>';
  assert.equal(
    parsePublicPage(a + b, profile.url, profile).candidates[0].id,
    parsePublicPage(b + a, profile.url, profile).candidates[1].id,
  );
  assert.equal(
    parsePublicPage(
      '<html><body><h1>Immobilien und Grundstücke</h1><p>Wir verkaufen verschiedene Baugrundstücke.</p><a href="/baugrundstueck/abtshagen">Abtshagen</a></body></html>',
      profile.url,
      { ...profile, listing_selector: '' },
    ).candidates.length,
    0,
  );
});
test('Malformed municipal accordions are split before extracting prices', () => {
  const p = { ...profile, listing_selector: '.accordion' };
  const r = parsePublicPage(
    '<div class="accordion"><h2>Baugrundstück A</h2><div>Grundstücksgröße 500 m2 Mindestkaufpreis 10.000 EUR</div><h2>Baugrundstück B</h2><div>Grundstücksgröße 900 m2 Mindestkaufpreis 30.000 EUR</div></div>',
    p.url,
    p,
  );
  assert.equal(r.candidates.length, 2);
  assert.equal(r.candidates[0].minimum_offer_eur, 10000);
  assert.equal(r.candidates[1].minimum_offer_eur, 30000);
});
test('Broker domains are allowed; internal targets and resolved private addresses remain excluded', async () => {
  for (const u of [
    'http://example.org/',
    'https://127.0.0.1/',
    'https://2130706433/',
    'https://[::1]/',
    'https://foo.internal/',
    'https://user:pass@example.org/',
  ])
    assert.throws(() => publicURL(u));
  for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '192.168.1.1', '::1', 'fc00::1'])
    assert.equal(publicIP(ip), false);
  assert.equal(publicIP('8.8.8.8'), true);
  const original = globalThis.fetch,
    calls = [];
  globalThis.fetch = async (u) => {
    calls.push(String(u));
    return Response.json({ Answer: [{ type: 1, data: '127.0.0.1' }] });
  };
  try {
    await assert.rejects(fetchPublic('https://dns-test-example.org/'), /öffentliche Zieladresse/);
    assert.ok(calls.every((u) => u.startsWith('https://cloudflare-dns.com/')));
  } finally {
    globalThis.fetch = original;
  }
  const r = parsePublicPage(
    '<a href="https://www.immowelt.de/grundstueck">Billig</a><a href="https://www.zvg-portal.de/index.php">ZVG</a>',
    profile.url,
    profile,
  );
  assert.equal(r.broker_excluded, 0);
  assert.ok(r.links.some((l) => l.url.includes('immowelt')));
  assert.ok(r.links.some((l) => l.kind === 'official_zvg_reference'));
});
test('Observe records robots prohibition; respect cannot reuse its cached page', async () => {
  const original = globalThis.fetch,
    calls = [];
  globalThis.fetch = async (u) => {
    calls.push(String(u));
    return new Response(
      String(u).endsWith('/robots.txt')
        ? 'User-agent: *\nDisallow: /'
        : '<html><body>Öffentliche Bekanntmachung ohne Zugangssperre</body></html>',
    );
  };
  try {
    const u = 'https://www.bundesnetzagentur.de/v22-observe-test';
    const r = await fetchPublic(u, { single_request: true });
    assert.equal(r.robots.disallowed_observed, true);
    const n = calls.length;
    await assert.rejects(fetchPublic(u, { robots_policy: 'respect' }), /robots/);
    assert.equal(calls.length, n);
  } finally {
    globalThis.fetch = original;
  }
});
test('HTTP access blocks and external redirects fail without retry or alternate endpoint', async () => {
  const original = globalThis.fetch,
    calls = [];
  globalThis.fetch = async (u) => {
    calls.push(String(u));
    if (String(u).endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    return new Response('', { status: 403 });
  };
  try {
    await assert.rejects(fetchPublic('https://www.bvvg.de/v22-block-test'), /HTTP 403/);
    assert.equal(calls.filter((u) => !u.endsWith('/robots.txt')).length, 1);
    forgetRefusals();
    globalThis.fetch = async () =>
      new Response('', { status: 302, headers: { location: 'https://example.org/grundstuecke' } });
    await assert.rejects(fetchPublic('https://www.bvvg.de/v22-redirect-test'), /andere Quelle/);
  } finally {
    globalThis.fetch = original;
  }
});
test('Round robin gives each source a seed request before deeper crawling', async () => {
  const original = globalThis.fetch,
    calls = [];
  globalThis.fetch = async (u) => {
    calls.push(String(u));
    return new Response(
      String(u).endsWith('/robots.txt')
        ? 'User-agent: *\nAllow: /'
        : '<html><body><a href="/grundstueck/detail">Detail</a></body></html>',
    );
  };
  try {
    const profiles = ['a', 'b', 'c', 'd'].map((id) => ({
      ...profile,
      id,
      url: 'https://www.berlin.de/v22-seed-' + id,
      max_pages: 4,
      max_depth: 2,
    }));
    const r = await crawlSources(profiles, { page_budget: 4 });
    assert.deepEqual(
      r.map((x) => x.pages.length),
      [1, 1, 1, 1],
    );
    assert.equal(calls.filter((u) => !u.endsWith('/robots.txt')).length, 4);
    assert.ok(r.every((x) => x.coverage.page_budget_exhausted));
  } finally {
    globalThis.fetch = original;
  }
});
test('Custom sources and crawl reports are private; authority cannot be self-certified', async () => {
  const DB = localDatabase(),
    a = { userId: 'alice', env: { DB } },
    b = { userId: 'bob', env: { DB } },
    original = globalThis.fetch;
  try {
    const saved = await saveCrawlSource(
      {
        name: 'Eigene Gemeinde',
        url: 'https://www.berlin.de/v22-own-source',
        category: 'court',
        max_pages: 1,
      },
      a,
    );
    assert.equal(saved.source_type_origin, undefined);
    assert.equal(saved.source.source_type_origin, 'user_declared');
    assert.equal(saved.source_authority_verified, false);
    assert.equal((await listCrawlSources({}, b)).registered.length, 0);
    await assert.rejects(saveCrawlSource({ ...saved.source, curated: true }, a));
    await assert.rejects(
      saveCrawlSource({ id: saved.source.id, name: 'Fremd', url: profile.url }, b),
    );
    await assert.rejects(crawlSource({ id: saved.source.id }, b));
    globalThis.fetch = async (u) =>
      new Response(
        String(u).endsWith('/robots.txt')
          ? 'User-agent: *\nAllow: /'
          : '<html><body><main><h1>Baugrundstück Test</h1><p>Grundstücksgröße 500 m² Kaufpreis 5000 EUR</p></main></body></html>',
      );
    const report = await crawlSource({ id: saved.source.id }, a);
    assert.equal(report.candidates.length, 1);
    assert.equal(report.candidates[0].source_type_origin, 'user_declared');
    assert.equal((await getCrawlRuns({}, a)).runs.length, 1);
    assert.equal((await getCrawlRuns({}, b)).runs.length, 0);
    assert.equal((await deleteCrawlSource({ id: saved.source.id }, b)).deleted, false);
    assert.equal((await deleteCrawlSource({ id: saved.source.id }, a)).deleted, true);
  } finally {
    DB.close();
    globalThis.fetch = original;
  }
});
function pdf() {
  const stream = 'BT /F1 12 Tf 50 700 Td (Public land notice: access remains unverified.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let out = '%PDF-1.4\n',
    offsets = [0];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(out));
    out += i + 1 + ' 0 obj\n' + obj + '\nendobj\n';
  });
  const start = Buffer.byteLength(out);
  out +=
    'xref\n0 7\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF';
  return new TextEncoder().encode(out);
}
test('Actual PDF extraction records hash and partial scope without verifying facts', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (u) =>
    String(u).endsWith('/robots.txt')
      ? new Response('User-agent: *\nAllow: /')
      : new Response(pdf(), { headers: { 'content-type': 'application/pdf' } });
  try {
    const d = await readDocument('https://www.berlin.de/v22-pdf.pdf', { max_pdf_pages: 1 });
    assert.match(d.text, /access remains unverified/);
    assert.equal(d.metadata.total_pages, 2);
    assert.equal(d.metadata.extracted_pages, 1);
    assert.equal(d.metadata.complete, false);
    assert.match(d.metadata.bytes_sha256, /^[0-9a-f]{64}$/);
    assert.equal(d.legal_facts_verified, false);
  } finally {
    globalThis.fetch = original;
  }
});
test('Unpriced candidates obey geographic and risk filters without inventing a price', async () => {
  const { passesLandFilters } = await import('../src/core.mjs');
  const x = {
    source: 'sale',
    title: 'Baugrundstück',
    location: '10115 Berlin',
    area_m2: 500,
    price_eur: null,
    building_status: 'indicated',
    solar_status: 'needs_review',
    issues: ['Wald / Forst'],
    geo: { latitude: 52.533, longitude: 13.384 },
    expired: false,
  };
  assert.equal(passesLandFilters(x, validateSearch({ excluded_risks: ['forest'] })), false);
  assert.equal(
    passesLandFilters(x, validateSearch({ center_postal_code: '80331', radius_km: 10 })),
    false,
  );
  assert.equal(
    passesLandFilters(
      { ...x, issues: [] },
      validateSearch({ use: 'building', locality: 'Berlin' }),
    ),
    true,
  );
});
test('Search separates unknown prices and excludes minimum offers above the entire budget', async () => {
  const { searchLand } = await import('../src/sources.mjs');
  const DB = localDatabase(),
    context = { userId: 'alice', env: { DB } },
    original = globalThis.fetch;
  globalThis.fetch = async (u) =>
    new Response(
      String(u).endsWith('/robots.txt')
        ? 'User-agent: *\nAllow: /'
        : '<html><body><div class="accordion"><h2>Baugrundstück A</h2><p>Grundstücksgröße 500 m² Mindestkaufpreis 10000 EUR</p><h2>Baugrundstück B</h2><p>Grundstücksgröße 900 m² Mindestkaufpreis 30000 EUR</p></div></body></html>',
    );
  try {
    const x = await searchLand(
      {
        source: 'sale',
        public_source_ids: ['plauen'],
        public_page_budget: 1,
        include_registered_sources: false,
        use: 'building',
        record_history: false,
        refresh: true,
      },
      context,
    );
    assert.equal(x.total_matches, 0);
    assert.equal(x.unpriced_total, 1);
    assert.equal(x.unpriced_candidates[0].budget_status, 'unknown');
    assert.equal(x.unpriced_candidates[0].price_eur, null);
    assert.equal(x.unpriced_candidates[0].minimum_offer_eur, 10000);
  } finally {
    DB.close();
    globalThis.fetch = original;
  }
});

test('a source left out by the user is never asked, not even for robots.txt', async () => {
  const real = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async () => {
    asked++;
    throw new Error('kein Netz');
  };
  process.env.GROUND_SCOUT_OHNE = 'beispiel-markt.de, anderer.de';
  try {
    await assert.rejects(fetchPublic('https://www.beispiel-markt.de/liste'), {
      code: 'BLOCKED',
      message: /ausgeschaltet/,
    });
    await assert.rejects(fetchData('https://anderer.de/x'), { code: 'BLOCKED' });
    assert.equal(asked, 0);
  } finally {
    delete process.env.GROUND_SCOUT_OHNE;
    globalThis.fetch = real;
  }
});
