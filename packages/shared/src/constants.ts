export const JOB_STATUSES = ['ASSIGNED', 'STARTED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const OP_TYPES = ['START_JOB', 'CHECK_IN', 'ADD_NOTE', 'COMPLETE_JOB'] as const;
export type OpType = (typeof OP_TYPES)[number];

export const CHECK_IN_MAX_DISTANCE_M = 100;
/** Accuracy must be strictly below this. */
export const CHECK_IN_MAX_ACCURACY_M = 50;
export const MAX_PUSH_BATCH = 50;
export const MAX_PULL_PAGE = 100;
export const MAX_LOCATION_BATCH = 100;
export const MAX_NOTE_LENGTH = 2000;
/** How far ahead of the server a phone clock may be. */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export type RejectionCode =
  | 'INVALID_OP'
  | 'INVALID_TIME'
  | 'NOT_ASSIGNED'
  | 'ILLEGAL_TRANSITION'
  | 'JOB_CANCELLED'
  | 'OUT_OF_RANGE'
  | 'ATTACHMENT_MISSING'
  | 'DEPENDENCY_FAILED';
