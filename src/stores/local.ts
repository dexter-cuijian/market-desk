import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import type { Dispatch, SetStateAction } from 'react';

export const defaultWatchlist = ['600519', '300750', '600036'];

const prefix = 'market-desk:';
const changeEvent = 'market-desk-storage';
const memory = new Map<string, string>();

export function readLocal(key: string): string | null {
  if (memory.has(key)) return memory.get(key) ?? null;
  try { return localStorage.getItem(prefix + key); } catch { return null; }
}

export function writeLocal(key: string, raw: string): boolean {
  let saved = false;
  try {
    localStorage.setItem(prefix + key, raw);
    memory.delete(key);
    saved = true;
  } catch { memory.set(key, raw); }
  window.dispatchEvent(new CustomEvent(changeEvent, { detail: key }));
  return saved;
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('storage', listener);
  window.addEventListener(changeEvent, listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener(changeEvent, listener);
  };
}

export function parseLocal<T>(raw: string | null, initial: T, validator?: (value: unknown) => value is T): T {
  if (raw === null) return initial;
  try {
    const parsed: unknown = JSON.parse(raw);
    return (!validator || validator(parsed)) ? parsed as T : initial;
  } catch { return initial; }
}

export function useLocalState<T>(key: string, initial: T, validator?: (value: unknown) => value is T): [T, Dispatch<SetStateAction<T>>] {
  const [fallback] = useState<T>(() => initial);
  const raw = useSyncExternalStore(subscribe, () => readLocal(key), () => null);
  const set = useCallback<Dispatch<SetStateAction<T>>>((action) => {
    const next = typeof action === 'function'
      ? (action as (previous: T) => T)(parseLocal(readLocal(key), fallback, validator))
      : action;
    writeLocal(key, JSON.stringify(next));
  }, [key, fallback, validator]);
  const value = useMemo(() => parseLocal(raw, fallback, validator), [raw, fallback, validator]);
  return [value, set];
}

export const isWatchlist = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 100 && new Set(value).size === value.length &&
  value.every(code => typeof code === 'string' && /^(?:[a-z]{2})?[0-9]{5,7}$/i.test(code));
