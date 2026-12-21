// Offline parser contract suite for all 9 Ground-Scout source adapters (Feature F6).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { auctionDetail, bimaPage, classifiedDetail, salesPage } from '../src/adapters.mjs';
import { portalPage } from '../src/portal-adapters.mjs';
import { cataloguePage, geojsonPage, gmlPage, wfsPage } from '../src/open-land-data.mjs';
import { parseOfferPage } from '../src/page-router.mjs';
import { normalizeOffer } from '../src/offer-policy.mjs';
import { prepareListing } from '../src/llm-context.mjs';
import { acquisitionEstimate, validateSearch } from '../src/core.mjs';

const NOW = '2026-10-09T12:00:00Z';
const BUDGET_OPTIONS = validateSearch({ budget_eur: 1000000, reserve_eur: 0 });
const PROFILE = { id: 'contract', name: 'Contract Fixture', category: 'marketplace' };

const readFixture = (relPath) =>
  readFileSync(new URL('./fixtures/' + relPath, import.meta.url), 'utf8');

function assertIdempotentAndDomainInvariants(records, label) {
  assert.ok(records.length > 0, `${label}: expected at least one parsed record`);
  for (const [index, record] of records.entries()) {
    const first = normalizeOffer(record);
    const second = normalizeOffer(first);
    assert.deepEqual(second, first, `${label}[${index}]: normalizeOffer must be idempotent`);

    // Domain invariant: parsers and normalizers never verify legal, price, parcel, or commission facts.
    assert.equal(first.permission_verified, false, `${label}[${index}]: permission_verified`);
    assert.notEqual(first.price_verified, true, `${label}[${index}]: price_verified`);
    assert.equal(
      first.intermediation?.commission_verified,
      false,
      `${label}[${index}]: commission_verified`,
    );
    assert.equal(
      first.intermediation?.profitability_verified,
      false,
      `${label}[${index}]: profitability_verified`,
    );
    if (first.parcel_geometry) {
      assert.equal(
        first.parcel_geometry.parcel_match_verified,
        false,
        `${label}[${index}]: parcel_match_verified`,
      );
    }
    if (first.source === 'auction' && Object.hasOwn(first, 'auction_terms_verified')) {
      assert.equal(first.auction_terms_verified, false, `${label}[${index}]: auction_terms`);
    }

    // Domain invariant: unknown quantities are null, never numeric 0.
    for (const field of [
      'price_eur',
      'area_m2',
      'valuation_eur',
      'minimum_offer_eur',
      'reference_value_eur',
      'price_per_m2',
    ]) {
      assert.notEqual(first[field], 0, `${label}[${index}]: ${field} must never be 0`);
    }
  }
}

// 1. ZVG Adapter (auctionDetail + zvg-aggregator-detail.html)
test('1. ZVG: auctionDetail and zvg-aggregator-detail.html preserve auction/valuation semantics and never emit asking price', async () => {
  const aggHtml = readFixture('zvg-aggregator-detail.html');
  const aggUrl = 'https://zvg-finder.de/objekt/einfamilienhaus-berlin-450';
  const aggParsed = parseOfferPage(aggHtml, aggUrl, PROFILE, NOW);
  assert.equal(aggParsed.candidates.length, 1);
  const aggRecord = aggParsed.candidates[0];
  assert.equal(aggRecord.source, 'auction');
  assert.equal(aggRecord.price_eur, null);
  assert.equal(aggRecord.valuation_eur, 498000);
  assert.equal(aggRecord.area_m2, 973);

  // LLM dossier projection maps auction records to court_valuation without asking_price.
  const { packet } = await prepareListing(aggRecord, { now: NOW });
  assert.equal(packet.price.kind, 'court_valuation');
  assert.equal(packet.facts.court_valuation.value, 498000);
  assert.equal(packet.facts.asking_price.value, null);
  assert.equal(packet.budget.screening_status, 'unknown');

  // Official ZVG detail table contract via auctionDetail.
  const officialUrl = 'https://www.zvg-portal.de/index.php?button=showZvg&zvg_id=98765&land_abk=be';
  const officialHtml = `
    <html><body><table>
      <tr><td>Amtsgericht</td><td>Amtsgericht Köpenick</td></tr>
      <tr><td>Aktenzeichen</td><td>0070 K 0029/2025</td></tr>
      <tr><td>Objekt/Lage</td><td>Einfamilienhaus und Grundstück: Eichbergstraße 28, 12589 Berlin</td></tr>
      <tr><td>Beschreibung</td><td>Grundstück 973 m², Flurstück 80, Flurstück 81</td></tr>
      <tr><td>Verkehrswert</td><td>498.000,00 EUR</td></tr>
      <tr><td>Termin</td><td>Mittwoch, 14. Oktober 2026, 10:00 Uhr</td></tr>
    </table></body></html>`;
  const parent = {
    id: 'zvg:be:98765',
    title: 'Grundstück Zwangsversteigerung',
    source: 'auction',
    provider: 'ZVG-Portal · Justiz',
    source_url: officialUrl,
    state: 'be',
    price_eur: null,
    price_kind: 'court_valuation',
    documents: [],
  };
  const detail = auctionDetail(officialHtml, parent, officialUrl, NOW);
  assert.equal(detail.source, 'auction');
  assert.equal(detail.price_kind, 'court_valuation');
  assert.equal(detail.price_eur, null);
  assert.equal(detail.valuation_eur, 498000);
  assert.equal(detail.area_m2, 973);
  assert.equal(detail.auction_date, '2026-10-14');
  assert.equal(detail.extraction_stage, 'detail');
  assert.equal(detail.auction_terms_verified, false);
  assert.deepEqual(detail.parcel_mentions, ['80', '81']);

  assert.throws(
    () => auctionDetail(aggHtml, parent, officialUrl, NOW),
    /keine lesbaren Objektfelder/,
  );

  assertIdempotentAndDomainInvariants([aggRecord, detail], 'ZVG');
});

