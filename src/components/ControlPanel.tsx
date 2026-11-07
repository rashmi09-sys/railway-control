"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { buildRail } from "@/domain/rail";
import { STATUS_LABEL } from "@/domain/status";
import type { ControlState, ErrorView, Reachability } from "@/domain/types";
import { Activity } from "./Activity";
import { ago, clock, duration, shortId } from "./format";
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
  const busy = sending !== null;

  return (
    <>
      {state.mode === "mock" && <MockBanner />}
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

                {view.acknowledge && (
                  <Decision
                    live={state.mode === "live"}
                    dashboardUrl={obs.service.dashboardUrl}
                    sending={sending === "acknowledge"}
                    disabled={busy}
                    onAllow={() => view.acknowledge && client.act({ action: "acknowledge", operationId: view.acknowledge.operationId })}
                  />
                )}

                <div className="state__actions">
                  {lever(state) === "stop" ? (
                    <ActionButton
                      variant="primary"
                      enabled={view.stop.enabled && !busy}
                      onActivate={() => view.stop.targetId && setConfirmStopId(view.stop.targetId)}
                    >
                      {sending === "stop" ? "Sending stop…" : "Stop container"}
                    </ActionButton>
                  ) : (
                    <ActionButton variant="primary" enabled={view.start.enabled && !busy} onActivate={() => client.act({ action: "start" })}>
                      {sending === "start" ? "Sending start…" : view.phase === "failed" || view.phase === "crashed" ? "Start again" : "Start container"}
                    </ActionButton>
                  )}
                  {view.phase === "crashed" && (
                    <ActionButton variant="quiet" enabled={view.stop.enabled && !busy} onActivate={() => view.stop.targetId && setConfirmStopId(view.stop.targetId)}>
                      Remove crashed deployment
                    </ActionButton>
                  )}
                  <button type="button" className="btn btn--quiet" onClick={client.refresh} disabled={client.refreshing}>
                    {client.refreshing ? "Refreshing…" : "Refresh"}
                  </button>
                </div>
                <p id="action-reason" className="state__reason">
                  {actionReason(state, now)}
                </p>
              </section>

              <Rail stations={buildRail(state)} deploymentId={view.focus?.id ?? null} now={now} />

              <Facts state={state} now={now} />
              <Activity entries={state.audit} />

              <StopDialog
                open={confirmStopId !== null}
                serviceName={obs.service.serviceName}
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

        <Footer />
      </div>
    </>
  );
}

/**
 * Start/Stop. When unavailable it stays focusable (aria-disabled, not
 * `disabled`) so keyboard and screen-reader users can reach it and hear
 * why via aria-describedby; activation is ignored.
 */
function ActionButton({ variant, enabled, onActivate, children }: { variant: "primary" | "quiet"; enabled: boolean; onActivate: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`btn btn--${variant}`}
      aria-disabled={enabled ? undefined : true}
      aria-describedby="action-reason"
      onClick={() => {
        if (enabled) onActivate();
      }}
    >
      {!enabled && (
        <svg className="btn__lock" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.75" />
          <path d="M3.8 12.2l8.4-8.4" stroke="currentColor" strokeWidth="1.75" />
        </svg>
      )}
      {children}
    </button>
  );
}

/** Offered only when a request has had no evidence for a while. Never automatic. */
function Decision({ live, dashboardUrl, sending, disabled, onAllow }: { live: boolean; dashboardUrl: string; sending: boolean; disabled: boolean; onAllow: () => void }) {
  return (
    <div className="decision" role="group" aria-labelledby="decision-title" aria-describedby="decision-body">
      <p id="decision-title" className="decision__title">
        Keep waiting, or allow actions again?
      </p>
      <p id="decision-body" className="decision__body">
        Check this service&rsquo;s deployments in Railway. If nothing new is there, you can allow actions again. This app keeps
        watching either way, and anything that turns up later will appear here.
      </p>
      <div className="decision__actions">
        {live ? (
          <a className="btn btn--quiet" href={dashboardUrl} target="_blank" rel="noreferrer">
            Check in Railway
          </a>
        ) : (
          <span className="muted">Mock mode has no dashboard to check.</span>
        )}
        <button type="button" className="btn btn--quiet" onClick={onAllow} disabled={disabled}>
          {sending ? "Allowing…" : "Allow actions again"}
        </button>
      </div>
    </div>
  );
}

