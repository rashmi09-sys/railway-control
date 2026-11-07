import type { Tone } from "../presentation";
import styles from "./StatusPill.module.css";

/**
 * A coloured dot plus a word: state is never conveyed by colour alone.
 * The dot pulses only while something is genuinely in flight.
 */
export function StatusPill({ tone, label, pulse = false, size = "md" }: { tone: Tone; label: string; pulse?: boolean; size?: "sm" | "md" }) {
  return (
    <span className={[styles.pill, styles[tone], styles[size]].join(" ")}>
      <span className={styles.dot} data-pulse={pulse || undefined} aria-hidden="true" />
      {label}
    </span>
  );
}