// 2. Kleinanzeigen Adapter (salesPage + classifiedDetail with ka_sale.html)
test('2. Kleinanzeigen: salesPage and classifiedDetail extract structured fields and prevent unit-price false totals', () => {
  const kaUrl =
    'https://www.kleinanzeigen.de/s-grundstuecke-garten/anzeige:angebote/preis:0:20000/c207+grundstuecke_garten.art_s:kaufen';
  const listResult = salesPage(readFixture('portals/ka_sale.html'), kaUrl, PROFILE, NOW);
  assert.equal(listResult.parser, 'classified_cards');
  assert.equal(listResult.scanned_records, 8);
  assert.equal(listResult.total_available_records, 4058);
  assert.equal(listResult.candidates.length, 6);
  assert.ok(listResult.candidates.every((c) => c.extraction_stage === 'index'));
  assert.ok(listResult.candidates.every((c) => c.listing_identity === 'object_url'));
  assert.ok(listResult.candidates.every((c) => !/gesucht|suche /i.test(c.title)));

  // Card 3182727467 advertises "249 €" in the header and "249,00€/m²" in JSON-LD description.
  const unitCard = listResult.candidates.find((c) => c.id === 'ka:3182727467');
  assert.ok(unitCard);
  assert.equal(unitCard.price_kind, 'asking_price_per_m2');
  assert.equal(unitCard.price_per_m2, 249);
  assert.equal(unitCard.display_price_eur_claim, 249);
  assert.equal(unitCard.area_m2, 600);
  assert.equal(unitCard.price_eur, 149400);
  assert.notEqual(unitCard.price_eur, 249);
  assert.equal(unitCard.state, 'he');
  assert.equal(unitCard.location, '35606 Solms');

  // Card 3495899236 is a regular fixed total price listing.
  const fixedCard = listResult.candidates.find((c) => c.id === 'ka:3495899236');
  assert.ok(fixedCard);
  assert.equal(fixedCard.price_kind, 'asking_price');
  assert.equal(fixedCard.price_eur, 9990);
  assert.equal(fixedCard.area_m2, 658);
  assert.equal(fixedCard.state, 'st');

  // classifiedDetail contract: unit price without area must leave total price null (never 249 EUR).
  const detailNoAreaHtml = `
    <html><body>
      <h1 id="viewad-title">Baugrundstück in Solms</h1>
      <div id="viewad-main-info">
        <span id="viewad-price">249 €</span>
        <span id="viewad-locality">35606 Solms</span>
      </div>
      <div id="viewad-details">Angebotsart Kaufen</div>
      <div id="viewad-description-text">Kaufpreis: 249,00 €/m² zzgl. Erschließung.</div>
    </body></html>`;
  const detailNoArea = classifiedDetail(
    detailNoAreaHtml,
    'https://www.kleinanzeigen.de/s-anzeige/solms/3182727467-207-4844',
    PROFILE,
    NOW,
  );
  assert.equal(detailNoArea.extraction_stage, 'detail');
  assert.equal(detailNoArea.price_kind, 'asking_price_per_m2');
  assert.equal(detailNoArea.display_price_eur_claim, 249);
  assert.equal(detailNoArea.area_m2, null);
  assert.equal(detailNoArea.price_eur, null);
  assert.equal(
    acquisitionEstimate(normalizeOffer(detailNoArea), BUDGET_OPTIONS).purchase_eur,
    null,
  );

  // classifiedDetail contract: unit price with area computes total price and isolates seller text.
  const detailWithAreaHtml = `
    <html><body>
      <h1 id="viewad-title">Baugrundstück in Berlin</h1>
      <div id="viewad-main-info">
        <span id="viewad-price">85 €/m²</span>
        <span id="viewad-locality">10115 Berlin</span>
      </div>
      <div id="viewad-details">Grundstücksfläche 500 m² Angebotsart Kaufen</div>
      <div id="viewad-description-text">Erschlossenes Baugrundstück.</div>
      <div id="viewad-user-info">Privater Anbieter</div>
    </body></html>`;
  const detailWithArea = classifiedDetail(
    detailWithAreaHtml,
    'https://www.kleinanzeigen.de/s-anzeige/berlin/99112233-207-1',
    PROFILE,
    NOW,
  );
  assert.equal(detailWithArea.price_kind, 'asking_price_per_m2');
  assert.equal(detailWithArea.area_m2, 500);
  assert.equal(detailWithArea.price_eur, 42500);
  assert.equal(detailWithArea.seller_role_claim, 'private');
  assert.equal(detailWithArea.state, 'be');

  assertIdempotentAndDomainInvariants(
    [...listResult.candidates, detailNoArea, detailWithArea],
    'Kleinanzeigen',
  );
});

