"use client";

import { useSyncExternalStore } from "react";
import { ago, clock, duration } from "../format";

/**
 * One shared 1-second clock for every relative time on the page. Only the
 * small components below subscribe, so the rest of the tree doesn't
 * re-render every second.
 */
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let now = Date.now();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((l) => l());
    }, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export function useNow(): number {
  // Server snapshot is a fixed value; these components render client-side in practice.
  return useSyncExternalStore(subscribe, () => now, () => 0);
}

/** "12s ago", with the exact time on hover and in the accessibility tree via <time>. */
export function TimeAgo({ iso }: { iso: string }) {
  const n = useNow();
  return (
    <time dateTime={iso} title={new Date(iso).toLocaleString()}>
      {n ? ago(iso, n) : clock(iso)}
    </time>
  );
}

/** "42s" since `iso`. */
export function Elapsed({ since }: { since: string }) {
  const n = useNow();
  return <>{n ? duration(n - Date.parse(since)) : ""}</>;
}
