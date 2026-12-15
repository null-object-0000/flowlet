import { useLayoutEffect, useState } from "react";

// Only non-secret view state. Each browser history entry has its own selection.
// Bound the lifetime to this renderer and the most recent 30 entries.
const entries = new Map<string, Map<string, unknown>>();

export function usePageMemory<T>(field: string, initial: T | (() => T)) {
  const state = window.history.state;
  const key: string | undefined = state?.key ?? (state?.idx === 0 ? "initial" : undefined);
  const [value, setValue] = useState<T>(() => {
    const entry = key && entries.get(key);
    if (entry && entry.has(field)) return entry.get(field) as T;
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });
  useLayoutEffect(() => {
    if (!key) return;
    const entry = entries.get(key) ?? new Map<string, unknown>();
    entry.set(field, value);
    entries.set(key, entry);
    if (entries.size > 30) entries.delete(entries.keys().next().value!);
  }, [key, field, value]);
  return [value, setValue] as const;
}

export function usePageScroll() {
  const [positions] = usePageMemory("scroll", () => new Map<string, number>());
  useLayoutEffect(() => {
    const remember = (event: Event) => {
      const el = event.target;
      if (el instanceof HTMLElement && el.closest("main") && el.className) positions.set(el.className, el.scrollTop);
    };
    const frame = requestAnimationFrame(() => {
      if (!positions.size) return;
      document.querySelectorAll<HTMLElement>("main, main [class]").forEach(el => {
        const top = positions.get(el.className);
        if (top) el.scrollTop = top;
      });
    });
    document.addEventListener("scroll", remember, true);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("scroll", remember, true); };
  }, [positions]);
}