// 3. BImA Adapter (bimaPage with realistic BImA JSON payload)
test('3. BImA: bimaPage separates sales from rentals, handles guide values/POA, and paginates offsets', () => {
  const bimaProfile = { id: 'bima', name: 'BImA Immobilienportal', category: 'public_seller' };
  const payload = {
    meta: { offset: 0, total: 10 },
    data: [
      {
        id: 'offer-101',
        attributes: {
          offer_id: 'BIMA-2026-101',
          title: 'Baugrundstück am Waldweg',
          property_type: 'buy_site',
          commercialization_type: 'BUY',
          display_price: 18500,
          display_price_attribute_name: 'purchase_price',
          price_on_application: false,
          display_area: 820,
          display_area_attribute_name: 'plot_area',
          postcode: '14467',
          city: 'Potsdam',
          federal_state: 'Brandenburg',
          description_note: 'Baugrundstück zum Kauf in ruhiger Lage.',
          has_courtage: false,
        },
        relationships: {
          expose: { data: { id: 'doc-1', type: 'document' } },
        },
      },
      {
        id: 'offer-102',
        attributes: {
          offer_id: 'BIMA-2026-102',
          title: 'Gewerbefläche im Bieterverfahren',
          property_type: 'business_site',
          commercialization_type: 'BUY',
          display_price: 45000,
          display_price_attribute_name: 'sale_price',
          price_on_application: false,
          display_area: 1500,
          display_area_attribute_name: 'land_area',
          postcode: '01067',
          city: 'Dresden',
          federal_state: 'Sachsen',
          description_note: 'Kaufpreisvorstellung im Bieterverfahren.',
          has_courtage: true,
          courtage: '3,57 %',
        },
      },
      {
        id: 'offer-103',
        attributes: {
          offer_id: 'BIMA-2026-103',
          title: 'Pachtgrundstück Landwirtschaft',
          property_type: 'buy_site',
          commercialization_type: 'RENT_OR_LEASE',
          display_price: 900,
          display_price_attribute_name: 'rent_price',
          display_area: 4000,
          display_area_attribute_name: 'plot_area',
          description_note: 'Verpachtung landwirtschaftlicher Fläche.',
        },
      },
      {
        id: 'offer-104',
        attributes: {
          offer_id: 'BIMA-2026-104',
          title: 'Bürogebäude zur Miete',
          property_type: 'office_building',
          commercialization_type: 'RENT',
          display_price: 5000,
          display_price_attribute_name: 'rent_price',
        },
      },
    ],
    included: [
      {
        id: 'doc-1',
        type: 'document',
        attributes: {
          title: 'Exposé Potsdam',
          download_url: 'https://immobilienportal.bundesimmobilien.de/files/expose-101.pdf',
        },
      },
    ],
  };

  const pageUrl =
    'https://apis.bundesimmobilien.de/immo/real_estate_offers/search?q=*&page_size=4&offset=0';
  const result = bimaPage(payload, pageUrl, bimaProfile, NOW);
  assert.equal(result.parser, 'public_bima_json');
  assert.equal(result.total_available_records, 10);
  assert.equal(result.scanned_records, 4);
  assert.equal(result.non_land_or_rental_records, 2);
  assert.equal(result.candidates.length, 2);

  // Sale candidate 1: asking price & linked document.
  const [sale, tender] = result.candidates;
  assert.equal(sale.id, 'bima:offer-101');
  assert.equal(sale.source, 'sale');
  assert.equal(sale.price_kind, 'asking_price');
  assert.equal(sale.price_eur, 18500);
  assert.equal(sale.area_m2, 820);
  assert.equal(sale.state, 'br');
  assert.equal(sale.extraction_stage, 'detail');
  assert.equal(sale.documents.length, 1);

  // Sale candidate 2: Bieterverfahren / Kaufpreisvorstellung stays guide_value, never asking_price.
  assert.equal(tender.id, 'bima:offer-102');
  assert.equal(tender.price_kind, 'guide_value');
  assert.equal(tender.price_eur, null);
  assert.equal(tender.reference_value_eur, 45000);
  assert.equal(tender.state, 'sn');
  assert.equal(tender.intermediation.commission_percent_claim, 3.57);

  // Pagination: offset advances by json.data.length (4).
  assert.equal(result.next.length, 1);
  assert.equal(result.next[0].kind, 'bima');
  assert.equal(new URL(result.next[0].url).searchParams.get('offset'), '4');

  // Empty trailing page with higher total must fail closed rather than loop.
  assert.throws(
    () => bimaPage({ data: [], meta: { offset: 0, total: 5 } }, pageUrl, bimaProfile, NOW),
    /leere Seite/,
  );

  assertIdempotentAndDomainInvariants(result.candidates, 'BImA');
});

