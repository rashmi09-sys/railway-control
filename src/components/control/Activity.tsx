import type { AuditEntry } from "@/domain/types";
import { clock } from "../format";
import { auditTitle, auditTone } from "../presentation";
import { Section } from "../ui/Section";
import { StatusPill } from "../ui/StatusPill";
import styles from "./Activity.module.css";

const VISIBLE = 5;

/**
 * What this server sent to Railway, what Railway answered, and what was
 * observed afterwards. Each row opens to show its raw fields (full IDs, ISO
 * time, Railway's status) for matching against Railway's own records. In
 * memory, so it covers this server process only; the durable copy is the
 * `{"evt":"audit"}` lines in Railway's logs.
 */
export function Activity({ entries, simulated = false }: { entries: AuditEntry[]; simulated?: boolean }) {
  const recent = entries.slice(0, VISIBLE);
  const earlier = entries.slice(VISIBLE);
  return (
    <Section
      id="activity"
      title="Activity"
      source={simulated ? "Recorded by this app since it started, against the Railway simulation" : "Recorded by this app since it started"}
      flush
    >
      {entries.length === 0 ? (
        <p className={styles.empty}>Nothing yet. Every Start, Stop and decision is recorded here with what Railway answered.</p>
      ) : (
        <>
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
        </>
      )}
    </Section>
  );
}

function row(e: AuditEntry, i: number) {
  return (
    <li key={`${e.at}-${i}`} className={styles.item}>
      <details className={styles.entry}>
        <summary className={styles.row}>
          <time className={styles.time} dateTime={e.at}>
            {clock(e.at)}
          </time>
          <span className={styles.what}>
            <StatusPill tone={auditTone(e)} label={auditTitle(e)} size="sm" />
          </span>
          <span className={styles.detail}>{e.detail}</span>
          <span className={styles.chev} aria-hidden="true" />
        </summary>
        <dl className={styles.raw}>
          <dt>time</dt>
          <dd>
            <code>{e.at}</code>
          </dd>
          <dt>action</dt>
          <dd>
            <code>{e.action}</code>
          </dd>
          <dt>outcome</dt>
          <dd>
            <code>{e.outcome}</code>
          </dd>
          {e.deploymentId && (
            <>
              <dt>deployment</dt>
              <dd>
                <code>{e.deploymentId}</code>
              </dd>
            </>
          )}
          {e.status && (
            <>
              <dt>railway status</dt>
              <dd>
                <code>{e.status}</code>
              </dd>
            </>
          )}
        </dl>
      </details>
    </li>
  );
}
