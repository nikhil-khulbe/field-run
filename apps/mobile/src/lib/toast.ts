import { useSyncExternalStore } from 'react';

type Message = { id: number; text: string } | null;

let current: Message = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: Message) {
  current = next;
  listeners.forEach((listener) => listener());
}

export function showToast(text: string) {
  clearTimeout(timer);
  set({ id: Date.now(), text });
  timer = setTimeout(() => set(null), 2200);
}

export function useToast(): Message {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => current,
  );
}
