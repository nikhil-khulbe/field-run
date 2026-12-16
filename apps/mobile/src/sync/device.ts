/** Connects the sync engine to the phone: files, network, app state and timers. */
import NetInfo from '@react-native-community/netinfo';
import { File, UploadType } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { repo } from '../db/client';
import { isSignedIn, tokenStore } from '../lib/session';
import { ApiError, createApiClient } from './client';
import { createSyncEngine, MissingFileError, type SyncResult, type Uploader } from './engine';

export const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000';

export const api = createApiClient({ baseUrl: API_URL, tokens: tokenStore });

const upload: Uploader = async (signed, attachment) => {
  const file = new File(attachment.localUri);
  if (!file.exists) throw new MissingFileError();
  const result = await file.upload(signed.uploadUrl, {
    uploadType: UploadType.MULTIPART,
    fieldName: 'file',
    parameters: signed.fields,
    mimeType: attachment.kind === 'photo' ? 'image/jpeg' : 'image/png',
  });
  if (result.status >= 300) throw new ApiError(result.status, 'UPLOAD_FAILED');
};

// ---- status for the UI ----

export interface SyncStatus {
  syncing: boolean;
  online: boolean;
  lastResult?: SyncResult;
}

let status: SyncStatus = { syncing: false, online: true };
const listeners = new Set<() => void>();

function setStatus(next: Partial<SyncStatus>) {
  status = { ...status, ...next };
  listeners.forEach((listener) => listener());
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => status,
  );
}

const engine = createSyncEngine({
  repo,
  api,
  upload,
  onChange: (syncing, lastResult) =>
    setStatus(lastResult ? { syncing, lastResult } : { syncing }),
});

export async function syncNow({ force = true } = {}): Promise<void> {
  // Do not try while the phone is offline: over USB, "adb reverse" would still reach a
  // development server in airplane mode and hide the offline behaviour.
  if (!isSignedIn() || (await NetInfo.fetch()).isConnected === false) return;
  await engine.sync({ force });
}

let soon: ReturnType<typeof setTimeout> | undefined;

/** Call after a local write. */
export function syncSoon() {
  clearTimeout(soon);
  soon = setTimeout(() => void syncNow({ force: false }), 1000);
}

/** Starts every automatic trigger. Returns a function that stops them. */
export function startSyncTriggers(): () => void {
  repo.recover();

  const stopNet = NetInfo.addEventListener((state) => {
    const online = state.isConnected !== false;
    const cameBack = online && !status.online;
    setStatus({ online });
    if (cameBack) void syncNow();
  });
  const appState = AppState.addEventListener('change', (next) => {
    if (next === 'active') void syncNow();
  });
  const timer = setInterval(() => {
    if (AppState.currentState === 'active') void syncNow({ force: false });
  }, 60_000);
  void syncNow();

  return () => {
    stopNet();
    appState.remove();
    clearInterval(timer);
    clearTimeout(soon);
  };
}
