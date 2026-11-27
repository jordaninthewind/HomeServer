import { useCallback, useState } from "react";

/** State persisted in localStorage under `key`. Falls back to `initial` if storage is unavailable. */
export function useLocalStorage<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });

  const set = useCallback(
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Private mode or storage full: keep the value for this visit only.
      }
    },
    [key],
  );

  return [value, set];
}
