import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { localDatabase } from '../scripts/local-db.mjs';
import { scout } from '../src/scout.mjs';
import { marketWatchlist } from '../src/watchlist.mjs';
import { observeInventory } from '../src/market-inventory.mjs';
import { normalizeOffer } from '../src/offer-policy.mjs';
import { NORMALIZATION_VERSION } from '../src/versions.mjs';
import { parseOparlPayload, searchOparlLeads } from '../src/oparl.mjs';
import { duplicatesForRecord, detectDuplicateClusters } from '../src/duplicates.mjs';
import {
  extractParcelClaims,
  officialGeoportalLinks,
  buildParcelReferences,
} from '../src/parcels.mjs';
import { prepareListing } from '../src/llm-context.mjs';
import { listingMarkdown } from '../src/markdown-context.mjs';
import { planExploitation, exploitationStep } from '../src/exploitation.mjs';
import { saveLLMSnapshot, listLLMListings } from '../src/llm-store.mjs';
import {
  createSearchJob,
  listSearchResults,
  getSearchListing,
  exportSearchContext,
} from '../src/search-jobs.mjs';
import { saveRecords } from '../src/search-jobs/store.mjs';
import { germanTaxScenario } from '../src/tax-scenario.mjs';
import { calculateResale, RESALE_SCHEMA, AUCTION_SCHEMA, USE_SCHEMA } from '../src/finance.mjs';
import { underwrite } from '../src/opportunities.mjs';
import { calculateCashflows } from '../src/exploitation-finance.mjs';
import { sourceHealth } from '../src/source-health.mjs';
import { exportDiligenceBrief } from '../src/diligence-brief.mjs';
import { HTML } from '../src/ui.mjs';
import { MARKET_VIEW } from '../src/market-ui.mjs';
import { MARKET_CLIENT } from '../src/market-client.mjs';
import { textHash } from '../src/evidence.mjs';

const DAY_MS = 86400000;
const EMPTY_JOB = {
  include_catalog: false,
  include_auctions: false,
  include_classifieds: false,
  include_discovery: false,
  discover_sitemaps: false,
};

function withDB(fn) {
  const DB = localDatabase(':memory:');
  const alice = { userId: 'alice', env: { DB } };
  const bob = { userId: 'bob', env: { DB } };
  return Promise.resolve()
    .then(() => fn({ DB, alice, bob }))
    .finally(() => DB.close());
}