// 4. KIP Adapter (kip.html, kip_detail.html, €/m² & fixed-EUR commission)
test('4. KIP: portalPage parses kip.html and kip_detail.html, and €/m² never becomes asking_price total', () => {
  const listRes = portalPage(
    readFixture('portals/kip.html'),
    'https://www.kip.net/berlin/bauen/grundstuecke',
    PROFILE,
    NOW,
  );
  assert.equal(listRes.parser, 'kip_object_cards');
  assert.equal(listRes.candidates.length, 2);
  assert.equal(listRes.candidates[0].id, 'kip:1350965');
  assert.equal(listRes.candidates[0].price_eur, 335000);
  assert.equal(listRes.candidates[0].price_kind, 'asking_price');
  assert.equal(listRes.candidates[0].area_m2, 523);
  assert.equal(listRes.candidates[0].extraction_stage, 'index');

  // Second card has two purchase options in its title -> ambiguous price.
  assert.equal(listRes.candidates[1].id, 'kip:933071');
  assert.equal(listRes.candidates[1].price_eur, null);
  assert.equal(listRes.candidates[1].price_kind, 'ambiguous');

  const detailRes = portalPage(
    readFixture('portals/kip_detail.html'),
    'https://www.kip.net/berlin/bauen/Grundst%C3%BCck_G1350965',
    PROFILE,
    NOW,
  );
  assert.equal(detailRes.parser, 'kip_object_fields');
  assert.equal(detailRes.candidates.length, 1);
  const detail = detailRes.candidates[0];
  assert.equal(detail.price_eur, 335000);
  assert.equal(detail.area_m2, 523);
  assert.equal(detail.extraction_stage, 'detail');
  assert.equal(detail.intermediation.commission_percent_claim, 7.14);
  assert.equal(detail.intermediation.commission_verified, false);

  // Unit-price €/m² + fixed-EUR commission contract on KIP detail.
  const kipUnitWithAreaHtml = `
    <html><body>
      <h1>Baugrundstück am Stadtrand</h1>
      <div class="exposeInfoBox">
        <h2>10115 Berlin</h2>
        <div class="exposeInfoBoxRow">
          <div class="exposeInfoBoxKey">Kaufpreis</div>
          <div class="exposeInfoBoxValue">120,00 €/m²</div>
        </div>
        <div class="exposeInfoBoxRow">
          <div class="exposeInfoBoxKey">Fläche (ca.)</div>
          <div class="exposeInfoBoxValue">500,00 m²</div>
        </div>
        <div class="exposeInfoBoxRow">
          <div class="exposeInfoBoxKey">Käuferprovision</div>
          <div class="exposeInfoBoxValue">2.500,00 € inkl. MwSt.</div>
        </div>
      </div>
    </body></html>`;
  const unitWithArea = portalPage(
    kipUnitWithAreaHtml,
    'https://www.kip.net/berlin/bauen/Grundstueck_G999001',
    PROFILE,
    NOW,
  ).candidates[0];
  assert.equal(unitWithArea.price_kind, 'asking_price_per_m2');
  assert.equal(unitWithArea.price_per_m2, 120);
  assert.equal(unitWithArea.display_price_eur_claim, 120);
  assert.equal(unitWithArea.price_eur, 60000);
  assert.notEqual(unitWithArea.price_eur, 120);
  assert.equal(unitWithArea.intermediation.commission_fixed_eur_claim, 2500);
  assert.equal(unitWithArea.intermediation.commission_percent_claim, null);
  assert.equal(unitWithArea.intermediation.commission_verified, false);

  const estimate = acquisitionEstimate(normalizeOffer(unitWithArea), BUDGET_OPTIONS);
  assert.equal(estimate.broker_fixed_eur_model, 2500);
  assert.ok(estimate.total_eur >= 60000 + 2500);

  // Unit-price €/m² without area must stay price_eur === null (never 120 EUR asking_price total).
  const kipUnitNoAreaHtml = `
    <html><body>
      <h1>Baugrundstück ohne Flächenangabe</h1>
      <div class="exposeInfoBox">
        <h2>10115 Berlin</h2>
        <div class="exposeInfoBoxRow">
          <div class="exposeInfoBoxKey">Kaufpreis</div>
          <div class="exposeInfoBoxValue">120,00 €/m²</div>
        </div>
        <div class="exposeInfoBoxRow">
          <div class="exposeInfoBoxKey">Käuferprovision</div>
          <div class="exposeInfoBoxValue">2.500,00 €</div>
        </div>
      </div>
    </body></html>`;
  const unitNoArea = portalPage(
    kipUnitNoAreaHtml,
    'https://www.kip.net/berlin/bauen/Grundstueck_G999002',
    PROFILE,
    NOW,
  ).candidates[0];
  assert.equal(unitNoArea.price_kind, 'asking_price_per_m2');
  assert.equal(unitNoArea.price_per_m2, 120);
  assert.equal(unitNoArea.price_eur, null);
  assert.equal(normalizeOffer(unitNoArea).price_eur, null);
  assert.equal(acquisitionEstimate(normalizeOffer(unitNoArea), BUDGET_OPTIONS).purchase_eur, null);

  assertIdempotentAndDomainInvariants(
    [...listRes.candidates, detail, unitWithArea, unitNoArea],
    'KIP',
  );
});

