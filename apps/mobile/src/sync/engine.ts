/**
 * One sync run: upload files, push ops in order, pull changes, send location points.
 * Knows nothing about React or Expo.
 */
import { MAX_LOCATION_BATCH, MAX_PUSH_BATCH, type SignResponse } from '@fieldrun/shared';
import type { AttachmentRow, OutboxRow, Repository } from '../db/repository';
import { backoffMs } from './backoff';
import { ApiError, type ApiClient } from './client';

export type SyncApi = Pick<ApiClient, 'push' | 'pull' | 'sign' | 'sendLocations'>;

export type Uploader = (signed: SignResponse, attachment: AttachmentRow) => Promise<void>;

/** Thrown by the uploader when the file is no longer on the phone. */
export class MissingFileError extends Error {}

export type SyncResult = { ok: true } | { ok: false; reason: 'offline' | 'server' | 'auth' };

export interface EngineDeps {
  repo: Repository;
  api: SyncApi;
  upload: Uploader;
  now?: () => number;
  random?: () => number;
  onChange?: (syncing: boolean, result?: SyncResult) => void;
}

const toWire = ({ opId, type, jobId, occurredAt, payload }: OutboxRow) => ({
  opId,
  type,
  jobId,
  occurredAt,
  payload,
});

const failure = (error: unknown): SyncResult => {
  if (!(error instanceof ApiError)) return { ok: false, reason: 'offline' };
  return { ok: false, reason: error.status === 401 ? 'auth' : 'server' };
};

export function createSyncEngine(deps: EngineDeps) {
  const { repo, api, upload, now = Date.now, random = Math.random, onChange } = deps;

  async function uploadFiles() {
    for (const file of repo.uploadableAttachments()) {
      try {
        repo.setUpload(file.id, { uploadStatus: 'uploading' });
        const signed = await api.sign({
          jobId: file.jobId,
          attachmentId: file.id,
          kind: file.kind,
        });
        await upload(signed, file);
        repo.setUpload(file.id, { uploadStatus: 'done', remoteKey: signed.key });
      } catch (error) {
        const attempts = file.attempts + 1;
        if (error instanceof MissingFileError) {
          repo.setUpload(file.id, { uploadStatus: 'failed', attempts });
          repo.failCompletion(file.jobId);
          continue;
        }
        repo.setUpload(file.id, { uploadStatus: 'queued', attempts });
        throw error;
      }
    }
  }

  async function pushOps(force: boolean) {
    for (;;) {
      const batch = repo.nextBatch(MAX_PUSH_BATCH, force);
      if (batch.length === 0) return;
      repo.markSending(batch);
      let results;
      try {
        ({ results } = await api.push(batch.map(toWire)));
      } catch (error) {
        // Being signed out is not the op's fault, so it does not count as an attempt.
        if (error instanceof ApiError && error.status === 401) repo.requeueUnanswered();
        else repo.retryLater(batch, (attempts) => backoffMs(attempts, random));
        throw error;
      }
      for (const result of results) repo.settle(result);
      repo.requeueUnanswered();
      // Stop if the server ignored the whole batch, rather than resending it forever.
      if (!results.some((r) => batch.some((op) => op.opId === r.opId))) return;
    }
  }

  async function pullChanges() {
    let cursor = repo.cursor();
    let lowestSkipped = Infinity;
    for (;;) {
      const page = await api.pull(cursor);
      lowestSkipped = Math.min(lowestSkipped, repo.applyPull(page.changes) ?? Infinity);
      cursor = page.cursor;
      // Paging uses `cursor`; the saved one stays below anything skipped.
      repo.setCursor(Math.min(cursor, lowestSkipped - 1));
      if (!page.hasMore) return;
    }
  }

  async function sendPoints() {
    for (;;) {
      const points = repo.unsentPoints(MAX_LOCATION_BATCH);
      if (points.length === 0) return;
      await api.sendLocations(points);
      repo.markPointsSent(points.map((p) => p.pointId));
    }
  }

  async function runOnce(force: boolean): Promise<SyncResult> {
    try {
      // A failed upload must not stop other jobs' ops or the pull.
      let uploadError: unknown;
      await uploadFiles().catch((error: unknown) => {
        uploadError = error;
      });
      repo.releaseBlocked();
      await pushOps(force);
      await pullChanges();
      await sendPoints();
      if (uploadError) return failure(uploadError);
      repo.set('lastSyncAt', String(now()));
      return { ok: true };
    } catch (error) {
      return failure(error);
    }
  }

  let running: Promise<SyncResult> | null = null;
  let again: { force: boolean } | null = null;

  return {
    /**
     * Only one run at a time. A call made during a run queues one more run after it,
     * so work written meanwhile is not left behind.
     */
    sync({ force = false } = {}): Promise<SyncResult> {
      if (running) {
        again = { force: force || Boolean(again?.force) };
        return running;
      }
      running = (async () => {
        onChange?.(true);
        let result = await runOnce(force);
        while (again && result.ok) {
          const next = again;
          again = null;
          result = await runOnce(next.force);
        }
        again = null;
        running = null;
        onChange?.(false, result);
        return result;
      })();
      return running;
    },
  };
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;
