import { DOMParser } from 'linkedom';
import { publicURL } from './network.mjs';
import { clean, classify } from './core.mjs';
import { landArea } from './crawler.mjs';
import { priceEvidence, germanAmount } from './prices.mjs';
import { mediation } from './intermediation.mjs';
export const GOV_QUERIES = [
  'Verkaufsgrundstücke',
  'Immobilienangebote',
  'kommunale Baugrundstücke',
];
export const catalogueURL = (q, start = 0) =>
  'https://www.govdata.de/ckan/api/3/action/package_search?q=' +
  encodeURIComponent(q) +
  '&rows=50&start=' +
  start;
const local = (n) => n.localName?.split(':').at(-1),
  children = (n, name) => [...n.querySelectorAll('*')].filter((v) => local(v) === name);
const param = (u, name) =>
  [...u.searchParams].find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? null;
const setParam = (u, name, value) => {
  for (const k of [...u.searchParams.keys()])
    if (k.toLowerCase() === name.toLowerCase()) u.searchParams.delete(k);
  u.searchParams.set(name, String(value));
};
const knownTotal = (v) =>
  v != null && v !== '' && v !== 'unknown' && Number.isSafeInteger(Number(v)) && Number(v) >= 0
    ? Number(v)
    : null;
const endpoint = (u) => u.origin + u.pathname;
function datasetProfile(d) {
  const city =
    (d.extras || []).find((e) => e.key === 'contact_city')?.value ||
    (/^Kommunale Verkaufsgrundstücke\s+(.+)$/i.exec(d.title || '')?.[1] ?? null);
  return {
    id: 'govdata:' + d.id,
    name: d.title,
    category: 'public_seller',
    curated: true,
    source_type_origin: 'govdata_catalogue_link',
    dataset_id: d.id,
    dataset_url: 'https://data.gov.de/suche/daten/' + d.name,
    municipality_claim: city,
    municipality_basis: city ? 'catalogue_metadata' : 'unknown',
  };
}
export function feedNamespace(url) {
  const u = publicURL(url),
    layer = [...u.searchParams].find(([k]) => /^typenames?$/i.test(k))?.[1] || '';
  return u.origin + u.pathname + '|' + layer;
}
function xmlDocument(xml, root) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('XML-Deklarationen mit externen Entitäten nicht unterstützt.');
  const d = new DOMParser().parseFromString(xml, 'text/xml');
  if (children(d, 'ExceptionReport').length || children(d, 'ServiceExceptionReport').length)
    throw new Error('WFS-Dienstausnahme; keine leere Angebotsliste.');
  if (local(d.documentElement) !== root) throw new Error('Unerwartete WFS-XML-Struktur.');
  return d;
}
export function cataloguePage(json, url, profile) {
  if (!json.success || !Array.isArray(json.result?.results) || !Number.isFinite(json.result.count))
    throw new Error('GovData-Katalogantwort nicht lesbar.');
  const next = [],
    datasets = [],
    bindings = {};
  for (const d of json.result.results)
    for (const r of d.resources || [])
      try {
        const u = publicURL(r.url),
          layer = param(u, 'typeNames') || param(u, 'typeName');
        if (layer && /GetFeature/i.test(param(u, 'request') || '')) {
          bindings[endpoint(u)] ??= {};
          bindings[endpoint(u)][layer] = datasetProfile(d);
        }
      } catch {
        // Skip catalogue resources without a valid public URL.
      }
  for (const d of json.result.results) {
    if (
      !/verkaufsgrund|immobilienangebot|grundst.*(?:verkauf|angebot)/i.test(d.title + ' ' + d.name)
    )
      continue;
    datasets.push({
      id: d.id,
      title: d.title,
      metadata_modified: d.metadata_modified,
      url: 'https://data.gov.de/suche/daten/' + d.name,
    });
    for (const r of d.resources || [])
      try {
        const u = publicURL(r.url),
          format = (r.format || '').split('/').at(-1).toUpperCase(),
          service = [...u.searchParams].find(([k]) => k.toLowerCase() === 'service')?.[1],
          request = [...u.searchParams].find(([k]) => k.toLowerCase() === 'request')?.[1];
        let kind;
        if (format === 'GEOJSON' || /geo.?json/i.test(u.search)) kind = 'geojson';
        else if (
          format !== 'VIEW' &&
          service?.toUpperCase() === 'WFS' &&
          /GetCapabilities/i.test(request || '')
        )
          kind = 'wfs_capabilities';
        else continue;
        next.push({
          kind,
          url: u.href,
          profile: { ...datasetProfile(d), layer_bindings: bindings[endpoint(u)] || {} },
          task_role: kind === 'geojson' ? 'feed' : 'catalogue',
          priority: 12,
          depth: 0,
        });
      } catch {
        // Skip catalogue resources without a valid public URL.
      }
  }
  const u = new URL(url),
    start = Number(u.searchParams.get('start') || 0) + json.result.results.length;
  if (start < json.result.count && json.result.results.length) {
    u.searchParams.set('start', String(start));
    next.push({
      kind: 'gov_catalogue',
      url: u.href,
      profile,
      task_role: 'catalogue',
      priority: 18,
    });
  }
  return {
    candidates: [],
    next,
    links: [],
    documents: [],
    parser: 'govdata_ckan',
    datasets,
    total_available_datasets: json.result.count,
    scanned_datasets: json.result.results.length,
  };
}
export function wfsPage(xml, url, profile) {
  const doc = xmlDocument(xml, 'WFS_Capabilities');
  const operations = children(doc, 'Operation').filter(
    (n) => n.getAttribute('name') === 'GetFeature',
  );
  const formats = operations.flatMap((n) =>
    children(n, 'Parameter')
      .filter((p) => p.getAttribute('name') === 'outputFormat')
      .flatMap((p) => children(p, 'Value').map((v) => v.textContent)),
  );
  const types = children(doc, 'FeatureType')
    .map((n) => ({
      name: children(n, 'Name')[0]?.textContent,
      title: children(n, 'Title')[0]?.textContent,
      formats: children(n, 'OutputFormats').flatMap((p) =>
        children(p, 'Format').map((v) => v.textContent),
      ),
    }))
    .filter((t) => t.name);
  if (!types.length)
    return {
      candidates: [],
      next: [],
      links: [],
      documents: [],
      parser: 'wfs_capabilities',
      review: 'wfs_no_feature_types',
      feature_types: types,
    };
  const next = types
    .filter((t) => /grund|immobil|angebot|verkauf|liegenschaft/i.test(t.name + ' ' + t.title))
    .map((t) => {
      const u = new URL(url);
      for (const k of [...u.searchParams.keys()])
        if (
          /^(?:request|service|version|typenames?|outputformat|count|maxfeatures|startindex|srsname)$/i.test(
            k,
          )
        )
          u.searchParams.delete(k);
      const version = doc.documentElement.getAttribute('version') || '2.0.0',
        v2 = version.startsWith('2.'),
        supported = (t.formats.length ? t.formats : formats).find((f) => /json/i.test(f)),
        paging =
          v2 ||
          children(doc, 'Constraint').some(
            (n) =>
              n.getAttribute('name') === 'ImplementsResultPaging' && /true/i.test(n.textContent),
          );
      u.searchParams.set('service', 'WFS');
      u.searchParams.set('request', 'GetFeature');
      u.searchParams.set('version', version);
      u.searchParams.set(v2 ? 'typeNames' : 'typeName', t.name);
      if (supported) u.searchParams.set('outputFormat', supported);
      u.searchParams.set(v2 ? 'count' : 'maxFeatures', '1000');
      if (paging) u.searchParams.set('startIndex', '0');
      const bound = profile.layer_bindings?.[t.name],
        layerProfile = bound
          ? { ...bound, layer_name: t.name, layer_title: t.title }
          : {
              id: 'wfs:' + endpoint(u) + '|' + t.name,
              name: t.title || t.name,
              category: 'public_seller',
              source_type_origin: profile.source_type_origin,
              dataset_url: profile.dataset_url,
              layer_name: t.name,
              layer_title: t.title,
              municipality_claim: null,
              municipality_basis: 'unmapped_layer',
            };
      return {
        kind: supported ? 'geojson' : 'gml_offer',
        url: u.href,
        profile: { ...layerProfile, wfs_version: version, paging_supported: paging },
        task_role: 'feed',
        priority: 12,
        depth: 0,
      };
    });
  return {
    candidates: [],
    next,
    links: [],
    documents: [],
    parser: 'wfs_capabilities',
    feature_types: types,
    review: next.length ? null : 'wfs_no_sale_feature_type',
  };
}
function geometryClaim(g, json) {
  if (!g || !['Polygon', 'MultiPolygon', 'Point'].includes(g.type)) return null;
  const coords = [];
  function scan(a) {
    if (!Array.isArray(a)) return;
    if (typeof a[0] === 'number') coords.push(a);
    else a.forEach(scan);
  }
  scan(g.coordinates);
  const crs = json.crs?.properties?.name || 'GeoJSON default CRS84';
  if (
    coords.length > 10000 ||
    !coords.length ||
    coords.some(
      (c) =>
        !Number.isFinite(c[0]) ||
        !Number.isFinite(c[1]) ||
        c[0] < 5 ||
        c[0] > 16 ||
        c[1] < 47 ||
        c[1] > 56,
    ) ||
    (json.crs && !/4326|CRS84/i.test(crs))
  )
    return { status: 'unsupported_crs_or_geometry', crs, parcel_match_verified: false };
  return {
    status: 'published_geometry_claim',
    crs,
    geometry: g,
    bbox: [
      Math.min(...coords.map((c) => c[0])),
      Math.min(...coords.map((c) => c[1])),
      Math.max(...coords.map((c) => c[0])),
      Math.max(...coords.map((c) => c[1])),
    ],
    parcel_match_verified: false,
  };
}
export function geojsonPage(json, url, profile, now) {
  if (json.type !== 'FeatureCollection' || !Array.isArray(json.features))
    throw new Error('GeoJSON-Angebotsliste fehlt; WFS-Ausnahmen sind keine Nulltreffer.');
  profile = profile || {};
  const sourceURL = new URL(url),
    layer = param(sourceURL, 'typeNames') || param(sourceURL, 'typeName');
  profile = {
    ...profile,
    ...(layer
      ? {
          layer_name: layer,
          ...(!profile.municipality_claim
            ? { name: layer, municipality_basis: 'unmapped_layer' }
            : {}),
        }
      : {}),
  };
  profile = {
    ...profile,
    name: profile.name || profile.layer_name || 'Amtlicher Verkaufsdatensatz',
  };
  const candidates = [],
    next = [];
  for (const [index, f] of json.features.entries()) {
    const p = f.properties || {},
      entries = Object.entries(p),
      field = (pattern) => entries.find(([k]) => pattern.test(k))?.[1],
      title = clean(
        field(/^(?:BEZEICHNUNG|titel|title|name)$/i) || profile.name + ' · ' + (f.id || index),
      );
    const text = entries.map(([k, v]) => k + ': ' + String(v ?? '')).join('\n'),
      rawArea = field(/GRUNDSTUECKSGROESSE|grundstücksgröße|grund.*fl.che|flaeche|^area$/i),
      a = landArea(String(rawArea || '')),
      rawPrice = String(field(/KAUFPREIS|^preis$|^price$/i) || ''),
      prices = priceEvidence('Kaufpreis: ' + rawPrice, a),
      status = String(field(/^STATUS$|verf.gbarkeit/i) || ''),
      identity = String(f.id || field(/^FLURSTUECKS_ID$/i) || 'properties:' + JSON.stringify(p));
    // Bare numeric price columns do not establish currency or object/m² unit.
    const unclear = rawPrice && !/€|EUR|Euro/i.test(rawPrice),
      issues = [],
      unavailable =
        !/nicht\s+(?:vergeben|verkauft|vermarktet)/i.test(status) &&
        /\b(?:vermarktet|vergeben|verkauft)\b/i.test(status);
    if (unclear) issues.push('Datensatzpreis ohne Währung/Einheit: Gesamtkaufpreis ungeklärt');
    if (/zzgl|anschluss|beitr.g/i.test(rawPrice))
      issues.push('Zusätzliche Anschluss-/Erschließungsbeiträge offen');
    if (/reserviert/i.test(status) || unavailable)
      issues.push('Verfügbarkeit eingeschränkt laut Datensatz');
    candidates.push({
      id: 'geo:' + (profile.dataset_id || profile.layer_name || profile.id) + ':' + identity,
      property_key: identity,
      title,
      source: 'sale',
      provider: profile.name,
      source_category: 'public_seller',
      source_type_origin: profile.source_type_origin,
      source_url: url,
      source_dataset_namespace: feedNamespace(url),
      source_feed: { kind: profile.feed_kind || 'geojson', profile },
      listing_identity: 'dataset_feature',
      location:
        profile.municipality_claim ??
        (profile.layer_name
          ? 'Ort unbekannt · ' + profile.layer_name
          : profile.name.replace(/^Kommunale Verkaufsgrundstücke\s*/i, '')),
      location_basis: profile.municipality_basis || 'dataset_label_claim',
      state: profile.state || null,
      area_m2: a,
      area_display_claim: rawArea ?? null,
      area_unit_ambiguous: rawArea != null && a == null,
      ...prices,
      display_price_claim: rawPrice,
      price_unit_ambiguous: !!unclear,
      ...classify(title + ' ' + text),
      issues: [...classify(title + ' ' + text).issues, ...issues],
      intermediation: mediation(text, url),
      availability_claim: status,
      reserved: /reserviert/i.test(status),
      expired: unavailable,
      parcel_mentions: field(/^FLURSTUECKS_ID$/i) ? [String(field(/^FLURSTUECKS_ID$/i))] : [],
      parcel_geometry: geometryClaim(f.geometry, json),
      source_text: JSON.stringify(p),
      source_text_basis: 'geojson_feature_properties',
      source_text_complete: true,
      extraction_stage: 'detail',
      fetched_at: now,
      documents: [],
      provenance: {
        url,
        fetched_at: now,
        extractor: 'public_geojson_feature',
        json_pointer: '/features/' + index,
        dataset_url: profile.dataset_url,
        feature_id: identity,
        layer_name: profile.layer_name || null,
      },
      permission_verified: false,
      price_verified: false,
    });
  }
  const u = new URL(url),
    count = Number(param(u, 'count') || param(u, 'maxFeatures')),
    start = Number(param(u, 'startIndex') || 0),
    matched = knownTotal(json.numberMatched ?? json.totalFeatures),
    signature = JSON.stringify(candidates.map((r) => r.property_key).sort()),
    paging = profile.paging_supported ?? !/^1\./.test(param(u, 'version') || '2.0.0');
  const repeated = start > 0 && profile.previous_page_signature === signature,
    full = count > 0 && json.features.length >= count,
    totalInconsistent = matched != null && matched < start + json.features.length,
    more =
      json.features.length > 0 &&
      (matched != null ? start + json.features.length < matched || full : full);
  if (!repeated && paging && count > 0 && more) {
    setParam(u, 'startIndex', start + json.features.length);
    next.push({
      kind: 'geojson',
      url: u.href,
      profile: { ...profile, previous_page_signature: signature },
      task_role: 'feed',
      priority: 12,
    });
  }
  return {
    candidates: repeated ? [] : candidates,
    next,
    links: [],
    documents: [],
    parser: 'public_geojson_sale_features',
    scanned_records: json.features.length,
    total_available_records: totalInconsistent || (full && next.length) ? null : matched,
    reported_total_claim: matched,
    total_claim_inconsistent: totalInconsistent,
    paging_lookahead: !!next.length,
    review: repeated
      ? 'paging_no_progress'
      : full && !next.length
        ? 'geojson_possible_server_limit'
        : null,
  };
}