// 5. Mapio Adapter (mapio-index.html)
test('5. Mapio: portalPage keeps index cards at extraction_stage "index" and non-asking items never become budget fits', () => {
  const indexUrl = 'https://mapio.net/gegend-new/164723-1-3-0-a/';
  const res = portalPage(readFixture('mapio-index.html'), indexUrl, PROFILE, NOW);
  assert.equal(res.parser, 'mapio_object_cards');
  assert.equal(res.candidates.length, 50);
  assert.equal(new Set(res.candidates.map((c) => c.source_url)).size, 50);
  assert.ok(res.candidates.every((c) => c.extraction_stage === 'index'));
  assert.ok(res.candidates.every((c) => c.source_text_complete === false));
  assert.ok(res.candidates.every((c) => c.listing_identity === 'object_url'));

  // An index page URL itself is quarantined as an aggregate index, never a budget fit.
  const indexAggregate = normalizeOffer({
    id: 'mapio-agg',
    title: 'Grundstück kaufen in Pankow',
    source_url: indexUrl,
    price_eur: 11500,
    price_kind: 'asking_price',
    area_m2: 709,
    source_text: 'Suche anpassen. Baugrundstück zum Kauf 390.000 €. Fläche 11.500 €.',
    fetched_at: NOW,
  });
  assert.equal(indexAggregate.offer_quality.kind, 'index');
  assert.equal(indexAggregate.offer_quality.excluded_from_sale_views, true);
  assert.equal(indexAggregate.price_eur, null);
  assert.equal(acquisitionEstimate(indexAggregate, BUDGET_OPTIONS).budget_status, 'unknown');

  // Non-asking Mapio cards (Preis auf Anfrage, Pacht/Miete, Mindestgebot, unit-only €/m²) must never become budget fits.
  const nonAskingHtml = `
    <html><body>
      <a href="/expose/poa-1"><div><p title="POA">Baugrundstück zum Kauf</p><p>Preis auf Anfrage</p><p>600 m²</p><p>10115 Berlin</p></div></a>
      <a href="/expose/pacht-2"><div><p title="Pacht">Pachtangebot Grundstück</p><p>450 € / Monat</p><p>900 m²</p><p>10115 Berlin</p></div></a>
      <a href="/expose/bid-3"><div><p title="Bid">Baugrundstück zum Kauf</p><p>Mindestgebot 9.500 €</p><p>500 m²</p><p>10115 Berlin</p></div></a>
      <a href="/expose/unit-4"><div><p title="Unit">Baugrundstück zum Kauf</p><p>110 €/m²</p><p>Fläche offen</p><p>10115 Berlin</p></div></a>
    </body></html>`;
  const nonAskingRes = portalPage(nonAskingHtml, indexUrl, PROFILE, NOW);
  assert.equal(nonAskingRes.candidates.length, 4);
  for (const card of nonAskingRes.candidates) {
    assert.equal(card.extraction_stage, 'index');
    const normalized = normalizeOffer(card);
    const est = acquisitionEstimate(normalized, BUDGET_OPTIONS);
    assert.equal(normalized.price_eur, null);
    assert.equal(est.screening_total_eur, null);
    assert.equal(est.budget_status, 'unknown');
  }

  assertIdempotentAndDomainInvariants([...res.candidates, ...nonAskingRes.candidates], 'Mapio');
});

