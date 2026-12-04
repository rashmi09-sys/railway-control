"use client";

import { useEffect, useState } from "react";
import styles from "./CopyButton.module.css";

/**
 * Shows a short ID and copies the full one. Railway's dashboard has no
 * documented per-deployment URL, so the ID is how you find a deployment there.
 */
export function CopyId({ value, label, full = false }: { value: string; label: string; full?: boolean }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(t);
  }, [copied]);

  return (
    <span className={styles.wrap}>
      <code className={styles.id} title={value}>
        {full ? value : value.slice(0, 8)}
      </code>
      <button
        type="button"
        className={styles.copy}
        aria-label={`Copy ${label}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied("yes");
          } catch {
            setCopied("no");
          }
        }}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="5" y="5" width="8.5" height="8.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M10.5 5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5H5" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
      <span className={styles.feedback} aria-live="polite">
        {copied === "yes" ? "Copied" : copied === "no" ? "Copy failed" : ""}
      </span>
    </span>
  );
}
