import test from 'node:test';
import assert from 'node:assert/strict';
import { localDatabase } from '../scripts/local-db.mjs';
import {
  createSearchJob,
  getSearchTasks,
  listSearchResults,
  runSearchJob,
  saveRecords,
} from '../src/search-jobs.mjs';
import { rankTasks } from '../src/search-scheduler.mjs';
import { bimaPage, auctionDetail, salesPage, classifiedDetail } from '../src/adapters.mjs';
import { classify, parseAuctions, parseSales } from '../src/core.mjs';
import { areaEvidence, sumParcelAreas } from '../src/prices.mjs';
import {
  propertyGeography,
  developerPackageEvidence,
  ddrOwnershipTrapEvidence,
} from '../src/offer-semantics.mjs';
import { offerQuality, normalizeOffer } from '../src/offer-policy.mjs';
import { duplicatesForRecord } from '../src/duplicates.mjs';
import { searchOparlLeads, parseOparlPayload } from '../src/oparl.mjs';
import { fetchPublic } from '../src/network.mjs';
import { readDocument } from '../src/crawler.mjs';
import { auctions } from '../src/sources.mjs';
import { parseOfferPage } from '../src/page-router.mjs';
import { zollCategoryPage, zollDetailPage, ZOLL_CATEGORIES } from '../src/zoll-adapter.mjs';
import { vebegListPage, vebegAwardedPricesPage, VEBEG_GROUPS } from '../src/vebeg-adapter.mjs';
import { evaluateInvestmentModel, calculateIRR } from '../src/investment-models.mjs';
import { runTool } from '../src/tools.mjs';
import { scout } from '../src/scout.mjs';

const NOW = '2026-10-15T10:00:00.000Z';

async function withMockFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, opts) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(raw);
    if (u.hostname === 'cloudflare-dns.com' || u.hostname === 'dns.google') {
      return Response.json({ Answer: [{ type: 1, data: '93.184.216.34' }] });
    }
    return handler(raw, opts);
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

