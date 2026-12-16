import {
  applyOp,
  checkInBlock,
  haversineMeters,
  MAX_CLOCK_SKEW_MS,
  opSchema,
  type Op,
  type PushResult,
  type RejectionCode,
} from '@fieldrun/shared';
import mongoose, { isValidObjectId, Types, type ClientSession } from 'mongoose';
import { z } from 'zod';
import { Job, Operation } from '../models';
import { jobChangeFor, nextRev } from './jobs';

type Outcome = Pick<PushResult, 'status' | 'code'>;

const envelope = z.object({ opId: z.string(), jobId: z.string(), type: z.string() });

const isDuplicateKey = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;

/** Applies ops one at a time, in order, each in its own transaction. */
export async function processPush(agentId: string, rawOps: unknown[]): Promise<PushResult[]> {
  const failedJobs = new Set<string>();
  const results: PushResult[] = [];

  for (const raw of rawOps) {
    const parsed = opSchema.safeParse(raw);
    if (!parsed.success) {
      const info = envelope.safeParse(raw);
      if (info.success && info.data.type !== 'ADD_NOTE') failedJobs.add(info.data.jobId);
      results.push({
        opId: info.success ? info.data.opId : '',
        status: 'rejected',
        code: 'INVALID_OP',
      });
      continue;
    }

    const op = parsed.data;
    // Notes are exempt: they are always kept if the agent ever had the job.
    const dependencyFailed = op.type !== 'ADD_NOTE' && failedJobs.has(op.jobId);
    const outcome = await runOp(agentId, op, dependencyFailed);
    if (outcome.code && op.type !== 'ADD_NOTE') failedJobs.add(op.jobId);

    results.push({ opId: op.opId, ...outcome, job: await jobChangeFor(agentId, op.jobId) });
  }
  return results;
}

async function runOp(agentId: string, op: Op, dependencyFailed: boolean): Promise<Outcome> {
  const session = await mongoose.startSession();
  try {
    let code: RejectionCode | null = null;
    await session.withTransaction(async () => {
      const receivedAt = new Date();
      // Inserted first: the unique opId is what makes a replay harmless.
      const [record] = await Operation.create(
        [
          {
            opId: op.opId,
            agentId: new Types.ObjectId(agentId),
            type: op.type,
            jobId: op.jobId,
            occurredAt: new Date(op.occurredAt),
            receivedAt,
          },
        ],
        { session },
      );
      code = dependencyFailed
        ? 'DEPENDENCY_FAILED'
        : await applyToJob(agentId, op, receivedAt, session);
      if (code) await Operation.updateOne({ _id: record!._id }, { code }, { session });
    });
    return code ? { status: 'rejected', code } : { status: 'applied' };
  } catch (error) {
    // A duplicate key aborts the transaction, so the stored result is read outside it.
    if (!isDuplicateKey(error)) throw error;
    const stored = await Operation.findOne({ opId: op.opId }).lean();
    if (!stored || String(stored.agentId) !== agentId) {
      return { status: 'rejected', code: 'INVALID_OP' };
    }
    return stored.code
      ? { status: 'duplicate', code: stored.code as RejectionCode }
      : { status: 'duplicate' };
  } finally {
    await session.endSession();
  }
}

/** Returns why the op was rejected, or null after saving the change. */
async function applyToJob(
  agentId: string,
  op: Op,
  receivedAt: Date,
  session: ClientSession,
): Promise<RejectionCode | null> {
  const occurredAt = new Date(op.occurredAt);
  if (occurredAt.getTime() > receivedAt.getTime() + MAX_CLOCK_SKEW_MS) return 'INVALID_TIME';
  if (!isValidObjectId(op.jobId)) return 'NOT_ASSIGNED';

  const job = await Job.findById(op.jobId).session(session);
  if (!job) return 'NOT_ASSIGNED';
  const isCurrent = String(job.assignedTo) === agentId;
  const wasAssigned = job.assignmentHistory.some((id) => String(id) === agentId);
  if (!isCurrent && !(op.type === 'ADD_NOTE' && wasAssigned)) return 'NOT_ASSIGNED';

  const transition = applyOp(job.status, op.type);
  if (!transition.ok) return transition.code;

  switch (op.type) {
    case 'START_JOB':
      job.startedAt = occurredAt;
      break;
    case 'CHECK_IN': {
      const { lat, lng, accuracy, mocked } = op.payload;
      const [siteLng, siteLat] = job.location.coordinates;
      const distanceM = haversineMeters({ lat, lng }, { lat: siteLat, lng: siteLng });
      if (checkInBlock({ distanceM, accuracyM: accuracy, mocked })) return 'OUT_OF_RANGE';
      job.checkIn = { occurredAt, receivedAt, lat, lng, distanceM, accuracyM: accuracy };
      break;
    }
    case 'ADD_NOTE':
      if (!job.notes.some((note) => note.id === op.payload.noteId)) {
        job.notes.push({
          id: op.payload.noteId,
          text: op.payload.text,
          createdAt: occurredAt,
          authorId: new Types.ObjectId(agentId),
        });
      }
      break;
    case 'COMPLETE_JOB': {
      const { photoKeys, signatureKey } = op.payload;
      const prefix = `jobs/${op.jobId}/`;
      if (![...photoKeys, signatureKey].every((key) => key.startsWith(prefix))) {
        return 'ATTACHMENT_MISSING';
      }
      job.completion = { occurredAt, photoKeys, signatureKey };
      break;
    }
  }

  job.status = transition.status;
  job.rev = await nextRev(session);
  await job.save({ session });
  return null;
}
