import type { JobChange, JobDto } from '@fieldrun/shared';
import { isValidObjectId, type ClientSession, type Types } from 'mongoose';
import { Counter, Job, type JobDoc } from '../models';

/**
 * Must be called inside the transaction that writes the job. Concurrent writers
 * conflict on the counter and retry, so revs become visible in order.
 */
export async function nextRev(session: ClientSession): Promise<number> {
  const counter = await Counter.findOneAndUpdate(
    { _id: 'rev' },
    { $inc: { value: 1 } },
    { session, returnDocument: 'after', upsert: true },
  );
  return counter!.value;
}

export type StoredJob = JobDoc & { _id: Types.ObjectId };

export function toJobDto(job: StoredJob): JobDto {
  const [lng, lat] = job.location.coordinates;
  return {
    id: String(job._id),
    title: job.title,
    customerName: job.customerName,
    address: job.address,
    lat,
    lng,
    status: job.status,
    scheduledFor: job.scheduledFor.toISOString(),
    rev: job.rev,
    notes: job.notes.map((n) => ({
      id: n.id,
      text: n.text,
      createdAt: n.createdAt.toISOString(),
    })),
  };
}

/** What this agent is allowed to see: the job, or only the fact that it is gone. */
export function toJobChange(job: StoredJob, agentId: string): JobChange {
  return String(job.assignedTo) === agentId
    ? toJobDto(job)
    : { id: String(job._id), removed: true, rev: job.rev };
}

export async function jobChangeFor(agentId: string, jobId: string): Promise<JobChange | undefined> {
  if (!isValidObjectId(jobId)) return undefined;
  const job = await Job.findOne({
    _id: jobId,
    $or: [{ assignedTo: agentId }, { assignmentHistory: agentId }],
  }).lean();
  return job ? toJobChange(job, agentId) : undefined;
}
