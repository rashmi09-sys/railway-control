import type { AuditEntry } from "@/domain/types";
import { clock, shortId } from "./format";

const VISIBLE = 4;

const OUTCOME: Record<AuditEntry["outcome"], { label: string; tone: "go" | "wait" | "halt" | "idle" }> = {
  attempted: { label: "Sent", tone: "idle" },
  accepted: { label: "Accepted", tone: "go" },
  observed: { label: "Observed", tone: "go" },
  rejected: { label: "Rejected", tone: "halt" },
  unconfirmed: { label: "Unconfirmed", tone: "wait" },
  acknowledged: { label: "Owner decision", tone: "wait" },
};

/**
 * What this server process sent to Railway, what Railway answered, and what we
 * later observed. Kept in memory: it covers this process only, and the
 * durable copy is the structured log lines in Railway's logs.
 */
export function Activity({ entries }: { entries: AuditEntry[] }) {
  if (entries.length === 0) return null;
  const recent = entries.slice(0, VISIBLE);
  const earlier = entries.slice(VISIBLE);

  return (
    <section className="activity" aria-labelledby="activity-title">
      <div className="activity__head">
        <h2 id="activity-title" className="section-title">
          Activity
        </h2>
        <span className="muted">Since this server started, newest first</span>
      </div>
      <ol className="log">{recent.map(row)}</ol>
      {earlier.length > 0 && (
        <details className="log__more">
          <summary>Show {earlier.length} earlier</summary>
          <ol className="log">{earlier.map(row)}</ol>
        </details>
      )}
    </section>
  );
}

function row(e: AuditEntry, i: number) {
  const o = OUTCOME[e.outcome];
  const subject = e.action === "reconcile" ? "" : ` ${e.action}`;
  return (
    <li key={`${e.at}-${i}`} className="log__row">
      <time className="log__time" dateTime={e.at}>
        {clock(e.at)}
      </time>
      <span className={`log__outcome log__outcome--${o.tone}`}>
        <span className="log__dot" aria-hidden="true" />
        {o.label}
        {subject}
      </span>
      <span className="log__detail">
        {e.detail}
        {e.deploymentId && (
          <>
            {" "}
            <code title={e.deploymentId}>{shortId(e.deploymentId)}</code>
          </>
        )}
      </span>
    </li>
  );
}
