// Regressions from audited real sources: MCP negotiation, Mapio, LGSA, ZVG, foreign objects,
// periodic payments, commissions, routing, SQLite concurrency and repair of old projections.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { normalizeOffer, followOfferLink } from '../src/offer-policy.mjs';
import { parseOfferPage } from '../src/page-router.mjs';
import { landArea, parsePublicPage } from '../src/crawler.mjs';
import { classify, acquisitionEstimate, validateSearch, attachComparables } from '../src/core.mjs';
import { monetaryObservations, priceEvidence } from '../src/prices.mjs';
import { mediation } from '../src/intermediation.mjs';
import { underwrite } from '../src/opportunities.mjs';
import { RESALE_SCHEMA } from '../src/finance.mjs';
import { localDatabase } from '../scripts/local-db.mjs';
import {
  createSearchJob,
  runSearchJob,
  saveRecords,
  listSearchResults,
} from '../src/search-jobs.mjs';
import { repairSearch } from '../src/search-maintenance.mjs';
import { recordKey } from '../src/market-identity.mjs';
import { prepareListing, renderContext } from '../src/llm-context.mjs';
import { selectTask } from '../src/search-scheduler.mjs';
import worker from '../src/worker.mjs';

const reviewed = JSON.parse(
  readFileSync(new URL('./fixtures/reviewed-listings.json', import.meta.url), 'utf8'),
);
test('MCP 2026 discovery and initialization retain legacy negotiation and private-data authentication', async () => {
  const call = async (method, params = {}) =>
    worker.fetch(
      new Request('https://local-protocol.test/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    );
  const discovered = (await (await call('server/discover')).json()).result;
  assert.ok(discovered.supportedVersions.includes('2026-07-28'));
  assert.ok(discovered.capabilities.tools);
  for (const protocolVersion of discovered.supportedVersions)
    assert.equal(
      (await (await call('initialize', { protocolVersion })).json()).result.protocolVersion,
      protocolVersion,
    );
  assert.equal(
    (await call('tools/call', { name: 'list_land_search_jobs', arguments: {} })).status,
    401,
  );
});
test('Actual Mapio regional list produces all fifty unique object cards rather than one aggregate plot', () => {
  const p = parseOfferPage(
    readFileSync(new URL('./fixtures/mapio-index.html', import.meta.url), 'utf8'),
    'https://mapio.net/gegend-new/164723-1-3-0-a/',
  );
  assert.equal(p.parser, 'mapio_object_cards');
  assert.equal(p.page_role, 'index');
  assert.equal(p.candidates.length, 50);
  assert.equal(new Set(p.candidates.map((r) => r.source_url)).size, 50);
  assert.equal(p.candidates[0].price_eur, 390000);
  assert.equal(p.candidates[0].area_m2, 709);
  assert.ok(p.candidates.every((r) => new URL(r.source_url).pathname.startsWith('/expose/')));
  const cheap = p.candidates.find((r) => r.price_eur === 11500);
  assert.equal(cheap.area_m2, 5300);
  assert.match(cheap.title, /Landwirtschaftliche/);
  assert.notEqual(cheap.building_status, 'indicated');
});
test('A saved regional aggregate is quarantined without excluding its individual object detail', () => {
  const raw = {
    id: 'map-index',
    title: 'Grundstück kaufen in Pankow',
    source_url: 'https://mapio.net/gegend-new/164723-1-3-0-a/',
    price_eur: 11500,
    price_kind: 'asking_price',
    area_m2: 709,
    source_text:
      'Suche anpassen. Baugrundstück zum Kauf 390.000 €. Landwirtschaftliche Fläche zum Kauf 11.500 €.',
  };
  const r = normalizeOffer(raw);
  assert.equal(r.offer_quality.kind, 'index');
  assert.equal(r.price_eur, null);
  assert.equal(acquisitionEstimate(r, validateSearch({})).purchase_eur, null);
  assert.equal(
    normalizeOffer({
      ...raw,
      source_url: 'https://mapio.net/expose/one/',
      title: 'Grundstück zum Kauf',
      source_text: 'Kaufpreis 11500 EUR. Grundstück 709 m².',
    }).offer_quality.excluded_from_sale_views,
    false,
  );
});
test('Every Mapio card dossier has exact local quotations without adjoining object facts', async () => {
  const p = parseOfferPage(
    readFileSync(new URL('./fixtures/mapio-index.html', import.meta.url), 'utf8'),
    'https://mapio.net/gegend-new/164723-1-3-0-a/',
  );
  for (const r of p.candidates) {
    const { packet, source_text } = await prepareListing(r);
    for (const e of packet.evidence) assert.equal(source_text.slice(e.start, e.end), e.quote);
    assert.ok(source_text.length < 650);
    assert.equal(packet.processing.investment_verified, false);
  }
});
test('A former listing redirect to a staff directory is completed as non-offer rather than a parser failure', async () => {
  const DB = localDatabase(),
    ctx = { userId: 'redirect-test', env: { DB } },
    original = globalThis.fetch;
  globalThis.fetch = async (raw) => {
    const u = String(raw);
    if (u.includes('cloudflare-dns'))
      return Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] });
    if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    if (u.includes('/angebote/'))
      return new Response(null, { status: 302, headers: { location: '/mitarbeiter/person' } });
    return new Response('<h1>Ansprechpartner Grundstücksverkehr</h1><p>Kontakt zur Verwaltung</p>');
  };
  try {
    const j = await createSearchJob(
      { ...empty, seed_urls: ['https://municipal-redirect.de/angebote/former-property'] },
      ctx,
    );
    const r = await runSearchJob({ job_id: j.job_id, request_budget: 1 }, ctx);
    assert.equal(r.frontier.review, 0);
    assert.equal(r.frontier.error, 0);
    assert.equal(r.step.reports[0].reason, 'redirected_non_offer');
    assert.equal(r.records.total, 0);
  } finally {
    globalThis.fetch = original;
    DB.close();
  }
});
test('Actual LGSA tender is one object with separate guide value and minimum permissible offer', async () => {
  const html = readFileSync(new URL('./fixtures/lgsa-detail.html', import.meta.url), 'utf8'),
    url =
      'https://www.lgsa.de/de/grundstuecke/grundstueckdetailseite/landwirtschafts-garten-wohnbauflaeche/517-055-5-268/';
  const p = parseOfferPage(html, url),
    r = p.candidates[0];
  assert.equal(p.parser, 'lgsa_object_detail');
  assert.equal(p.candidates.length, 1);
  assert.equal(r.price_eur, null);
  assert.equal(r.price_kind, 'minimum_offer');
  assert.equal(r.minimum_offer_eur, 53900);
  assert.ok(r.price_observations.some((o) => o.kind === 'guide_value' && o.amount === 77000));
  assert.equal(r.area_m2, null);
  assert.match(r.location, /Magdeburg/);
  assert.doesNotMatch(r.location, /Große Diesdorfer/);
  assert.notEqual(r.building_status, 'indicated');
  assert.equal(r.offer_deadline, '2026-11-11');
  assert.equal(r.offer_deadline_time, '12:00');
  assert.equal(r.documents.length, 1);
  const { packet, source_text } = await prepareListing(r);
  for (const e of packet.evidence) assert.equal(source_text.slice(e.start, e.end), e.quote);
});
test('A verbal tender floor is not an attainable asking price or a negated minimum', () => {
  const r = priceEvidence(
    'Orientierungspreis in Höhe von 77.000,00 €. Gebote die unter einem Betrag von 53.900,00 Euro liegen, sind grundsätzlich nicht zuschlagsfähig.',
    null,
  );
  assert.equal(r.price_kind, 'minimum_offer');
  assert.equal(r.price_eur, null);
  assert.equal(r.minimum_offer_eur, 53900);
  assert.ok(r.price_observations.some((o) => o.kind === 'guide_value' && o.amount === 77000));
  assert.equal(
    priceEvidence('Kein Mindestgebot von 53.900 Euro festgelegt.', null).minimum_offer_eur,
    undefined,
  );
});
test('Automatic discovery omits redirected staff contacts and general law portals while keeping tenders', () => {
  assert.equal(
    followOfferLink({
      url: 'https://www.plauen.de/Verwaltung-und-Stadtrat/Verwaltung-A-Z/Lehnard.php?ModID=9&FID=3317.2206.1',
    }),
    false,
  );
  assert.equal(followOfferLink({ url: 'https://www.landesrecht-bw.de/bsbw/?query=DOKNR' }), false);
  assert.equal(
    followOfferLink({
      url: 'https://www.lgsa.de/de/grundstuecke/grundstueckdetailseite/acker/123/',
    }),
    true,
  );
});
const captured = (name) => reviewed.find((r) => r.capture_file === name).legacy_record;
const base = (over = {}) => ({
  id: 'example',
  title: 'Baugrundstück in Berlin',
  source: 'sale',
  source_url: 'https://www.kleinanzeigen.de/s-anzeige/plot/1234567890-207-1',
  price_eur: 5000,
  price_kind: 'asking_price',
  area_m2: 500,
  location: '10115 Berlin',
  source_text: 'Baugrundstück 500 m² Kaufpreis 5000 EUR',
  source_text_complete: true,
  extraction_stage: 'detail',
  issues: [],
  ...over,
});
const filters = validateSearch({ budget_eur: 20000, reserve_eur: 3000 });
const empty = {
  include_catalog: false,
  include_auctions: false,
  include_classifieds: false,
  include_discovery: false,
  discover_sitemaps: false,
};

