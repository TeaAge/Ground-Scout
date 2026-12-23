// Input schemas for search-job actions.
import { SEARCH_SCHEMA } from '../core.mjs';

const obj = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const id = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,120}$' };
const url = { type: 'string', maxLength: 2000 };
export const JOB_ID_SCHEMA = obj({ job_id: id }, ['job_id']);
export const JOB_CREATE_SCHEMA = obj({
  scheduler: { type: 'string', enum: ['adaptive', 'breadth'], default: 'adaptive' },
  include_open_data: { type: 'boolean', default: true },
  title: { type: 'string', maxLength: 150, default: 'Deutschlandweite Grundstückssuche' },
  filters: { ...SEARCH_SCHEMA, default: {} },
  include_catalog: { type: 'boolean', default: true },
  include_discovery: { type: 'boolean', default: true },
  include_auctions: { type: 'boolean', default: true },
  include_classifieds: { type: 'boolean', default: true },
  zvg_obj_types: {
    type: 'array',
    items: { type: 'string', enum: Array.from({ length: 19 }, (_, i) => String(i + 1)) },
    maxItems: 19,
    default: ['14', '15', '16', '17'],
  },
  classified_categories: {
    type: 'array',
    items: {
      type: 'string',
      enum: ['land', 'garage_buy', 'commercial', 'equipment', 'equipment_rental'],
    },
    maxItems: 5,
    default: ['land'],
  },
  source_ids: {
    type: 'array',
    items: { type: 'string', maxLength: 120 },
    maxItems: 200,
    default: [],
  },
  seed_urls: { type: 'array', items: url, maxItems: 200, default: [] },
  search_queries: {
    type: 'array',
    items: { type: 'string', maxLength: 250 },
    maxItems: 200,
    default: [],
  },
  max_requests: { type: 'integer', minimum: 1, maximum: 200000, default: 100000 },
  max_pages_per_host: { type: 'integer', minimum: 1, maximum: 100000, default: 50000 },
  max_depth: { type: 'integer', minimum: 1, maximum: 20, default: 8 },
  follow_external: { type: 'boolean', default: true },
  discover_sitemaps: { type: 'boolean', default: true },
  read_details: { type: 'boolean', default: true },
  read_pdfs: { type: 'boolean', default: false },
  discovery_mode: { type: 'string', enum: ['agent', 'server'], default: 'agent' },
  background: {
    type: 'boolean',
    default: false,
    description:
      'Continue this job on the server schedule without an open page or tool calls. Limits and pauses still apply.',
  },
});
export const JOB_RUN_SCHEMA = obj(
  {
    job_id: id,
    request_budget: { type: 'integer', minimum: 1, maximum: 30, default: 12 },
    time_budget_ms: { type: 'integer', minimum: 1000, maximum: 45000, default: 25000 },
  },
  ['job_id'],
);
export const JOB_TASK_SCHEMA = obj(
  {
    job_id: id,
    status: {
      type: 'string',
      enum: [
        'all',
        'queued',
        'working',
        'done',
        'blocked',
        'error',
        'held',
        'review',
        'waiting_agent',
        'deferred',
      ],
      default: 'all',
    },
    kind: { type: 'string', maxLength: 30, default: '' },
    offset: { type: 'integer', minimum: 0, maximum: 1000000, default: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
  },
  ['job_id'],
);
export const JOB_DOCUMENTS_SCHEMA = obj(
  {
    job_id: id,
    offset: { type: 'integer', minimum: 0, maximum: 1000000, default: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
  },
  ['job_id'],
);
export const JOB_LIST_SCHEMA = obj({
  limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
});
export const JOB_RESULTS_SCHEMA = obj(
  {
    job_id: id,
    offset: { type: 'integer', minimum: 0, maximum: 1000000, default: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
    use: { type: 'string', enum: ['all', 'building', 'solar'], default: 'all' },
    selection: { type: 'string', enum: ['all', 'budget', 'unpriced', 'review'], default: 'all' },
    query: { type: 'string', maxLength: 150, default: '' },
    include_expired: { type: 'boolean', default: false },
    include_non_sales: { type: 'boolean', default: false },
    sort: { type: 'string', enum: ['latest', 'price', 'area', 'issues'], default: 'latest' },
    format: { type: 'string', enum: ['brief', 'raw', 'dossier'], default: 'brief' },
  },
  ['job_id'],
);
export const JOB_GET_LISTING_SCHEMA = obj(
  {
    job_id: id,
    listing_key: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    format: { type: 'string', enum: ['raw', 'dossier', 'markdown'], default: 'markdown' },
  },
  ['job_id', 'listing_key'],
);
export const JOB_FREEZE_LISTING_SCHEMA = obj(
  { job_id: id, listing_key: JOB_GET_LISTING_SCHEMA.properties.listing_key },
  ['job_id', 'listing_key'],
);
export const JOB_IMPORT_SCHEMA = obj(
  {
    job_id: id,
    urls: {
      type: 'array',
      minItems: 1,
      maxItems: 200,
      items: obj(
        {
          url,
          title: { type: 'string', maxLength: 250, default: '' },
          discovered_via: { type: 'string', maxLength: 2000, default: '' },
          kind: { type: 'string', enum: ['page', 'sitemap', 'pdf'], default: 'page' },
        },
        ['url'],
      ),
    },
  },
  ['job_id', 'urls'],
);
export const JOB_CONTROL_SCHEMA = obj(
  {
    job_id: id,
    action: {
      type: 'string',
      enum: ['pause', 'resume', 'increase_limits', 'background_on', 'background_off'],
    },
    max_requests: { type: 'integer', minimum: 1, maximum: 200000 },
    max_pages_per_host: { type: 'integer', minimum: 1, maximum: 100000 },
    max_depth: { type: 'integer', minimum: 1, maximum: 20 },
  },
  ['job_id', 'action'],
);
export const JOB_RETRY_SCHEMA = obj(
  {
    job_id: id,
    include_blocked: { type: 'boolean', default: false },
    host: { type: 'string', maxLength: 250, default: '' },
  },
  ['job_id'],
);
export const JOB_DOCUMENT_SCHEMA = obj(
  {
    job_id: id,
    document_key: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    offset_chars: { type: 'integer', minimum: 0, maximum: 1000000, default: 0 },
    max_chars: { type: 'integer', minimum: 100, maximum: 16000, default: 8000 },
  },
  ['job_id', 'document_key'],
);
export const JOB_SNAPSHOT_SCHEMA = obj(
  {
    job_id: id,
    offset: { type: 'integer', minimum: 0, maximum: 1000000, default: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 5000, default: 1000 },
  },
  ['job_id'],
);
export const JOB_EXPORT_SCHEMA = obj(
  {
    ...JOB_RESULTS_SCHEMA.properties,
    format: { type: 'string', enum: ['jsonl', 'json', 'markdown', 'xml'], default: 'markdown' },
    max_chars: { type: 'integer', minimum: 2000, maximum: 100000, default: 24000 },
    detail: { type: 'string', enum: ['brief', 'dossier'], default: 'brief' },
  },
  ['job_id'],
);
export const PAGE_CAPTURE_SCHEMA = obj(
  {
    job_id: id,
    url,
    html: { type: 'string', minLength: 30, maxLength: 145000 },
    captured_at: { type: 'string', maxLength: 40 },
    capture_complete: { type: 'boolean', default: false },
  },
  ['job_id', 'url', 'html'],
);