// 6. DIIA Adapter (diia.html)
test('6. DIIA: portalPage treats voluntary auction Startpreis as minimum_offer_eur, never confirmed purchase price', () => {
  const res = portalPage(
    readFixture('portals/diia.html'),
    'https://www.diia.de/?page=objectListRunning&thema=auctions',
    PROFILE,
    NOW,
  );
  assert.equal(res.parser, 'diia_live_auction_cards');
  assert.equal(res.candidates.length, 2);

  for (const card of res.candidates) {
    assert.equal(card.source, 'sale');
    assert.equal(card.auction_type, 'voluntary');
    assert.equal(card.price_eur, null);
    assert.equal(card.valuation_eur, null);
    assert.equal(card.price_kind, 'minimum_offer');
    assert.equal(card.minimum_offer_eur, 5000);
    assert.equal(card.auction_date, '2026-10-15');
    assert.equal(card.extraction_stage, 'index');
    assert.equal(card.state, 'br');

    const normalized = normalizeOffer(card);
    const est = acquisitionEstimate(normalized, BUDGET_OPTIONS);
    assert.equal(normalized.price_eur, null);
    assert.equal(est.purchase_eur, null);
    assert.equal(est.screening_total_eur, null);
    assert.equal(est.budget_status, 'unknown');
  }

  // Also cover the DIIA detail page parser branch.
  const detailHtml = `
    <html><body><main>
      <h1>Baugrundstück in Brandenburg</h1>
      <p>Grundstück 1.200 m², 14770 Brandenburg an der Havel. Startpreis 7.500 EUR. Freiwillige Auktion.</p>
    </main></body></html>`;
  const detailRes = portalPage(
    detailHtml,
    'https://www.diia.de/?thema=auctions&page=auctionObjectDetail&loadObjectId=55555',
    PROFILE,
    NOW,
  );
  assert.equal(detailRes.parser, 'diia_object_detail');
  assert.equal(detailRes.candidates.length, 1);
  assert.equal(detailRes.candidates[0].extraction_stage, 'detail');
  assert.equal(detailRes.candidates[0].price_eur, null);
  assert.equal(detailRes.candidates[0].minimum_offer_eur, 7500);
  assert.equal(detailRes.candidates[0].price_kind, 'minimum_offer');

  assertIdempotentAndDomainInvariants([...res.candidates, ...detailRes.candidates], 'DIIA');
});

// 7. DB Adapter (db.html)
test('7. DB: portalPage extracts land markers from db.html with unique detail URLs and open prices', () => {
  const res = portalPage(
    readFixture('portals/db.html'),
    'https://www.bahnliegenschaften.de/immobilien/',
    PROFILE,
    NOW,
  );
  assert.equal(res.parser, 'db_property_markers');
  assert.equal(res.scanned_records, 4);
  // Only the 2 land plots are kept; the 2 office listings (Büroflächen) are filtered out.
  assert.equal(res.candidates.length, 2);
  assert.equal(new Set(res.candidates.map((c) => c.source_url)).size, 2);
  assert.ok(res.candidates.every((c) => c.source_url.includes('/detailseite/')));
  assert.ok(res.candidates.every((c) => c.extraction_stage === 'index'));
  assert.ok(res.candidates.every((c) => c.price_eur === null));
  assert.ok(res.candidates.every((c) => c.price_kind === 'unknown'));

  assert.equal(res.candidates[0].state, 'br');
  assert.equal(res.candidates[0].area_m2, null);
  assert.equal(res.candidates[1].state, 'ni');
  assert.equal(res.candidates[1].area_m2, 5000);

  assertIdempotentAndDomainInvariants(res.candidates, 'DB');
});