test('Captured annual Bruchsal Erbpacht is never purchase capital or freehold solar', async () => {
  const r = normalizeOffer(captured('07-inspection.json'));
  assert.equal(r.acquisition_subject, 'leasehold');
  assert.equal(r.price_eur, null);
  assert.equal(r.price_kind, 'periodic_payment');
  assert.ok(r.periodic_payment_claims.some((o) => o.amount === 3288 && o.period === 'year'));
  assert.equal(acquisitionEstimate(r, filters).screening_total_eur, null);
  assert.notEqual(r.solar_status, 'indicated');
  const p = (await prepareListing(r, { filters })).packet;
  assert.equal(p.facts.asking_price.value, null);
  assert.equal(p.budget.screening_status, 'unknown');
  assert.match(renderContext([p]), /Erbpacht|Erbbaurecht/);
});
test('Captured Stuttgart publisher address does not put Gjakova land in Germany', () => {
  const r = normalizeOffer(captured('09-inspection.json'));
  assert.equal(r.property_country_claim, 'XK');
  assert.equal(r.germany_scope_status, 'outside_germany_claim');
  assert.equal(r.state, null);
  assert.equal(r.geo, null);
  assert.equal(r.price_eur, null);
  assert.match(r.publisher_location_claim, /Stuttgart/);
  assert.match(r.location, /Gjakova/);
});
test('Buyer origin is not parcel location, and a former derived false country can be repaired', () => {
  for (const s of [
    'Das Grundstück liegt in Berlin und ist ideal für Käufer aus Spanien.',
    'Das Grundstück liegt in Berlin und ist interessant für Käufer in Spanien.',
  ])
    assert.equal(
      normalizeOffer(base({ source_text: s + ' Kaufpreis 5000 EUR.' })).offer_quality
        .excluded_from_sale_views,
      false,
    );
  const old = base({
      source_text:
        'Das Grundstück liegt in Berlin und ist ideal für Käufer aus Spanien. Kaufpreis 5000 EUR.',
      property_country_claim: 'ES',
      property_location_basis: 'listing_location_statement',
      germany_scope_status: 'outside_germany_claim',
      publisher_location_claim: '10115 Berlin',
      location: 'Spanien · ES',
      price_eur: null,
      price_kind: 'outside_germany',
    }),
    r = normalizeOffer(old);
  assert.equal(r.property_country_claim, null);
  assert.equal(r.offer_quality.excluded_from_sale_views, false);
  assert.equal(r.location, '10115 Berlin');
  assert.equal(r.price_review_required, true);
  assert.equal(r.price_eur, null);
  assert.equal(
    normalizeOffer(base({ source_text: 'Grundstück in Spanien. Kaufpreis 5000 EUR.' }))
      .property_country_claim,
    'ES',
  );
});
test('Ancillary unit costs cannot multiply an explicitly stated total purchase price', () => {
  const r = normalizeOffer(
    base({
      price_eur: 100,
      display_price_eur_claim: 100,
      source_text: 'Baugrundstück 500 m². Kaufpreis 100 EUR. Erschließungskosten 100 EUR/m².',
    }),
  );
  assert.equal(r.price_eur, 100);
  assert.equal(r.price_kind, 'asking_price');
});
test('A garden labelled Baugrundstück only in portal category remains unknown, not indicated', () => {
  const r = normalizeOffer(captured('extra-2-inspection.json'));
  assert.equal(r.building_status, 'unknown');
  assert.equal(r.advertised_building_category_claim, true);
  assert.equal(r.permission_verified, false);
});
test('Corrected commission text clears a former contradiction flag', () => {
  const r = normalizeOffer(
    base({
      cost_review_required: true,
      source_text: 'Baugrundstück 500 m² Kaufpreis 5000 EUR. Käuferprovision: 1000 EUR.',
    }),
  );
  assert.equal(r.cost_review_required, false);
  assert.notEqual(acquisitionEstimate(r, filters).screening_total_eur, null);
});
test('Legacy quick search applies the same annual payment and foreign-object gates', async () => {
  const { searchLand } = await import('../src/sources.mjs'),
    original = globalThis.fetch;
  globalThis.fetch = async (raw) =>
    String(raw).endsWith('/robots.txt')
      ? new Response('User-agent: *\nAllow: /')
      : new Response(
          '<article data-adid="1111" data-href="/s-anzeige/annual/1111-207-1"><h2>Baugrundstück Erbpacht</h2><p>3288 €</p><span>370 m²</span><script type="application/ld+json">' +
            JSON.stringify({
              title: 'Baugrundstück Erbpacht',
              description: 'Das Grundstück wird in Erbpacht (3288 EUR p.a.) vermarktet.',
            }) +
            '</script></article>',
        );
  try {
    const r = await searchLand({
      source: 'sale',
      include_public_sources: false,
      include_registered_sources: false,
      record_history: false,
      sale_request_budget: 1,
      sale_pages: 1,
      refresh: true,
    });
    assert.equal(r.total_matches, 0);
    assert.equal(r.unpriced_total, 0);
    assert.equal(r.scanned_records, 1);
  } finally {
    globalThis.fetch = original;
  }
});
test('Ar/Ari and hectares are converted and unit prices cannot mean total price', () => {
  assert.equal(landArea('Fläche: 92 Ari'), 9200);
  assert.equal(landArea('Größe 0,5 ha'), 5000);
  assert.equal(landArea('Fläche 24 Ar'), 2400);
  assert.equal(priceEvidence('Kaufpreis 1500 EUR pro Ar', 9200).price_eur, 138000);
  assert.equal(priceEvidence('pro ari kostet 1500€', 9200).price_eur, 138000);
  assert.equal(priceEvidence('Kaufpreis 3000 EUR pro ha', 5000).price_eur, 1500);
});
test('Year/month payments and total asking price remain different claims', () => {
  assert.equal(monetaryObservations('Erbpacht (3.288 EUR p.a.)')[0].period, 'year');
  assert.equal(monetaryObservations('Pacht 250 EUR pro Monat')[0].period, 'month');
  assert.equal(priceEvidence('Preis: 200 EUR pro Jahr', 500).price_eur, null);
  assert.equal(priceEvidence('Kaufpreis 6000 EUR, Erbbauzins 200 EUR p.a.', 500).price_eur, 6000);
});
test('Captured protected meadow with no building plots is not buildable', () => {
  const r = normalizeOffer(captured('extra-1-inspection.json'));
  assert.equal(r.building_status, 'unsuitable');
  assert.ok(r.issues.some((i) => i.includes('Schutzgebiet')));
  assert.equal(r.permission_verified, false);
  assert.notEqual(normalizeOffer(captured('01-inspection.json')).building_status, 'indicated');
});
test('Negations, agricultural compound category and risk absences are handled distinctly', () => {
  for (const t of [
    'Es sind keine Baugrundstücke.',
    'Kein Bauplatz.',
    'Nicht bebaubar, kein Bauland.',
  ])
    assert.equal(classify(t).building_status, 'unsuitable');
  assert.equal(
    classify('Baugrundstück ohne Makler, keine Altlasten.').issues.some((i) =>
      i.includes('Bodenbelastung'),
    ),
    false,
  );
  assert.equal(
    classify('Grundstücksart Land-/Forstwirtschaft. Wiese.').issues.includes('Wald / Forst'),
    false,
  );
  assert.ok(
    classify('Baugrundstück in Hanglage im Außenbereich. Kein Kanalanschluss.').issues.length >= 3,
  );
});
test('Captured commission-free GHG is still brokered; fixed fees enter purchase capital', () => {
  const r = normalizeOffer(captured('03-inspection.json'));
  assert.equal(r.intermediation.broker_indicated, true);
  assert.equal(r.intermediation.commission_free_claim, true);
  assert.equal(r.intermediation.commission_percent_claim, 0);
  const fixed = normalizeOffer(
    base({
      price_eur: 9000,
      source_text: 'Baugrundstück 500 m² Kaufpreis 9000 EUR. Käuferprovision: 1.500 EUR.',
    }),
  );
  assert.equal(fixed.intermediation.commission_fixed_eur_claim, 1500);
  assert.equal(acquisitionEstimate(fixed, filters).screening_total_eur, 14835);
});
test('Commission contradictions never produce a within-budget badge', () => {
  const r = normalizeOffer(
    base({
      source_text:
        'Baugrundstück 500 m² Kaufpreis 5000 EUR. Provisionsfrei. Käuferprovision 1500 EUR.',
    }),
  );
  assert.equal(r.cost_review_required, true);
  assert.equal(acquisitionEstimate(r, filters).screening_total_eur, null);
  assert.equal(
    mediation('Verkauf direkt vom Eigentümer, keine Maklerprovision.', 'https://municipal.de/a')
      .broker_indicated,
    false,
  );
});
test('Domain router extracts one principal ad, seller evidence and actual header amount', () => {
  const html =
    '<html><h1 id="viewad-title">Baugrundstück in Hanglage</h1><div id="viewad-main-info"><span id="viewad-price">12.500 €</span><span id="viewad-locality">96346 Wallenfels</span></div><div id="viewad-details">Grundstücksfläche 813 m² Angebotsart Kaufen</div><div id="viewad-description-text">Erschlossenes Baugrundstück in Hanglage.</div><div id="viewad-imprint">GHG Gesellschaft für Haus- und Grundbesitzvermittlung mbH. Provisionsfrei.</div><article><h2>Andere Pachtparzelle</h2><p>300 m² Preis 100 EUR</p></article></html>';
  const r = parseOfferPage(html, base().source_url);
  assert.equal(r.parser, 'classified_detail_fields');
  assert.equal(r.candidates.length, 1);
  assert.equal(r.candidates[0].price_eur, 12500);
  assert.equal(r.candidates[0].area_m2, 813);
  assert.equal(r.candidates[0].intermediation.broker_indicated, true);
  assert.doesNotMatch(r.text, /Andere Pachtparzelle/);
});
test('Official ZVG URL inspection parses court valuation without parent record', () => {
  const html =
    '<table><tr><td>Objekt/Lage</td><td>Grundstück: 10115 Berlin</td></tr><tr><td>Verkehrswert</td><td>12.500,00 EUR</td></tr><tr><td>Beschreibung</td><td>Flurstück 123, 500 m²</td></tr><tr><td>Termin</td><td>20. November 2026</td></tr></table>';
  const r = parseOfferPage(
    html,
    'https://www.zvg-portal.de/index.php?button=showZvg&zvg_id=123&land_abk=be',
  ).candidates[0];
  assert.equal(r.valuation_eur, 12500);
  assert.equal(r.price_eur, null);
  assert.equal(r.source, 'auction');
  assert.equal(r.area_m2, 500);
  assert.equal(r.auction_terms_verified, false);
});
test('Actual aggregator page with empty skip anchor yields its principal object, not seven recommendations', () => {
  const html = readFileSync(
      new URL('./fixtures/zvg-aggregator-detail.html', import.meta.url),
      'utf8',
    ),
    url = 'https://zvg-finder.de/objekt/einfamilienhaus-berlin-450';
  const r = parseOfferPage(html, url);
  assert.ok(r.text.length > 1000);
  assert.equal(r.candidates.length, 1);
  assert.equal(r.candidates[0].source_url, url);
  assert.equal(r.candidates[0].valuation_eur, 498000);
  assert.equal(r.candidates[0].area_m2, 973);
  assert.equal(r.candidates[0].price_eur, null);
  assert.notEqual(r.candidates[0].acquisition_subject, 'leasehold');
});
test('Valuation and asking-price units do not overwrite or disprove each other', () => {
  assert.equal(
    priceEvidence('Preis 2147 EUR/m², Verkehrswert 498000 EUR', 973).reference_value_eur,
    498000,
  );
  assert.equal(
    priceEvidence('Verkehrswert 400000 EUR, Verkehrswert 498000 EUR', 973).price_kind,
    'ambiguous',
  );
  assert.equal(
    normalizeOffer(
      base({ source_text: 'Baugrundstück 500 m². Kein Erbbaurecht. Kaufpreis 5000 EUR.' }),
    ).offer_quality.excluded_from_sale_views,
    false,
  );
});
test('Repair quarantines aggregate legacy pages but preserves a plural-title classified object', () => {
  const p = normalizeOffer(
    base({
      title: 'Baugrundstücke & Baugebiete der LGE MV',
      source_url: 'https://www.lge-mv.de/baugrundstuecke?page=1',
    }),
  );
  assert.equal(p.offer_quality.kind, 'index');
  assert.equal(p.price_eur, null);
  assert.equal(
    normalizeOffer(base({ title: 'Grundstücke' })).offer_quality.excluded_from_sale_views,
    false,
  );
});
test('Direct official auction links discovered on another source are queued and read', async () => {
  const DB = localDatabase(),
    ctx = { userId: 'official-test', env: { DB } },
    original = globalThis.fetch;
  let officialRead = false;
  globalThis.fetch = async (raw) => {
    const u = String(raw);
    if (u.includes('cloudflare-dns'))
      return Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] });
    if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    if (u.includes('showZvg')) {
      officialRead = true;
      return new Response(
        '<table><tr><td>Objekt/Lage</td><td>Grundstück: 10115 Berlin</td></tr><tr><td>Verkehrswert</td><td>15000 EUR</td></tr><tr><td>Beschreibung</td><td>Grundstück 500 m²</td></tr></table>',
      );
    }
    return new Response(
      '<html><body><a href="https://www.zvg-portal.de/index.php?button=showZvg&amp;zvg_id=771&amp;land_abk=be">Amtliche Zwangsversteigerung</a></body></html>',
    );
  };
  try {
    const j = await createSearchJob(
      { ...empty, seed_urls: ['https://example-municipal.de/grundstuecke'], follow_external: true },
      ctx,
    );
    await runSearchJob({ job_id: j.job_id, request_budget: 3 }, ctx);
    assert.equal(officialRead, true);
    const r = await listSearchResults({ job_id: j.job_id, format: 'raw' }, ctx);
    assert.equal(r.items[0].valuation_eur, 15000);
    assert.equal(r.items[0].source, 'auction');
  } finally {
    globalThis.fetch = original;
    DB.close();
  }
});
test('Legal / advisory pages are not property advertisements; useful notices remain followable', () => {
  for (const title of [
    'Grundstücksverkehrsgesetz',
    'Ratgeber Grundstück kaufen',
    'Photovoltaik Beratung und Wissen',
  ]) {
    const p = parsePublicPage(
      '<html><main><h1>' +
        title +
        '</h1><p>Grundstück 500 m² Kaufpreis 10000 EUR. Informationen zum Verkauf.</p></main></html>',
      'https://municipal.de/recht',
    );
    assert.equal(p.candidates.length, 0);
  }
  assert.equal(
    followOfferLink({ url: 'https://municipal.de/amtsblatt/bekanntmachung-grundstueck-verkauf' }),
    true,
  );
  assert.equal(followOfferLink({ url: 'https://magazine.de/reader/grundstueck-ratgeber' }), false);
});
test('Cross-portal duplicates do not become three independent price references', () => {
  const r = base({ id: 'target', price_eur: 5000, building_status: 'indicated' }),
    aliases = [1, 2, 3].map((i) =>
      base({
        id: 'alias' + i,
        title: 'Anderer Portaltext ' + i,
        price_eur: 10000,
        building_status: 'indicated',
        source_url: 'https://portal-' + i + '.de/plot',
      }),
    );
  assert.equal(attachComparables([r, ...aliases])[0].discount, null);
});
test('Underwriting names purchase ceilings and rejects the entered excessive price', () => {
  const p = {
    ...Object.fromEntries(Object.entries(RESALE_SCHEMA.properties).map(([k, s]) => [k, s.default])),
    state: 'by',
    purchase_eur: 15000,
  };
  const r = underwrite({ parameters: p, max_stress_loss_eur: 0 });
  assert.equal(r.max_purchase_for_stress_eur, 12222.22);
  assert.equal(r.status, 'price_exceeds_scenario');
  assert.equal(r.price_satisfies_scenario, false);
  assert.equal(r.stress_loss_eur, undefined);
  assert.equal(r.capital_eur, undefined);
  assert.ok(r.actual_stress_capital_with_reserve_eur > 0);
  assert.equal(r.investment_ready, false);
});
test('Explicit documents outrank exploration; each task role receives a scheduling turn', () => {
  const kinds = ['detail', 'index', 'catalogue', 'feed', 'discovery', 'directory', 'document'],
    rows = kinds.map((role) => ({
      task_key: role,
      kind: role === 'document' ? 'pdf' : 'page',
      host: role + '.de',
      priority: 10,
      created_at: '1',
      payload: JSON.stringify({
        url: 'https://' + role + '.de/plot',
        task_role: role,
        parent_listing: role === 'detail' ? { price_eur: 5000 } : null,
      }),
    }));
  const seen = new Set(
    Array.from(
      { length: 10 },
      (_, i) =>
        selectTask(
          rows.filter((r) => r.task_key !== 'document'),
          new Map(),
          i,
        ).task_key,
    ),
  );
  for (const role of kinds.filter((x) => x !== 'document')) assert.ok(seen.has(role), role);
  const explicit = {
    ...rows.at(-1),
    payload: JSON.stringify({
      url: 'https://document.de/one.pdf',
      explicit_document_request: true,
    }),
  };
  for (let n = 0; n < 10; n++)
    assert.equal(selectTask([...rows, explicit], new Map(), n).task_key, 'document');
});
test('Bound statements and overlapping local batches are independent and atomic', async () => {
  const DB = localDatabase();
  try {
    const a = DB.prepare('SELECT ? AS v'),
      one = a.bind(1),
      two = a.bind(2);
    assert.equal((await one.first()).v, 1);
    assert.equal((await two.first()).v, 2);
    await DB.prepare('CREATE TABLE audit_tx(id INTEGER PRIMARY KEY)').run();
    await Promise.all([
      DB.batch([DB.prepare('INSERT INTO audit_tx VALUES (?)').bind(1)]),
      DB.batch([DB.prepare('INSERT INTO audit_tx VALUES (?)').bind(2)]),
    ]);
    assert.equal((await DB.prepare('SELECT count(*) AS n FROM audit_tx').first()).n, 2);
    await assert.rejects(
      DB.batch([
        DB.prepare('INSERT INTO audit_tx VALUES (3)'),
        DB.prepare('INSERT INTO audit_tx VALUES (1)'),
      ]),
    );
    assert.equal((await DB.prepare('SELECT count(*) AS n FROM audit_tx').first()).n, 2);
  } finally {
    DB.close();
  }
});
test('File SQLite tolerates an independent writer and uses WAL rather than zero-timeout locks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gs7-lock-')),
    path = join(dir, 'audit.sqlite'),
    DB = localDatabase(path);
  try {
    await DB.prepare('CREATE TABLE concurrent_write(id INTEGER PRIMARY KEY)').run();
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import {DatabaseSync} from 'node:sqlite';const d=new DatabaseSync(process.argv[1]);d.exec('BEGIN IMMEDIATE');d.exec('INSERT INTO concurrent_write VALUES(1)');console.log('locked');setTimeout(()=>{d.exec('COMMIT');d.close();},150);",
        path,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const done = new Promise((resolve, reject) => {
      let err = '';
      child.stderr.on('data', (d) => (err += d));
      child.on('error', reject);
      child.on('exit', (code) => (code ? reject(new Error(err)) : resolve()));
    });
    await new Promise((resolve) => child.stdout.once('data', resolve));
    assert.equal((await DB.prepare('SELECT count(*) AS n FROM concurrent_write').first()).n, 0);
    await DB.prepare('INSERT INTO concurrent_write VALUES(2)').run();
    await done;
    assert.equal((await DB.prepare('SELECT count(*) AS n FROM concurrent_write').first()).n, 2);
  } finally {
    DB.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('Lease busy is explicit; failed status read still releases only the current worker lease', async () => {
  const DB = localDatabase(),
    ctx = { userId: 'test', env: { DB } };
  try {
    const j = await createSearchJob(empty, ctx);
    await DB.prepare('UPDATE search_jobs SET lease_token=?,lease_until=? WHERE id=?')
      .bind('other-worker', new Date(Date.now() + 60000).toISOString(), j.job_id)
      .run();
    const busy = await runSearchJob({ job_id: j.job_id }, ctx);
    assert.equal(busy.step.reason, 'another_step_running');
    assert.equal(
      (await DB.prepare('SELECT lease_token FROM search_jobs WHERE id=?').bind(j.job_id).first())
        .lease_token,
      'other-worker',
    );
    await DB.prepare('UPDATE search_jobs SET lease_token=NULL WHERE id=?').bind(j.job_id).run();
    const prepare = DB.prepare;
    let failed = false;
    DB.prepare = (sql) => {
      if (
        !failed &&
        sql.startsWith('SELECT count(*) AS n FROM search_tasks') &&
        sql.includes('status=?')
      ) {
        failed = true;
        throw new Error('Injected finalization read failure');
      }
      return prepare(sql);
    };
    await assert.rejects(runSearchJob({ job_id: j.job_id }, ctx), /Injected finalization/);
    DB.prepare = prepare;
    assert.equal(
      (await DB.prepare('SELECT lease_token FROM search_jobs WHERE id=?').bind(j.job_id).first())
        .lease_token,
      null,
    );
  } finally {
    DB.close();
  }
});
test('Every reviewed real source produces idempotent repaired semantics and exact evidence quotes', async () => {
  for (const { legacy_record: r } of reviewed) {
    const one = normalizeOffer(r),
      two = normalizeOffer(one);
    assert.deepEqual(two, one, r.title);
    const p = (await prepareListing(one)).packet;
    for (const e of p.evidence) assert.equal(one.source_text.slice(e.start, e.end), e.quote);
    assert.equal(p.processing.investment_verified, false);
  }
});
test('Repair updates old economic projections without changing source events or snapshots', async () => {
  const DB = localDatabase(),
    ctx = { userId: 'test', env: { DB } };
  try {
    const j = await createSearchJob(empty, ctx),
      r = captured('07-inspection.json'),
      key = await recordKey(r);
    await saveRecords(j.job_id, [r], ctx);
    const old = {
      ...r,
      normalization_version: 6,
      offer_quality: { excluded_from_sale_views: false },
      price_eur: 3288,
    };
    await DB.prepare('UPDATE search_listings SET payload=?,asking_price=? WHERE listing_key=?')
      .bind(JSON.stringify(old), 3288, key)
      .run();
    const cfg = JSON.parse(
      (await DB.prepare('SELECT config FROM search_jobs WHERE id=?').bind(j.job_id).first()).config,
    );
    cfg.normalization_version = 6;
    await DB.prepare('UPDATE search_jobs SET config=? WHERE id=?')
      .bind(JSON.stringify(cfg), j.job_id)
      .run();
    const events = (await DB.prepare('SELECT payload FROM market_events ORDER BY id').all())
      .results;
    assert.equal(
      (await listSearchResults({ job_id: j.job_id, selection: 'budget' }, ctx)).status,
      'needs_repair',
    );
    await repairSearch({ job_id: j.job_id }, ctx);
    assert.equal(
      (await listSearchResults({ job_id: j.job_id, selection: 'budget' }, ctx)).total,
      0,
    );
    assert.deepEqual(
      (await DB.prepare('SELECT payload FROM market_events ORDER BY id').all()).results,
      events,
    );
  } finally {
    DB.close();
  }
});
