import type { JobStatus, OpType } from '@fieldrun/shared';
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export type SyncState = 'synced' | 'pending' | 'failed';
export type OpStatus = 'pending' | 'sending' | 'blocked' | 'failed' | 'done';
export type AttachmentKind = 'photo' | 'signature';
export type UploadStatus = 'queued' | 'uploading' | 'done' | 'failed';

/** Mirror of the server plus optimistic local changes. */
export const jobs = sqliteTable('jobs', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  customerName: text('customer_name').notNull(),
  address: text('address').notNull(),
  lat: real('lat').notNull(),
  lng: real('lng').notNull(),
  status: text('status').$type<JobStatus>().notNull(),
  scheduledFor: text('scheduled_for').notNull(),
  serverRev: integer('server_rev').notNull(),
  syncState: text('sync_state').$type<SyncState>().notNull().default('synced'),
  /** Reassigned away. Kept so rejected work can still be reviewed. */
  removed: integer('removed', { mode: 'boolean' }).notNull().default(false),
  updatedAt: integer('updated_at').notNull(),
});

export const outbox = sqliteTable(
  'outbox',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    opId: text('op_id').notNull().unique(),
    type: text('type').$type<OpType>().notNull(),
    jobId: text('job_id').notNull(),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    occurredAt: text('occurred_at').notNull(),
    status: text('status').$type<OpStatus>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: integer('next_attempt_at').notNull().default(0),
    errorCode: text('error_code'),
  },
  (t) => [index('outbox_status_idx').on(t.status), index('outbox_job_idx').on(t.jobId)],
);

export const jobNotes = sqliteTable('job_notes', {
  id: text('id').primaryKey(),
  jobId: text('job_id').notNull(),
  text: text('text').notNull(),
  createdAt: text('created_at').notNull(),
});

export const attachments = sqliteTable('attachments', {
  id: text('id').primaryKey(),
  jobId: text('job_id').notNull(),
  kind: text('kind').$type<AttachmentKind>().notNull(),
  localUri: text('local_uri').notNull(),
  remoteKey: text('remote_key'),
  uploadStatus: text('upload_status').$type<UploadStatus>().notNull().default('queued'),
  attempts: integer('attempts').notNull().default(0),
});

export const locationPoints = sqliteTable('location_points', {
  id: text('id').primaryKey(),
  lat: real('lat').notNull(),
  lng: real('lng').notNull(),
  accuracy: real('accuracy').notNull(),
  recordedAt: text('recorded_at').notNull(),
  uploaded: integer('uploaded', { mode: 'boolean' }).notNull().default(false),
});

export const kv = sqliteTable('kv', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
