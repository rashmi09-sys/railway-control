import type { AuditEntry } from "@/domain/types";
import { clock } from "../format";
import { auditTitle, auditTone } from "../presentation";
import { StatusPill } from "../ui/StatusPill";
import styles from "./Activity.module.css";

const VISIBLE = 5;

/**
 * What this server sent to Railway, what Railway answered, and what was
 * observed afterwards. In memory, so it covers this server process only; the
 * durable copy is the `{"evt":"audit"}` lines in Railway's logs.
 */
export function Activity({ entries, simulated = false }: { entries: AuditEntry[]; simulated?: boolean }) {
  if (entries.length === 0) return null;
  const recent = entries.slice(0, VISIBLE);
  const earlier = entries.slice(VISIBLE);
  return (
    <section className={styles.section} aria-labelledby="activity-title">
      <div className={styles.head}>
        <h2 id="activity-title" className={styles.title}>
          Activity
        </h2>
        <span className={styles.sub}>{simulated ? "Since this server started, against the Railway simulation, newest first" : "Since this server started, newest first"}</span>
      </div>
      <ol className={styles.log} aria-label="Activity">
        {recent.map(row)}
      </ol>
      {earlier.length > 0 && (
        <details className={styles.more}>
          <summary>Show {earlier.length} earlier</summary>
          <ol className={styles.log} aria-label="Earlier activity">
            {earlier.map(row)}
          </ol>
        </details>
      )}
    </section>
  );
}

function row(e: AuditEntry, i: number) {
  return (
    <li key={`${e.at}-${i}`} className={styles.row}>
      <time className={styles.time} dateTime={e.at}>
        {clock(e.at)}
      </time>
      <span className={styles.what}>
        <StatusPill tone={auditTone(e)} label={auditTitle(e)} size="sm" />
      </span>
      <span className={styles.detail}>
        {e.detail}
        {e.deploymentId && (
          <code className={styles.id} title={e.deploymentId}>
            {e.deploymentId.slice(0, 8)}
          </code>
        )}
      </span>
    </li>
  );
}
