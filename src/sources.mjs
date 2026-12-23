import {
  STATES,
  parseAuctions,
  parseSales,
  rankAndFilter,
  passesLandFilters,
  validateSearch,
} from './core.mjs';
import { recordObservations } from './history.mjs';
import { fetchPublic } from './network.mjs';
import { SOURCE_CATALOG } from './source-catalog.mjs';
import { crawlSources } from './crawler.mjs';
import { ownSources, storeCrawlReports } from './source-registry.mjs';
import { normalizeOffer } from './offer-policy.mjs';
export { allowedByRobots } from './network.mjs';
export async function readPublicDocument(url) {
  const r = await fetchPublic(url, { reject_redirect: true });
  if (r.text === null) throw new Error('PDF: readDocument verwenden.');
  return r.text;
}
async function pool(values, fn, concurrency = 3) {
  const results = [];
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (index < values.length) {
        const i = index++;
        try {
          results[i] = await fn(values[i]);
        } catch (e) {
          results[i] = { error: e.message };
        }
      }
    }),
  );
  return results;
}
export async function auctions(state, options = {}) {
  const body = new URLSearchParams({
    land_abk: state,
    ger_id: '0',
    order_by: '2',
    vtermin: new Date().toISOString().slice(0, 10),
  });
  const objTypes =
    Array.isArray(options?.zvg_obj_types) && options.zvg_obj_types.length
      ? options.zvg_obj_types.map(String)
      : ['14', '15', '16', '17'];
  for (const x of objTypes) body.append('obj_arr[]', x);
  const r = await fetchPublic('https://www.zvg-portal.de/index.php?button=Suchen&all=1', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    refresh: options.refresh,
    robots_policy: options.robots_policy,
  });
  const hasGarageTypes = objTypes.some((t) => ['9', '10', '11', '12'].includes(t));
  const onlyGarageTypes =
    objTypes.length > 0 && objTypes.every((t) => ['9', '10', '11', '12'].includes(t));
  const items = parseAuctions(r.text || '', state, new Date(r.fetched_at)).map((item) => {
    if (!hasGarageTypes) return item;
    const isMainBuilding =
      /Einfamilienhaus|Eigentumswohnung|Zweifamilienhaus|Doppelhaushälfte/i.test(item.title || '');
    const hasGarageCue = /garage|stellplatz|tiefgarage|parkplatz|carport|parkhaus|garagen/i.test(
      (item.title || '') + ' ' + (item.location || ''),
    );
    if (!isMainBuilding && (onlyGarageTypes || hasGarageCue))
      return { ...item, asset_class: 'garage_parking' };
    return item;
  });
  if (
    !items.length &&
    !/keine[\s\S]{0,100}(?:termine|objekte|ergebnisse|gefunden)|0 Treffer|keine Einträge|Insgesamt\s*(?:<[^>]*>\s*)*0\b/i.test(
      r.text || '',
    )
  )
    throw new Error('Keine Termine lesbar; leere Liste oder geändertes Seitenformat.');
  return {
    items,
    state,
    provider: 'ZVG-Portal',
    fetched_at: r.fetched_at,
    cached: r.cached,
    status: 'ok',
    robots: r.robots,
  };
}
export function saleJobs(options) {
  const defaults =
    options.use === 'solar'
      ? ['freiflaeche', 'acker', 'gruenland', 'solar', 'teilflaeche']
      : options.use === 'building'
        ? [
            'baugrundstueck',
            'bauplatz',
            'bauland',
            'restgrundstueck',
            'teilflaeche',
            'abrissgrundstueck',
          ]
        : [
            'baugrundstueck',
            'bauplatz',
            'restgrundstueck',
            'teilflaeche',
            'acker',
            'gruenland',
            'freiflaeche',
          ];
  const terms = options.sale_terms.length ? [...new Set(options.sale_terms)] : defaults;
  const all = Array.from({ length: options.sale_pages }, (_, i) => i + 1).flatMap((page) =>
    terms.map((term) => ({ term, page })),
  );
  return { jobs: all.slice(0, options.sale_request_budget), planned: all.length, terms };
}
async function sales(options) {
  const { jobs, planned, terms } = saleJobs(options);
  const batches = await pool(
    jobs,
    async ({ term, page }) => {
      const url = `https://www.kleinanzeigen.de/s-grundstuecke-garten/${page > 1 ? 'seite:' + page + '/' : ''}${term}/k0c207`;
      const r = await fetchPublic(url, {
        refresh: options.refresh,
        robots_policy: options.robots_policy,
      });
      const items = parseSales(r.text || '', new Date(r.fetched_at));
      if (
        !items.length &&
        !/keine (?:Anzeigen|Ergebnisse)|0 Ergebnisse|Noch keine Anzeigen/i.test(r.text || '')
      )
        throw new Error(
          'Keine direkten Verkaufsangebote lesbar; Suchseite, Anbieter und Format prüfen.',
        );
      return { items, url, term, page, status: 'ok', cached: r.cached, robots: r.robots };
    },
    2,
  );
  return {
    items: batches.flatMap((x) => x.items || []),
    provider: 'Kleinanzeigen',
    status: batches.some((x) => x.error) ? 'partial' : 'ok',
    errors: batches.filter((x) => x.error).map((x) => x.error),
    pages: jobs.length,
    coverage: {
      terms,
      requested_pages: jobs.length,
      planned_pages: planned,
      request_budget_exhausted: jobs.length < planned,
      pages: batches.map((x, i) => ({
        term: jobs[i].term,
        page: jobs[i].page,
        status: x.error ? 'error' : 'ok',
        records: x.items?.length || 0,
        error: x.error ?? null,
        robots: x.robots ?? null,
      })),
      completeness: 'bounded_sample',
    },
  };
}
export async function collectLand(input = {}, context = {}) {
  const options = validateSearch(input),
    states = options.state === 'all' ? Object.keys(STATES) : [options.state];
  let registryWarning = null,
    profiles = [];
  if (options.include_public_sources) {
    profiles = SOURCE_CATALOG.filter((p) => options.public_source_ids.includes(p.id));
    if (options.include_registered_sources)
      try {
        profiles.push(...(await ownSources(context)).filter((s) => s.enabled));
      } catch (e) {
        registryWarning = e.message;
      }
    profiles = profiles
      .filter((p) =>
        options.source === 'auction'
          ? ['court', 'public_auction'].includes(p.category)
          : options.source === 'sale'
            ? p.category !== 'court'
            : true,
      )
      .filter((p) => options.state === 'all' || p.state === 'all' || p.state === options.state);
  }
  const [a, s, reports] = await Promise.all([
    options.source === 'sale' ? [] : pool(states, (state) => auctions(state, options)),
    options.source === 'auction' || !options.include_classifieds
      ? null
      : sales(options).catch((e) => ({
          items: [],
          status: 'error',
          error: e.message,
          provider: 'Kleinanzeigen',
        })),
    profiles.length
      ? crawlSources(profiles, {
          page_budget: options.public_page_budget,
          robots_policy: options.robots_policy,
          refresh: options.refresh,
        })
      : [],
  ]);
  let market = [...(s?.items || []), ...reports.flatMap((r) => r.candidates)].map(normalizeOffer);
  if (options.source === 'auction') market = market.filter((x) => x.source === 'auction');
  if (options.source === 'sale') market = market.filter((x) => x.source === 'sale');
  if (options.state !== 'all')
    market = market
      .filter((x) => x.state === options.state || (options.include_unverified_regions && !x.state))
      .map((x) =>
        !x.state
          ? { ...x, region_unverified: true, issues: [...x.issues, 'Bundesland nicht bestätigt'] }
          : x,
      );
  const raw = [...a.flatMap((x) => x.items || []).map(normalizeOffer), ...market],
    ranked = rankAndFilter(raw, options);
  const unpriced = market
    .filter(
      (x) =>
        !x.offer_quality?.excluded_from_sale_views &&
        !x.price_eur &&
        (!x.minimum_offer_eur || x.minimum_offer_eur < options.budget_eur) &&
        passesLandFilters(x, options),
    )
    .map((x) => ({ ...x, budget_status: 'unknown', confirmed_undervaluation: false }));
  let history = { status: 'disabled', saved: 0 };
  if (options.record_history)
    try {
      history = await recordObservations(
        [...new Map([...ranked, ...raw].map((x) => [x.id, x])).values()],
        context,
      );
    } catch {
      history = {
        status: 'unavailable',
        saved: 0,
        error: 'Suche erfolgreich, Historie derzeit nicht speicherbar.',
      };
    }
  let crawl_log_status = 'disabled';
  if (context.userId && context.env?.DB)
    try {
      await storeCrawlReports(reports, context);
      crawl_log_status = 'saved';
    } catch {
      crawl_log_status = 'unavailable';
    }
  const result = {
    filters: options,
    history,
    crawl_log_status,
    registry_warning: registryWarning,
    confirmed_deals: 0,
    auction_affordability_verified: false,
    results: ranked.slice(options.offset, options.offset + options.max_results),
    unpriced_candidates: unpriced.slice(0, 100),
    unpriced_total: unpriced.length,
    total_matches: ranked.length,
    next_offset:
      options.offset + options.max_results < ranked.length
        ? options.offset + options.max_results
        : null,
    summary: {
      auction_terms_required: ranked.filter((x) => x.source === 'auction').length,
      sale_model_fits: ranked.filter((x) => x.source === 'sale').length,
      building_indicated: ranked.filter((x) => x.building_status === 'indicated').length,
      solar_indicated: ranked.filter((x) => x.solar_status === 'indicated').length,
      auction: ranked.filter((x) => x.source === 'auction').length,
      sale: ranked.filter((x) => x.source === 'sale').length,
      unpriced: unpriced.length,
    },
    scanned_records: raw.length,
    generated_at: new Date().toISOString(),
    sources: [
      ...a.map((x, i) => ({
        provider: 'ZVG-Portal',
        state: states[i],
        status: x.error ? 'error' : x.status,
        records: x.items?.length || 0,
        cached: x.cached ?? false,
        fetched_at: x.fetched_at ?? null,
        error: x.error ?? null,
        robots: x.robots ?? null,
      })),
      ...(s
        ? [
            {
              provider: 'Kleinanzeigen',
              status: s.status,
              records: s.items.length,
              pages: s.pages,
              coverage: s.coverage,
              error: s.error ?? null,
              errors: s.errors ?? [],
            },
          ]
        : []),
      ...reports.map(({ candidates, ...r }) => r),
    ],
    coverage_notes: [
      'ZVG-Portal: Abfrage der 16 Bundesländer bei deutschlandweiter Suche. Gerichtliche Verkehrswerte sind keine Kaufpreise; Zuschlag und vollständiger Liquiditätsbedarf bleiben ungeklärt.',
      'Zusätzliche Gerichte, Gemeinden und öffentliche Verkäufer werden mit begrenztem Seitenbudget und Detailtiefe durchsucht. Gerichtliche Hinweisseiten zählen als Referenz, nicht als weitere Angebotsdatenbank.',
      'Angebote ohne Kaufpreis, Mindestgebote und Orientierungswerte erscheinen separat ohne behauptete Budgetpassung. Inseratstext belegt kein Baurecht und keine Unterbewertung.',
      'robots.txt wird entsprechend der gewählten Strategie beachtet oder protokolliert. Login, CAPTCHA, HTTP 401/403/429 und andere technische Zugriffssperren werden nicht umgangen.',
      'Maklerangebote bleiben mit Hinweis enthalten. Portale allein beweisen keine Maklervermittlung. Die Schnellabfrage ist begrenzt; für gespeicherte Folgeseiten und Quellensuche create_land_search_job verwenden.',
      'Eigene Quellen können über save_land_crawl_source ergänzt werden. Kategorie und Behördenstatus bleiben bei eigenen Eingaben als user_declared gekennzeichnet.',
      'Crawler folgt nur demselben Ursprung. Entdeckte externe Verkäufer, Gerichte und PDFs werden verlinkt und können separat geprüft werden. Keine garantierte Internet- oder Marktdeckung.',
      'Cache: 15 Minuten. Höchstens drei gleichzeitige Netzabrufe; Seitenbudgets, Fehler, Restlinks und tatsächliche Abrufzeiten sind ausgewiesen.',
      'Umkreissuche verwendet PLZ-Mittelpunkte aus GeoNames, keine Flurstücksgeometrie. Kosten- und Gewinnrechnungen bleiben Szenarien.',
    ],
  };
  return { result, raw };
}
export async function searchLand(input = {}, context = {}) {
  return (await collectLand(input, context)).result;
}
