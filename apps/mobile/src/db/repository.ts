/**
 * Every read and write of the local database that matters for sync. It takes any
 * synchronous Drizzle SQLite database, so tests run the same SQL as the phone.
 *
 * Transaction callbacks must stay synchronous: an await inside one would commit early.
 */
import {
  applyOp,
  isRemoved,
  type JobChange,
  type LocationPointInput,
  type OpType,
  type PushResult,
  type RejectionCode,
} from '@fieldrun/shared';
import { and, asc, count, desc, eq, gt, inArray, lt, ne } from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import {
  attachments,
  jobNotes,
  jobs,
  kv,
  locationPoints,
  outbox,
  type AttachmentKind,
  type OpStatus,
  type SyncState,
} from './schema';

export type Db = BaseSQLiteDatabase<'sync', unknown, Record<string, never>>;
type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;

export type OutboxRow = typeof outbox.$inferSelect;
export type AttachmentRow = typeof attachments.$inferSelect;

export interface Deps {
  uuid: () => string;
  now: () => number;
}

const OPEN: OpStatus[] = ['pending', 'sending', 'blocked'];
const CURSOR_KEY = 'pullCursor';

export class ActionError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'ILLEGAL_TRANSITION' | 'JOB_CANCELLED' | 'NO_PROOF') {
    super(code);
  }
}

