import { NORMALIZATION_VERSION } from './versions.mjs';
import { validate, RESALE_SCHEMA } from './finance.mjs';
import { runExploitationModel } from './exploitation-finance.mjs';
import { evidenceDB } from './evidence.mjs';
import { acquisitionEstimate, TAX } from './core.mjs';
import { germanTaxScenario } from './tax-scenario.mjs';
const object = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const id = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,120}$' };
export const OPPORTUNITY_SCHEMA = object(
  {
    job_id: id,
    offset: { type: 'integer', minimum: 0, default: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
    use: { type: 'string', enum: ['all', 'building', 'solar'], default: 'all' },
    format: { type: 'string', enum: ['markdown', 'json'], default: 'markdown' },
  },
  ['job_id'],
);
export const explicitModelSchema = (schema) =>
  object(
    Object.fromEntries(
      Object.entries(schema.properties).map(([k, s]) => {
        const { default: ignored, ...field } = s;
        return [
          k,
          {
            anyOf: [field, { type: 'null' }],
            description: 'Ausdrückliche Fallannahme; null oder fehlend bedeutet unbekannt.',
          },
        ];
      }),
    ),
  );
export const UNDERWRITE_SCHEMA = object(
  {
    parameters: explicitModelSchema(RESALE_SCHEMA),
    max_stress_loss_eur: { type: 'number', minimum: 0, maximum: 100000000 },
    sensitivity: {
      type: 'array',
      maxItems: 12,
      default: [],
      items: object(
        {
          field: {
            type: 'string',
            enum: [
              'sale_eur',
              'improvement_eur',
              'other_purchase_costs_eur',
              'monthly_costs_eur',
              'holding_months',
              'stress_sale_discount_percent',
              'stress_extra_costs_eur',
            ],
          },
          low: { type: 'number', minimum: 0 },
          high: { type: 'number', minimum: 0 },
          source_note: { type: 'string', minLength: 5, maxLength: 1000 },
        },
        ['field', 'low', 'high', 'source_note'],
      ),
    },
  },
  ['parameters', 'max_stress_loss_eur'],
);
const money = (n) => Math.round(n * 100) / 100;
function ceiling(o, loss) {
  const rate = TAX[o.state] ?? 0.065;
  const scenario = (p, stress = false) => {
    const sale = o.sale_eur * (stress ? 1 - o.stress_sale_discount_percent / 100 : 1),
      months = o.holding_months + (stress ? o.stress_extra_months : 0),
      extra = stress ? o.stress_extra_costs_eur : 0,
      base = p + o.remaining_rights_cost_eur,
      tax = base <= 2500 ? 0 : base * rate,
      preExit =
        base +
        tax +
        Math.max(o.purchase_fee_min_eur, (p * o.purchase_fee_percent) / 100) +
        (p * o.purchase_broker_percent) / 100 +
        o.other_purchase_costs_eur +
        o.improvement_eur +
        o.loan_setup_eur +
        o.monthly_costs_eur * months +
        extra,
      profit = sale * (1 - o.sale_broker_percent / 100) - o.sale_fixed_costs_eur - preExit;
    return {
      net: profit - (Math.max(0, profit) * o.income_tax_reserve_percent) / 100,
      capital: preExit + o.reserve_eur,
    };
  };
  const bound = (predicate) => {
    if (!predicate(0)) return null;
    let lo = 0,
      hi = 100000001;
    if (predicate(hi)) return money(hi);
    for (let n = 0; n < 70; n++) {
      const mid = (lo + hi) / 2;
      if (predicate(mid)) lo = mid;
      else hi = mid;
    }
    return Math.floor(lo * 100) / 100;
  };
  const bounds = {
    max_purchase_for_base_target_eur: bound((p) => scenario(p).net >= o.target_net_profit_eur),
    max_purchase_for_stress_eur: bound((p) => scenario(p, true).net >= -loss),
    max_purchase_for_capital_eur: bound(
      (p) => Math.max(scenario(p).capital, scenario(p, true).capital) <= o.budget_eur,
    ),
  };
  return {
    ...bounds,
    robust_purchase_ceiling_eur: Object.values(bounds).some((v) => v === null)
      ? null
      : Math.min(...Object.values(bounds)),
    zero_price_scenario: { base: scenario(0), stress: scenario(0, true) },
  };
}
export function underwrite(input) {
  const o = validate(UNDERWRITE_SCHEMA, input);
  o.sensitivity = o.sensitivity.map((s) =>
    validate(UNDERWRITE_SCHEMA.properties.sensitivity.items, s),
  );
  const strict = runExploitationModel({ model: 'resale', parameters: o.parameters });
  if (strict.status !== 'scenario_complete')
    return {
      ...strict,
      robust_purchase_ceiling_eur: null,
      format: 'markdown',
      text:
        '# Bedingte Kaufpreisgrenze\n\nNicht berechenbar. Es fehlen ausdrückliche fallbezogene Eingaben:\n\n' +
        strict.missing.map((m) => '- ' + m.field).join('\n'),
    };
  const p = strict.result.inputs;
  if (p.loan_eur > 0 || p.acquisition_type === 'auction')
    return {
      status: 'requires_specialized_cashflow_model',
      robust_purchase_ceiling_eur: null,
      investment_ready: false,
      text: '# Bedingte Kaufpreisgrenze\n\nFür Finanzierung oder Auktion zuerst datierte Zahlungen, Sicherheitsleistung, Rechte, Gebühren und Erwerbsbedingungen mit calculate_land_cashflows / calculate_auction modellieren. Dieses inverse Modell rechnet gewöhnlichen Erwerb ohne Darlehen.',
      format: 'markdown',
    };
  const result = ceiling(p, o.max_stress_loss_eur),
    status =
      result.robust_purchase_ceiling_eur === null || result.robust_purchase_ceiling_eur <= 0
        ? 'no_feasible_positive_price'
        : p.purchase_eur <= result.robust_purchase_ceiling_eur
          ? 'price_within_scenario'
          : 'price_exceeds_scenario';
  const sensitivity = o.sensitivity.map((s) => {
    if (s.high < s.low) throw new Error('Spannenobergrenze kleiner als Untergrenze.');
    if (
      s.field === 'holding_months' &&
      (!Number.isInteger(s.low) || !Number.isInteger(s.high) || s.low < 1)
    )
      throw new Error('Haltedauer in der Sensitivität muss eine ganze Zahl >= 1 sein.');
    const lowInput = validate(RESALE_SCHEMA, { ...p, [s.field]: s.low }),
      highInput = validate(RESALE_SCHEMA, { ...p, [s.field]: s.high }),
      low = ceiling(lowInput, o.max_stress_loss_eur).robust_purchase_ceiling_eur,
      high = ceiling(highInput, o.max_stress_loss_eur).robust_purchase_ceiling_eur;
    return {
      ...s,
      ceiling_at_low_eur: low,
      ceiling_at_high_eur: high,
      can_reverse_price_decision:
        (low === null || p.purchase_eur > low) !== (high === null || p.purchase_eur > high),
    };
  });
  const accepted =
      status === 'price_within_scenario' && p.purchase_eur <= result.robust_purchase_ceiling_eur,
    conditions = [
      {
        id: 'price',
        condition:
          result.robust_purchase_ceiling_eur === null || result.robust_purchase_ceiling_eur <= 0
            ? 'Kein tragfähiger positiver Kaufpreis im aktuellen Szenario'
            : 'Tatsächlicher Kaufpreis höchstens ' + result.robust_purchase_ceiling_eur + ' EUR',
        verified: false,
      },
      {
        id: 'exit',
        condition:
          'Erzielbarer Verkaufserlös ' +
          p.sale_eur +
          ' EUR im Zeitraum ' +
          p.holding_months +
          ' Monate',
        verified: false,
      },
      {
        id: 'costs',
        condition:
          'Alle ausdrücklich angesetzten Kosten vollständig, ausführbar und brutto passend',
        verified: false,
      },
      {
        id: 'permission',
        condition:
          'Eigentum, Rechte, Nutzung, gesicherte Zufahrt/Erschließung und Wiederverkaufsauflagen fallbezogen geklärt',
        verified: false,
      },
      {
        id: 'tax',
        condition: 'Individuelle steuerliche Einordnung und Steuerzahlungen geklärt',
        verified: false,
      },
    ];
  const baseScenario = strict.result?.scenarios?.base || null;
  const tax_scenario = germanTaxScenario({
    profit_eur: baseScenario?.profit_before_tax_reserve_eur ?? null,
    holding_months: p.holding_months,
    marginal_income_tax_percent: p.marginal_income_tax_percent ?? null,
    prior_private_sales_5y: p.prior_private_sales_5y ?? 0,
  });
  const text =
    '# Bedingte Kaufpreisgrenze\n\nStatus: ' +
    status +
    ' · keine Kaufempfehlung. Alle Eingaben sind Nutzer-/Modellannahmen.\n\n| Grenze | EUR |\n|---|---:|\n| Basis-Zielgewinn | ' +
    result.max_purchase_for_base_target_eur +
    ' |\n| Stressverlust höchstens ' +
    o.max_stress_loss_eur +
    ' | ' +
    result.max_purchase_for_stress_eur +
    ' |\n| Kapital einschließlich Reserve im Basis- und Stressfall | ' +
    result.max_purchase_for_capital_eur +
    ' |\n| Gemeinsame Kaufpreisgrenze | ' +
    (result.robust_purchase_ceiling_eur ?? 'kein tragfähiger Kaufpreis') +
    ' |\n\nEingegebener Kaufpreis: ' +
    p.purchase_eur +
    ' EUR · ' +
    (accepted ? 'erfüllt rechnerische Bedingungen' : 'erfüllt rechnerische Bedingungen nicht') +
    '.\n\n## Zuerst klären\n\n' +
    sensitivity
      .filter((s) => s.can_reverse_price_decision)
      .map(
        (s) =>
          '- ' +
          s.field +
          ': angegebene Spanne ' +
          s.low +
          '–' +
          s.high +
          ' kann die Preisentscheidung umkehren. Herkunft: ' +
          s.source_note,
      )
      .join('\n') +
    '\n\n## Erforderliche Bedingungen\n\n' +
    conditions.map((c) => '- ' + c.condition + ' — nicht verifiziert').join('\n') +
    '\n\n## Steuer- & Haltedauer-Szenariohinweise (unverbindlich)\n\n' +
    tax_scenario.warnings.map((w) => '- ' + w).join('\n') +
    '\n\nKapitalgrenze hält sämtliche vor dem Verkauf modellierten Kosten und Reserve bereit; Verkaufseinnahmen finanzieren keine vorherigen Ausgaben. Reserve ist kein Gewinnaufwand. Steuerpuffer ist keine Steuerberechnung. Für tatsächliche Zahlungszeitpunkte calculate_land_cashflows nutzen.';
  return {
    schema_version: 'groundscout.conditional_underwriting.v2',
    status,
    scenario_only: true,
    inputs_verified: false,
    tax_advice: false,
    tax_verified: false,
    tax_scenario,
    investment_ready: false,
    price_satisfies_scenario: accepted,
    ...result,
    actual_base_capital_with_reserve_eur: strict.result.scenarios.base.peak_equity_with_reserve_eur,
    actual_stress_capital_with_reserve_eur:
      strict.result.scenarios.stress.peak_equity_with_reserve_eur,
    base_profit_eur: strict.result.scenarios.base.profit_after_tax_reserve_eur,
    stress_profit_eur: strict.result.scenarios.stress.profit_after_tax_reserve_eur,
    sensitivity,
    conditions,
    format: 'markdown',
    text,
  };
}
export function triage(record, filters) {
  const r = record,
    costs = acquisitionEstimate(r, filters),
    issues = r.issues || [],
    tasks = [],
    unavailable = !!r.expired || !!r.reserved,
    priceOpen =
      r.price_eur == null ||
      r.price_unit_ambiguous ||
      r.price_refresh_required ||
      r.price_review_required ||
      r.cost_review_required ||
      r.object_selection_required,
    stale = !!r.source_stale;
  if (unavailable)
    tasks.push({
      priority: 0,
      id: 'availability',
      reason: 'Verfügbarkeit laut Quelle eingeschränkt; nicht als frei verfügbaren Deal behandeln.',
    });
  if (r.area_conflict)
    tasks.push({
      priority: 0,
      id: 'area_conflict',
      reason: 'Widersprüchliche konkrete/Mindestfläche; kein Gesamtpreis ableitbar.',
    });
  if (r.object_selection_required)
    tasks.push({
      priority: 0,
      id: 'object_selection',
      reason:
        'Mehrere Teilobjekte/Parzellen: konkretes Einzelgrundstück, Fläche und Gesamtpreis vor Bewertung klären.',
    });
  if (r.cost_review_required)
    tasks.push({
      priority: 0,
      id: 'commission_terms',
      reason:
        'Widersprüchliche oder unklare Provisionsvereinbarung (Prozent/Festbetrag); Erwerbsnebenkosten klären.',
    });
  if (priceOpen)
    tasks.push({
      priority: 1,
      id: 'price_unit',
      reason:
        'Aktuellen Gesamtkaufpreis, gewählte Teilfläche und Preisart auf Originaldetail klären.',
    });
  if (stale)
    tasks.push({
      priority: 1,
      id: 'freshness',
      reason: 'Objektstand veraltet; heutiger Datenabruf bestätigt keine aktuelle Verfügbarkeit.',
    });
  if (r.extraction_stage !== 'detail')
    tasks.push({
      priority: 1,
      id: 'read_detail',
      reason: 'Nur Übersicht gelesen; gezielter Detailabruf vor wirtschaftlicher Bewertung.',
    });
  if (r.source === 'auction')
    tasks.push({
      priority: 0,
      id: 'auction_conditions',
      reason:
        'Geringstes Gebot, Rechte, Sicherheitsleistung und Zuschlagsbedingungen; Verkehrswert ist kein Kaufpreis.',
    });
  for (const [pattern, id, reason] of [
    [
      /baupflicht|wiederverkauf|eigennutz|wiederkauf|weiterveräuß/i,
      'resale_restrictions',
      'Bau-/Eigennutzungs- und Rückkaufbedingungen können Wiederverkauf ausschließen.',
    ],
    [
      /zufahrt|wege|hinterlieger/i,
      'access',
      'Gesicherte Zufahrt und Rechte prüfen; Werbung reicht nicht.',
    ],
    [
      /altlast|bodenbelast|abriss|abbruch/i,
      'remediation',
      'Ausführbare Beseitigungs-/Abbruchangebote und Verantwortlichkeit beschaffen.',
    ],
  ])
    if (pattern.test(issues.join(' ') + ' ' + r.source_text))
      tasks.push({ priority: 0, id, reason });
  tasks.push(
    {
      priority: 2,
      id: 'exit',
      reason:
        'Transaktions-/Gutachtenmaterial und konkreten Käuferkreis prüfen; Angebotsmedian oder unbereinigter Richtwert genügen nicht.',
    },
    {
      priority: 2,
      id: 'costs',
      reason:
        'Vollständige Fallkosten, Haltedauer, Steuer- und Abbruchszenario; anschließend underwrite und datierte Cashflows.',
    },
  );
  const status = unavailable
    ? 'availability_restricted'
    : r.source === 'auction'
      ? 'auction_terms_open'
      : priceOpen
        ? 'price_basis_open'
        : costs.budget_status === 'over_budget'
          ? 'over_capital_model'
          : stale
            ? 'source_stale'
            : r.extraction_stage !== 'detail'
              ? 'detail_needed'
              : 'detail_backed_research_candidate';
  return {
    status,
    costs,
    tasks: tasks.sort((a, b) => a.priority - b.priority),
    profit_estimate_eur: null,
    undervaluation_verified: false,
    permission_verified: false,
  };
}
export async function opportunities(input, ctx) {
  const o = validate(OPPORTUNITY_SCHEMA, input),
    db = evidenceDB(ctx),
    job = await db
      .prepare('SELECT config FROM search_jobs WHERE id=? AND owner_id=?')
      .bind(o.job_id, ctx.userId)
      .first();
  if (!job) throw new Error('Eigener Suchlauf nicht gefunden.');
  const config = JSON.parse(job.config),
    filters = config.filters || {};
  if ((config.normalization_version || 0) < NORMALIZATION_VERSION)
    return {
      job_id: o.job_id,
      status: 'needs_repair',
      requires_normalization: true,
      items: [],
      returned: 0,
      market_complete: false,
      investment_ready: false,
      format: 'markdown',
      text: '# Bestand zuerst reparieren\n\nÄltere Preis-/Flächen- und Vermittlungsprojektionen erlauben noch keine aktuellen Prüfprioritäten. repair mit Cursor vollständig ausführen.',
      next_call: {
        name: 'groundscout',
        arguments: { action: 'repair', parameters: { job_id: o.job_id, limit: 40 } },
      },
    };
  let where =
      "job_id=? AND owner_id=? AND COALESCE(json_extract(payload,'$.offer_quality.excluded_from_sale_views'),0)=0",
    args = [o.job_id, ctx.userId];
  if (o.use === 'building') where += " AND building='indicated'";
  if (o.use === 'solar') where += " AND solar IN ('indicated','needs_review')";
  if (filters.state && filters.state !== 'all') {
    where +=
      ' AND (state=?' + (filters.include_unverified_regions ? ' OR state IS NULL' : '') + ')';
    args.push(filters.state);
  }
  if (filters.source && filters.source !== 'all') {
    where += ' AND source=?';
    args.push(filters.source);
  }
  if (filters.min_area_m2) {
    where += ' AND area>=?';
    args.push(filters.min_area_m2);
  }
  if (filters.max_area_m2) {
    where += ' AND area<=?';
    args.push(filters.max_area_m2);
  }
  if (filters.locality) {
    where += ' AND instr(lower(location),lower(?))>0';
    args.push(filters.locality);
  }
  if (filters.postal_prefix) {
    const code = filters.postal_prefix + '[0-9]'.repeat(5 - filters.postal_prefix.length);
    where += ' AND (location GLOB ? OR location GLOB ?)';
    args.push(code + '*', '*[^0-9]' + code + '*');
  }
  if (filters.radius_km) {
    where += " AND json_extract(payload,'$.distance_km_approx')<=?";
    args.push(filters.radius_km);
  }
  for (const [key, operator] of [
    ['auction_after', '>='],
    ['auction_before', '<='],
  ])
    if (filters[key]) {
      where +=
        " AND (source!='auction' OR json_extract(payload,'$.auction_date')" + operator + '?)';
      args.push(filters[key]);
    }
  const risks = {
    partial: ['anteil'],
    forest: ['wald', 'forst'],
    access: ['wege', 'verkehrs', 'arrondierung', 'zufahrt'],
    leasehold: ['erbbaurecht'],
    contamination: ['bodenbelastung'],
    building_duty: ['baupflicht', 'wiederverkauf'],
  };
  for (const risk of filters.excluded_risks || []) {
    const terms = risks[risk];
    if (!terms) continue;
    where +=
      " AND NOT EXISTS (SELECT 1 FROM json_each(json_extract(payload,'$.issues')) WHERE " +
      terms.map(() => 'lower(value) LIKE ?').join(' OR ') +
      ')';
    args.push(...terms.map((t) => '%' + t + '%'));
  }
  const count = (
      await db
        .prepare('SELECT count(*) AS n FROM search_listings WHERE ' + where)
        .bind(...args)
        .first()
    ).n,
    rows = (
      await db
        .prepare(
          'SELECT listing_key,payload FROM search_listings WHERE ' +
            where +
            ' ORDER BY expired,asking_price IS NULL,asking_price,listing_key LIMIT ? OFFSET ?',
        )
        .bind(...args, o.limit, o.offset)
        .all()
    ).results,
    items = rows.map((row) => {
      const r = JSON.parse(row.payload);
      return {
        listing_key: row.listing_key,
        title: r.title,
        source_url: r.source_url,
        area_m2: r.area_m2,
        price_eur: r.price_eur,
        price_kind: r.price_kind,
        ...triage(r, filters),
      };
    });
  const result = {
    job_id: o.job_id,
    total: count,
    returned: items.length,
    next_offset: o.offset + items.length < count ? o.offset + items.length : null,
    items,
    market_complete: false,
    investment_ready: false,
  };
  if (o.format === 'json') return result;
  return {
    ...result,
    format: 'markdown',
    text:
      '# Prüfprioritäten für tatsächliche Chancen\n\nKeine Gewinnsortierung: fehlende Fakten erlauben keine belastbare Gewinnprognose. Jede Anzeige bleibt mit ihrem Prüfstatus sichtbar. Budget ' +
      filters.budget_eur +
      ' EUR einschließlich ' +
      filters.reserve_eur +
      ' EUR Reserve.\n\n' +
      items
        .map(
          (r) =>
            '## ' +
            r.title +
            '\n\nSchlüssel: ' +
            r.listing_key +
            '\nQuelle: ' +
            r.source_url +
            '\nStatus: **' +
            r.status +
            '** · Preis: ' +
            (r.price_eur ?? 'offen') +
            ' EUR · ' +
            r.price_kind +
            '\nBekanntes Erwerbskostenmodell: ' +
            (r.costs.screening_total_eur ?? 'offen') +
            ' EUR (Projektkosten können fehlen).\n\n' +
            r.tasks.map((t) => '- ' + t.reason).join('\n'),
        )
        .join('\n\n'),
  };
}
