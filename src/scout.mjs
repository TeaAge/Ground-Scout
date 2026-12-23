import {
  opportunities,
  underwrite,
  OPPORTUNITY_SCHEMA,
  UNDERWRITE_SCHEMA,
  explicitModelSchema,
} from './opportunities.mjs';
import {
  inventoryRows,
  inventoryEvents,
  backfillInventory,
  inventoryRefreshTasks,
  repairInventory,
  INVENTORY_REPAIR_SCHEMA,
  INVENTORY_SCHEMA,
  EVENTS_SCHEMA,
  BACKFILL_SCHEMA,
  REFRESH_SCHEMA,
} from './market-inventory.mjs';
import { WATCHLIST_SCHEMA, marketWatchlist } from './watchlist.mjs';
import { OPARL_SCHEMA, searchOparlLeads } from './oparl.mjs';
import { SOURCE_HEALTH_SCHEMA, sourceHealth } from './source-health.mjs';
import { DILIGENCE_BRIEF_SCHEMA, exportDiligenceBrief } from './diligence-brief.mjs';
import { INVESTMENT_MODEL_SCHEMA, evaluateInvestmentModel } from './investment-models.mjs';
import { HUNT_SCHEMA, huntInvestments } from './investment-hunt.mjs';
import {
  validate,
  RESALE_SCHEMA,
  DEVELOPMENT_SCHEMA,
  AUCTION_SCHEMA,
  USE_SCHEMA,
} from './finance.mjs';
import {
  PLAN_SCHEMA,
  STEP_SCHEMA,
  EXPLOITATION_GUIDE_SCHEMA,
  planExploitation,
  exploitationStep,
  exploitationGuide,
} from './exploitation.mjs';
import {
  MODEL_SCHEMA,
  CASHFLOW_SCHEMA,
  runExploitationModel,
  calculateCashflows,
} from './exploitation-finance.mjs';
import {
  enqueueTasks,
  createSearchJob,
  runSearchJob,
  getSearchJob,
  listSearchJobs,
  getSearchTasks,
  getSearchListing,
  exportSearchContext,
  controlSearchJob,
  retrySearchJob,
  snapshotSearchJob,
  importSearchURLs,
  listSearchDocuments,
  getSearchDocument,
  freezeSearchListing,
  JOB_FREEZE_LISTING_SCHEMA,
  JOB_ID_SCHEMA,
  JOB_TASK_SCHEMA,
  JOB_LIST_SCHEMA,
  JOB_GET_LISTING_SCHEMA,
  JOB_CONTROL_SCHEMA,
  JOB_RETRY_SCHEMA,
  JOB_DOCUMENT_SCHEMA,
  JOB_SNAPSHOT_SCHEMA,
  JOB_IMPORT_SCHEMA,
  JOB_EXPORT_SCHEMA,
  JOB_CREATE_SCHEMA,
  JOB_RUN_SCHEMA,
} from './search-jobs.mjs';
import {
  acceptDiscovery,
  repairSearch,
  coverageSearch,
  requestDocument,
  REPAIR_SCHEMA,
  AGENT_SCHEMA,
  DOCUMENT_REQUEST_SCHEMA,
} from './search-maintenance.mjs';
const object = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const SCOUT_INDEX_SCHEMA = object(
  {
    ...JOB_EXPORT_SCHEMA.properties,
    sort: { ...JOB_EXPORT_SCHEMA.properties.sort, default: 'price' },
    detail: { ...JOB_EXPORT_SCHEMA.properties.detail, default: 'brief' },
    format: { ...JOB_EXPORT_SCHEMA.properties.format, default: 'markdown' },
  },
  JOB_EXPORT_SCHEMA.required,
);
const SCOUT_EXPORT_SCHEMA = object(
  {
    ...JOB_EXPORT_SCHEMA.properties,
    sort: { ...JOB_EXPORT_SCHEMA.properties.sort, default: 'price' },
    detail: { ...JOB_EXPORT_SCHEMA.properties.detail, default: 'dossier' },
    format: { ...JOB_EXPORT_SCHEMA.properties.format, default: 'markdown' },
  },
  JOB_EXPORT_SCHEMA.required,
);
const SCOUT_DOCUMENTS_SCHEMA = object(
  {
    job_id: JOB_ID_SCHEMA.properties.job_id,
    offset: { type: 'integer', minimum: 0, maximum: 1000000, default: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
  },
  ['job_id'],
);
export const ACTION_SCHEMAS = {
  repair_inventory: INVENTORY_REPAIR_SCHEMA,
  inventory: INVENTORY_SCHEMA,
  events: EVENTS_SCHEMA,
  backfill: BACKFILL_SCHEMA,
  refresh: REFRESH_SCHEMA,
  opportunities: OPPORTUNITY_SCHEMA,
  underwrite: UNDERWRITE_SCHEMA,
  start: JOB_CREATE_SCHEMA,
  continue: JOB_RUN_SCHEMA,
  status: JOB_ID_SCHEMA,
  jobs: JOB_LIST_SCHEMA,
  control: JOB_CONTROL_SCHEMA,
  retry: JOB_RETRY_SCHEMA,
  tasks: JOB_TASK_SCHEMA,
  index: SCOUT_INDEX_SCHEMA,
  listing: JOB_GET_LISTING_SCHEMA,
  export: SCOUT_EXPORT_SCHEMA,
  coverage: JOB_ID_SCHEMA,
  discovery: object(
    {
      job_id: JOB_ID_SCHEMA.properties.job_id,
      offset: { type: 'integer', minimum: 0, default: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 4 },
    },
    ['job_id'],
  ),
  accept_discovery: AGENT_SCHEMA,
  import_urls: JOB_IMPORT_SCHEMA,
  repair: REPAIR_SCHEMA,
  documents: SCOUT_DOCUMENTS_SCHEMA,
  request_document: DOCUMENT_REQUEST_SCHEMA,
  document: JOB_DOCUMENT_SCHEMA,
  freeze: JOB_SNAPSHOT_SCHEMA,
  freeze_listing: JOB_FREEZE_LISTING_SCHEMA,
  plan: PLAN_SCHEMA,
  step: STEP_SCHEMA,
  guide: EXPLOITATION_GUIDE_SCHEMA,
  model: MODEL_SCHEMA,
  cashflows: CASHFLOW_SCHEMA,
  watchlist: WATCHLIST_SCHEMA,
  oparl_leads: OPARL_SCHEMA,
  source_health: SOURCE_HEALTH_SCHEMA,
  diligence_brief: DILIGENCE_BRIEF_SCHEMA,
  investment_model: INVESTMENT_MODEL_SCHEMA,
  investment_hunt: HUNT_SCHEMA,
};
const modelSchemas = {
  resale: RESALE_SCHEMA,
  development: DEVELOPMENT_SCHEMA,
  auction: AUCTION_SCHEMA,
  use: USE_SCHEMA,
};
const DESCRIBE_SCHEMA = object({
  action_name: {
    type: 'string',
    enum: ['all', ...Object.keys(ACTION_SCHEMAS), 'describe'],
    default: 'all',
  },
  model: { type: 'string', enum: Object.keys(modelSchemas) },
});
ACTION_SCHEMAS.describe = DESCRIBE_SCHEMA;
export const SCOUT_SCHEMA = object(
  {
    action: { type: 'string', enum: Object.keys(ACTION_SCHEMAS) },
    parameters: {
      type: 'object',
      default: {},
      additionalProperties: true,
      description:
        'Action-specific fields: call describe with action_name first. Validation errors include the exact schema. No invented field aliases.',
    },
  },
  ['action'],
);
export function describeAction(input = {}) {
  const o = validate(DESCRIBE_SCHEMA, input);
  if (o.action_name === 'all')
    return {
      actions: Object.keys(ACTION_SCHEMAS),
      next_call: {
        name: 'groundscout',
        arguments: { action: 'describe', parameters: { action_name: 'start' } },
      },
      instruction: 'Request one action schema as needed; full catalog is not repeated.',
    };
  return {
    action: o.action_name,
    input_schema: ACTION_SCHEMAS[o.action_name],
    ...(o.model
      ? { model: o.model, explicit_parameter_schema: explicitModelSchema(modelSchemas[o.model]) }
      : {}),
    unknown_means: null,
    automatic_default_model_assumptions: false,
  };
}
const instructions =
  'Quellenbehauptungen bleiben unbestätigt; unbekannt ist nicht null Euro. Makler sind enthalten. PDFs nur bei konkretem Bedarf. Für Gewinnprüfung eingefrorenen Bestand und Verwertungs-/Vollkostenmodelle verwenden.';
export async function scout(input, ctx) {
  try {
    return await executeScout(input, ctx);
  } catch (e) {
    const action = input?.action;
    if (e?.code === 'VALIDATION_ERROR' && Object.hasOwn(ACTION_SCHEMAS, action)) {
      e.action = action;
      e.validation_schema = ACTION_SCHEMAS[action];
      e.next_call = {
        name: 'groundscout',
        arguments: { action: 'describe', parameters: { action_name: action } },
      };
    }
    throw e;
  }
}
const actionHandlers = {
  describe: describeAction,
  freeze_listing: freezeSearchListing,
  plan: planExploitation,
  step: exploitationStep,
  guide: exploitationGuide,
  model: runExploitationModel,
  cashflows: calculateCashflows,
  repair_inventory: repairInventory,
  inventory: inventoryRows,
  events: inventoryEvents,
  backfill: backfillInventory,
  opportunities,
  underwrite,
  refresh: refreshInventory,
  start: async (p, ctx) => compactStatus(await createSearchJob(p, ctx)),
  continue: continueSearch,
  status: async (p, ctx) => compactStatus(await getSearchJob(p, ctx)),
  control: async (p, ctx) => compactStatus(await controlSearchJob(p, ctx)),
  retry: retrySearchJob,
  tasks: getSearchTasks,
  jobs: listSearchJobs,
  index: (p, ctx) => exportSearchContext(p, ctx),
  export: (p, ctx) => exportSearchContext(p, ctx),
  listing: (p, ctx) => getSearchListing(p, ctx),
  coverage: coverageSearch,
  discovery: discoveryTasks,
  accept_discovery: acceptDiscovery,
  import_urls: importSearchURLs,
  repair: repairSearch,
  documents: listSearchDocuments,
  request_document: requestDocument,
  document: documentMarkdown,
  freeze: snapshotSearchJob,
  watchlist: marketWatchlist,
  oparl_leads: searchOparlLeads,
  source_health: sourceHealth,
  diligence_brief: exportDiligenceBrief,
  investment_model: evaluateInvestmentModel,
  investment_hunt: (p) => huntInvestments(p),
};
function executeScout(input, ctx) {
  const { action, parameters } = validate(SCOUT_SCHEMA, input);
  return actionHandlers[action](validate(ACTION_SCHEMAS[action], parameters), ctx);
}
async function refreshInventory(p, ctx) {
  const r = await inventoryRefreshTasks(p, ctx);
  const added = await enqueueTasks(r.job_id, r.tasks, ctx);
  return { job_id: r.job_id, ...added, notice: r.notice, next_action: 'continue' };
}
async function continueSearch(p, ctx) {
  const r = await runSearchJob(p, ctx);
  return { ...compactStatus(r), step: r.step };
}
async function discoveryTasks(p, ctx) {
  const r = await getSearchTasks(
    { ...p, status: 'waiting_agent', kind: 'agent_discovery', limit: p.limit || 4 },
    ctx,
  );
  return {
    ...r,
    instruction:
      'Mit deiner verfügbaren Websuche diese Queries abarbeiten; relevante HTTPS-Angebots-/Quellenlinks mit accept_discovery übergeben. Weitere Ergebnisse verfolgen. Danach continue liest die Seiten tatsächlich. Ergebnislinks/Quellensnippets sind kein Eigentums-, Preis- oder Baurechtsnachweis.',
    tasks: r.tasks.map((t) => ({
      task_key: t.task_key,
      query: t.query || t.report?.query || null,
      url: t.url,
      status: t.status,
    })),
  };
}
async function documentMarkdown(p, ctx) {
  const d = await getSearchDocument(p, ctx),
    start = d.offset_chars,
    end = start + d.text.length;
  const spans = (
    d.metadata.page_spans || [{ page: d.metadata.page_start, start: 0, end: d.total_chars }]
  ).filter((s) => s.end > start && s.start < end);
  const quote = (s) =>
    s
      .split('\n')
      .map((v) => '> ' + v.replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/`/g, '\\`'))
      .join('\n');
  const pages = spans.map(
    (s) =>
      '## Originalseite ' +
      s.page +
      '\n\n' +
      quote(d.text.slice(Math.max(0, s.start - start), Math.min(d.text.length, s.end - start))),
  );
  const text =
    '# Quellendokument · unverifiziert\n\nQuelle: ' +
    d.url +
    '\nGelesene Seiten: ' +
    d.metadata.page_start +
    '–' +
    d.metadata.page_end +
    ' / ' +
    d.metadata.total_pages +
    '\nSHA-256: ' +
    d.metadata.bytes_sha256 +
    '\nTextcursor: ' +
    start +
    '–' +
    end +
    '\n\n' +
    pages.join('\n\n');
  const { text: rawText, ...metadata } = d;
  return { ...metadata, text, format: 'markdown', raw_text_next_tool: 'get_land_search_document' };
}
function compactStatus(r) {
  return {
    job_id: r.job_id,
    title: r.title,
    status: r.status,
    requests: r.requests_attempted,
    records: r.records,
    frontier: r.frontier,
    queued_by_role: r.queued_by_role,
    requires_normalization: r.requires_normalization,
    limits: r.limits,
    document_policy: r.document_policy,
    background: r.background,
    market_complete: false,
    search_work_complete: r.search_work_complete,
    execution_summary: r.execution_summary,
    next_call: r.next_call,
    next_action: r.next_call?.arguments.action,
    rules: instructions,
  };
}