export function gmlPage(xml, url, profile, now) {
  const doc = xmlDocument(xml, 'FeatureCollection'),
    nodes = [...children(doc, 'member'), ...children(doc, 'featureMember')]
      .map((n) => n.firstElementChild)
      .concat(children(doc, 'featureMembers').flatMap((n) => [...n.children])),
    features = [];
  for (const node of nodes) {
    if (!node) continue;
    const p = {};
    for (const n of [...node.children])
      if (!n.children.length && !/boundedBy|geometry/i.test(local(n)))
        p[local(n)] = clean(n.textContent);
    const id = node.getAttribute('gml:id') || p.FLURSTUECKS_ID || p.id || p.ID || null;
    // Missing stable feature IDs must not use page position as enduring identity.
    const fallback = JSON.stringify(p);
    features.push({
      type: 'Feature',
      id: id || 'properties:' + fallback,
      properties: p,
      geometry: null,
    });
  }
  const total = knownTotal(doc.documentElement.getAttribute('numberMatched'));
  const parsed = geojsonPage(
    { type: 'FeatureCollection', features, numberMatched: total },
    url,
    { ...profile, feed_kind: 'gml_offer' },
    now,
  );
  for (const r of parsed.candidates) {
    const props = JSON.parse(r.source_text),
      raw = Object.entries(props).find(([k]) => /^Preis_EUR$/i.test(k));
    if (raw) {
      const value = germanAmount(raw[1]);
      if (value > 0) {
        r.price_eur = value;
        r.price_kind = 'asking_price';
        r.price_unit_ambiguous = false;
        r.price_observations = [
          {
            kind: 'asking_price',
            amount: value,
            currency: 'EUR',
            unit: 'object',
            source_field: raw[0],
          },
        ];
        r.issues = r.issues.filter((i) => !i.startsWith('Datensatzpreis ohne'));
      }
    }
    const date = Object.entries(props).find(([k]) => /datum.*aktualisierung|stand.*datum/i.test(k));
    if (date) {
      const m = date[1].match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
      r.source_updated_at_claim = m ? m[3] + '-' + m[2] + '-' + m[1] : date[1];
      if (
        Number.isFinite(Date.parse(r.source_updated_at_claim)) &&
        Date.parse(now) - Date.parse(r.source_updated_at_claim) > 730 * 86400000
      ) {
        r.source_stale = true;
        r.issues.push(
          'Objektstand älter als zwei Jahre; heutiger Abruf macht Angaben nicht aktuell',
        );
      }
    }
    r.provenance.extractor = 'public_gml_feature';
    r.source_text_basis = 'gml_feature_properties';
    r.parcel_geometry = { status: 'gml_geometry_not_interpreted', parcel_match_verified: false };
  }
  for (const t of parsed.next) t.kind = 'gml_offer';
  parsed.parser = 'public_gml_sale_features';
  return parsed;
}
