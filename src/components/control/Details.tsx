import { STATUS_LABEL } from "@/domain/status";
import type { ControlState, Reachability } from "@/domain/types";
import { clock } from "../format";
import { sourceName } from "../presentation";
import { CopyId } from "../ui/CopyButton";
import { StatusPill } from "../ui/StatusPill";
import { TimeAgo } from "../ui/Time";
import styles from "./Details.module.css";

/** The facts behind the headline, each with its source: Railway's data, or this app's own check. */
export function Details({ state }: { state: ControlState }) {
  const obs = state.observation!;
  const focus = state.view?.focus ?? null;
  const simulated = state.mode === "mock";
  return (
    <dl className={styles.grid}>
      <div className={styles.item}>
        <dt>Deployment</dt>
        <dd>
          {focus ? (
            <>
              <CopyId value={focus.id} label="deployment ID" />
              <span className={styles.sub} title={focus.statusUpdatedAt ? `Time reported by ${sourceName(simulated)}` : undefined}>
                {STATUS_LABEL[focus.status]}
                {focus.statusUpdatedAt ? ` since ${clock(focus.statusUpdatedAt)}` : ""}
                {focus.instances.length > 0 && `, container ${focus.instances.join(", ").toLowerCase()}`}
              </span>
            </>
          ) : (
            <span className={styles.muted}>{state.pending?.kind === "start" ? `Not listed by ${sourceName(simulated)} yet` : "None yet"}</span>
          )}
        </dd>
      </div>
      <div className={styles.item}>
        <dt>Public URL</dt>
        <dd>
          <Url r={state.reachability} domain={obs.service.domain} simulated={simulated} />
        </dd>
      </div>
      <div className={styles.item}>
        <dt>Last read from {sourceName(simulated)}</dt>
        <dd>
          <TimeAgo iso={obs.observedAt} />
          <span className={styles.sub}>{state.stale ? "Latest read failed; this is the last good one" : "Polled by this app's server"}</span>
        </dd>
      </div>
    </dl>
  );
}

function Url({ r, domain, simulated }: { r: Reachability; domain: string | null; simulated: boolean }) {
  if (r.state === "no_domain" || !domain) return <span className={styles.muted}>No public domain on this service</span>;
  return (
    <>
      <span className={styles.domain}>{domain}</span>
      {r.state === "not_applicable" ? (
        <span className={styles.sub}>Checked once it&rsquo;s running</span>
      ) : (
        <StatusPill
          tone={simulated ? "idle" : r.state === "reachable" ? "ok" : "err"}
          label={
            simulated
              ? `Simulated: ${r.state === "reachable" ? "responding" : "not responding"}` // no request was made
              : `${r.state === "reachable" ? "Responding" : "Not responding"}${r.httpStatus ? ` (HTTP ${r.httpStatus})` : ""}`
          }
          size="sm"
        />
      )}
    </>
  );
}
