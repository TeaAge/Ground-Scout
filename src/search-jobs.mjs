// Facade: the search-job modules live in ./search-jobs/. Existing imports keep working.
export {
  JOB_ID_SCHEMA,
  JOB_CREATE_SCHEMA,
  JOB_RUN_SCHEMA,
  JOB_TASK_SCHEMA,
  JOB_DOCUMENTS_SCHEMA,
  JOB_LIST_SCHEMA,
  JOB_RESULTS_SCHEMA,
  JOB_GET_LISTING_SCHEMA,
  JOB_FREEZE_LISTING_SCHEMA,
  JOB_IMPORT_SCHEMA,
  JOB_CONTROL_SCHEMA,
  JOB_RETRY_SCHEMA,
  JOB_DOCUMENT_SCHEMA,
  JOB_SNAPSHOT_SCHEMA,
  JOB_EXPORT_SCHEMA,
  PAGE_CAPTURE_SCHEMA,
} from './search-jobs/schemas.mjs';
export { enqueueTasks, saveRecords } from './search-jobs/store.mjs';
export {
  createSearchJob,
  getSearchJob,
  listSearchJobs,
  controlSearchJob,
  retrySearchJob,
  deleteSearchJob,
  searchCapabilities,
} from './search-jobs/jobs.mjs';
export { runSearchJob } from './search-jobs/execution.mjs';
export {
  getSearchTasks,
  listSearchResults,
  getSearchListing,
  listSearchDocuments,
  getSearchDocument,
  snapshotSearchJob,
  freezeSearchListing,
  exportSearchContext,
} from './search-jobs/results.mjs';
export { importSearchURLs, importRenderedPage } from './search-jobs/imports.mjs';
