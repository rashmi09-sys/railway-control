"use client";

import { useState } from "react";
import { buildRail } from "@/domain/rail";
import type { Command, ControlState, PhaseView } from "@/domain/types";
import { clock } from "../format";
import { deploymentRows } from "../presentation";
import { Button, LinkButton } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { CopyId } from "../ui/CopyButton";
import { RawStatus } from "../ui/RawStatus";
import { TimeAgo } from "../ui/Time";
import { Lifecycle } from "./Lifecycle";
import styles from "./Deployments.module.css";

const HISTORY_VISIBLE = 5;

/**
 * Railway's Deployments view for this service: the current deployment as a
 * card (with its stages while in flight), then the history rows Railway
 * reports. Only two tags are added, both provable: "Started here" and the
 * card itself being the deployment the status line is about.
 */
export function DeploymentsTab({
  state,
  view,
  sending,
  act,
}: {
  state: ControlState;
  view: PhaseView;
  sending: Command["action"] | null;
  act: (c: Command) => void;
}) {
  const [all, setAll] = useState(false);
  const svc = state.observation!.service;
  const rows = deploymentRows(state);
  const current = rows.find((r) => r.current) ?? null;
  const history = rows.filter((r) => !r.current);
  const shown = all ? history : history.slice(0, HISTORY_VISIBLE);
  const stations = buildRail(state);
  const live = state.mode === "live";
  const awaitingListing = !current && state.pending?.kind === "start";
  const accepted = state.pending?.state === "accepted";

  return (
    <div className={styles.wrap}>
      {view.acknowledge ? (
        <Callout
          tone="warn"
          role="group"
          title="Keep waiting, or allow actions again?"
          action={
            <>
              {live && (
                <LinkButton href={svc.dashboardUrl} external>
                  Check in Railway
                </LinkButton>
              )}
              <Button
                variant="secondary"
                busy={sending === "acknowledge"}
                unavailable={sending !== null && sending !== "acknowledge"}
                onClick={() => view.acknowledge && act({ action: "acknowledge", operationId: view.acknowledge.operationId })}
              >
                Allow actions again
              </Button>
            </>
          }
        >
          {view.notice && <p>{view.notice}</p>}
          <p data-testid="decision-risk">
            <strong className={styles.risk}>Risk:</strong> {view.acknowledge.risk}
          </p>
        </Callout>
      ) : (
        view.notice && <Callout tone="warn" title={view.notice} />
      )}

      <div className={styles.meta}>
        <span className={styles.metaItem}>
          <Globe />
          {svc.domain ?? "No public domain"}
        </span>
        <span className={styles.metaItem} title="Image source configured on the service">
          <Box />
          <code>{svc.image ?? "Not an image source"}</code>
        </span>
      </div>

      {current || awaitingListing ? (
        <div className={styles.frame}>
          <div className={`${styles.card} ${styles.currentCard}`}>
            <div className={styles.row}>
              {current ? (
                <RawStatus status={current.deployment.status} testId="raw-status" title="Railway's status for this deployment" />
              ) : (
                <span className={styles.pseudoBadge} data-tone={accepted ? "pending" : "warn"}>
                  {accepted ? "Requested" : "Unconfirmed"}
                </span>
              )}
              <div className={styles.text}>
                {current ? (
                  <>
                    <span className={styles.title}>
                      <CopyId value={current.deployment.id} label="deployment ID" />
                    </span>
                    <span className={styles.sub}>
                      <span title={`Created ${clock(current.deployment.createdAt)}, Railway's timestamp`}>
                        <TimeAgo iso={current.deployment.createdAt} />
                      </span>
                      {current.startedHere && <span>via this app</span>}
                    </span>
                  </>
                ) : (
                  <>
                    <span className={styles.title}>New deployment</span>
                    <span className={styles.sub}>
                      {/* Only an accepted start was answered by Railway; an unconfirmed one wasn't. */}
                      {accepted ? "Accepted by Railway, not listed yet" : "Sent, but Railway gave no clear answer"}
                    </span>
                  </>
                )}
              </div>
            </div>
            {stations.length >= 2 && (
              <div className={styles.stages}>
                <Lifecycle stations={stations} deploymentId={current?.deployment.id ?? null} />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className={styles.empty}>There is no active deployment for this service.</div>
      )}

      {history.length > 0 && (
        <section aria-labelledby="history-title" className={styles.history}>
          <h2 id="history-title" className={styles.label}>
            History
          </h2>
          <ul className={styles.list} aria-label="Deployments reported by Railway">
            {shown.map(({ deployment: d, startedHere }) => (
              <li key={d.id} className={styles.frame}>
                <div className={`${styles.card} ${styles.row}`}>
                  <RawStatus status={d.status} />
                  <div className={styles.text}>
                    <span className={styles.title}>
                      <CopyId value={d.id} label={`deployment ID ${d.id.slice(0, 8)}`} />
                    </span>
                    {startedHere && <span className={styles.sub}>via this app</span>}
                  </div>
                  <span className={styles.when} title={`Created ${clock(d.createdAt)}, Railway's timestamp`}>
                    <TimeAgo iso={d.createdAt} />
                  </span>
                </div>
              </li>
            ))}
          </ul>
          {history.length > HISTORY_VISIBLE && (
            <button type="button" className={styles.more} aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show ${history.length - HISTORY_VISIBLE} older`}
            </button>
          )}
        </section>
      )}
    </div>
  );
}

function Globe() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M1.75 8h12.5M8 1.75c1.8 1.7 2.7 3.8 2.7 6.25S9.8 12.55 8 14.25C6.2 12.55 5.3 10.45 5.3 8S6.2 3.45 8 1.75Z" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}
function Box() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.8 13.5 4.9v6.2L8 14.2 2.5 11.1V4.9L8 1.8Z M2.5 4.9 8 8l5.5-3.1M8 8v6.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}