export function createRepository(db: Db, deps: Deps) {
  const jobRow = (tx: Tx, jobId: string) => tx.select().from(jobs).where(eq(jobs.id, jobId)).get();

  const hasOps = (tx: Tx, jobId: string, statuses: OpStatus[]) =>
    tx
      .select({ seq: outbox.seq })
      .from(outbox)
      .where(and(eq(outbox.jobId, jobId), inArray(outbox.status, statuses)))
      .limit(1)
      .get() !== undefined;

  const kvGet = (tx: Tx, key: string) => tx.select().from(kv).where(eq(kv.key, key)).get()?.value;
  const kvSet = (tx: Tx, key: string, value: string) =>
    tx
      .insert(kv)
      .values({ key, value })
      .onConflictDoUpdate({ target: kv.key, set: { value } })
      .run();

  /** The one write path for user actions: job row and outbox row, or neither. */
  function act(
    jobId: string,
    type: OpType,
    payload: Record<string, unknown>,
    options: { status?: OpStatus; extra?: (tx: Tx) => void } = {},
  ): string {
    return db.transaction((tx) => {
      const job = jobRow(tx, jobId);
      if (!job || job.removed) throw new ActionError('NOT_FOUND');
      const transition = applyOp(job.status, type);
      if (!transition.ok) throw new ActionError(transition.code);

      const opId = deps.uuid();
      options.extra?.(tx);
      tx.update(jobs)
        .set({ status: transition.status, syncState: 'pending', updatedAt: deps.now() })
        .where(eq(jobs.id, jobId))
        .run();
      tx.insert(outbox)
        .values({
          opId,
          type,
          jobId,
          payload,
          occurredAt: new Date(deps.now()).toISOString(),
          status: options.status ?? 'pending',
        })
        .run();
      return opId;
    });
  }

  /** Writes the server's copy of a job over the local one. Local notes are never deleted. */
  function applyServerJob(tx: Tx, change: JobChange) {
    const local = jobRow(tx, change.id);
    if (local && change.rev < local.serverRev) return;
    const syncState: SyncState = hasOps(tx, change.id, ['failed']) ? 'failed' : 'synced';

    if (isRemoved(change)) {
      if (!local) return;
      if (!local.removed) {
        kvSet(tx, 'removedNotice', String(Number(kvGet(tx, 'removedNotice') ?? 0) + 1));
      }
      tx.update(jobs)
        .set({ removed: true, serverRev: change.rev, syncState, updatedAt: deps.now() })
        .where(eq(jobs.id, change.id))
        .run();
      return;
    }

    const { notes, rev, ...fields } = change;
    const row = { ...fields, serverRev: rev, syncState, removed: false, updatedAt: deps.now() };
    tx.insert(jobs).values(row).onConflictDoUpdate({ target: jobs.id, set: row }).run();
    for (const note of notes) {
      tx.insert(jobNotes)
        .values({ ...note, jobId: change.id })
        .onConflictDoNothing()
        .run();
    }
  }

  function failOp(tx: Tx, op: OutboxRow, code: RejectionCode) {
    tx.update(outbox)
      .set({ status: 'failed', errorCode: code })
      .where(eq(outbox.seq, op.seq))
      .run();
    // Later work on the same job would only be refused too. Earlier ops and notes still go.
    if (op.type !== 'ADD_NOTE') {
      tx.update(outbox)
        .set({ status: 'failed', errorCode: 'DEPENDENCY_FAILED' })
        .where(
          and(
            eq(outbox.jobId, op.jobId),
            gt(outbox.seq, op.seq),
            inArray(outbox.status, OPEN),
            ne(outbox.type, 'ADD_NOTE'),
          ),
        )
        .run();
    }
    tx.update(jobs).set({ syncState: 'failed' }).where(eq(jobs.id, op.jobId)).run();
  }

  return {
    // ---- user actions ----

    startJob: (jobId: string) => act(jobId, 'START_JOB', {}),

    checkIn: (
      jobId: string,
      fix: { lat: number; lng: number; accuracy: number; mocked: boolean },
    ) => act(jobId, 'CHECK_IN', { ...fix }),

    addNote(jobId: string, text: string) {
      const noteId = deps.uuid();
      const createdAt = new Date(deps.now()).toISOString();
      return act(
        jobId,
        'ADD_NOTE',
        { noteId, text },
        {
          extra: (tx) =>
            tx.insert(jobNotes).values({ id: noteId, jobId, text, createdAt }).run(),
        },
      );
    },

    /** Saved as blocked until every file of the job has been uploaded. */
    completeJob(jobId: string) {
      const files = db.select().from(attachments).where(eq(attachments.jobId, jobId)).all();
      const has = (kind: AttachmentKind) => files.some((f) => f.kind === kind);
      if (!has('photo') || !has('signature')) throw new ActionError('NO_PROOF');
      return act(jobId, 'COMPLETE_JOB', {}, { status: 'blocked' });
    },

    addAttachment(jobId: string, kind: AttachmentKind, localUri: string) {
      const id = deps.uuid();
      db.transaction((tx) => {
        // A job has one signature: signing again replaces it.
        if (kind === 'signature') {
          tx.delete(attachments)
            .where(and(eq(attachments.jobId, jobId), eq(attachments.kind, kind)))
            .run();
        }
        tx.insert(attachments).values({ id, jobId, kind, localUri }).run();
      });
      return id;
    },

    removeAttachment(id: string) {
      db.delete(attachments).where(eq(attachments.id, id)).run();
    },

    // ---- push ----

    /** Ops and uploads interrupted by a crash go back in the queue. */
    recover() {
      db.transaction((tx) => {
        tx.update(outbox).set({ status: 'pending' }).where(eq(outbox.status, 'sending')).run();
        tx.update(attachments)
          .set({ uploadStatus: 'queued' })
          .where(eq(attachments.uploadStatus, 'uploading'))
          .run();
      });
    },

    /**
     * The next ops to send, in order. A blocked or backing-off op holds back later
     * work on the same job, but not notes and not other jobs.
     */
    nextBatch(limit: number, force: boolean): OutboxRow[] {
      const open = db
        .select()
        .from(outbox)
        .where(inArray(outbox.status, OPEN))
        .orderBy(asc(outbox.seq))
        .all();
      const held = new Set<string>();
      const batch: OutboxRow[] = [];
      for (const op of open) {
        if (held.has(op.jobId) && op.type !== 'ADD_NOTE') continue;
        if (op.status !== 'pending' || (!force && op.nextAttemptAt > deps.now())) {
          held.add(op.jobId);
          continue;
        }
        batch.push(op);
        if (batch.length === limit) break;
      }
      return batch;
    },

    markSending(ops: OutboxRow[]) {
      db.update(outbox)
        .set({ status: 'sending' })
        .where(
          inArray(
            outbox.seq,
            ops.map((op) => op.seq),
          ),
        )
        .run();
    },

    retryLater(ops: OutboxRow[], delayFor: (attempts: number) => number) {
      db.transaction((tx) => {
        for (const op of ops) {
          const attempts = op.attempts + 1;
          tx.update(outbox)
            .set({ status: 'pending', attempts, nextAttemptAt: deps.now() + delayFor(attempts) })
            .where(eq(outbox.seq, op.seq))
            .run();
        }
      });
    },

    /** Records the server's answer for one op. */
    settle(result: PushResult) {
      db.transaction((tx) => {
        const op = tx.select().from(outbox).where(eq(outbox.opId, result.opId)).get();
        if (!op || op.status === 'done' || op.status === 'failed') return;

        if (result.code) failOp(tx, op, result.code);
        else tx.update(outbox).set({ status: 'done' }).where(eq(outbox.seq, op.seq)).run();

        if (hasOps(tx, op.jobId, OPEN)) return;
        if (result.job) {
          applyServerJob(tx, result.job);
        } else if (result.code) {
          // No server copy came back, so ask the next pull for this job again.
          const rev = jobRow(tx, op.jobId)?.serverRev ?? 0;
          const cursor = Number(kvGet(tx, CURSOR_KEY) ?? 0);
          kvSet(tx, CURSOR_KEY, String(Math.max(0, Math.min(cursor, rev - 1))));
        }
        if (!result.code && !hasOps(tx, op.jobId, ['failed'])) {
          tx.update(jobs).set({ syncState: 'synced' }).where(eq(jobs.id, op.jobId)).run();
        }
      });
    },

    /** Anything the server did not answer for is sent again. */
    requeueUnanswered() {
      db.update(outbox).set({ status: 'pending' }).where(eq(outbox.status, 'sending')).run();
    },

    // ---- attachments ----

    /** Files are uploaded once their job has been completed, so retakes cost nothing. */
    uploadableAttachments(): AttachmentRow[] {
      return db
        .select({ attachment: attachments })
        .from(attachments)
        .innerJoin(
          outbox,
          and(
            eq(outbox.jobId, attachments.jobId),
            eq(outbox.type, 'COMPLETE_JOB'),
            eq(outbox.status, 'blocked'),
          ),
        )
        .where(ne(attachments.uploadStatus, 'done'))
        .all()
        .map((row) => row.attachment);
    },

    setUpload(
      id: string,
      values: Partial<Pick<AttachmentRow, 'uploadStatus' | 'remoteKey' | 'attempts'>>,
    ) {
      db.update(attachments).set(values).where(eq(attachments.id, id)).run();
    },

    /** Turns blocked completions into sendable ops once their files are all up. */
    releaseBlocked() {
      db.transaction((tx) => {
        const blocked = tx.select().from(outbox).where(eq(outbox.status, 'blocked')).all();
        for (const op of blocked) {
          const files = tx.select().from(attachments).where(eq(attachments.jobId, op.jobId)).all();
          if (!files.every((f) => f.uploadStatus === 'done' && f.remoteKey)) continue;
          const photoKeys = files.filter((f) => f.kind === 'photo').map((f) => f.remoteKey);
          const signatureKey = files.find((f) => f.kind === 'signature')?.remoteKey;
          if (!photoKeys.length || !signatureKey) continue;
          tx.update(outbox)
            .set({ status: 'pending', payload: { photoKeys, signatureKey } })
            .where(eq(outbox.seq, op.seq))
            .run();
        }
      });
    },

    /** The file is gone from the phone, so this completion can never be sent. */
    failCompletion(jobId: string) {
      db.transaction((tx) => {
        const op = tx
          .select()
          .from(outbox)
          .where(
            and(
              eq(outbox.jobId, jobId),
              eq(outbox.type, 'COMPLETE_JOB'),
              eq(outbox.status, 'blocked'),
            ),
          )
          .get();
        if (!op) return;
        failOp(tx, op, 'ATTACHMENT_MISSING');
        // Put the job back on site and drop the lost files, so proof can be taken again.
        tx.delete(attachments)
          .where(and(eq(attachments.jobId, jobId), eq(attachments.uploadStatus, 'failed')))
          .run();
        tx.update(jobs).set({ status: 'CHECKED_IN' }).where(eq(jobs.id, jobId)).run();
      });
    },

    // ---- pull ----

    cursor: () => Number(kvGet(db, CURSOR_KEY) ?? 0),
    setCursor: (cursor: number) => void kvSet(db, CURSOR_KEY, String(Math.max(0, cursor))),

    /**
     * Applies one page. Jobs with unsent work are left alone; returns the lowest
     * rev skipped that way, so the caller can keep the cursor below it.
     */
    applyPull(changes: JobChange[]): number | undefined {
      return db.transaction((tx) => {
        let lowestSkipped: number | undefined;
        for (const change of changes) {
          if (hasOps(tx, change.id, OPEN)) {
            lowestSkipped = Math.min(lowestSkipped ?? change.rev, change.rev);
          } else {
            applyServerJob(tx, change);
          }
        }
        return lowestSkipped;
      });
    },

    // ---- reads for the screens ----

    listJobs: () =>
      db.select().from(jobs).where(eq(jobs.removed, false)).orderBy(asc(jobs.scheduledFor)).all(),

    job: (jobId: string) => jobRow(db, jobId),

    notesFor: (jobId: string) =>
      db
        .select()
        .from(jobNotes)
        .where(eq(jobNotes.jobId, jobId))
        .orderBy(asc(jobNotes.createdAt))
        .all(),

    attachmentsFor: (jobId: string) =>
      db.select().from(attachments).where(eq(attachments.jobId, jobId)).all(),

    recentOps: (limit = 50) =>
      db.select().from(outbox).orderBy(desc(outbox.seq)).limit(limit).all(),

    pointCounts() {
      const total = db.select({ n: count() }).from(locationPoints).get()?.n ?? 0;
      const unsent =
        db
          .select({ n: count() })
          .from(locationPoints)
          .where(eq(locationPoints.uploaded, false))
          .get()?.n ?? 0;
      return { total, unsent };
    },

    trail: (limit = 500) =>
      db
        .select({ lat: locationPoints.lat, lng: locationPoints.lng })
        .from(locationPoints)
        .orderBy(desc(locationPoints.recordedAt))
        .limit(limit)
        .all(),

    // ---- needs review ----

    failedOps: () =>
      db.select().from(outbox).where(eq(outbox.status, 'failed')).orderBy(desc(outbox.seq)).all(),

    /** Gives up on a rejected op. The server's copy was already applied. */
    discard(opId: string) {
      db.transaction((tx) => {
        const op = tx.select().from(outbox).where(eq(outbox.opId, opId)).get();
        if (op?.status !== 'failed') return;
        tx.delete(outbox).where(eq(outbox.seq, op.seq)).run();
        if (!hasOps(tx, op.jobId, ['failed', ...OPEN])) {
          tx.update(jobs).set({ syncState: 'synced' }).where(eq(jobs.id, op.jobId)).run();
        }
      });
    },

    openCount: () =>
      db.select({ n: count() }).from(outbox).where(inArray(outbox.status, OPEN)).get()?.n ?? 0,

    // ---- location ----

    addPoints(points: Omit<LocationPointInput, 'pointId'>[]) {
      db.transaction((tx) => {
        for (const point of points) {
          tx.insert(locationPoints)
            .values({ id: deps.uuid(), ...point })
            .run();
        }
      });
    },

    unsentPoints(limit: number): LocationPointInput[] {
      return db
        .select()
        .from(locationPoints)
        .where(eq(locationPoints.uploaded, false))
        .orderBy(asc(locationPoints.recordedAt))
        .limit(limit)
        .all()
        .map(({ id, lat, lng, accuracy, recordedAt }) => ({
          pointId: id,
          lat,
          lng,
          accuracy,
          recordedAt,
        }));
    },

    /** Sent points stay for a day, to draw the trail, and are then removed. */
    markPointsSent(ids: string[]) {
      db.update(locationPoints)
        .set({ uploaded: true })
        .where(inArray(locationPoints.id, ids))
        .run();
      const dayAgo = new Date(deps.now() - 24 * 60 * 60 * 1000).toISOString();
      db.delete(locationPoints)
        .where(and(eq(locationPoints.uploaded, true), lt(locationPoints.recordedAt, dayAgo)))
        .run();
    },

    // ---- settings ----

    get: (key: string) => kvGet(db, key),
    set: (key: string, value: string) => void kvSet(db, key, value),

    /** For signing in as someone else. */
    wipe() {
      db.transaction((tx) => {
        for (const table of [jobs, outbox, jobNotes, attachments, locationPoints, kv]) {
          tx.delete(table).run();
        }
      });
    },
  };
}

export type Repository = ReturnType<typeof createRepository>;
