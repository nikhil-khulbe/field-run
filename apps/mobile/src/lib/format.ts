import type { RejectionCode } from '@fieldrun/shared';

export const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export const day = (date: Date) =>
  date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

export const distance = (meters: number) =>
  meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;

export const OP_LABEL = {
  START_JOB: 'Start job',
  CHECK_IN: 'Check in',
  ADD_NOTE: 'Note',
  COMPLETE_JOB: 'Complete job',
} as const;

export const REASONS: Record<RejectionCode, string> = {
  INVALID_OP: 'The server could not read this action. Update the app and try again.',
  INVALID_TIME: "The phone's clock is ahead. Check the date and time settings.",
  NOT_ASSIGNED: 'This job was given to someone else.',
  ILLEGAL_TRANSITION: 'The job had already moved on when this arrived.',
  JOB_CANCELLED: 'The dispatcher cancelled this job.',
  OUT_OF_RANGE: 'The check in was too far from the site.',
  ATTACHMENT_MISSING: 'A photo or signature could not be found.',
  DEPENDENCY_FAILED: 'An earlier step on this job was rejected.',
};