// 8. LGSA Adapter (classifiedDetail / parseHTML with lgsa-detail.html)
test('8. LGSA: lgsa-detail.html tender minimum offer is never treated as asking_price', () => {
  const html = readFixture('lgsa-detail.html');
  const url =
    'https://www.lgsa.de/de/grundstuecke/grundstueckdetailseite/landwirtschafts-garten-wohnbauflaeche/517-055-5-268/';

  // Verify linkedom parseHTML parses the fixture DOM cleanly and classifiedDetail does not misread it.
  const { document } = parseHTML(html);
  assert.equal(
    document.querySelector('h1')?.textContent.trim(),
    'Landwirtschafts-, Garten-, Wohnbaufläche',
  );
  assert.equal(classifiedDetail(html, url, PROFILE, NOW), null);

  const res = portalPage(html, url, PROFILE, NOW);
  assert.equal(res.parser, 'lgsa_object_detail');
  assert.equal(res.candidates.length, 1);

  const offer = res.candidates[0];
  assert.equal(offer.extraction_stage, 'detail');
  assert.equal(offer.price_eur, null);
  assert.equal(offer.price_kind, 'minimum_offer');
  assert.notEqual(offer.price_kind, 'asking_price');
  assert.equal(offer.minimum_offer_eur, 53900);
  assert.ok(
    offer.price_observations.some((o) => o.kind === 'guide_value' && o.amount === 77000),
    'expected guide_value observation of 77000 EUR',
  );
  assert.equal(offer.area_m2, null);
  assert.equal(offer.area_status, 'unknown');
  assert.equal(offer.offer_deadline, '2026-11-11');
  assert.equal(offer.offer_deadline_time, '12:00');
  assert.equal(offer.documents.length, 1);
  assert.match(offer.documents[0].url, /517-055-5exposee_1\.pdf$/);

  const normalized = normalizeOffer(offer);
  const est = acquisitionEstimate(normalized, BUDGET_OPTIONS);
  assert.equal(normalized.price_eur, null);
  assert.equal(est.purchase_eur, null);
  assert.equal(est.screening_total_eur, null);
  assert.equal(est.budget_status, 'unknown');

  assertIdempotentAndDomainInvariants([offer], 'LGSA');
});