/** Which lever to show. During a transition it stays visible but unavailable, so the layout doesn't jump. */
function lever(s: ControlState): "start" | "stop" {
  const v = s.view!;
  return v.primary ?? s.pending?.kind ?? (v.phase === "stopping" ? "stop" : "start");
}

function actionReason(s: ControlState, now: number): string {
  const v = s.view;
  if (!v) return "";
  if (s.rateLimitedUntil) return "Start and Stop are paused until the rate limit resets.";
  if (v.phase === "starting" || v.phase === "stopping" || v.phase === "reconciling") {
    const since = s.pending ? ` for ${duration(now - Date.parse(s.pending.requestedAt))}` : "";
    const reason = v.start.reason ?? v.stop.reason ?? "A change is in progress";
    return v.acknowledge
      ? `${reason}${since}. Start and Stop stay unavailable until Railway confirms or you allow actions again.`
      : `${reason}${since}. Start and Stop come back when Railway reports a settled state.`;
  }
  if (v.primary === "start") {
    const image = s.observation?.service.image;
    return image ? `Deploys ${image} on Railway. Usage is billed while it runs.` : "Deploys the service's configured source on Railway.";
  }
  if (v.primary === "stop") return "You'll confirm before anything is removed.";
  return "";
}

function MockBanner() {
  return (
    <div className="mock-banner" role="note">
      <strong>Mock mode.</strong> Railway is simulated in this process; nothing real is started or stopped.
    </div>
  );
}

function Footer() {
  return <footer className="footer">Independent take-home for Railway&rsquo;s Senior Full-Stack Engineer role. Not an official Railway product.</footer>;
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand__mark" aria-hidden="true" />
      <span className="brand__name">Railway Control</span>
    </div>
  );
}

function Header({ state }: { state: ControlState }) {
  const svc = state.observation?.service;
  return (
    <header className="header">
      <Brand />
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
            <span className="context__muted">No dashboard link in mock mode</span>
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
              <code title={focus.id}>{shortId(focus.id)}</code>
              <span className="fact__sub">
                {STATUS_LABEL[focus.status]}
                {focus.statusUpdatedAt ? ` since ${clock(focus.statusUpdatedAt)}` : ""}
              </span>
            </>
          ) : (
            <span className="muted">
              {state.pending?.kind === "start" ? "Not listed by Railway yet" : "None yet"}
            </span>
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
    <>
      <span className="fact__value">{domain}</span>
      {r.state === "not_applicable" ? (
        <span className="fact__sub">Checked once it&rsquo;s running</span>
      ) : (
        <span className={r.state === "reachable" ? "tag tag--go" : "tag tag--halt"}>
          {r.state === "reachable" ? "Responding" : "Not responding"}
          {r.httpStatus ? ` (HTTP ${r.httpStatus})` : ""}
        </span>
      )}
    </>
  );
}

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
      <p className="state__detail">{error ? error.message : "No data from Railway yet."}</p>
      {error?.hint && <p className="state__detail">{error.hint}</p>}
      <button type="button" className="btn btn--primary" onClick={onRetry}>
        Try again
      </button>
    </section>
  );
}

/** Same shapes as the loaded page, so nothing jumps when data arrives. */
function Loading({ offline, error }: { offline: boolean; error: ErrorView | null }) {
  return (
    <div className="shell">
      <header className="header">
        <Brand />
      </header>
      <main className="panel" id="main" aria-busy="true">
        <div className="state state--idle">
          <div className="state__line">
            <span className="sk sk--glyph" />
            <span className="sk sk--headline" />
          </div>
          <span className="sk sk--text" />
          <div className="state__actions">
            <span className="sk sk--button" />
            <span className="sk sk--button sk--narrow" />
          </div>
          <p className="state__reason" role="status">
            {offline ? "Can't reach this app's server. Retrying…" : error ? error.message : "Reading the service from Railway…"}
          </p>
        </div>
        <div className="facts" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div className="fact" key={i}>
              <span className="sk sk--label" />
              <span className="sk sk--value" />
            </div>
          ))}
        </div>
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
