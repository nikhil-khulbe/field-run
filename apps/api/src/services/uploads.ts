import type { SignRequest, SignResponse } from '@fieldrun/shared';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';

export const UPLOAD_KEY_PATTERN =
  /^jobs\/[a-f0-9]{24}\/(photo|signature)-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

// Tests get their own folder, because they delete it afterwards.
export const UPLOAD_DIR = path.resolve(
  __dirname,
  config.NODE_ENV === 'test' ? '../../.uploads-test' : '../../.uploads',
);

/** Pictures shipped with the server, used by demo sample jobs. */
export const SAMPLE_PHOTO_KEY = 'samples/photo.svg';
export const SAMPLE_SIGNATURE_KEY = 'samples/signature.svg';

const DEV_UPLOAD_TTL_S = 60 * 60;
const DEV_VIEW_TTL_S = 10 * 60;

export const cloudinaryConfigured = () =>
  Boolean(
    config.CLOUDINARY_CLOUD_NAME && config.CLOUDINARY_API_KEY && config.CLOUDINARY_API_SECRET,
  );

const devSignature = (key: string, timestamp: string) =>
  createHmac('sha256', config.JWT_SECRET).update(`${key}|${timestamp}`).digest('hex');

// The prefix keeps a view link from being accepted as an upload, and the other way round.
const devViewSignature = (key: string, expires: string) => devSignature(`view|${key}`, expires);

const matches = (expected: string, actual: string) =>
  expected.length === actual.length &&
  timingSafeEqual(Buffer.from(expected), Buffer.from(actual));

export function verifyDevUpload(key: string, timestamp: string, signature: string): boolean {
  const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) < DEV_UPLOAD_TTL_S;
  return fresh && matches(devSignature(key, timestamp), signature);
}

export function verifyDevView(key: string, expires: string, signature: string): boolean {
  return Number(expires) > Date.now() / 1000 && matches(devViewSignature(key, expires), signature);
}

/** Where a dispatcher's browser can load a stored proof image, or null if it cannot. */
export function viewUrl(key: string): string | null {
  // Phones cannot name these: a completion key has to start with jobs/{jobId}/.
  if (key === SAMPLE_PHOTO_KEY || key === SAMPLE_SIGNATURE_KEY) return key;
  // Completion keys come from a phone, so only well-formed ones are turned into links.
  if (!UPLOAD_KEY_PATTERN.test(key)) return null;
  if (cloudinaryConfigured()) {
    return `https://res.cloudinary.com/${config.CLOUDINARY_CLOUD_NAME}/image/upload/${key}`;
  }
  if (config.NODE_ENV === 'production') return null;
  const expires = String(Math.floor(Date.now() / 1000) + DEV_VIEW_TTL_S);
  return `dev-uploads/${key}?expires=${expires}&signature=${devViewSignature(key, expires)}`;
}

/** Deletes every proof image of a job. */
export async function deleteUploads(jobId: string): Promise<void> {
  if (!cloudinaryConfigured()) {
    await rm(path.join(UPLOAD_DIR, 'jobs', jobId), { recursive: true, force: true });
    return;
  }
  const credentials = `${config.CLOUDINARY_API_KEY}:${config.CLOUDINARY_API_SECRET}`;
  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${config.CLOUDINARY_CLOUD_NAME}` +
      `/resources/image/upload?prefix=${encodeURIComponent(`jobs/${jobId}/`)}`,
    {
      method: 'DELETE',
      headers: { authorization: `Basic ${Buffer.from(credentials).toString('base64')}` },
    },
  );
  if (!res.ok) throw new Error(`Cloudinary delete failed with ${res.status}`);
}

/**
 * The key is fixed by the attachment id, so uploading twice overwrites instead of
 * duplicating. Without Cloudinary credentials, development uploads to this server.
 */
export function signUpload(request: SignRequest, serverUrl: string): SignResponse | null {
  const key = `jobs/${request.jobId}/${request.kind}-${request.attachmentId}`;
  const timestamp = String(Math.floor(Date.now() / 1000));

  if (cloudinaryConfigured()) {
    const signature = createHash('sha1')
      .update(`public_id=${key}&timestamp=${timestamp}${config.CLOUDINARY_API_SECRET}`)
      .digest('hex');
    return {
      uploadUrl: `https://api.cloudinary.com/v1_1/${config.CLOUDINARY_CLOUD_NAME}/image/upload`,
      fields: { api_key: config.CLOUDINARY_API_KEY!, public_id: key, timestamp, signature },
      key,
    };
  }

  if (config.NODE_ENV === 'production') return null;
  return {
    uploadUrl: `${serverUrl}/dev-uploads`,
    fields: { public_id: key, timestamp, signature: devSignature(key, timestamp) },
    key,
  };
}
