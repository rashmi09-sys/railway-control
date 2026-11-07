import { STATUS_LABEL } from "@/domain/status";
import type { ControlState, Reachability } from "@/domain/types";
import { clock } from "../format";
import { pollingSummary, sourceName } from "../presentation";
import { CopyId } from "../ui/CopyButton";
import { RawStatus } from "../ui/RawStatus";
import { Section } from "../ui/Section";
import { StatusPill } from "../ui/StatusPill";
import { TimeAgo } from "../ui/Time";
import styles from "./Inspector.module.css";

/**
 * Every fact behind the headline, grouped, with its source: Railway's data,
 * this server's configuration, or this server's own check. IDs are copyable,
 * because they are how you find the same thing in Railway's dashboard or API.
 */
export function Inspector({ state }: { state: ControlState }) {
  const obs = state.observation!;
  const svc = obs.service;
  const focus = state.view?.focus ?? null;
  const simulated = state.mode === "mock";
  const source = sourceName(simulated);

  return (
    <Section id="inspector" title="Details">
      <div className={styles.groups}>
        <div className={styles.group}>
          <h3 className={styles.heading}>Deployment</h3>
          <dl className={styles.list}>
          {focus ? (
            <>
              <Row label="ID">
                <CopyId value={focus.id} label="deployment ID" />
              </Row>
              <Row label="Status">
                <span className={styles.inline}>
                  <RawStatus status={focus.status} />
                  <span className={styles.sub}>{STATUS_LABEL[focus.status]}</span>
                </span>
              </Row>
              {focus.statusUpdatedAt && (
                <Row label="Since" title={`Time reported by ${source}`}>
                  {clock(focus.statusUpdatedAt)}
                </Row>
              )}
              <Row label="Containers" title={`Instance statuses reported by ${source}`}>
                {focus.instances.length > 0 ? <code>{[...new Set(focus.instances)].join(", ")}</code> : <span className={styles.muted}>None reported</span>}
              </Row>
            </>
          ) : (
            <Row label="ID">
              <span className={styles.muted}>{state.pending?.kind === "start" ? `Not listed by ${source} yet` : "None serving"}</span>
            </Row>
          )}
        </dl>
        </div>

        <div className={styles.group}>
          <h3 className={styles.heading}>Public URL</h3>
          <dl className={styles.list}>
          <Url r={state.reachability} domain={svc.domain} simulated={simulated} />
        </dl>
        </div>

        <div className={styles.group}>
          <h3 className={styles.heading}>Service</h3>
          <dl className={styles.list}>
          <Row label="Project">
            <Named name={svc.projectName} id={svc.projectId} label="project ID" />
          </Row>
          <Row label="Environment">
            <Named name={svc.environmentName} id={svc.environmentId} label="environment ID" />
          </Row>
          <Row label="Service">
            <Named name={svc.serviceName} id={svc.serviceId} label="service ID" />
          </Row>
        </dl>
        </div>

        <div className={styles.group}>
          <h3 className={styles.heading}>Data</h3>
          <dl className={styles.list}>
          <Row label="Last read">
            <span className={styles.stack}>
              <TimeAgo iso={obs.observedAt} />
              <span className={styles.sub}>
                {state.stale ? `Latest read failed; this is the last good one from ${source}` : `From ${source}, by this app's server`}
              </span>
            </span>
          </Row>
          <Row label="Refresh">{pollingSummary(state)}</Row>
        </dl>
        </div>
      </div>
    </Section>
  );
}

function Row({ label, title, children }: { label: string; title?: string; children: React.ReactNode }) {
  return (
    <div className={styles.row} title={title}>
      <dt className={styles.label}>{label}</dt>
      <dd className={styles.value}>{children}</dd>
    </div>
  );
}

function Named({ name, id, label }: { name: string | null; id: string; label: string }) {
  return (
    <span className={styles.stack}>
      {name && <span className={styles.name}>{name}</span>}
      <CopyId value={id} label={label} />
    </span>
  );
}

function Url({ r, domain, simulated }: { r: Reachability; domain: string | null; simulated: boolean }) {
  if (r.state === "no_domain" || !domain) {
    return (
      <Row label="Domain">
        <span className={styles.muted}>No public domain on this service</span>
      </Row>
    );
  }
  return (
    <>
      <Row label="Domain">
        <code className={styles.domain}>{domain}</code>
      </Row>
      <Row label="Check">
        {r.state === "not_applicable" ? (
          <span className={styles.muted}>Checked once it&rsquo;s running</span>
        ) : (
          <span className={styles.stack}>
            <StatusPill
              tone={simulated ? "idle" : r.state === "reachable" ? "ok" : "err"}
              label={
                simulated
                  ? `Simulated: ${r.state === "reachable" ? "responding" : "not responding"}` // no request was made
                  : `${r.state === "reachable" ? "Responding" : "Not responding"}${r.httpStatus ? ` (HTTP ${r.httpStatus})` : ""}`
              }
              size="sm"
            />
            <span className={styles.sub}>{simulated ? "No request is made in mock mode" : <>From this app&rsquo;s server, {clock(r.checkedAt)}</>}</span>
          </span>
        )}
      </Row>
    </>
  );
}
