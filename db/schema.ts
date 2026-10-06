import {sqliteTable,text,integer,index} from 'drizzle-orm/sqlite-core';
export const projects=sqliteTable('projects',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),title:text('title').notNull(),status:text('status').notNull().default('researching'),payload:text('payload').notNull(),revision:integer('revision').notNull().default(1),createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull()
},t=>[index('idx_projects_owner_updated').on(t.ownerId,t.updatedAt)]);
export const savedSearches=sqliteTable('saved_searches',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),title:text('title').notNull(),filters:text('filters').notNull(),createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull()
},t=>[index('idx_searches_owner_updated').on(t.ownerId,t.updatedAt)]);
