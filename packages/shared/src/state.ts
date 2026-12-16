import type { JobStatus, OpType } from './constants';

export type Transition =
  | { ok: true; status: JobStatus }
  | { ok: false; code: 'ILLEGAL_TRANSITION' | 'JOB_CANCELLED' };

type StatusOp = Exclude<OpType, 'ADD_NOTE'>;

const TRANSITIONS: Record<StatusOp, { from: JobStatus; to: JobStatus }> = {
  START_JOB: { from: 'ASSIGNED', to: 'STARTED' },
  CHECK_IN: { from: 'STARTED', to: 'CHECKED_IN' },
  COMPLETE_JOB: { from: 'CHECKED_IN', to: 'COMPLETED' },
};

export function applyOp(status: JobStatus, type: OpType): Transition {
  // Notes are append-only, so they are accepted in every state.
  if (type === 'ADD_NOTE') return { ok: true, status };
  if (status === 'CANCELLED') return { ok: false, code: 'JOB_CANCELLED' };
  const rule = TRANSITIONS[type];
  return rule.from === status
    ? { ok: true, status: rule.to }
    : { ok: false, code: 'ILLEGAL_TRANSITION' };
}

/** A dispatcher may cancel any job that is not finished or already cancelled. */
export function canCancel(status: JobStatus): boolean {
  return status !== 'COMPLETED' && status !== 'CANCELLED';
}