// 9. KRZN / WFS Open-Data Adapter (cataloguePage, wfsPage, geojsonPage, gmlPage)
test('9. KRZN / WFS: open-land-data parses CKAN catalogue, WFS capabilities, GeoJSON, and GML fixtures', () => {
  const govdata = JSON.parse(readFixture('open-data/govdata.json'));
  const cat = cataloguePage(
    govdata,
    'https://www.govdata.de/ckan/api/3/action/package_search?q=Verkaufsgrundst%C3%BCcke&rows=50&start=0',
    PROFILE,
  );
  assert.equal(cat.parser, 'govdata_ckan');
  assert.equal(cat.candidates.length, 0);
  assert.equal(cat.datasets.length, 4);
  assert.equal(cat.next.filter((t) => t.kind === 'geojson').length, 4);
  assert.equal(cat.next.filter((t) => t.kind === 'wfs_capabilities').length, 4);
  assert.equal(
    cat.next.some((t) => /wms_kkle/i.test(t.url)),
    false,
  );

  // WFS Capabilities (GML-only service) -> queues gml_offer GetFeature task with paging.
  const caps = wfsPage(
    readFixture('open-data/lehn-capabilities.xml'),
    'https://www.geoportal-klosterlehnin.de/isk/lehn_immobilien?service=WFS&request=GetCapabilities',
    {
      source_type_origin: 'govdata_catalogue_link',
      dataset_url: 'https://data.gov.de/suche/daten/lehn',
    },
  );
  assert.equal(caps.parser, 'wfs_capabilities');
  assert.equal(caps.next.length, 1);
  assert.equal(caps.next[0].kind, 'gml_offer');
  assert.equal(caps.next[0].profile.paging_supported, true);
  assert.equal(new URL(caps.next[0].url).searchParams.get('startIndex'), '0');

  // Straelen GeoJSON: €/m² * m² computes total and preserves additional connection cost notice & geometry claim.
  const straelenUrl =
    'https://geoservices.krzn.de/security-proxy/services/wfs_kkle_verkaufsgrund?SERVICE=WFS&TYPENAME=gis:stra_verkaufsgrundstuecke&outputFormat=application/geo%2Bjson';
  const straelen = geojsonPage(
    JSON.parse(readFixture('open-data/straelen.geojson')),
    straelenUrl,
    {
      name: 'Kommunale Verkaufsgrundstücke Straelen',
      municipality_claim: 'Straelen',
      municipality_basis: 'catalogue_metadata',
    },
    NOW,
  );
  assert.equal(straelen.parser, 'public_geojson_sale_features');
  assert.equal(straelen.candidates.length, 6);
  assert.equal(straelen.candidates[0].price_kind, 'asking_price_per_m2');
  assert.equal(straelen.candidates[0].price_per_m2, 220);
  assert.equal(straelen.candidates[0].area_m2, 247);
  assert.equal(straelen.candidates[0].price_eur, 54340);
  assert.equal(straelen.candidates[0].parcel_geometry.status, 'published_geometry_claim');
  assert.ok(straelen.candidates[0].issues.some((i) => /Anschluss/.test(i)));

  // Kevelaer GeoJSON: bare numeric price without currency/unit stays null & flagged ambiguous, reserved stays flagged.
  const kevelaerUrl =
    'https://geoservices.krzn.de/security-proxy/services/wfs_kkle_verkaufsgrund?SERVICE=WFS&TYPENAME=gis:keve_verkaufsgrundstuecke&outputFormat=application/geo%2Bjson';
  const kevelaer = geojsonPage(
    JSON.parse(readFixture('open-data/kevelaer.geojson')),
    kevelaerUrl,
    {
      name: 'Kommunale Verkaufsgrundstücke Kevelaer',
      municipality_claim: 'Kevelaer',
      municipality_basis: 'catalogue_metadata',
    },
    NOW,
  );
  assert.equal(kevelaer.candidates.length, 2);
  assert.equal(kevelaer.candidates[0].price_eur, null);
  assert.equal(kevelaer.candidates[0].price_unit_ambiguous, true);
  assert.equal(kevelaer.candidates[0].reserved, true);

  // Uedem GML: separates marketed/expired (53) from active (26) plots and avoids unverified geometry interpretation.
  const uedemUrl =
    'https://geoservices.krzn.de/security-proxy/services/wfs_kkle_verkaufsgrund?SERVICE=WFS&TYPENAME=gis:uede_verkaufsgrundstuecke';
  const uedem = gmlPage(
    readFixture('open-data/uedem.gml'),
    uedemUrl,
    {
      name: 'Kommunale Verkaufsgrundstücke Uedem',
      municipality_claim: 'Uedem',
      municipality_basis: 'catalogue_metadata',
    },
    NOW,
  );
  assert.equal(uedem.parser, 'public_gml_sale_features');
  assert.equal(uedem.candidates.length, 79);
  assert.equal(uedem.candidates.filter((c) => c.expired).length, 53);
  assert.equal(uedem.candidates.filter((c) => !c.expired).length, 26);
  assert.equal(uedem.candidates[0].parcel_geometry.status, 'gml_geometry_not_interpreted');

  // Kloster Lehnin GML: parses Preis_EUR, keeps VB unknown, and flags stale records >2 years old.
  const lehnUrl =
    'https://www.geoportal-klosterlehnin.de/isk/lehn_immobilien?SERVICE=WFS&TYPENAME=ms:immobilien';
  const lehn = gmlPage(
    readFixture('open-data/lehn-features.gml'),
    lehnUrl,
    {
      name: 'Kloster Lehnin',
      municipality_claim: 'Kloster Lehnin',
      municipality_basis: 'catalogue_metadata',
    },
    NOW,
  );
  assert.equal(lehn.parser, 'public_gml_sale_features');
  assert.equal(lehn.candidates.length, 6);
  assert.equal(lehn.candidates[0].price_eur, 368000);
  assert.equal(lehn.candidates[0].price_kind, 'asking_price');
  assert.equal(lehn.candidates[2].price_eur, null);
  assert.equal(lehn.candidates[2].price_kind, 'unknown');
  assert.equal(lehn.candidates.filter((c) => c.source_stale).length, 3);

  assertIdempotentAndDomainInvariants(
    [...straelen.candidates, ...kevelaer.candidates, ...uedem.candidates, ...lehn.candidates],
    'KRZN/WFS',
  );
});
