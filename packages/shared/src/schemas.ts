import { z } from 'zod';
import {
  MAX_LOCATION_BATCH,
  MAX_NOTE_LENGTH,
  MAX_PUSH_BATCH,
  type RejectionCode,
} from './constants';
import type { JobStatus } from './constants';

const coords = {
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
};

const opBase = {
  opId: z.uuid(),
  jobId: z.string().min(1).max(64),
  occurredAt: z.iso.datetime(),
};

export const opSchema = z.discriminatedUnion('type', [
  z.object({ ...opBase, type: z.literal('START_JOB'), payload: z.object({}) }),
  z.object({
    ...opBase,
    type: z.literal('CHECK_IN'),
    payload: z.object({ ...coords, accuracy: z.number().nonnegative(), mocked: z.boolean() }),
  }),
  z.object({
    ...opBase,
    type: z.literal('ADD_NOTE'),
    payload: z.object({ noteId: z.uuid(), text: z.string().trim().min(1).max(MAX_NOTE_LENGTH) }),
  }),
  z.object({
    ...opBase,
    type: z.literal('COMPLETE_JOB'),
    payload: z.object({
      photoKeys: z.array(z.string().min(1).max(200)).min(1).max(10),
      signatureKey: z.string().min(1).max(200),
    }),
  }),
]);
export type Op = z.infer<typeof opSchema>;

/** Ops are validated one by one, so one bad op cannot jam the whole batch. */
export const pushRequestSchema = z.object({ ops: z.array(z.unknown()).min(1).max(MAX_PUSH_BATCH) });

export const loginSchema = z.object({ email: z.email(), password: z.string().min(1).max(200) });
export const refreshSchema = z.object({ refreshToken: z.string().min(1) });
export const demoSessionSchema = z.object({
  center: z
    .object({ lat: z.number().min(-85).max(85), lng: z.number().min(-180).max(180) })
    .optional(),
});
export const deviceSchema = z.object({ pushToken: z.string().min(1).max(200) });

export const signSchema = z.object({
  jobId: z.string().min(1).max(64),
  attachmentId: z.uuid(),
  kind: z.enum(['photo', 'signature']),
});
export type SignRequest = z.infer<typeof signSchema>;

export const locationBatchSchema = z.object({
  points: z
    .array(
      z.object({
        pointId: z.uuid(),
        ...coords,
        accuracy: z.number().nonnegative(),
        recordedAt: z.iso.datetime(),
      }),
    )
    .min(1)
    .max(MAX_LOCATION_BATCH),
});
export type LocationPointInput = z.infer<typeof locationBatchSchema>['points'][number];

export interface JobNoteDto {
  id: string;
  text: string;
  createdAt: string;
}

export interface JobDto {
  id: string;
  title: string;
  customerName: string;
  address: string;
  lat: number;
  lng: number;
  status: JobStatus;
  scheduledFor: string;
  rev: number;
  notes: JobNoteDto[];
}

/** Sent in place of a job this agent no longer has. */
export interface RemovedJob {
  id: string;
  removed: true;
  rev: number;
}

export type JobChange = JobDto | RemovedJob;
export const isRemoved = (change: JobChange): change is RemovedJob => 'removed' in change;

/** A visitor's private sample account, on a server running in demo mode. */
export interface DemoSession {
  dispatcher: LoginResponse;
  agent: LoginResponse;
  /** The same for both accounts, so the visitor can sign in on another device. */
  password: string;
  expiresAt: string;
}

export interface PullResponse {
  changes: JobChange[];
  cursor: number;
  hasMore: boolean;
}

export interface PushResult {
  opId: string;
  status: 'applied' | 'duplicate' | 'rejected';
  /** Present on rejections, including a duplicate of a rejected op. */
  code?: RejectionCode;
  job?: JobChange;
}

export interface PushResponse {
  results: PushResult[];
}

export interface SessionUser {
  id: string;
  email: string;
  role: 'AGENT' | 'DISPATCHER';
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

export interface SignResponse {
  uploadUrl: string;
  /** Sent as multipart fields alongside the file. */
  fields: Record<string, string>;
  key: string;
}
