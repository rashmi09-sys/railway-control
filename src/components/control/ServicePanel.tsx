import { buildRail } from "@/domain/rail";
import type { Command, ControlState, PhaseView } from "@/domain/types";
import { actionReason, isInFlight, lastAction, lever, leverLabel, phaseLabel, phaseTone } from "../presentation";
import { Button, LinkButton } from "../ui/Button";
import { Callout } from "../ui/Callout";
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
 * The service: what it is, what Railway says it's doing, the one thing you
 * can do next, and what happened last. Everything here renders server state;
 * nothing is predicted on the client.
 */
export function ServicePanel({ state, view, sending, refreshing, act, refresh, requestStop }: Props) {
  const svc = state.observation!.service;
  const tone = phaseTone(view.phase);
  const kind = lever(view, state.pending);
  const leverState = view[kind];
  const reason = actionReason(state);
  const last = lastAction(state.audit);
  const stations = buildRail(state);
  const live = state.mode === "live";

  return (
    <section className={styles.panel} data-tone={tone} aria-labelledby="state-headline">
      <header className={styles.head}>
        <span className={styles.icon} aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 18 18">
            <rect x="2.5" y="3" width="13" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M2.5 7h13" stroke="currentColor" strokeWidth="1.4" />
            <circle cx="5" cy="5" r="0.9" fill="currentColor" />
          </svg>
        </span>
        <div className={styles.identity}>
          <p className={styles.name}>{svc.serviceName}</p>
          <p className={styles.image}>{svc.image ?? "Not an image source"}</p>
        </div>
        {live ? (
          <LinkButton href={svc.dashboardUrl} external>
            Open in Railway
          </LinkButton>
        ) : (
          <span className={styles.mockNote}>No dashboard in mock mode</span>
        )}
      </header>

      <div className={styles.status}>
        <div className={styles.pills}>
          <StatusPill tone={tone} label={phaseLabel(view.phase)} pulse={isInFlight(view.phase)} />
          {view.focus && (
            <code className={styles.raw} data-testid="raw-status" title={`Railway's status for deployment ${view.focus.id}`}>
              {view.focus.status}
            </code>
          )}
          {state.stale && <span className={styles.stale}>last known</span>}
        </div>
        <h1 id="state-headline" className={styles.headline} aria-live="polite">
          {view.headline}
        </h1>
        <p className={styles.detail}>{view.detail}</p>

        {/* With a decision on offer, the notice is part of it: one box, not two. */}
        {view.notice && !view.acknowledge && <Callout tone="warn" title={view.notice} />}

        {view.acknowledge && (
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
            {view.notice && <p className={styles.decisionNotice}>{view.notice}</p>}
            <p>
              Check this service&rsquo;s deployments in Railway{live ? "" : " (mock mode has no dashboard)"}. If nothing new is there, you can allow
              actions again. This app keeps watching either way, and anything that turns up later will appear here.
            </p>
            <p className={styles.decisionRisk} data-testid="decision-risk">
              <strong>Risk:</strong> {view.acknowledge.risk}
            </p>
          </Callout>
        )}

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
          <Button variant="ghost" busy={refreshing} onClick={refresh}>
            Refresh
          </Button>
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
      </div>

      {stations.length >= 2 && (
        <div className={styles.section}>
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
