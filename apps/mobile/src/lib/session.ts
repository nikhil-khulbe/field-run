/** Who is signed in. Tokens live in the secure store; the app opens offline with them. */
import type { LoginResponse } from '@fieldrun/shared';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import type { TokenStore } from '../sync/client';

const KEY = 'fieldrun.session';

type Tokens = { accessToken: string; refreshToken: string };

let tokens: Tokens | null = readStored();
const listeners = new Set<() => void>();

function readStored(): Tokens | null {
  try {
    const raw = SecureStore.getItem(KEY);
    return raw ? (JSON.parse(raw) as Tokens) : null;
  } catch {
    return null;
  }
}

function change(next: Tokens | null) {
  tokens = next;
  listeners.forEach((listener) => listener());
}

export const tokenStore: TokenStore = {
  get: async () => tokens,
  async set({ accessToken, refreshToken }: LoginResponse) {
    const next = { accessToken, refreshToken };
    await SecureStore.setItemAsync(KEY, JSON.stringify(next));
    change(next);
  },
  async expire() {
    await SecureStore.deleteItemAsync(KEY);
    change(null);
  },
};

export function useSignedIn(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => tokens !== null,
  );
}

export const isSignedIn = () => tokens !== null;
