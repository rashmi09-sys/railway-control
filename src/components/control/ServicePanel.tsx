import { buildRail } from "@/domain/rail";
import type { Command, ControlState, PhaseView } from "@/domain/types";
import { actionReason, isInFlight, lastAction, lever, leverLabel, phaseLabel, phaseTone } from "../presentation";
import { Button, LinkButton } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { RawStatus } from "../ui/RawStatus";
import { StatusPill } from "../ui/StatusPill";
import { Elapsed, TimeAgo } from "../ui/Time";
import { Lifecycle } from "./Lifecycle";
import styles from "./ServicePanel.module.css";

interface Props {
  state: ControlState;
  view: PhaseView;
  sending: Command["action"] | null;
  refreshing: boolean;
  act: (c: Command) => void;
  refresh: () => void;
  requestStop: (deploymentId: string) => void;
}

/**
 * The first five seconds: what state the service is in, the one thing you can
 * do about it (beside the state, not below it), why that action is or isn't
 * available, and how far the current operation has got. Renders server state
 * only; nothing here is predicted on the client.
 */
export function ServicePanel({ state, view, sending, refreshing, act, refresh, requestStop }: Props) {
  const tone = phaseTone(view.phase);
  const kind = lever(view, state.pending);
  const leverState = view[kind];
  const reason = actionReason(state);
  const last = lastAction(state.audit);
  const stations = buildRail(state);
  const live = state.mode === "live";
  const dashboardUrl = state.observation?.service.dashboardUrl ?? "";

  return (
    <section className={styles.panel} data-tone={tone} aria-labelledby="state-headline">
      <div className={styles.top}>
        <div className={styles.status}>
          <div className={styles.pills}>
            <StatusPill tone={tone} label={phaseLabel(view.phase)} pulse={isInFlight(view.phase)} />
            {view.focus && <RawStatus status={view.focus.status} testId="raw-status" title={`Railway's status for deployment ${view.focus.id}`} />}
            {state.stale && <span className={styles.stale}>last known</span>}
          </div>
          <h1 id="state-headline" className={styles.headline} aria-live="polite">
            {view.headline}
          </h1>
          <p className={styles.detail}>{view.detail}</p>
        </div>

        <div className={styles.actions}>
          <Button
            variant="primary"
            className={styles.lever}
            unavailable={!leverState.enabled || (sending !== null && sending !== kind)}
            busy={sending === kind}
            aria-describedby="action-reason"
            onClick={() => {
              if (kind === "start") act({ action: "start" });
              else if (view.stop.targetId) requestStop(view.stop.targetId);
            }}
          >
            {leverLabel(kind, view, sending)}
          </Button>
          {view.phase === "crashed" && (
            <Button
              variant="secondary"
              unavailable={!view.stop.enabled || sending !== null}
              aria-describedby="action-reason"
              onClick={() => view.stop.targetId && requestStop(view.stop.targetId)}
            >
              Remove crashed deployment
            </Button>
          )}
          <Button variant="ghost" busy={refreshing} onClick={refresh} className={styles.refresh}>
            {!refreshing && (
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
            Refresh
          </Button>
        </div>
      </div>

      <p id="action-reason" className={styles.reason}>
        {reason.text}
        {reason.waitingSince && (
          <span className={styles.waiting}>
            {" "}
            Waiting <Elapsed since={reason.waitingSince} />.
          </span>
        )}
      </p>

      {/* With a decision on offer, the notice is part of it: one box, not two. */}
      {view.notice && !view.acknowledge && (
        <div className={styles.inset}>
          <Callout tone="warn" title={view.notice} />
        </div>
      )}

      {view.acknowledge && (
        <div className={styles.inset}>
          <Callout
            tone="warn"
            role="group"
            title="Keep waiting, or allow actions again?"
            action={
              <>
                {live && (
                  <LinkButton href={dashboardUrl} external>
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
            {view.notice && <p className={styles.decisionNotice}>{view.notice}</p>}
            <ol className={styles.steps}>
              <li>
                Check this service&rsquo;s deployments in Railway{live ? "" : " (mock mode has no dashboard)"}, or the Deployments list on this page.
              </li>
              <li>If nothing new is there, allow actions again. This app keeps watching either way, and anything that turns up later appears here.</li>
            </ol>
            <p className={styles.decisionRisk} data-testid="decision-risk">
              <strong>Risk:</strong> {view.acknowledge.risk}
            </p>
          </Callout>
        </div>
      )}

      {stations.length >= 2 && (
        <div className={styles.progress}>
          <Lifecycle stations={stations} deploymentId={view.focus?.id ?? null} />
        </div>
      )}

      {last && (
        <footer className={styles.last}>
          <span className={styles.lastLabel}>Last action</span>
          <StatusPill tone={last.tone} label={last.title} size="sm" />
          <span className={styles.lastDetail}>{last.entry.detail}</span>
          <span className={styles.lastWhen}>
            <TimeAgo iso={last.entry.at} />
          </span>
        </footer>
      )}
    </section>
  );
}
