import { addDatabaseChangeListener } from 'expo-sqlite';
import { useSyncExternalStore } from 'react';

let version = 0;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function bump() {
  version += 1;
  listeners.forEach((listener) => listener());
}

addDatabaseChangeListener(() => {
  // One re-read for a burst of row changes.
  clearTimeout(timer);
  timer = setTimeout(bump, 30);
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/**
 * Re-runs `read` whenever the local database changes. Drizzle's own live query
 * only watches one table, and most screens here depend on several.
 */
export function useLive<T>(read: () => T): T {
  useSyncExternalStore(subscribe, () => version);
  return read();
}