async function withMockFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = async (raw, opts) => {
    const url = String(raw);
    if (url.includes('cloudflare-dns.com')) {
      return handler(url, opts, 'dns');
    }
    return handler(url, opts, 'http');
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

function makeListing(overrides = {}) {
  return {
    id: 'listing-1',
    provider: 'Gemeinde Musterstadt',
    source: 'sale',
    source_category: 'municipality',
    source_url: 'https://www.musterstadt.de/grundstuecke/1',
    title: 'Baugrundstück am Mühlweg',
    location: '80331 München',
    state: 'by',
    area_m2: 600,
    price_eur: 18000,
    price_kind: 'asking_price',
    building_status: 'indicated',
    solar_status: 'not_indicated',
    issues: [],
    source_text:
      'Baugrundstück am Mühlweg in 80331 München. Grundstücksfläche 600 m². Kaufpreis 18.000 EUR. Gemarkung Musterhausen, Flur 2, Flurstück 123/4.',
    source_text_complete: true,
    source_text_basis: 'normalized_listing_block',
    fetched_at: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

// ============================================================================
// F1: Watchlist (src/watchlist.mjs & scout action 'watchlist')
// ============================================================================

test('F1: Watchlist detects asking_price drops, stale buckets (>=30/60/90d), and new arrivals', async () =>
  withDB(async ({ DB, alice }) => {
    const now = Date.now();
    const isoDaysAgo = (d) => new Date(now - d * DAY_MS).toISOString();

    // 1) Listing with genuine asking_price drop via market_events (20.000 -> 15.000 EUR = -25%)
    const dropRec = makeListing({
      id: 'drop-1',
      source_url: 'https://www.musterstadt.de/grundstuecke/drop-1',
      title: 'Baugrundstück Preisnachlass',
      area_m2: 350,
      price_eur: 20000,
      price_kind: 'asking_price',
      source_text:
        'Baugrundstück Preisnachlass in 80331 München. Fläche 350 m². Kaufpreis 20.000 EUR.',
      fetched_at: isoDaysAgo(40),
    });
    const firstObs = await observeInventory('job_1', dropRec, alice);
    await observeInventory(
      'job_1',
      {
        ...dropRec,
        price_eur: 15000,
        source_text:
          'Baugrundstück Preisnachlass in 80331 München. Fläche 350 m². Kaufpreis 15.000 EUR.',
        fetched_at: isoDaysAgo(1),
      },
      alice,
    );
    // Backdate first_seen to 35 days ago (30_59_tage bucket)
    await DB.prepare('UPDATE market_inventory SET first_seen=? WHERE owner_id=? AND listing_key=?')
      .bind(isoDaysAgo(35), alice.userId, firstObs.listing_key)
      .run();

    // 2) Listing with asking_price drop via market_observations (25.000 -> 22.500 EUR = -10%)
    const obsDropRec = makeListing({
      id: 'drop-obs',
      source_url: 'https://www.musterstadt.de/grundstuecke/drop-obs',
      title: 'Solarfläche mit Beobachtungssenkung',
      building_status: 'unknown',
      solar_status: 'indicated',
      price_eur: 22500,
      price_kind: 'asking_price',
      source_text:
        'Freiflächen-PV Solarfläche mit Beobachtungssenkung in 80331 München. Fläche 600 m². Kaufpreis 22.500 EUR.',
      fetched_at: isoDaysAgo(2),
    });
    const obsInv = await observeInventory('job_1', obsDropRec, alice);
    await DB.prepare(
      'INSERT INTO market_observations (id, owner_id, listing_id, source_url, fingerprint, payload, observed_at) VALUES (?,?,?,?,?,?,?)',
    )
      .bind(
        'obs_prev_1',
        alice.userId,
        obsDropRec.id,
        obsDropRec.source_url,
        'fp-obs-1',
        JSON.stringify(normalizeOffer({ ...obsDropRec, price_eur: 25000 })),
        isoDaysAgo(65),
      )
      .run();
    // Backdate first_seen to 65 days ago (60_89_tage bucket)
    await DB.prepare('UPDATE market_inventory SET first_seen=? WHERE owner_id=? AND listing_key=?')
      .bind(isoDaysAgo(65), alice.userId, obsInv.listing_key)
      .run();

    // 3) Long-running >= 90 days listing (forest/unsuitable for solar or building, no price drop)
    const oldRec = makeListing({
      id: 'old-95',
      source_url: 'https://www.musterstadt.de/grundstuecke/old-95',
      title: 'Langläufer Waldfläche 95',
      area_m2: 350,
      building_status: 'unknown',
      price_eur: 19000,
      price_kind: 'asking_price',
      source_text: 'Waldfläche Flurstück 95 in 80331 München. Fläche 350 m². Kaufpreis 19.000 EUR.',
      fetched_at: isoDaysAgo(95),
    });
    const oldInv = await observeInventory('job_1', oldRec, alice);
    await DB.prepare('UPDATE market_inventory SET first_seen=? WHERE owner_id=? AND listing_key=?')
      .bind(isoDaysAgo(95), alice.userId, oldInv.listing_key)
      .run();

    // 4) New arrival (2 days ago, < 30 days)
    const newRec = makeListing({
      id: 'new-2',
      source_url: 'https://www.musterstadt.de/grundstuecke/new-2',
      title: 'Frischer Zugang Baugrundstück',
      price_eur: 14000,
      price_kind: 'asking_price',
      fetched_at: isoDaysAgo(2),
    });
    const newInv = await observeInventory('job_1', newRec, alice);
    await DB.prepare('UPDATE market_inventory SET first_seen=? WHERE owner_id=? AND listing_key=?')
      .bind(isoDaysAgo(2), alice.userId, newInv.listing_key)
      .run();

    const wl = await scout(
      {
        action: 'watchlist',
        parameters: { stale_days: 30, since: isoDaysAgo(7), format: 'markdown' },
      },
      alice,
    );
    assert.equal(wl.status, 'ok');
    assert.equal(wl.sale_confirmed, false);
    assert.equal(wl.undervaluation_verified, false);
    assert.equal(wl.investment_ready, false);
    assert.equal(wl.market_complete, false);

    assert.equal(wl.counts.price_drops, 2);
    assert.equal(wl.price_drops[0].listing_key, firstObs.listing_key);
    assert.equal(wl.price_drops[0].initial_asking_price_eur, 20000);
    assert.equal(wl.price_drops[0].latest_asking_price_eur, 15000);
    assert.equal(wl.price_drops[0].price_drop_eur, 5000);
    assert.equal(wl.price_drops[0].price_drop_percent, 25);
    assert.equal(wl.price_drops[0].sale_confirmed, false);
    assert.equal(wl.price_drops[0].undervaluation_verified, false);

    assert.equal(wl.price_drops[1].listing_key, obsInv.listing_key);
    assert.equal(wl.price_drops[1].price_drop_eur, 2500);
    assert.equal(wl.price_drops[1].price_drop_percent, 10);

    // Stale buckets
    assert.deepEqual(wl.counts.stale_buckets, {
      '30_59_tage': 1,
      '60_89_tage': 1,
      '90+_tage': 1,
    });
    assert.equal(wl.long_running.length, 3);
    assert.equal(wl.long_running[0].bucket, '90+_tage');
    assert.equal(wl.long_running[1].bucket, '60_89_tage');
    assert.equal(wl.long_running[2].bucket, '30_59_tage');
    assert.ok(
      wl.long_running.every(
        (x) => x.sale_confirmed === false && x.undervaluation_verified === false,
      ),
    );

    // New arrivals since 7 days ago: only newRec (2d)
    assert.equal(wl.new_arrivals.length, 1);
    assert.equal(wl.new_arrivals[0].listing_key, newInv.listing_key);
    assert.equal(wl.new_arrivals[0].sale_confirmed, false);
    assert.equal(wl.new_arrivals[0].undervaluation_verified, false);

    // Markdown output
    assert.match(wl.text, /# Watchlist/);
    assert.match(wl.text, /Baugrundstück Preisnachlass/);
    assert.match(wl.text, /sale_confirmed: false/);

    // Filters: use='solar' & stale_days=60 excludes unsuitable Waldfläche (95d) and keeps obsDropRec (65d)
    const filtered = await marketWatchlist(
      { use: 'solar', min_drop_percent: 5, stale_days: 60, format: 'json' },
      alice,
    );
    assert.ok(filtered.price_drops.some((x) => x.listing_key === obsInv.listing_key));
    assert.equal(filtered.long_running.length, 1);
    assert.equal(filtered.long_running[0].listing_key, obsInv.listing_key);

    // Filter: use='building' strictly excludes pure solar plot obsDropRec
    const buildingOnly = await marketWatchlist(
      { use: 'building', min_drop_percent: 5, format: 'json' },
      alice,
    );
    assert.equal(buildingOnly.counts.price_drops, 1);
    assert.equal(buildingOnly.price_drops[0].listing_key, firstObs.listing_key);
  }));

test('F1: Watchlist excludes ambiguous, non-asking, periodic, review-required listings and enforces owner isolation', async () =>
  withDB(async ({ DB, alice, bob }) => {
    const now = Date.now();
    const t1 = new Date(now - 20 * DAY_MS).toISOString();
    const t2 = new Date(now - 1 * DAY_MS).toISOString();

    // Helper to insert a 2-event price change directly for testing watchlist exclusions
    const seedTwoEvents = async (ctx, keySeed, prevPayload, currPayload, postNormFlags = {}) => {
      const key = await textHash(keySeed);
      const prevNorm = normalizeOffer(prevPayload);
      const currNorm = { ...normalizeOffer(currPayload), ...postNormFlags };
      await DB.prepare(
        'INSERT INTO market_inventory (owner_id,listing_key,payload,origin,fingerprint,first_seen,last_seen,last_source_at,last_job_id,sightings,change_count) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      )
        .bind(
          ctx.userId,
          key,
          JSON.stringify(currNorm),
          'retrieved',
          'fp-' + keySeed,
          t1,
          t2,
          t2,
          'job_1',
          2,
          1,
        )
        .run();
      await DB.prepare(
        'INSERT INTO market_events (id,owner_id,listing_key,job_id,event_type,origin,source_at,received_at,fingerprint,payload) VALUES (?,?,?,?,?,?,?,?,?,?)',
      )
        .bind(
          'ev1-' + keySeed,
          ctx.userId,
          key,
          'job_1',
          'first_seen',
          'retrieved',
          t1,
          t1,
          'fp1',
          JSON.stringify(prevNorm),
        )
        .run();
      await DB.prepare(
        'INSERT INTO market_events (id,owner_id,listing_key,job_id,event_type,origin,source_at,received_at,fingerprint,payload) VALUES (?,?,?,?,?,?,?,?,?,?)',
      )
        .bind(
          'ev2-' + keySeed,
          ctx.userId,
          key,
          'job_1',
          'source_change_claim',
          'retrieved',
          t2,
          t2,
          'fp2',
          JSON.stringify(currNorm),
        )
        .run();
      return key;
    };

    // 1. Ambiguous unit
    await seedTwoEvents(
      alice,
      'ambiguous',
      makeListing({
        source_url: 'https://www.musterstadt.de/a',
        price_eur: 20000,
        price_kind: 'asking_price',
      }),
      makeListing({
        source_url: 'https://www.musterstadt.de/a',
        price_eur: 10000,
        price_kind: 'asking_price',
        price_unit_ambiguous: true,
      }),
    );

    // 2. Non-asking court_valuation / auction
    await seedTwoEvents(
      alice,
      'auction',
      makeListing({
        source: 'auction',
        source_url: 'https://www.zvg-portal.de/a1',
        price_eur: null,
        valuation_eur: 30000,
        price_kind: 'court_valuation',
      }),
      makeListing({
        source: 'auction',
        source_url: 'https://www.zvg-portal.de/a1',
        price_eur: null,
        valuation_eur: 20000,
        price_kind: 'court_valuation',
      }),
    );

    // 3. Non-asking minimum_offer
    await seedTwoEvents(
      alice,
      'minoffer',
      makeListing({
        source_url: 'https://www.musterstadt.de/m1',
        price_eur: 20000,
        price_kind: 'minimum_offer',
      }),
      makeListing({
        source_url: 'https://www.musterstadt.de/m1',
        price_eur: 12000,
        price_kind: 'minimum_offer',
      }),
    );

    // 4. Periodic payment only
    await seedTwoEvents(
      alice,
      'periodic',
      makeListing({
        source_url: 'https://www.musterstadt.de/p1',
        price_eur: 2000,
        price_kind: 'asking_price',
      }),
      makeListing({
        source_url: 'https://www.musterstadt.de/p1',
        price_eur: 1000,
        price_kind: 'asking_price',
      }),
      { periodic_price_only: true },
    );

    // 5. Price review required
    await seedTwoEvents(
      alice,
      'review',
      makeListing({
        source_url: 'https://www.musterstadt.de/r1',
        price_eur: 20000,
        price_kind: 'asking_price',
      }),
      makeListing({
        source_url: 'https://www.musterstadt.de/r1',
        price_eur: 14000,
        price_kind: 'asking_price',
      }),
      { price_review_required: true },
    );

    // 6. Bob's genuine drop (must NOT leak to Alice)
    await seedTwoEvents(
      bob,
      'bob-drop',
      makeListing({
        source_url: 'https://www.musterstadt.de/bob1',
        title: 'Bobs exklusiver Preisrückgang',
        price_eur: 30000,
        price_kind: 'asking_price',
      }),
      makeListing({
        source_url: 'https://www.musterstadt.de/bob1',
        title: 'Bobs exklusiver Preisrückgang',
        price_eur: 15000,
        price_kind: 'asking_price',
      }),
    );

    const aliceWl = await marketWatchlist({ format: 'json' }, alice);
    assert.equal(aliceWl.counts.inventory_scanned, 5);
    assert.equal(aliceWl.counts.price_drops, 0);
    assert.equal(aliceWl.price_drops.length, 0);
    assert.ok(aliceWl.counts.excluded_ambiguous_or_unconfirmed_from_drops >= 4);
    assert.equal(aliceWl.sale_confirmed, false);
    assert.equal(aliceWl.undervaluation_verified, false);
    assert.equal(aliceWl.investment_ready, false);

    // Bob sees his own genuine drop
    const bobWl = await marketWatchlist({ format: 'json' }, bob);
    assert.equal(bobWl.counts.inventory_scanned, 1);
    assert.equal(bobWl.counts.price_drops, 1);
    assert.equal(bobWl.price_drops[0].title, 'Bobs exklusiver Preisrückgang');
    assert.equal(bobWl.price_drops[0].price_drop_eur, 15000);
    assert.equal(bobWl.price_drops[0].price_drop_percent, 50);

    // Legacy normalization_version triggers needs_repair
    await DB.prepare(
      "UPDATE market_inventory SET payload=json_set(payload,'$.normalization_version', ?) WHERE owner_id=?",
    )
      .bind(NORMALIZATION_VERSION - 1, bob.userId)
      .run();
    const needsRepair = await marketWatchlist({ format: 'json' }, bob);
    assert.equal(needsRepair.status, 'needs_repair');
    assert.equal(needsRepair.requires_normalization, true);
    assert.equal(needsRepair.sale_confirmed, false);
    assert.equal(needsRepair.undervaluation_verified, false);
    assert.equal(needsRepair.investment_ready, false);
  }));

// ============================================================================
// F2: OParl Municipal Agenda Adapter (src/oparl.mjs & scout action 'oparl_leads')
// ============================================================================

test('F2: OParl adapter paginates meetings/papers/agendaItems, separates Bauland vs Solar, enforces non-offer invariants', async () => {
  const page1 = {
    data: [
      {
        id: 'https://ris-ok.example-gemeinde.de/oparl/meeting/10',
        type: 'https://schema.oparl.org/1.1/Meeting',
        name: 'Gemeinderatssitzung Oktober 2026',
        start: '2026-10-15T18:00:00+02:00',
        agendaItem: [
          {
            id: 'https://ris-ok.example-gemeinde.de/oparl/agendaitem/101',
            type: 'https://schema.oparl.org/1.1/AgendaItem',
            name: 'TOP 4: Grundstücksverkauf im Wohnbaugebiet Am Mühlbach',
            reference: 'VO/2026/041',
            web: 'https://ris-ok.example-gemeinde.de/vorlage/41',
          },
          {
            id: 'https://ris-ok.example-gemeinde.de/oparl/agendaitem/102',
            type: 'https://schema.oparl.org/1.1/AgendaItem',
            // Contains both Bebauungsplan (building) and Sondergebiet Photovoltaik / Freiflächen-PV (solar) -> MUST classify as solar only!
            name: 'TOP 5: Bebauungsplan Sondergebiet Photovoltaik / Freiflächen-PV Nord',
            reference: 'VO/2026/042',
          },
          {
            id: 'https://ris-ok.example-gemeinde.de/oparl/agendaitem/103',
            type: 'https://schema.oparl.org/1.1/AgendaItem',
            name: 'TOP 6: Vergabeverfahren',
            consultation: {
              paper: {
                id: 'https://ris-ok.example-gemeinde.de/oparl/paper/200',
                type: 'https://schema.oparl.org/1.1/Paper',
                name: 'Vergabe von Baugrundstücken im Erbbaurecht',
                mainFile: {
                  accessUrl: 'https://ris-ok.example-gemeinde.de/files/vergabe.pdf',
                },
              },
            },
          },
          {
            id: 'https://ris-ok.example-gemeinde.de/oparl/agendaitem/104',
            type: 'https://schema.oparl.org/1.1/AgendaItem',
            name: 'TOP 7: Haushaltssatzung und Feuerwehrbedarfsplan',
          },
        ],
      },
    ],
    links: {
      next: 'https://ris-ok.example-gemeinde.de/oparl/meetings?page=2',
    },
  };

  const page2 = {
    data: [
      {
        id: 'https://ris-ok.example-gemeinde.de/oparl/paper/301',
        type: 'https://schema.oparl.org/1.1/Paper',
        name: 'Aufstellungsbeschluss Solarpark / Agri-PV Ostfeld',
        date: '2026-10-20',
      },
    ],
  };

  // Unit check for parseOparlPayload
  const parsedBuildingOnly = parseOparlPayload(page1, 'https://ris-ok.example-gemeinde.de/oparl', {
    use: 'building',
  });
  assert.equal(parsedBuildingOnly.building_leads.length, 2);
  assert.equal(parsedBuildingOnly.solar_leads.length, 0);

  const parsedSolarOnly = parseOparlPayload(page1, 'https://ris-ok.example-gemeinde.de/oparl', {
    use: 'solar',
  });
  assert.equal(parsedSolarOnly.solar_leads.length, 1);
  assert.equal(parsedSolarOnly.building_leads.length, 0);

  await withMockFetch(
    async (url, _opts, kind) => {
      if (kind === 'dns') return Response.json({ Answer: [{ type: 1, data: '93.184.216.34' }] });
      if (url === 'https://ris-ok.example-gemeinde.de/robots.txt') {
        return new Response('User-agent: *\nAllow: /', {
          headers: { 'content-type': 'text/plain' },
        });
      }
      if (url === 'https://ris-ok.example-gemeinde.de/oparl/meetings?page=1') {
        return Response.json(page1);
      }
      if (url === 'https://ris-ok.example-gemeinde.de/oparl/meetings?page=2') {
        return Response.json(page2);
      }
      return new Response('Not Found', { status: 404 });
    },
    async () => {
      const res = await scout(
        {
          action: 'oparl_leads',
          parameters: {
            endpoint_url: 'https://ris-ok.example-gemeinde.de/oparl/meetings?page=1',
            use: 'all',
            max_pages: 5,
            format: 'markdown',
          },
        },
        {},
      );
      assert.equal(res.status, 'ok');
      assert.equal(res.pages_fetched, 2);
      assert.equal(res.lead_type, 'municipal_agenda_lead');
      assert.equal(res.not_an_offer, true);
      assert.equal(res.sale_confirmed, false);
      assert.equal(res.investment_ready, false);
      assert.equal(res.total_leads, 4);
      assert.equal(res.building_leads.length, 2);
      assert.equal(res.solar_leads.length, 2);

      for (const lead of res.leads) {
        assert.equal(lead.lead_type, 'municipal_agenda_lead');
        assert.equal(lead.not_an_offer, true);
        assert.equal(lead.price_eur, null);
        assert.equal(lead.price_kind, 'not_applicable');
        assert.equal(lead.budget_fit, false);
        assert.equal(lead.sale_confirmed, false);
        assert.equal(lead.investment_ready, false);
        assert.equal(lead.legal_facts_verified, false);
        assert.equal(lead.property_applicability_verified, false);
      }
      assert.match(res.text, /not_an_offer: true/);
      assert.match(res.text, /Bauland- & Grundstücks-Frühindikatoren \(2\)/);
      assert.match(res.text, /Freiflächen-PV \/ Solar-Frühindikatoren \(2\)/);

      // Filtered use='solar'
      const solarOnly = await searchOparlLeads({
        endpoint_url: 'https://ris-ok.example-gemeinde.de/oparl/meetings?page=1',
        use: 'solar',
        format: 'json',
      });
      assert.equal(solarOnly.building_leads.length, 0);
      assert.equal(solarOnly.solar_leads.length, 2);
    },
  );
});

test('F2: OParl enforces SSRF protection and robots.txt respect via mocked fetch', async () => {
  for (const blockedUrl of [
    'http://example-gemeinde.de/oparl/meetings',
    'https://localhost/oparl/meetings',
    'https://127.0.0.1/oparl/meetings',
    'https://10.0.0.5/oparl/meetings',
    'https://192.168.1.10/oparl/meetings',
    'https://metadata.google.internal/computeMetadata/v1/',
  ]) {
    await assert.rejects(
      () => searchOparlLeads({ endpoint_url: blockedUrl }),
      /Öffentliche HTTPS-Adresse|Lokale, interne und IP-Adressen/,
    );
  }

  // Private IP returned via DNS (DoH) must be blocked
  await withMockFetch(
    async (_url, _opts, kind) => {
      if (kind === 'dns') return Response.json({ Answer: [{ type: 1, data: '10.20.30.40' }] });
      throw new Error('HTTP must not be reached for private DNS target');
    },
    async () => {
      await assert.rejects(
        () =>
          searchOparlLeads({
            endpoint_url: 'https://ris-private-dns.example-gemeinde.de/oparl/meetings',
            robots_policy: 'observe',
          }),
        /keine ausschließlich öffentliche Zieladresse/,
      );
    },
  );

  // robots.txt Disallow blocks with robots_policy: 'respect'
  let oparlEndpointCalled = false;
  await withMockFetch(
    async (url, _opts, kind) => {
      if (kind === 'dns') return Response.json({ Answer: [{ type: 1, data: '93.184.216.34' }] });
      if (url === 'https://ris-deny.example-gemeinde.de/robots.txt') {
        return new Response('User-agent: *\nDisallow: /oparl/', {
          headers: { 'content-type': 'text/plain' },
        });
      }
      oparlEndpointCalled = true;
      return Response.json({ data: [] });
    },
    async () => {
      await assert.rejects(
        () =>
          searchOparlLeads({
            endpoint_url: 'https://ris-deny.example-gemeinde.de/oparl/meetings',
            robots_policy: 'respect',
          }),
        /robots\.txt/,
      );
      assert.equal(oparlEndpointCalled, false);
    },
  );
});

// ============================================================================
// F3: Cross-Portal Duplicate & Cluster Detection
// ============================================================================

test('F3: Duplicate detection matches cross-portal by PLZ + area + parcel/title without auto-merging', async () => {
  const municipalDirect = normalizeOffer(
    makeListing({
      id: 'mun-1',
      market_listing_key: 'k_mun_1',
      provider: 'Stadt Musterhausen',
      source_url: 'https://www.musterhausen.de/ausschreibung/flst-42',
      title: 'Baugrundstück Siedlungsweg',
      location: '90402 Nürnberg',
      state: 'by',
      area_m2: 650,
      price_eur: 45000,
      source_text:
        'Direktverkauf ohne Makler. 90402 Nürnberg, Gemarkung Musterhausen, Flur 5, Flurstück 42/1, Fläche 650 m², Kaufpreis 45.000 EUR.',
    }),
  );
  const brokerCrossPortal = normalizeOffer(
    makeListing({
      id: 'brk-1',
      market_listing_key: 'k_brk_1',
      provider: 'Immobilien Makler AG',
      source_url: 'https://www.makler-portal.de/expose/999',
      title: 'Attraktive Parzelle im Neubaugebiet',
      location: '90402 Nürnberg',
      state: 'by',
      area_m2: 660, // within 5% / 15 m² tolerance
      price_eur: 52000,
      source_text:
        'Maklerprovision 3,57 %. 90402 Nürnberg, Gemarkung Musterhausen, Flur 5, Flurstück 42/1, ca. 660 m², Kaufpreis 52.000 EUR.',
    }),
  );
  const differentPostal = normalizeOffer(
    makeListing({
      id: 'other-plz',
      market_listing_key: 'k_other_plz',
      source_url: 'https://www.anderes-portal.de/1',
      location: '10115 Berlin',
      state: 'be',
      area_m2: 650,
      source_text: 'Gemarkung Musterhausen, Flur 5, Flurstück 42/1, 650 m².',
    }),
  );

  // Title similarity match without parcel numbers
  const titleA = normalizeOffer(
    makeListing({
      id: 't-a',
      market_listing_key: 'k_t_a',
      source_url: 'https://portal-a.de/obj/1',
      title: 'Sonniges Eckgrundstück Birkenallee Südausrichtung',
      location: '50667 Köln',
      state: 'nw',
      area_m2: 500,
      source_text: 'Sonniges Eckgrundstück Birkenallee Südausrichtung in 50667 Köln, 500 m².',
    }),
  );
  const titleB = normalizeOffer(
    makeListing({
      id: 't-b',
      market_listing_key: 'k_t_b',
      source_url: 'https://portal-b.de/obj/2',
      title: 'Eckgrundstück Birkenallee Südausrichtung ruhige Straße',
      location: '50667 Köln',
      state: 'nw',
      area_m2: 508,
      source_text: 'Eckgrundstück Birkenallee Südausrichtung ruhige Straße in 50667 Köln, 508 m².',
    }),
  );

  const dupMun = duplicatesForRecord(municipalDirect, [
    municipalDirect,
    brokerCrossPortal,
    differentPostal,
  ]);
  assert.equal(dupMun.identity_verified, false);
  assert.equal(dupMun.direct_vs_broker_hint, true);
  assert.equal(dupMun.possible_duplicate_keys.length, 1);
  assert.equal(dupMun.possible_duplicate_keys[0].listing_key, 'k_brk_1');
  assert.equal(dupMun.possible_duplicate_keys[0].cross_portal, true);
  assert.equal(dupMun.possible_duplicate_keys[0].direct_vs_broker, true);
  assert.equal(dupMun.possible_duplicate_keys[0].identity_verified, false);
  assert.equal(dupMun.possible_duplicate_keys[0].auto_merged, false);

  const clusters = detectDuplicateClusters([titleA, titleB, differentPostal]);
  assert.equal(clusters.size, 3);
  assert.equal(clusters.get('k_t_a').possible_duplicate_keys.length, 1);
  assert.equal(clusters.get('k_t_a').possible_duplicate_keys[0].listing_key, 'k_t_b');
  assert.equal(clusters.get('k_other_plz').possible_duplicate_keys.length, 0);
});

test('F3: Duplicate hints surface in listSearchResults, getSearchListing dossier & Markdown output', async () =>
  withDB(async ({ alice }) => {
    const job = await createSearchJob({ ...EMPTY_JOB, title: 'Duplikat-Test' }, alice);
    const directRec = makeListing({
      id: 'mun-dir',
      provider: 'Stadt Musterstadt',
      source_url: 'https://www.musterstadt.de/verkauf/parzelle-7',
      title: 'Baugrundstück am Kirchplatz',
      location: '80331 München',
      state: 'by',
      area_m2: 600,
      price_eur: 16000,
      source_text:
        'Direktverkauf durch Stadt Musterstadt. 80331 München. Gemarkung Musterhausen, Flur 2, Flurstück 77/2. Fläche 600 m². Kaufpreis 16.000 EUR.',
    });
    const brokerRec = makeListing({
      id: 'brk-copy',
      provider: 'TopMakler GmbH',
      source_url: 'https://www.topmakler-beispiel.de/inserat/77',
      title: 'Provisionspflichtiges Grundstück Kirchplatz',
      location: '80331 München',
      state: 'by',
      area_m2: 605,
      price_eur: 19500,
      source_text:
        'Maklercourtage 3,57 %. 80331 München. Gemarkung Musterhausen, Flur 2, Flurstück 77/2. Fläche 605 m². Kaufpreis 19.500 EUR.',
    });

    await saveRecords(job.job_id, [directRec, brokerRec], alice);

    // Neither record is auto-merged
    const results = await listSearchResults({ job_id: job.job_id, limit: 20 }, alice);
    assert.equal(results.total, 2);
    assert.equal(results.items[0].possible_duplicate_keys.length, 1);
    assert.equal(results.items[0].direct_vs_broker_hint, true);
    assert.equal(results.items[1].possible_duplicate_keys.length, 1);
    assert.equal(results.items[1].direct_vs_broker_hint, true);

    const key = results.items[0].market_listing_key;
    const jsonDossier = await getSearchListing(
      { job_id: job.job_id, listing_key: key, format: 'dossier' },
      alice,
    );
    assert.equal(jsonDossier.packet.duplicate_hints.identity_verified, false);
    assert.equal(jsonDossier.packet.duplicate_hints.direct_vs_broker_hint, true);
    assert.equal(jsonDossier.packet.duplicate_hints.possible_duplicate_keys.length, 1);

    const mdDossier = await getSearchListing(
      { job_id: job.job_id, listing_key: key, format: 'markdown' },
      alice,
    );
    assert.match(mdDossier.text, /Mögliche Duplikate \(Identität ungeprüft, kein Auto-Merge/);
    assert.match(mdDossier.text, /Direktangebot neben Maklerinserat möglich/);

    const exported = await exportSearchContext(
      { job_id: job.job_id, format: 'markdown', detail: 'dossier' },
      alice,
    );
    assert.match(exported.text, /Mögliche Duplikate \(Identität ungeprüft, kein Auto-Merge/);
  }));

// ============================================================================
// F4: Parcel/Gemarkung Extractor & Official Geoportal Deeplinks
// ============================================================================

test('F4: Parcel extractor handles single and multiple Flurstücke as unverified source_claim', () => {
  const multi = extractParcelClaims(
    'Grundstück in Gemarkung Neustadt, Flur 3, Flurstücke 101/2, 102 und 103/4 sowie Gemarkung Altdorf, Flur 1, Flurstück 55.',
  );
  assert.equal(multi.status, 'source_claim');
  assert.equal(multi.parcel_identity_verified, false);
  assert.equal(multi.count, 4);
  assert.deepEqual(
    multi.items.map((x) => ({ gmkg: x.gemarkung, flur: x.flur, flst: x.flurstueck })),
    [
      { gmkg: 'Neustadt', flur: '3', flst: '101/2' },
      { gmkg: 'Neustadt', flur: '3', flst: '102' },
      { gmkg: 'Neustadt', flur: '3', flst: '103/4' },
      { gmkg: 'Altdorf', flur: '1', flst: '55' },
    ],
  );
  for (const item of multi.items) {
    assert.equal(item.status, 'source_claim');
    assert.equal(item.parcel_identity_verified, false);
  }

  const none = extractParcelClaims('Schöne Wiese ohne Katasterangabe');
  assert.equal(none.status, 'not_observed');
  assert.equal(none.count, 0);
  assert.equal(none.parcel_identity_verified, false);
});

test('F4: Official geoportal links include state-specific portals + federal portals with read_only=true', () => {
  const expectedByState = {
    br: 'brandenburgviewer',
    by: 'bayernatlas',
    nw: 'tim_online_nrw',
    sn: 'sachsen_atlas',
    rp: 'geoportal_rp',
  };
  for (const [state, portalId] of Object.entries(expectedByState)) {
    const links = officialGeoportalLinks({ state, postal_code: '12345', location: 'Musterort' });
    const ids = links.map((l) => l.id);
    assert.ok(ids.includes(portalId), `Expected ${portalId} for state ${state}`);
    assert.ok(ids.includes('boris_d'));
    assert.ok(ids.includes('bfn_schutzgebiete'));
    assert.ok(ids.includes('bfg_hochwasser'));
    for (const link of links) {
      assert.equal(link.read_only, true);
      assert.equal(link.property_applicability_verified, false);
      assert.equal(link.query_hint, '12345 Musterort');
    }
  }
  const bbAliasLinks = officialGeoportalLinks({ state: 'bb', location: 'Potsdam' });
  assert.ok(bbAliasLinks.some((l) => l.id === 'brandenburgviewer' && l.state === 'br'));
  assert.ok(bbAliasLinks.some((l) => l.id === 'boris_bb' && l.state === 'br'));
  assert.ok(!bbAliasLinks.some((l) => l.state === 'bb'));

  const refs = buildParcelReferences({
    state: 'by',
    location: '80331 München',
    source_text: 'Gemarkung Schwabing, Flur 4, Flurstück 88/1.',
  });
  assert.equal(refs.status, 'source_claim');
  assert.equal(refs.parcel_identity_verified, false);
  assert.equal(refs.extracted_parcels.length, 1);
  assert.ok(refs.geoportal_links.some((g) => g.id === 'bayernatlas'));
});

test('F4: parcel_references appear in prepareListing, Markdown dossiers, and planExploitation', async () =>
  withDB(async ({ alice }) => {
    const rec = makeListing({
      state: 'nw',
      location: '50667 Köln',
      source_text:
        'Baugrundstück in 50667 Köln. Gemarkung Altstadt, Flur 12, Flurstücke 401/2 und 402. Kaufpreis 18.000 EUR. Fläche 600 m².',
    });
    const { packet } = await prepareListing(rec);
    assert.equal(packet.parcel_references.status, 'source_claim');
    assert.equal(packet.parcel_references.parcel_identity_verified, false);
    assert.equal(packet.parcel_references.extracted_parcels.length, 2);
    assert.ok(packet.parcel_references.geoportal_links.some((g) => g.id === 'tim_online_nrw'));
    assert.ok(packet.parcel_references.geoportal_links.some((g) => g.id === 'boris_d'));

    const md = listingMarkdown(packet);
    assert.match(md, /Flurstücksangaben \(Behauptung, ungeprüft\):/);
    assert.match(md, /Flurstück 401\/2/);
    assert.match(md, /TIM-online NRW/);

    const snap = await saveLLMSnapshot(
      [rec],
      {
        filters: { budget_eur: 20000, reserve_eur: 0 },
        sources: [{ provider: 'Test', status: 'ok', records: 1 }],
        coverage_notes: [],
      },
      alice,
    );
    const listed = await listLLMListings({ snapshot_id: snap.id, limit: 5 }, alice);
    const key = listed.items[0].listing_key;

    const plan = await planExploitation({ snapshot_id: snap.id, listing_key: key }, alice);
    assert.equal(plan.parcel_references.parcel_identity_verified, false);
    assert.equal(plan.parcel_references.extracted_parcels.length, 2);
    assert.ok(plan.parcel_references.geoportal_links.some((g) => g.id === 'tim_online_nrw'));

    const step = await exploitationStep(
      { snapshot_id: snap.id, listing_key: key, step_id: 'identify_parcel' },
      alice,
    );
    assert.equal(step.parcel_references.extracted_parcels.length, 2);
  }));

// ============================================================================
// F5: German Tax & Holding-Period Scenario Helper
// ============================================================================

test('F5: § 23 EStG 1.000-EUR-Freigrenze (NOT Freibetrag), >=120m holding period, and 3-Objekt-Grenze', () => {
  // 999 EUR within 10y -> below Freigrenze (assuming no other gains)
  const under = germanTaxScenario({
    profit_eur: 999,
    holding_months: 24,
    marginal_income_tax_percent: 42,
    prior_private_sales_5y: 0,
  });
  assert.equal(under.tax_advice, false);
  assert.equal(under.tax_verified, false);
  assert.equal(under.estg_23.freigrenze_eur, 1000);
  assert.equal(under.estg_23.freigrenze_is_not_freibetrag, true);
  assert.equal(under.estg_23.within_10_year_window, true);
  assert.equal(under.estg_23.within_freigrenze_assuming_no_other_gains, true);
  assert.equal(under.estg_23.taxable_profit_scenario_eur, 0);
  assert.equal(under.estg_23.estimated_tax_eur, 0);

  // 1.000 EUR within 10y -> FULL 1.000 EUR taxable (42% = 420 EUR)!
  const atLimit = germanTaxScenario({
    profit_eur: 1000,
    holding_months: 24,
    marginal_income_tax_percent: 42,
    prior_private_sales_5y: 0,
  });
  assert.equal(atLimit.estg_23.within_freigrenze_assuming_no_other_gains, false);
  assert.equal(atLimit.estg_23.status, 'within_10y_full_profit_taxable_scenario');
  assert.equal(atLimit.estg_23.taxable_profit_scenario_eur, 1000);
  assert.equal(atLimit.estg_23.estimated_tax_eur, 420);

  // >= 120 months holding period -> outside 10y private window (when below 3-object limit)
  const outside10y = germanTaxScenario({
    profit_eur: 15000,
    holding_months: 120,
    marginal_income_tax_percent: 42,
    prior_private_sales_5y: 0,
  });
  assert.equal(outside10y.estg_23.within_10_year_window, false);
  assert.equal(outside10y.estg_23.status, 'outside_10y_private_window_unverified');
  assert.equal(outside10y.estg_23.taxable_profit_scenario_eur, 0);
  assert.equal(outside10y.estg_23.estimated_tax_eur, 0);

  // 3-Objekt-Grenze: prior_private_sales_5y = 2 -> at_3_object_threshold (2+1 = 3)
  const atThree = germanTaxScenario({
    profit_eur: 5000,
    holding_months: 120,
    marginal_income_tax_percent: 42,
    prior_private_sales_5y: 2,
  });
  assert.equal(atThree.three_object_rule.projected_sales_5y, 3);
  assert.equal(atThree.three_object_rule.risk_status, 'at_3_object_threshold');

  // prior_private_sales_5y = 3 -> elevated_above_3_object_limit EVEN FOR >= 120 months!
  const aboveThreeLongHold = germanTaxScenario({
    profit_eur: 10000,
    holding_months: 144,
    marginal_income_tax_percent: 42,
    prior_private_sales_5y: 3,
  });
  assert.equal(aboveThreeLongHold.three_object_rule.projected_sales_5y, 4);
  assert.equal(aboveThreeLongHold.three_object_rule.risk_status, 'elevated_above_3_object_limit');
  assert.equal(aboveThreeLongHold.estg_23.within_10_year_window, false);
  assert.equal(aboveThreeLongHold.estg_23.status, 'outside_10y_estg23_but_commercial_risk');
  assert.equal(aboveThreeLongHold.estg_23.taxable_profit_scenario_eur, 10000);
  assert.equal(aboveThreeLongHold.estg_23.estimated_tax_eur, 4200);
});

test('F5: Tax scenario integrates into calculateResale, underwrite, and calculateCashflows preserving 0%-tax warnings', () => {
  // calculateResale with 0% reserve + marginal rate + prior sales
  const resale = calculateResale({
    purchase_eur: 10000,
    sale_eur: 20000,
    state: 'by',
    budget_eur: 20000,
    reserve_eur: 2000,
    holding_months: 18,
    income_tax_reserve_percent: 0,
    marginal_income_tax_percent: 42,
    prior_private_sales_5y: 2,
  });
  assert.equal(resale.tax_advice, false);
  assert.equal(resale.tax_verified, false);
  assert.equal(resale.tax_assessment_verified, false);
  assert.equal(resale.tax_scenario.three_object_rule.risk_status, 'at_3_object_threshold');
  assert.ok(resale.tax_scenario.estg_23.estimated_tax_eur > 0);
  assert.ok(resale.notes.some((n) => n.includes('Es ist keine Einkommensteuerreserve angesetzt.')));

  // underwrite with explicit parameters
  const explicitResaleParams = {
    purchase_eur: 10000,
    sale_eur: 20000,
    state: 'by',
    acquisition_type: 'purchase',
    budget_eur: 25000,
    reserve_eur: 2000,
    purchase_broker_percent: 0,
    purchase_fee_percent: 2,
    purchase_fee_min_eur: 750,
    other_purchase_costs_eur: 0,
    remaining_rights_cost_eur: 0,
    improvement_eur: 0,
    holding_months: 12,
    monthly_costs_eur: 25,
    loan_eur: 0,
    annual_interest_percent: 6,
    loan_setup_eur: 0,
    sale_broker_percent: 0,
    sale_fixed_costs_eur: 500,
    income_tax_reserve_percent: 0,
    target_net_profit_eur: 3000,
    stress_sale_discount_percent: 20,
    stress_extra_months: 12,
    stress_extra_costs_eur: 1000,
    marginal_income_tax_percent: 42,
    prior_private_sales_5y: 3,
  };
  const uw = underwrite({ parameters: explicitResaleParams, max_stress_loss_eur: 0 });
  assert.equal(uw.tax_advice, false);
  assert.equal(uw.tax_verified, false);
  assert.equal(uw.tax_scenario.three_object_rule.risk_status, 'elevated_above_3_object_limit');
  assert.match(uw.text, /Steuer- & Haltedauer-Szenariohinweise/);

  // calculateCashflows with income_tax=0 flow + tax_context
  const cf = calculateCashflows({
    budget_eur: 20000,
    reserve_eur: 2000,
    discount_rate_percent: 5,
    base_date: '2026-01-01',
    flows: [
      { id: 'p1', date: '2026-01-01', category: 'purchase', amount_eur: -10000, note: 'Kaufpreis' },
      { id: 't1', date: '2026-01-15', category: 'transfer_tax', amount_eur: -350, note: 'GrESt' },
      {
        id: 'f1',
        date: '2026-01-15',
        category: 'acquisition_fees',
        amount_eur: -750,
        note: 'Notar',
      },
      { id: 'h1', date: '2026-12-01', category: 'holding', amount_eur: -200, note: 'Grundsteuer' },
      {
        id: 'sc1',
        date: '2027-01-01',
        category: 'selling_costs',
        amount_eur: -500,
        note: 'Verkauf',
      },
      {
        id: 'it1',
        date: '2027-01-01',
        category: 'income_tax',
        amount_eur: 0,
        note: 'Explizite 0-Annahme',
      },
      { id: 's1', date: '2027-01-01', category: 'sale_proceeds', amount_eur: 16000, note: 'Erlös' },
    ],
    not_applicable: [
      { category: 'due_diligence', reason: 'Keine externen Gutachten beauftragt' },
      { category: 'development', reason: 'Reiner Wiederverkauf ohne Bauleistung' },
      { category: 'operation', reason: 'Kein laufender Betrieb geplant' },
      { category: 'disposal_costs', reason: 'Keine Entsorgungskosten im Modell' },
    ],
    tax_context: {
      holding_months: 12,
      marginal_income_tax_percent: 42,
      prior_private_sales_5y: 3,
    },
  });
  assert.equal(cf.status, 'scenario_complete');
  assert.equal(cf.tax_advice, false);
  assert.equal(cf.tax_verified, false);
  assert.equal(cf.tax_assessment_verified, false);
  assert.equal(cf.tax_scenario.three_object_rule.risk_status, 'elevated_above_3_object_limit');
  assert.ok(
    cf.warnings.some((w) =>
      w.includes(
        'Steuerzahlung 0 ist eine explizite Szenarioannahme, keine festgestellte Steuerfreiheit.',
      ),
    ),
  );
});

// ============================================================================
// F6: Source/Adapter Health Monitor (src/source-health.mjs & scout 'source_health')
// ============================================================================

test('F6: Source health aggregates rates, zero_hit_pages, health_status, Markdown table, and owner isolation', async () =>
  withDB(async ({ DB, alice, bob }) => {
    const aliceJob = await createSearchJob({ ...EMPTY_JOB, title: 'Alice Health' }, alice);
    const bobJob = await createSearchJob({ ...EMPTY_JOB, title: 'Bob Health' }, bob);

    const addTask = async (ctx, jobId, taskKey, host, kind, status, report, updatedAt) => {
      await DB.prepare(
        'INSERT INTO search_tasks (job_id,owner_id,task_key,url,host,kind,status,priority,payload,report,attempts,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      )
        .bind(
          jobId,
          ctx.userId,
          taskKey,
          `https://${host}/${taskKey}`,
          host,
          kind,
          status,
          50,
          '{}',
          report ? JSON.stringify(report) : null,
          1,
          updatedAt,
          updatedAt,
        )
        .run();
    };

    // Host 1: healthy (2 done, 1 zero-hit)
    await addTask(
      alice,
      aliceJob.job_id,
      't1',
      'www.gemeinde-gesund.de',
      'page',
      'done',
      { records: 4 },
      '2026-12-01T10:00:00Z',
    );
    await addTask(
      alice,
      aliceJob.job_id,
      't2',
      'www.gemeinde-gesund.de',
      'page',
      'done',
      { records: 0 },
      '2026-12-02T12:00:00Z',
    );

    // Host 2: degraded (1 done, 1 error -> 50% badRatio with done > 0)
    await addTask(
      alice,
      aliceJob.job_id,
      't3',
      'www.portal-wacklig.de',
      'geojson',
      'done',
      { candidates: 2 },
      '2026-12-01T08:00:00Z',
    );
    await addTask(
      alice,
      aliceJob.job_id,
      't4',
      'www.portal-wacklig.de',
      'geojson',
      'error',
      { error: 'HTTP 502' },
      '2026-12-02T09:00:00Z',
    );

    // Host 3: blocked_or_failing (0 done, 2 blocked, 1 review)
    await addTask(
      alice,
      aliceJob.job_id,
      't5',
      'www.gesperrt.de',
      'classified',
      'blocked',
      { error: 'HTTP 403' },
      '2026-12-01T09:00:00Z',
    );
    await addTask(
      alice,
      aliceJob.job_id,
      't6',
      'www.gesperrt.de',
      'classified',
      'blocked',
      { error: 'robots.txt' },
      '2026-12-01T09:05:00Z',
    );
    await addTask(
      alice,
      aliceJob.job_id,
      't7',
      'www.gesperrt.de',
      'classified',
      'review',
      { reason: 'unreadable' },
      '2026-12-01T09:10:00Z',
    );

    // Bob's task (must not appear in Alice's health report)
    await addTask(
      bob,
      bobJob.job_id,
      'tb1',
      'www.bobs-geheime-quelle.de',
      'page',
      'done',
      { records: 10 },
      '2026-12-03T10:00:00Z',
    );

    const report = await scout(
      { action: 'source_health', parameters: { job_id: aliceJob.job_id, format: 'markdown' } },
      alice,
    );
    assert.equal(report.status, 'ok');
    assert.equal(report.market_complete, false);
    assert.equal(report.summary.total_tasks, 7);
    assert.equal(report.summary.total_sources, 3);
    assert.equal(report.summary.done, 3);
    assert.equal(report.summary.blocked, 2);
    assert.equal(report.summary.error, 1);
    assert.equal(report.summary.review, 1);
    assert.equal(report.summary.zero_hit_pages, 1);

    const byHost = Object.fromEntries(report.sources.map((s) => [s.host, s]));
    assert.equal(byHost['www.gemeinde-gesund.de'].health_status, 'healthy');
    assert.equal(byHost['www.gemeinde-gesund.de'].success_rate_percent, 100);
    assert.equal(byHost['www.gemeinde-gesund.de'].zero_hit_pages, 1);
    assert.equal(byHost['www.gemeinde-gesund.de'].last_success_at, '2026-12-02T12:00:00Z');

    assert.equal(byHost['www.portal-wacklig.de'].health_status, 'degraded');
    assert.equal(byHost['www.portal-wacklig.de'].error_rate_percent, 50);

    assert.equal(byHost['www.gesperrt.de'].health_status, 'blocked_or_failing');
    assert.equal(byHost['www.gesperrt.de'].blocked_rate_percent, 66.7);
    assert.equal(byHost['www.gesperrt.de'].review_rate_percent, 33.3);
    assert.equal(byHost['www.gesperrt.de'].last_success_at, null);

    // Markdown table check
    assert.match(report.text, /\| Host \| Adapter\/Typ \| Status \|/);
    assert.match(report.text, /\| www\.gesperrt\.de \| classified \| blocked_or_failing \|/);
    assert.doesNotMatch(report.text, /bobs-geheime-quelle/);

    // Owner isolation on job_id
    await assert.rejects(
      () => sourceHealth({ job_id: bobJob.job_id }, alice),
      /Eigener Suchlauf nicht gefunden/,
    );
  }));

// ============================================================================
// F7: Markdown Due-Diligence Inquiry & Checklist Export
// ============================================================================

test('F7: Diligence brief builds checklist, unread docs, geoportal links, drafts, and enforces manual-only invariants + owner isolation', async () =>
  withDB(async ({ alice, bob }) => {
    const job = await createSearchJob({ ...EMPTY_JOB, title: 'Alice Prüfung' }, alice);
    const rec = makeListing({
      id: 'sol-dil-1',
      state: 'rp',
      location: '55116 Mainz',
      building_status: 'indicated',
      solar_status: 'needs_review',
      issues: ['Zufahrt über Feldweg unklar', 'Altlastenverdacht'],
      conflicts: [{ field: 'area_m2', old_value: 1100, new_value: 1200 }],
      documents: [
        { title: 'Bebauungsplan-Entwurf PDF', url: 'https://www.mainz.de/bplan.pdf' },
        { title: 'Impressum', url: 'https://www.mainz.de/impressum' },
      ],
      source_text:
        'Acker/Solarfläche in 55116 Mainz. Gemarkung Mainz-Nord, Flur 7, Flurstück 212/3. Fläche 1200 m². Kaufpreis 18.000 EUR. Zufahrt über Feldweg unklar.',
    });
    await saveRecords(job.job_id, [rec], alice);
    const list = await listSearchResults({ job_id: job.job_id }, alice);
    const listingKey = list.items[0].market_listing_key;

    const brief = await scout(
      {
        action: 'diligence_brief',
        parameters: {
          job_id: job.job_id,
          listing_key: listingKey,
          recipient_role: 'all',
          sender_placeholder: 'Max Mustermann <max@example.invalid>',
        },
      },
      alice,
    );

    assert.equal(brief.status, 'ok');
    assert.equal(brief.manual_human_action_only, true);
    assert.equal(brief.automated_contact_disabled, true);
    assert.equal(brief.message_sent, false);
    assert.equal(brief.investment_ready, false);
    assert.equal(brief.legal_facts_verified, false);
    assert.equal(brief.property_applicability_verified, false);

    // Checklist contains core + solar unknowns
    const checkIds = brief.checklist.map((c) => c.id);
    assert.ok(checkIds.includes('ownership'));
    assert.ok(checkIds.includes('building_permission'));
    assert.ok(checkIds.includes('solar_permission'));
    assert.ok(checkIds.includes('grid_connection'));

    // Unread docs (general_information like Impressum filtered out if categorized, bplan PDF included)
    assert.ok(brief.unread_documents.some((d) => d.url.includes('bplan.pdf')));
    assert.ok(brief.parcel_references.geoportal_links.some((g) => g.id === 'geoportal_rp'));

    // 3 copyable drafts for municipality, building_authority, seller
    assert.deepEqual(
      brief.drafts.map((d) => d.recipient_role),
      ['municipality', 'building_authority', 'seller'],
    );
    for (const d of brief.drafts) {
      assert.ok(d.body.includes('Max Mustermann <max@example.invalid>'));
      if (d.recipient_role !== 'seller') {
        assert.ok(d.body.includes('Flurstück 212/3'));
      } else {
        assert.ok(d.body.includes('Gemarkung, Flur, Flurstück'));
      }
    }
    assert.match(brief.text, /Flurstück 212\/3/);

    assert.match(brief.text, /manual_human_action_only: true/);
    assert.match(brief.text, /## 1\. Offene Pflichtprüfungen/);
    assert.match(brief.text, /## 2\. Erkannte Risiken & Widersprüche/);
    assert.match(brief.text, /## 3\. Verlinkte ungelesene Anlagen/);
    assert.match(brief.text, /## 4\. Amtliche Geoportale/);
    assert.match(brief.text, /## 5\. Kopierbare Anfrageentwürfe/);

    // Filter single recipient role
    const muniOnly = await exportDiligenceBrief(
      { job_id: job.job_id, listing_key: listingKey, recipient_role: 'municipality' },
      alice,
    );
    assert.equal(muniOnly.drafts.length, 1);
    assert.equal(muniOnly.drafts[0].recipient_role, 'municipality');

    // Owner isolation
    await assert.rejects(
      () => exportDiligenceBrief({ job_id: job.job_id, listing_key: listingKey }, bob),
      /Eigener Suchlauf nicht gefunden/,
    );
  }));

// ============================================================================
// F8: Direct Handoff /market -> Calculator & /exploitation UI Contract
// ============================================================================

test('F8: HTML, MARKET_VIEW and MARKET_CLIENT expose handoff buttons and safe calculator routing', () => {
  // Static UI contract checks
  for (const label of ['Watchlist', 'Quellengesundheit']) {
    assert.ok(MARKET_VIEW.includes(label), `MARKET_VIEW missing button "${label}"`);
    assert.ok(HTML.includes(label), `HTML missing button "${label}"`);
  }
  for (const label of ['Prüf- & Anfragebrief', 'In Rechner öffnen', 'In Verwertung öffnen']) {
    assert.ok(MARKET_CLIENT.includes(label), `MARKET_CLIENT missing card button "${label}"`);
    assert.ok(HTML.includes(label), `HTML missing card button "${label}"`);
  }
  assert.ok(MARKET_CLIENT.includes("action:'freeze_listing'"));
  assert.ok(MARKET_CLIENT.includes('openExploitation('));

  // Execute marketHandoffToCalculator in an isolated sandbox to verify runtime routing invariants
  const calls = { setFields: [], views: [], toasts: [] };
  const schemas = {
    calculate_land_use: { inputSchema: USE_SCHEMA },
    calculate_auction: { inputSchema: AUCTION_SCHEMA },
    calculate_resale: { inputSchema: RESALE_SCHEMA },
  };
  const sandbox = {
    $: (id) =>
      id === 'market-budget'
        ? { value: '25000' }
        : id === 'market-reserve'
          ? { value: '3000' }
          : {
              value: '',
              disabled: false,
              textContent: '',
              innerHTML: '',
              classList: { toggle() {} },
            },
    tool: (name) => schemas[name],
    setFields: (schema, prefix, values) => calls.setFields.push({ schema, prefix, values }),
    view: (name) => calls.views.push(name),
    toast: (msg) => calls.toasts.push(msg),
    enums: {},
    esc: (s) => String(s),
    money: (n) => String(n),
    num: (n) => String(n),
    safeLink: (u) => u,
    api: async () => ({}),
    download: () => {},
    URL,
    Blob: class {},
    document: { createElement: () => ({ click() {} }), querySelectorAll: () => [] },
    setTimeout,
  };
  vm.runInNewContext(MARKET_CLIENT, sandbox);

  // 1) Auction listing -> routes ONLY to calculate_auction; NEVER sets purchase_eur from valuation_eur
  calls.setFields.length = 0;
  calls.views.length = 0;
  sandbox.marketHandoffToCalculator({
    source: 'auction',
    state: 'by',
    area_m2: 1200,
    valuation_eur: 45000,
    asking_price_eur: null,
    price_kind: 'court_valuation',
  });
  assert.deepEqual(calls.views, ['auction']);
  const auctionCall = calls.setFields.find((c) => c.prefix === 'auction');
  assert.ok(auctionCall, 'Expected setFields for auction');
  assert.equal(auctionCall.values.valuation_eur, 45000);
  assert.equal(auctionCall.values.state, 'by');
  assert.equal(Object.hasOwn(auctionCall.values, 'purchase_eur'), false);
  assert.equal(Object.hasOwn(auctionCall.values, 'cash_bid_eur'), false);
  assert.equal(
    calls.setFields.some((c) => c.prefix === 'resale'),
    false,
  );

  // 2) Sale listing with confirmed asking_price -> sets purchase_eur in resale
  calls.setFields.length = 0;
  calls.views.length = 0;
  sandbox.marketHandoffToCalculator({
    source: 'sale',
    state: 'nw',
    area_m2: 600,
    asking_price_eur: 15000,
    price_kind: 'asking_price',
  });
  assert.deepEqual(calls.views, ['resale']);
  const resaleConfirmed = calls.setFields.find((c) => c.prefix === 'resale');
  assert.ok(resaleConfirmed);
  assert.equal(resaleConfirmed.values.purchase_eur, 15000);
  assert.equal(resaleConfirmed.values.state, 'nw');
  assert.equal(resaleConfirmed.values.acquisition_type, 'purchase');

  // 3) Sale listing with non-asking price_kind (e.g. minimum_offer / guide_value / ambiguous) -> MUST NOT set purchase_eur
  for (const badKind of ['minimum_offer', 'guide_value', 'ambiguous', 'unknown']) {
    calls.setFields.length = 0;
    calls.views.length = 0;
    sandbox.marketHandoffToCalculator({
      source: 'sale',
      state: 'sn',
      area_m2: 700,
      asking_price_eur: 12000,
      valuation_eur: 30000,
      price_kind: badKind,
    });
    assert.deepEqual(calls.views, ['resale']);
    const resaleUnconfirmed = calls.setFields.find((c) => c.prefix === 'resale');
    assert.ok(resaleUnconfirmed);
    assert.equal(
      Object.hasOwn(resaleUnconfirmed.values, 'purchase_eur'),
      false,
      `purchase_eur must NOT be set for price_kind=${badKind}`,
    );
  }
});