function pdfWithText(text) {
  const escaped = text
    .split('')
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code >= 0xe000 && code <= 0xf8ff) {
        return '\\' + ((code >> 6) & 7) + ((code >> 3) & 7) + (code & 7);
      }
      return ch.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    })
    .join('');
  // Encode UTF-16BE BOM hex string in PDF when PUA glyphs exist so pdf.js extracts exact Unicode codepoints.
  const hex =
    'FEFF' +
    [...text].map((ch) => ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()).join('');
  const stream = `BT /F1 12 Tf 50 700 Td <${hex}> Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /CustomPUA /Encoding /Identity-H /DescendantFonts [6 0 R] >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /CustomPUA /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const start = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += String(off).padStart(10, '0') + ' 00000 n \n';
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  void escaped;
  return Buffer.from(out, 'latin1');
}

// ============================================================================
// P0 Tests
// ============================================================================

test('P0.1: createSearchJob respects default_enabled: false, sets ZVG priority 10 & obj types, classified_categories, and skips default kip.net directory seeds', async () => {
  const DB = localDatabase();
  const ctx = { userId: 'alice', env: { DB } };
  try {
    await runTool(
      'save_land_crawl_source',
      {
        name: 'Deaktivierte eigene Quelle',
        url: 'https://example.org/disabled-source',
        enabled: false,
      },
      ctx,
    );
    await runTool(
      'save_land_crawl_source',
      {
        name: 'Aktive eigene Quelle',
        url: 'https://example.org/enabled-source',
        enabled: true,
      },
      ctx,
    );

    const job = await createSearchJob(
      {
        filters: { state: 'by' },
        include_open_data: false,
        include_discovery: false,
        include_auctions: true,
        include_catalog: true,
        include_classifieds: true,
        zvg_obj_types: ['9', '10', '14'],
        classified_categories: ['land', 'garage_buy', 'equipment'],
      },
      ctx,
    );

    const allTasks = (await getSearchTasks({ job_id: job.job_id, limit: 100 }, ctx)).tasks;
    const urls = allTasks.map((t) => t.url);

    // Default_enabled: false sources (zoll, bima, court_loerrach, sib, zeitz, zoll_trailer, vebeg_1070) must NOT be queued
    assert.ok(!urls.some((u) => u.includes('zoll-auktion.de')));
    assert.ok(!urls.some((u) => u.includes('vebeg.de')));
    assert.ok(!urls.some((u) => u.includes('bundesimmobilien.de')));
    assert.ok(!urls.some((u) => u.includes('disabled-source')));
    assert.ok(urls.some((u) => u.includes('enabled-source')));

    // No default kip.net/<region> directory seeds unless source_ids includes 'kip'
    assert.ok(!urls.some((u) => /^https:\/\/www\.kip\.net\/bayern$/i.test(u)));

    // ZVG task has priority 10 and zvg_obj_types in payload
    const zvgRow = await DB.prepare(
      "SELECT priority, payload FROM search_tasks WHERE job_id=? AND kind='zvg'",
    )
      .bind(job.job_id)
      .first();
    assert.equal(zvgRow.priority, 10);
    assert.deepEqual(JSON.parse(zvgRow.payload).zvg_obj_types, ['9', '10', '14']);

    // Classifieds include garage_buy and equipment robots-allowed paths
    assert.ok(urls.some((u) => u.includes('/s-garage-lagerraum/garage-kaufen/k0c197')));
    assert.ok(urls.some((u) => u.includes('/s-garage-lagerraum/stellplatz-kaufen/k0c197')));
    assert.ok(urls.some((u) => u.includes('/s-anhaenger/k0')));
    assert.ok(urls.some((u) => u.includes('/s-baumaschinen/k0')));

    // Explicit source_ids=['kip', 'zoll_trailer'] queues kip.net/<region> and zoll_trailer
    const explicitJob = await createSearchJob(
      {
        filters: { state: 'by' },
        include_open_data: false,
        include_discovery: false,
        include_auctions: false,
        include_classifieds: false,
        source_ids: ['kip', 'zoll_trailer'],
      },
      ctx,
    );
    const explicitUrls = (
      await getSearchTasks({ job_id: explicitJob.job_id, limit: 100 }, ctx)
    ).tasks.map((t) => t.url);
    assert.ok(explicitUrls.some((u) => u === 'https://www.kip.net/bayern'));
    assert.ok(explicitUrls.some((u) => u.includes('zoll-auktion.de/auktion/kategorie/')));
  } finally {
    DB.close();
  }
});

test('P0.2: rankTasks enables exploration on index preferred role, doubles crowding penalty, and lowers directory utility to 2', () => {
  const rows = [
    {
      task_key: 'dir',
      kind: 'page',
      host: 'dir.example',
      priority: 10,
      created_at: '2026-01-01',
      payload: JSON.stringify({ url: 'https://dir.example/index', task_role: 'directory' }),
    },
    {
      task_key: 'novel_index',
      kind: 'page',
      host: 'novel.example',
      priority: 10,
      created_at: '2026-01-01',
      payload: JSON.stringify({ url: 'https://novel.example/list', task_role: 'index' }),
    },
  ];
  // requestNumber = 2 => cycle[2] = 'index' => exploration MUST be active
  const ranked = rankTasks(rows, new Map(), 2, 'adaptive');
  const novel = ranked.find((r) => r.task_key === 'novel_index');
  const dir = ranked.find((r) => r.task_key === 'dir');
  assert.equal(novel.scheduling.mode, 'exploration');
  // 2000 (preferred) + 200 (exploration && novel) + 35 (utility) - 1.25 (prio/8) = 2233.75
  assert.ok(novel.score > 2200);
  // directory utility = 2 + 200 (novel exploration) - 1.25 = 200.75
  assert.ok(Math.abs(dir.score - 200.75) < 0.01);

  // Verify crowding = 8 * log1p(requests) on visited host
  const stats = new Map([['novel.example', { requests: 20, unique: 0, qualified: 0 }]]);
  const crowded = rankTasks([rows[1]], stats, 2, 'adaptive')[0];
  const expected = 2000 + 35 - 8 * Math.log1p(20) - 10 / 8;
  assert.ok(Math.abs(crowded.score - expected) < 0.01);
});

test('P0.3: selection=budget retains ZVG auctions within budget while keeping source separated', async () => {
  const DB = localDatabase();
  const ctx = { userId: 'alice', env: { DB } };
  try {
    const job = await createSearchJob(
      {
        filters: { budget_eur: 20000, reserve_eur: 0 },
        include_catalog: false,
        include_open_data: false,
        include_auctions: false,
        include_classifieds: false,
        include_discovery: false,
      },
      ctx,
    );
    await saveRecords(
      job.job_id,
      [
        {
          id: 'zvg:by:1',
          title: 'Baugrundstück ZVG passend',
          source: 'auction',
          provider: 'ZVG-Portal · Justiz',
          source_url: 'https://www.zvg-portal.de/index.php?button=showZvg&zvg_id=1&land_abk=by',
          state: 'by',
          location: '80331 München',
          price_eur: null,
          valuation_eur: 15000,
          price_kind: 'court_valuation',
          area_m2: 400,
          fetched_at: NOW,
          source_text: 'Baugrundstück 400 m² Verkehrswert: 15.000 EUR',
          issues: [],
        },
        {
          id: 'zvg:by:2',
          title: 'Baugrundstück ZVG zu teuer',
          source: 'auction',
          provider: 'ZVG-Portal · Justiz',
          source_url: 'https://www.zvg-portal.de/index.php?button=showZvg&zvg_id=2&land_abk=by',
          state: 'by',
          location: '80331 München',
          price_eur: null,
          valuation_eur: 35000,
          price_kind: 'court_valuation',
          area_m2: 700,
          fetched_at: NOW,
          source_text: 'Baugrundstück 700 m² Verkehrswert: 35.000 EUR',
          issues: [],
        },
        {
          id: 'sale:by:3',
          title: 'Baugrundstück Kauf passend',
          source: 'sale',
          provider: 'Gemeinde',
          source_url: 'https://www.berlin.de/sale-3',
          state: 'by',
          location: '80331 München',
          price_eur: 12000,
          price_kind: 'asking_price',
          area_m2: 350,
          fetched_at: NOW,
          source_text: 'Baugrundstück 350 m² Kaufpreis: 12.000 EUR',
          issues: [],
        },
      ],
      ctx,
      false,
    );
    const budget = await listSearchResults({ job_id: job.job_id, selection: 'budget' }, ctx);
    assert.equal(budget.total, 2);
    const auctionHit = budget.items.find((i) => i.source === 'auction');
    const saleHit = budget.items.find((i) => i.source === 'sale');
    assert.ok(auctionHit);
    assert.equal(auctionHit.valuation_eur, 15000);
    assert.equal(auctionHit.asking_price_eur, null);
    assert.ok(saleHit);
    assert.equal(saleHit.asking_price_eur, 12000);
  } finally {
    DB.close();
  }
});

test('P0.4: bimaPage flags auction/Startpreis/Mindestgebot/diia/dga as minimum_offer with duplicate_family_key', () => {
  const res = bimaPage(
    {
      meta: { offset: 0, total: 2 },
      data: [
        {
          id: 'a1',
          attributes: {
            offer_id: 'BIMA-1234.GG1',
            title: 'Baugrundstück Versteigerung über diia.de',
            property_type: 'buy_site',
            commercialization_type: 'BUY',
            display_price: 9500,
            display_price_attribute_name: 'start_price',
            description_note: 'Startpreis im Auktionsverfahren, Auktionslimit 9.500 EUR',
          },
        },
        {
          id: 'a2',
          attributes: {
            offer_id: 'BIMA-1234.GG2',
            title: 'Gewerbefläche Festpreis',
            property_type: 'business_site',
            commercialization_type: 'BUY',
            display_price: 15000,
            display_price_attribute_name: 'purchase_price',
            description_note: 'Direktverkauf Grundstück',
          },
        },
      ],
    },
    'https://apis.bundesimmobilien.de/immo/real_estate_offers/search?offset=0',
    { id: 'bima', name: 'BImA' },
    NOW,
  );
  assert.equal(res.candidates.length, 2);
  const [auc, fixed] = res.candidates;
  assert.equal(auc.price_eur, null);
  assert.equal(auc.minimum_offer_eur, 9500);
  assert.equal(auc.price_kind, 'minimum_offer');
  assert.equal(auc.duplicate_family_key, 'BIMA-1234');
  assert.ok(auc.issues.some((i) => /Kein Festpreis/.test(i)));
  assert.equal(fixed.price_eur, 15000);
  assert.equal(fixed.duplicate_family_key, 'BIMA-1234');
});

test('P0.5: sumParcelAreas, Grundbuch::, &#128;, <p>-wrapped Verkehrswert in €:, and solo ZVG garage tagging', async () => {
  const areaRes = sumParcelAreas(
    'Flurstück: 428 m²: 1.500; Flurstück: 429 407 qm; Flurstück: 430 5,56 Ar; Flurstück: 431 0,5 ha',
  );
  // 1500 + 407 + 556 + 5000 = 7463
  assert.equal(areaRes.area_m2, 7463);
  assert.equal(areaRes.area_observations.length, 4);

  const zvgDetailHtml = `
    <html><body><table>
      <tr><td>Amtsgericht:</td><td>Amtsgericht Leipzig</td></tr>
      <tr><td>Aktenzeichen:</td><td>0070 K 0029/2025</td></tr>
      <tr><td>Objekt/Lage:</td><td>Baugrundstück: Musterweg 4, 04109 Leipzig</td></tr>
      <tr><td>Grundbuch::</td><td><p>Blatt 12, Flurstück: 428 m²: 1.500</p><p>Flurstück: 429 407 qm</p></td></tr>
      <tr><td>Verkehrswert in &#128;:</td><td><p>22.000,00</p></td></tr>
      <tr><td>Termin:</td><td>Mittwoch, 14. Oktober 2026, 10:00 Uhr</td></tr>
    </table></body></html>`;
  const detail = auctionDetail(
    zvgDetailHtml,
    {
      id: 'zvg:sn:55',
      title: 'Grundstück',
      source: 'auction',
      provider: 'ZVG-Portal · Justiz',
      source_url: 'https://www.zvg-portal.de/index.php?button=showZvg&zvg_id=55&land_abk=sn',
      state: 'sn',
      documents: [],
    },
    'https://www.zvg-portal.de/index.php?button=showZvg&zvg_id=55&land_abk=sn',
    NOW,
  );
  assert.equal(detail.valuation_eur, 22000);
  assert.equal(detail.area_m2, 1907);
  assert.equal(detail.area_observations.length, 2);

  const listHtml =
    '<!--Aktenzeichen---><tr><td>Aktenzeichen</td><td><a href="index.php?button=showZvg&zvg_id=77&land_abk=sn">1 K 5/26</a></td></tr>' +
    '<tr><td>Objekt/Lage</td><td>Baugrundstück: Straße 1, 04109 Leipzig</td></tr>' +
    '<tr><td>Grundbuch:</td><td>Flurstück 10: 5,56 Ar</td></tr>' +
    '<tr><td>Verkehrswert in &#128;:</td><td><p>14.000,00</p></td></tr>';
  const parsedList = parseAuctions(listHtml, 'sn', new Date(NOW));
  assert.equal(parsedList[0].valuation_eur, 14000);
  assert.equal(parsedList[0].area_m2, 556);

  // Solo ZVG garages with obj_arr 9,10,11,12 get asset_class: 'garage_parking' while EFH does not
  await withMockFetch(
    async (url, opts) => {
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
      assert.ok(String(opts.body).includes('obj_arr%5B%5D=9'));
      const html =
        '<!--Aktenzeichen---><tr><td>Aktenzeichen</td><td><a href="index.php?button=showZvg&zvg_id=81&land_abk=sn">1 K 10/26</a></td></tr>' +
        '<tr><td>Objekt/Lage</td><td>Tiefgaragenstellplatz Nr. 4: 04109 Leipzig</td></tr>' +
        '<tr><td>Verkehrswert in €</td><td>8.000,00</td></tr>' +
        '<!--Aktenzeichen---><tr><td>Aktenzeichen</td><td><a href="index.php?button=showZvg&zvg_id=82&land_abk=sn">1 K 11/26</a></td></tr>' +
        '<tr><td>Objekt/Lage</td><td>Einfamilienhaus mit Garage: 04109 Leipzig</td></tr>' +
        '<tr><td>Verkehrswert in €</td><td>180.000,00</td></tr>';
      return new Response(html, { headers: { 'content-type': 'text/html' } });
    },
    async () => {
      const res = await auctions('sn', { zvg_obj_types: ['9', '10', '11', '12'], refresh: true });
      assert.equal(res.items[0].asset_class, 'garage_parking');
      assert.equal(res.items[1].asset_class, undefined);
    },
  );
});

test('P0.6 & P0.7: HTML iso-8859-1 charset sniffing maps to windows-1252 and PUA glyphs in PDFs trigger encoding_corrupted review', async () => {
  const win1252Bytes = Buffer.from(
    '<html><head><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1"></head><body><p>Anh\xe4nger f\xfcr 1.200 \x80</p></body></html>',
    'latin1',
  );
  await withMockFetch(
    async (url) => {
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
      if (url.endsWith('/charset-test')) {
        return new Response(win1252Bytes, { headers: { 'content-type': 'text/html' } });
      }
      if (url.endsWith('/pua.pdf')) {
        const pua = '\uE001\uE002\uE003\uE004\uE005\uE006\uE007\uE008\uE009\uE00A\uE00B\uE00C';
        return new Response(pdfWithText(`Grundstueck ${pua}`), {
          headers: { 'content-type': 'application/pdf' },
        });
      }
      return new Response('', { status: 404 });
    },
    async () => {
      const res = await fetchPublic('https://vebeg-charset-test.example/charset-test');
      assert.match(res.text, /Anhänger für 1\.200 €/);

      const doc = await readDocument('https://pdf-pua-test.example/pua.pdf');
      assert.ok(doc.metadata.pua_glyph_count >= 10);
      assert.ok(doc.metadata.pua_glyph_ratio > 0.02);
      assert.equal(doc.metadata.encoding_corrupted, true);
      assert.equal(doc.metadata.ocr_required, true);

      const DB = localDatabase();
      const ctx = { userId: 'alice', env: { DB } };
      try {
        const j = await createSearchJob(
          {
            include_catalog: false,
            include_open_data: false,
            include_auctions: false,
            include_classifieds: false,
            include_discovery: false,
            seed_urls: ['https://pdf-pua-test.example/pua.pdf'],
            read_pdfs: true,
          },
          ctx,
        );
        await runSearchJob({ job_id: j.job_id, request_budget: 2 }, ctx);
        const task = (await getSearchTasks({ job_id: j.job_id }, ctx)).tasks[0];
        assert.equal(task.status, 'review');
        assert.equal(task.report.reason, 'pdf_font_encoding_corrupted_ocr_required');
      } finally {
        DB.close();
      }
    },
  );
});

test('P0.8: 2,248 m² comma ambiguity sets area_m2: null and area_status: ambiguous_numeric_format without blind overwrite', () => {
  const ev = areaEvidence('Baugrundstück mit 2,248 m² Fläche', 2.25);
  assert.equal(ev.area_m2, null);
  assert.equal(ev.area_status, 'ambiguous_numeric_format');

  const html =
    '<html><body><h1 id="viewad-title">Baugrundstück am See</h1><p id="viewad-price">10 €/m²</p><div id="viewad-description-text">Verkauf Grundstück 2,248 m²</div><div id="viewad-details">Grundstücksfläche 2,248 m²</div><p id="viewad-locality">10115 Berlin</p></body></html>';
  const detail = classifiedDetail(
    html,
    'https://www.kleinanzeigen.de/s-anzeige/test/999-207-1',
    { id: 'classifieds', name: 'Kleinanzeigen' },
    NOW,
  );
  assert.equal(detail.area_m2, null);
  assert.equal(detail.area_status, 'ambiguous_numeric_format');
  assert.equal(detail.price_eur, null);
  assert.ok(detail.issues.some((i) => /Mehrdeutiges Zahlenformat/.test(i)));
});

test('P0.9: Foreign ISO country codes / Danish resorts, developer packages, and DDR SchuldRAnpG traps', () => {
  const dk = propertyGeography(
    { title: 'Ferienhausgrundstück Henne-Strand (DK)', location: '6854 Henne Strand' },
    'Grundstück in Henne-Strand (DK)',
  );
  assert.equal(dk.germany_scope_status, 'outside_germany_claim');
  assert.equal(dk.property_country_claim, 'DK');

  const at = propertyGeography({ title: 'Baugrundstück Salzburg (AT)', location: '5020' }, '');
  assert.equal(at.germany_scope_status, 'outside_germany_claim');
  assert.equal(at.property_country_claim, 'AT');

  // Developer lock-in packages vs legitimate plots mentioning Fertighaus/Massivhaus
  assert.equal(
    developerPackageEvidence('Projektiertes Einfamilienhaus inkl. Grundstück', 'Hausbau 290.000 €'),
    true,
  );
  assert.equal(
    developerPackageEvidence(
      'Schlüsselfertig bauen auf Baugrundstück',
      'Massivhaus schlüsselfertig 310.000 €',
    ),
    true,
  );
  assert.equal(
    developerPackageEvidence(
      'Baugrundstück 600 m², ideal für Fertighaus oder Massivhaus',
      'Erschlossenes Baugrundstück, kein Bauträgerzwang, Kaufpreis 18.000 €.',
    ),
    false,
  );

  const qDev = offerQuality({
    title: 'Hauspaket Ausbauhaus inkl. Grundstück',
    source_url: 'https://www.kleinanzeigen.de/s-anzeige/haus/123-207-1',
    source_text: 'Ausbauhaus inkl. Grundstück für 249.000 EUR',
  });
  assert.equal(qDev.kind, 'developer_package');
  assert.equal(qDev.excluded_from_sale_views, true);

  // DDR Pachtland / SchuldRAnpG trap + negation handling
  assert.equal(
    ddrOwnershipTrapEvidence('DDR-Garage auf Pachtland, Schuldrechtsanpassungsgesetz'),
    true,
  );
  assert.equal(
    ddrOwnershipTrapEvidence('Garage auf Eigentumsland, kein Pachtland, kein Fremdeigentum'),
    false,
  );
  const cTrap = classify('Garagenkomplex auf Pachtland mit Nutzungsvertrag mit der Stadt');
  assert.equal(cTrap.land_ownership_trap, true);
  assert.ok(cTrap.issues.some((i) => /SchuldRAnpG/.test(i)));
});

test('P0.10 & P0.11: Aktenzeichen duplicate normalization and OParl /system->/body->/paper + modified_since + genitive signals', async () => {
  const zvg = {
    market_listing_key: 'zvg-key',
    title: 'Zwangsversteigerung Amtsgericht Garage',
    location: '04109 Leipzig',
    source_url: 'https://www.zvg-portal.de/index.php?button=showZvg&zvg_id=1&land_abk=sn',
    case_number: '0070 K 0029/2025',
    area_m2: null,
  };
  const ka = {
    market_listing_key: 'ka-key',
    title: 'Grundstück in Zwangsversteigerung Az. 70 K 29/25',
    location: '04109 Leipzig',
    source_url: 'https://www.kleinanzeigen.de/s-anzeige/zvg/12345-207-1',
    area_m2: null,
  };
  const dup = duplicatesForRecord(zvg, [ka]);
  assert.equal(dup.possible_duplicate_keys.length, 1);
  assert.match(dup.possible_duplicate_keys[0].reason, /Aktenzeichen/);

  // OParl genitive/plural matching
  const gen = parseOparlPayload({
    data: [
      {
        id: 'https://ris.example.de/paper/1',
        name: 'Aufstellung des Bebauungsplans Nr. 7 und des Flächennutzungsplans',
      },
      {
        id: 'https://ris.example.de/paper/2',
        name: 'Veräußerung eines Garagenhofs am Bahnhof',
      },
    ],
  });
  assert.equal(gen.building_leads.length, 2);

  // OParl /system -> /body -> /paper navigation + modified_since query param
  const seenUrls = [];
  await withMockFetch(
    async (url) => {
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
      seenUrls.push(url);
      if (url.endsWith('/oparl/system')) {
        return Response.json({ body: 'https://ris.example.de/oparl/body' });
      }
      if (url.endsWith('/oparl/body')) {
        return Response.json({
          data: [{ id: 'b1', paper: 'https://ris.example.de/oparl/paper' }],
        });
      }
      if (url.includes('/oparl/paper') && url.includes('modified_since=2026-09-01')) {
        return Response.json({
          data: [
            {
              id: 'https://ris.example.de/oparl/paper/99',
              name: 'Grundstücksverkaufs beschluss Baugebiet West',
            },
          ],
        });
      }
      return new Response('{}', { status: 404 });
    },
    async () => {
      const res = await searchOparlLeads({
        endpoint_url: 'https://ris.example.de/oparl/system',
        modified_since: '2026-09-01',
        max_pages: 4,
        format: 'json',
      });
      assert.equal(res.pages_fetched, 3);
      assert.equal(res.building_leads.length, 1);
      assert.ok(seenUrls.some((u) => u.includes('/oparl/paper?modified_since=2026-09-01')));
    },
  );
});

// ============================================================================
// P1 Tests: Zoll, VEBEG & Kleinanzeigen Multi-Asset
// ============================================================================

test('P1.1: zollCategoryPage and zollDetailPage parse Zoll auctions and route through page-router', () => {
  assert.ok(ZOLL_CATEGORIES.zoll_trailer.includes('1160'));
  const catHtml = `
    <div id="za-search-result-list">
      <ul class="auktionen_kachel_list">
        <li>
          <article class="row">
            <div class="kachel_auktion_link">
              <a href="/auktion/produkt/1_PKW_Anhaenger/991745">1 PKW Anhänger Humbaur</a>
            </div>
            <ul class="fa-ul">
              <li>27711 Osterholz-Scharmbeck</li>
              <li>Nur Abholung möglich!</li>
              <li>12 Gebote</li>
            </ul>
            <p class="text-right">Aktuelles Gebot: <span class="font-weight-bold">1.400,00 EUR</span></p>
          </article>
        </li>
      </ul>
      <nav aria-label="Suchergebnis Paginierung"><a rel="next" href="/auktion/auktionsuebersicht.php?pagination=2">2</a></nav>
    </div>`;
  const cat = parseOfferPage(catHtml, ZOLL_CATEGORIES.zoll_trailer, undefined, NOW);
  const catDirect = zollCategoryPage(catHtml, ZOLL_CATEGORIES.zoll_trailer, undefined, NOW);
  assert.equal(catDirect.candidates.length, 1);
  assert.equal(cat.parser, 'zoll_category_list');
  assert.equal(cat.candidates.length, 1);
  const item = cat.candidates[0];
  assert.equal(item.asset_class, 'movable_equipment');
  assert.equal(item.source, 'auction');
  assert.equal(item.price_eur, null);
  assert.equal(item.current_bid_eur, 1400);
  assert.equal(item.buyer_premium_pct, 0);
  assert.equal(item.payment_pickup_days, 10);
  assert.equal(item.warranty, false);
  assert.equal(item.state, 'ni');
  assert.equal(item.offer_quality.excluded_from_sale_views, false);
  assert.equal(cat.next.length, 1);

  const detHtml = `
    <html><body><main>
      <h1 id="ueberschrift_auktion">1 PKW Anhänger Humbaur</h1>
      <span id="hoechstgebot">1.400,00 EUR</span>
      <span id="minimalgebot">1.450,00 EUR</span>
      <span id="anz_gebote_zahl">12</span>
      <span id="auktions_ende">Mi., 23.12.2026 - 08:00 Uhr</span>
      <p>Standort: 27711 Osterholz-Scharmbeck. USt ausgewiesen: Nein. Die Auktion unterliegt nicht der Umsatzsteuer.</p>
    </main></body></html>`;
  const det = zollDetailPage(
    detHtml,
    'https://www.zoll-auktion.de/auktion/produkt/1_PKW_Anhaenger/991745',
    undefined,
    NOW,
  );
  assert.equal(det.candidates[0].vat_mode, 'none');
  assert.equal(det.candidates[0].current_bid_eur, 1400);
  assert.equal(det.candidates[0].minimum_offer_eur, 1450);
  assert.equal(det.candidates[0].bid_count, 12);
  assert.equal(det.candidates[0].auction_date, '2026-12-23');
});

test('P1.2: vebegListPage and vebegAwardedPricesPage parse VEBEG lots and gross conversion (+19% VAT)', () => {
  assert.equal(VEBEG_GROUPS['1070'], 'Anhänger');
  const listHtml = `
    <table><tr>
      <td class="los_listrow"><div class="losrow_ausnr">2701240.002</div></td>
      <td class="los_listrow_center los_listrow">
        <div class="losrow_gebotstermin">05.01.2027, 13:00 h</div>
        <a class="los-detaillink" href="/de/verkauf/suchen.htm?DO_SUCHE=1&SUCH_MATGRUPPE=1070&SHOW_AUS=2701240&SHOW_LOS=2">Pkw-1-Achsanhänger Saris</a>
      </td>
      <td class="los_listrow_right los_listrow">STANDORT / LAGERORT 37130 Gleichen</td>
    </tr></table>`;
  const parsed = parseOfferPage(
    listHtml,
    'https://www.vebeg.de/de/verkauf/suchen.htm?DO_SUCHE=1&SUCH_MATGRUPPE=1070',
    undefined,
    NOW,
  );
  const directVebeg = vebegListPage(
    listHtml,
    'https://www.vebeg.de/de/verkauf/suchen.htm?DO_SUCHE=1&SUCH_MATGRUPPE=1070',
    undefined,
    NOW,
  );
  assert.equal(directVebeg.candidates.length, 1);
  assert.equal(parsed.parser, 'vebeg_list');
  assert.equal(parsed.candidates.length, 1);
  const lot = parsed.candidates[0];
  assert.equal(lot.price_eur, null);
  assert.equal(lot.price_kind, 'sealed_bid_net');
  assert.equal(lot.vat_mode, 'plus_19pct_net');
  assert.equal(lot.buyer_premium_pct, 0);
  assert.equal(lot.pickup_weeks_after_invoice, 3);
  assert.equal(lot.warranty, false);
  assert.equal(lot.asset_class, 'movable_equipment');
  assert.equal(lot.state, 'ni');
  assert.equal(lot.auction_date, '2027-01-05');
  assert.equal(lot.offer_quality.excluded_from_sale_views, false);

  const awardedHtml = `
    <table>
      <tr><th>Ausschreibung/Los</th><th>Gebotstermin</th><th>Beschreibung</th><th>Zuschlag</th></tr>
      <tr><td>2651540.001</td><td>18.12.2026</td><td>Pkw-Anhänger Tandem</td><td>1.000,00 €</td></tr>
    </table>`;
  const awarded = vebegAwardedPricesPage(awardedHtml);
  assert.equal(awarded.records.length, 1);
  assert.equal(awarded.records[0].net_eur, 1000);
  assert.equal(awarded.records[0].gross_eur, 1190);
});

test('P1.3: Kleinanzeigen multi-asset categories parse and survive normalizeOffer without land keywords', () => {
  const listHtml = `
    <html><body>
      <article data-adid="501" data-href="/s-anzeige/garage-mitte/501-197-1">
        <h3>Einzelgarage zu verkaufen</h3>
        <span>10115 Berlin</span><p>18 m²</p><p>11.500 €</p>
      </article>
      <article data-adid="502" data-href="/s-anzeige/anhaenger-sar/502-276-1">
        <h3>Tandem Anhänger 2.7t Kippfunktion</h3>
        <span>10115 Berlin</span><p>2.400 €</p>
      </article>
    </body></html>`;
  const garageList = salesPage(
    listHtml,
    'https://www.kleinanzeigen.de/s-garage-lagerraum/garage-kaufen/k0c197',
    { id: 'classifieds', name: 'Kleinanzeigen', asset_class: 'garage_parking' },
    NOW,
  );
  assert.equal(garageList.candidates.length, 1);
  const gNorm = normalizeOffer(garageList.candidates[0]);
  assert.equal(gNorm.asset_class, 'garage_parking');
  assert.equal(gNorm.offer_quality.excluded_from_sale_views, false);
  assert.equal(gNorm.price_eur, 11500);

  const equipList = parseSales(listHtml, new Date(NOW), { asset_class: 'equipment' });
  assert.equal(equipList.length, 1);
  const eNorm = normalizeOffer(equipList[0]);
  assert.equal(eNorm.asset_class, 'equipment');
  assert.equal(eNorm.offer_quality.excluded_from_sale_views, false);
  assert.equal(eNorm.price_eur, 2400);

  const equipDetHtml =
    '<html><body><h1 id="viewad-title">Tandem Anhänger 2.7t</h1><p id="viewad-price">2.400 €</p><div id="viewad-description-text">Guter Zustand, HU neu, Verkauf von privat.</div><div id="viewad-details">Art: Anhänger</div><p id="viewad-locality">10115 Berlin</p></body></html>';
  const equipDet = classifiedDetail(
    equipDetHtml,
    'https://www.kleinanzeigen.de/s-anzeige/anhaenger/502-276-1',
    { id: 'classifieds', name: 'Kleinanzeigen', asset_class: 'equipment' },
    NOW,
  );
  assert.ok(equipDet);
  assert.equal(equipDet.asset_class, 'equipment');
  assert.equal(equipDet.price_eur, 2400);
});

// ============================================================================
// P2 Tests: Investment Models
// ============================================================================

test('P2: calculateIRR and all 4 investment models enforce reality checks, hard-traps, needs_inputs, and tool/facade registration', async () => {
  // Simple IRR sanity check: -1000 followed by 1100 at t=1 -> 10%
  assert.equal(
    calculateIRR([
      { t: 0, amount: -1000 },
      { t: 1, amount: 1100 },
    ]),
    10,
  );

  // Missing required inputs -> needs_inputs
  const missing = await runTool(
    'evaluate_diy_investment',
    { model: 'diy_pv_roof_lease', parameters: {} },
    {},
  );
  assert.equal(missing.status, 'needs_inputs');
  assert.equal(missing.investment_ready, false);
  assert.equal(missing.tax_advice, false);
  assert.equal(missing.tax_verified, false);
  assert.ok(missing.missing.length >= 5);

  // 1. 30 kWp DIY PV roof lease reality check -> ~5-6% before DIY labor, below 7.5% ETF -> REJECT
  const pv = evaluateInvestmentModel({
    model: 'diy_pv_roof_lease',
    parameters: {
      kwp: 30,
      capex_material_eur: 14500,
      electrician_vnb_eur: 3500,
      annual_roof_lease_eur: 700,
      specific_yield_kwh_per_kwp: 1000,
      has_imsys_steuerbox: false,
      diy_hours: 120,
      budget_eur: 25000,
    },
  });
  assert.equal(pv.red_team_verdict, 'REJECT');
  assert.ok(pv.irr_base_pct > 2 && pv.irr_base_pct < 7.5);
  assert.ok(pv.traps_detected.some((t) => t.id === 'SOLARSPITZENGESETZ_60PCT_CURTAILMENT'));
  assert.equal(pv.investment_ready, false);

  // 2. DDR-Pachtland garage -> REJECT with HARD-TRAP
  const ddrGarage = evaluateInvestmentModel({
    model: 'garage_parking_hold',
    parameters: {
      purchase_price_eur: 8000,
      state: 'sn',
      monthly_rent_eur: 90,
      diy_refurb_eur: 500,
      is_ddr_pachtland: true,
    },
  });
  assert.equal(ddrGarage.red_team_verdict, 'REJECT');
  assert.ok(ddrGarage.critical_traps.some((t) => t.id === 'CRITICAL_DDR_PACHTLAND_SCHULDRANPG'));

  // 3. Profitable trailer flip -> >15% stress IRR & >35 €/h -> PASS
  const flip = await scout(
    {
      action: 'investment_model',
      parameters: {
        model: 'equipment_refurb_flip',
        parameters: {
          purchase_bid_eur: 1400,
          vat_mode: 'none',
          refurb_parts_eur: 250,
          transport_eur: 150,
          expected_resale_gross_eur: 3400,
          resale_tax_mode: 'kleinunternehmer_19_ustg',
          holding_days: 45,
          diy_hours: 12,
          budget_eur: 20000,
        },
      },
    },
    {},
  );
  assert.equal(flip.red_team_verdict, 'PASS');
  assert.ok(flip.irr_stress_pct > 15);
  assert.ok(flip.effective_diy_hourly_wage_eur > 35);
  assert.ok(flip.model_details.max_bid_eur > 1400);
  assert.equal(flip.investment_ready, false);
  assert.equal(flip.tax_advice, false);
  assert.equal(flip.tax_verified, false);

  // § 25a UStG on plus_19pct_net purchase triggers critical trap -> REJECT
  const badVatFlip = evaluateInvestmentModel({
    model: 'equipment_refurb_flip',
    parameters: {
      purchase_bid_eur: 1400,
      vat_mode: 'plus_19pct_net',
      refurb_parts_eur: 200,
      transport_eur: 100,
      expected_resale_gross_eur: 3400,
      resale_tax_mode: 'margin_scheme_25a_ustg',
      holding_days: 45,
    },
  });
  assert.equal(badVatFlip.red_team_verdict, 'REJECT');
  assert.ok(badVatFlip.critical_traps.some((t) => t.id === 'VAT_25A_INELIGIBLE_ON_NET_PURCHASE'));

  // 4. Equipment rental -> computes break-even rental days and -25% utilization / +20% cost stress
  const rental = evaluateInvestmentModel({
    model: 'equipment_rental',
    parameters: {
      purchase_price_eur: 4000,
      vat_mode: 'none',
      refurb_and_transport_eur: 400,
      daily_rent_eur: 60,
      rental_days_per_year: 90,
      useful_life_years: 5,
      residual_value_eur: 1500,
      diy_hours: 15,
    },
  });
  assert.equal(rental.status, 'scenario_complete');
  assert.ok(rental.model_details.break_even_rental_days_per_year > 0);
  assert.ok(rental.irr_stress_pct < rental.irr_base_pct);
  assert.equal(rental.investment_ready, false);
});

test('strict servers and map services: plain text is asked for and GML is read', async () => {
  await withMockFetch(
    async (url, opts) => {
      if (url.endsWith('/robots.txt'))
        return /text\/plain/.test(new Headers(opts.headers).get('accept'))
          ? new Response('User-agent: *\nAllow: /', { headers: { 'content-type': 'text/plain' } })
          : new Response('', { status: 406 });
      return new Response('<msGMLOutput><value_0>412.5</value_0></msGMLOutput>', {
        headers: { 'content-type': 'application/vnd.ogc.gml' },
      });
    },
    async () => {
      const { text } = await fetchPublic('https://karten.example.com/dgm?x=1');
      assert.match(text, /412\.5/);
    },
  );
});
