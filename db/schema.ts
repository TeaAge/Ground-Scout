import {sqliteTable,text,integer,index,primaryKey} from 'drizzle-orm/sqlite-core';
export const projects=sqliteTable('projects',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),title:text('title').notNull(),status:text('status').notNull().default('researching'),payload:text('payload').notNull(),revision:integer('revision').notNull().default(1),createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull()
},t=>[index('idx_projects_owner_updated').on(t.ownerId,t.updatedAt)]);
export const savedSearches=sqliteTable('saved_searches',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),title:text('title').notNull(),filters:text('filters').notNull(),createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull()
},t=>[index('idx_searches_owner_updated').on(t.ownerId,t.updatedAt)]);
export const sourceDocuments=sqliteTable('source_documents',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),name:text('name').notNull(),sourceUrl:text('source_url'),origin:text('origin').notNull(),textContent:text('text_content').notNull(),textHash:text('text_hash').notNull(),metadata:text('metadata'),createdAt:text('created_at').notNull()
},t=>[index('idx_documents_owner_created').on(t.ownerId,t.createdAt)]);
export const evidenceClaims=sqliteTable('evidence_claims',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),documentId:text('document_id').notNull(),checkId:text('check_id').notNull(),statement:text('statement').notNull(),quote:text('quote').notNull(),createdAt:text('created_at').notNull()
},t=>[index('idx_claims_owner_id').on(t.ownerId,t.id)]);
export const marketObservations=sqliteTable('market_observations',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),listingId:text('listing_id').notNull(),sourceUrl:text('source_url').notNull(),fingerprint:text('fingerprint').notNull(),payload:text('payload').notNull(),observedAt:text('observed_at').notNull()
},t=>[index('idx_observations_owner_listing_time').on(t.ownerId,t.listingId,t.observedAt)]);
export const crawlSources=sqliteTable('crawl_sources',{
 id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),name:text('name').notNull(),config:text('config').notNull(),createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull()
},t=>[index('idx_crawl_sources_owner_updated').on(t.ownerId,t.updatedAt)]);
export const crawlRuns=sqliteTable('crawl_runs',{
 id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),sourceId:text('source_id').notNull(),payload:text('payload').notNull(),createdAt:text('created_at').notNull()
},t=>[index('idx_crawl_runs_owner_created').on(t.ownerId,t.createdAt)]);
export const llmSnapshots=sqliteTable('llm_snapshots',{
 id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),metadata:text('metadata').notNull(),createdAt:text('created_at').notNull()
},t=>[index('idx_llm_snapshots_owner_created').on(t.ownerId,t.createdAt)]);
export const llmSnapshotItems=sqliteTable('llm_snapshot_items',{
 snapshotId:text('snapshot_id').notNull(),ownerId:text('owner_id').notNull(),listingKey:text('listing_key').notNull(),position:integer('position').notNull(),payload:text('payload').notNull(),sourceText:text('source_text').notNull()
},t=>[primaryKey({columns:[t.snapshotId,t.listingKey]}),index('idx_llm_items_owner_snapshot_position').on(t.ownerId,t.snapshotId,t.position)]);
