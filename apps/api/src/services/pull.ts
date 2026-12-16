import type { PullResponse } from '@fieldrun/shared';
import { Job } from '../models';
import { toJobChange } from './jobs';

export async function pullJobs(
  agentId: string,
  cursor: number,
  limit: number,
): Promise<PullResponse> {
  const jobs = await Job.find({
    rev: { $gt: cursor },
    $or: [{ assignedTo: agentId }, { assignmentHistory: agentId }],
  })
    .sort({ rev: 1 })
    .limit(limit + 1)
    .lean();

  const page = jobs.slice(0, limit);
  return {
    changes: page.map((job) => toJobChange(job, agentId)),
    cursor: page.at(-1)?.rev ?? cursor,
    hasMore: jobs.length > limit,
  };
}
