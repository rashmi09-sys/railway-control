"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { buildRail } from "@/domain/rail";
import { STATUS_LABEL } from "@/domain/status";
import type { AuditEntry, ControlState, ErrorView, Reachability } from "@/domain/types";
import { ago, clock, shortId } from "./format";
import { Rail } from "./Rail";
import { StatusGlyph, TONE } from "./StatusGlyph";
import { StopDialog } from "./StopDialog";
import { useControlState } from "./useControlState";

export function ControlPanel() {
  const client = useControlState();
  const { state, sending, actionError, offline } = client;
  const [confirmStopId, setConfirmStopId] = useState<string | null>(null);
  const now = useNow();

  if (!state) return <Loading offline={offline} error={actionError} />;

  const { view, observation: obs } = state;
  const serviceName = obs?.service.serviceName ?? "service";

  return (
    <>
      {state.mode === "mock" && (
        <div className="mock-banner" role="note">
          <strong>Mock mode.</strong> Railway is simulated in this process; nothing real is started or stopped.
        </div>
      )}
      <div className="shell">
        <Header state={state} />

        <main className="panel" id="main">
          {offline && <Notice tone="halt" title="Can't reach this app's server." hint="Showing the last known state. Reconnecting automatically." />}
          {state.error && <Notice tone={state.error.kind === "rate_limited" ? "wait" : "halt"} title={state.error.message} hint={state.error.hint} />}
          {actionError && <Notice tone="halt" title={actionError.message} hint={actionError.hint} onDismiss={client.dismissError} role="alert" />}

          {view && obs ? (
            <>
              <section className={`state state--${TONE[view.phase]}`} aria-labelledby="state-headline">
                <div className="state__line">
                  <StatusGlyph phase={view.phase} size={28} />
                  <h1 id="state-headline" className="state__headline" aria-live="polite">
                    {view.headline}
                  </h1>
                  {view.focus && (
                    <code className="state__raw" title={`Railway status of deployment ${view.focus.id}`}>
                      {view.focus.status}
                    </code>
                  )}
                </div>
                <p className="state__detail">{view.detail}</p>
                {view.notice && <p className="state__notice">{view.notice}</p>}

                <div className="state__actions">
                  {lever(state) === "stop" ? (
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={!view.stop.enabled || sending !== null}
                      aria-describedby="action-reason"
                      onClick={() => view.stop.targetId && setConfirmStopId(view.stop.targetId)}
                    >
                      {sending === "stop" ? "Sending stop…" : "Stop container"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={!view.start.enabled || sending !== null}
                      aria-describedby="action-reason"
                      onClick={() => client.act({ action: "start" })}
                    >
                      {sending === "start" ? "Sending start…" : view.phase === "failed" || view.phase === "crashed" ? "Start again" : "Start container"}
                    </button>
                  )}
                  {view.phase === "crashed" && view.stop.enabled && (
                    <button type="button" className="btn btn--quiet" disabled={sending !== null} onClick={() => view.stop.targetId && setConfirmStopId(view.stop.targetId)}>
                      Remove crashed deployment
                    </button>
                  )}
                  <button type="button" className="btn btn--quiet" onClick={client.refresh} disabled={client.refreshing}>
                    {client.refreshing ? "Refreshing…" : "Refresh"}
                  </button>
                </div>
                <p id="action-reason" className="state__reason">
                  {actionReason(state)}
                </p>
              </section>

              <Rail stations={buildRail(state)} />

              <Facts state={state} now={now} />
              <Activity entries={state.audit} />

              <StopDialog
                open={confirmStopId !== null}
                serviceName={serviceName}
                deploymentId={confirmStopId ?? ""}
                onCancel={() => setConfirmStopId(null)}
                onConfirm={() => {
                  const id = confirmStopId;
                  setConfirmStopId(null);
                  if (id) void client.act({ action: "stop", deploymentId: id });
                }}
              />
            </>
          ) : (
            <EmptyState error={state.error} onRetry={client.refresh} />
          )}
        </main>

        <footer className="footer">
          Independent take-home for Railway&rsquo;s Senior Full-Stack Engineer role. Not an official Railway product.
        </footer>
      </div>
    </>
  );
}

/** Which lever to show. During a transition it stays visible but disabled, so the layout doesn't jump. */
function lever(s: ControlState): "start" | "stop" {
  const v = s.view!;
  return v.primary ?? s.pending?.kind ?? (v.phase === "stopping" ? "stop" : "start");
}

function actionReason(s: ControlState): string {
  const v = s.view;
  if (!v) return "";
  if (s.rateLimitedUntil) return "Actions are paused until the rate limit resets.";
  if (v.phase === "starting" || v.phase === "stopping" || v.phase === "reconciling") return `${v.start.reason ?? v.stop.reason}. Actions return when Railway reports a settled state.`;
  if (v.primary === "start") {
    const image = s.observation?.service.image;
    return image ? `Deploys ${image} on Railway. Usage is billed while it runs.` : "Deploys the service's configured source on Railway.";
  }
  if (v.primary === "stop") return "You'll confirm before anything is removed.";
  return "";
}

function Header({ state }: { state: ControlState }) {
  const svc = state.observation?.service;
  return (
    <header className="header">
      <div className="brand">
        <span className="brand__mark" aria-hidden="true" />
        <span className="brand__name">Railway Control</span>
      </div>
      {svc && (
        <nav className="context" aria-label="Connected Railway service">
          <span className="context__path">
            <span title={svc.projectId}>{svc.projectName ?? shortId(svc.projectId)}</span>
            <span className="context__sep" aria-hidden="true">/</span>
            <span title={svc.environmentId}>{svc.environmentName ?? shortId(svc.environmentId)}</span>
            <span className="context__sep" aria-hidden="true">/</span>
            <strong title={svc.serviceId}>{svc.serviceName}</strong>
          </span>
          {state.mode === "live" ? (
            <a className="link" href={svc.dashboardUrl} target="_blank" rel="noreferrer">
              Open in Railway
            </a>
          ) : (
            <span className="context__muted">Dashboard link disabled in mock mode</span>
          )}
        </nav>
      )}
      <div className="header__signout">
        <SignOut />
      </div>
    </header>
  );
}

function SignOut() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="link link--button"
      onClick={async () => {
        await fetch("/api/session", { method: "DELETE" });
        router.replace("/login");
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}

function Facts({ state, now }: { state: ControlState; now: number }) {
  const obs = state.observation!;
  const focus = state.view?.focus ?? null;
  return (
    <dl className="facts">
      <div className="fact">
        <dt>Image</dt>
        <dd>{obs.service.image ? <code>{obs.service.image}</code> : <span className="muted">Not an image source</span>}</dd>
      </div>
      <div className="fact">
        <dt>Deployment</dt>
        <dd>
          {focus ? (
            <>
              <code title={focus.id}>{shortId(focus.id)}</code>{" "}
              <span className="muted">
                {STATUS_LABEL[focus.status]}
                {focus.statusUpdatedAt ? ` since ${clock(focus.statusUpdatedAt)}` : ""}
              </span>
            </>
          ) : (
            <span className="muted">None yet</span>
          )}
        </dd>
      </div>
      <div className="fact">
        <dt>Public URL</dt>
        <dd>
          <ReachabilityText r={state.reachability} domain={obs.service.domain} />
        </dd>
      </div>
      <div className="fact">
        <dt>Last checked</dt>
        <dd>
          <time dateTime={obs.observedAt}>{ago(obs.observedAt, now)}</time>
          {state.stale && <span className="tag tag--wait">stale</span>}
        </dd>
      </div>
    </dl>
  );
}

function ReachabilityText({ r, domain }: { r: Reachability; domain: string | null }) {
  if (r.state === "no_domain" || !domain) return <span className="muted">No public domain on this service</span>;
  return (
    <span className="reach">
      <span className="reach__domain">{domain}</span>
      {r.state === "not_applicable" ? (
        <span className="muted">Checked once it&rsquo;s running</span>
      ) : (
        <span className={r.state === "reachable" ? "tag tag--go" : "tag tag--halt"}>
          {r.state === "reachable" ? "Responding" : "Not responding"}
          {r.httpStatus ? ` (HTTP ${r.httpStatus})` : ""}
        </span>
      )}
    </span>
  );
}

function Activity({ entries }: { entries: AuditEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <details className="activity">
      <summary>Activity in this session ({entries.length})</summary>
      <ol className="activity__list">
        {entries.map((e, i) => (
          <li key={`${e.at}-${i}`} className={`activity__item activity__item--${e.outcome}`}>
            <time dateTime={e.at}>{clock(e.at)}</time>
            <span className="activity__what">
              {OUTCOME_LABEL[e.outcome]} {e.action === "reconcile" ? "" : e.action}
            </span>
            <span className="activity__detail">
              {e.detail}
              {e.deploymentId && <code> {shortId(e.deploymentId)}</code>}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

const OUTCOME_LABEL: Record<AuditEntry["outcome"], string> = {
  attempted: "Sent",
  accepted: "Accepted",
  rejected: "Rejected",
  unconfirmed: "Unconfirmed",
  observed: "Observed",
  cleared: "Cleared",
};

function Notice({ tone, title, hint, onDismiss, role = "status" }: { tone: "halt" | "wait"; title: string; hint: string; onDismiss?: () => void; role?: "status" | "alert" }) {
  return (
    <div className={`notice notice--${tone}`} role={role}>
      <div>
        <p className="notice__title">{title}</p>
        {hint && <p className="notice__hint">{hint}</p>}
      </div>
      {onDismiss && (
        <button type="button" className="link link--button" onClick={onDismiss}>
          Dismiss
        </button>
      )}
    </div>
  );
}

function EmptyState({ error, onRetry }: { error: ErrorView | null; onRetry: () => void }) {
  return (
    <section className="empty">
      <h1 className="state__headline">Can&rsquo;t read the service yet</h1>
      <p className="state__detail">
        {error ? `${error.message} ${error.hint}` : "No data from Railway yet."}
      </p>
      <button type="button" className="btn btn--primary" onClick={onRetry}>
        Try again
      </button>
    </section>
  );
}

function Loading({ offline, error }: { offline: boolean; error: ErrorView | null }) {
  return (
    <div className="shell">
      <main className="panel" aria-busy="true">
        <div className="skeleton skeleton--line" />
        <div className="skeleton skeleton--block" />
        <p className="muted" role="status">
          {offline ? "Can't reach this app's server. Retrying…" : error ? error.message : "Reading the service from Railway…"}
        </p>
      </main>
    </div>
  );
}

function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
