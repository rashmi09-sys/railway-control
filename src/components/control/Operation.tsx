import type { AuditEntry } from "@/domain/types";
import { clock, duration } from "../format";
import { operationTrack } from "../presentation";
import styles from "./Operation.module.css";

/**
 * The latest Start or Stop as three facts: this app requested it, Railway's
 * answer, and the outcome Railway later reported. Keeps "Railway accepted"
 * visibly different from "Railway confirmed", and both different from "no
 * clear answer". Built only from the activity log.
 */
export function Operation({ audit }: { audit: AuditEntry[] }) {
  const track = operationTrack(audit);
  if (!track) return null;
  const anchor = Date.parse(track.steps[0].at!);
  return (
    <div className={styles.op} data-tone={track.tone}>
      <span className={styles.kind}>{track.action === "start" ? "Start" : "Stop"}</span>
      <ol className={styles.steps} aria-label={`Latest ${track.action} request`}>
        {track.steps.map((s, i) => (
          <li key={s.key} className={styles.step} data-tone={s.tone} data-state={s.state}>
            <span className={styles.mark} aria-hidden="true" />
            <span className={styles.label}>{s.label}</span>
            {s.at && (
              <time className={styles.at} dateTime={s.at} title={clock(s.at)}>
                {i === 0 ? clock(s.at) : `+${duration(Date.parse(s.at) - anchor)}`}
              </time>
            )}
            {s.state === "future" && <span className="sr-only"> (not yet)</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}
