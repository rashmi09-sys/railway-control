"use client";

import { useCallback, useState } from "react";
import type { ErrorView } from "@/domain/types";
import { Activity } from "./control/Activity";
import { Details } from "./control/Details";
import { ServicePanel } from "./control/ServicePanel";
import { Shell } from "./control/Shell";
import { StopDialog } from "./control/StopDialog";
import { TopBar } from "./control/TopBar";
import { freshness } from "./presentation";
import { Button } from "./ui/Button";
import { Callout } from "./ui/Callout";
import styles from "./ControlPanel.module.css";
import { useControlState } from "./useControlState";

/**
 * The signed-in screen. Owns only UI state (which dialog is open); server
 * state comes from useControlState and is rendered as-is.
 */
export function ControlPanel({ simulated }: { simulated: boolean }) {
  const client = useControlState();
  const { state, sending, offline } = client;
  const [confirmStopId, setConfirmStopId] = useState<string | null>(null);
  const requestStop = useCallback((id: string) => setConfirmStopId(id), []);
  const { act } = client; // stable: useCallback inside the hook

  const fresh = freshness(state, offline, state ? state.mode === "mock" : simulated);
  const top = <TopBar service={state?.observation?.service} fresh={fresh} />;

  if (!state) {
    return (
      <Shell mock={simulated} top={top}>
        {client.serverError ? <NoData error={client.serverError} onRetry={client.refresh} /> : <Loading offline={offline} simulated={simulated} />}
      </Shell>
    );
  }

  const { view, observation } = state;
  // One banner per cause, most fundamental first. With no data at all, the
  // error lives in the empty panel instead, so it's never shown twice.
  const banner: ErrorView | null = offline
    ? { kind: "network", message: "Can't reach this app's server.", hint: "Showing the last data received. Reconnecting automatically." }
    : (client.serverError ?? (observation ? state.error : null));

  return (
    <Shell mock={state.mode === "mock"} top={top}>
      {banner && (
        <Callout tone={banner.kind === "rate_limited" ? "warn" : "err"} title={banner.message}>
          {banner.hint && <p>{banner.hint}</p>}
        </Callout>
      )}
      {client.actionError && (
        <Callout
          tone={client.actionError.kind === "conflict" ? "warn" : "err"}
          role="alert"
          title={client.actionError.message}
          action={
            <Button variant="ghost" onClick={client.dismissActionError}>
              Dismiss
            </Button>
          }
        >
          {client.actionError.hint && <p>{client.actionError.hint}</p>}
        </Callout>
      )}

      {view && observation ? (
        <>
          <ServicePanel
            state={state}
            view={view}
            sending={sending}
            refreshing={client.refreshing}
            act={act}
            refresh={client.refresh}
            requestStop={requestStop}
          />
          <Details state={state} />
          <Activity entries={state.audit} simulated={state.mode === "mock"} />
          <StopDialog
            open={confirmStopId !== null}
            serviceName={observation.service.serviceName}
            deploymentId={confirmStopId ?? ""}
            onCancel={() => setConfirmStopId(null)}
            onConfirm={() => {
              const id = confirmStopId;
              setConfirmStopId(null);
              if (id) act({ action: "stop", deploymentId: id });
            }}
          />
        </>
      ) : (
        <NoData error={state.error} onRetry={client.refresh} />
      )}
    </Shell>
  );
}

/** Nothing has been read from Railway yet. Says why, once, and offers the one useful action. */
function NoData({ error, onRetry }: { error: ErrorView | null; onRetry: () => void }) {
  return (
    <section className={styles.empty} aria-labelledby="empty-title">
      <h1 id="empty-title" className={styles.emptyTitle}>
        Can&rsquo;t read the service yet
      </h1>
      <p className={styles.emptyText}>{error ? error.message : "No answer from Railway yet."}</p>
      {error?.hint && <p className={styles.emptyHint}>{error.hint}</p>}
      <div>
        <Button variant="primary" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </section>
  );
}

/** Same geometry as the loaded panel, so nothing jumps when data arrives. */
function Loading({ offline, simulated }: { offline: boolean; simulated: boolean }) {
  return (
    <section className={styles.skeleton} aria-busy="true" aria-labelledby="loading-label">
      <div className={styles.skHead}>
        <span className={styles.sk} style={{ width: 34, height: 34, borderRadius: 8 }} />
        <span className={styles.sk} style={{ width: 160, height: 14 }} />
      </div>
      <div className={styles.skBody}>
        <span className={styles.sk} style={{ width: 92, height: 22, borderRadius: 999 }} />
        <span className={styles.sk} style={{ width: 220, height: 30 }} />
        <span className={styles.sk} style={{ width: "min(420px, 100%)", height: 14 }} />
        <span className={styles.sk} style={{ width: 128, height: 36, marginTop: 6 }} />
        <p id="loading-label" className={styles.skLabel} role="status">
          {offline ? "Can't reach this app's server. Retrying…" : simulated ? "Reading the simulated service…" : "Reading the service from Railway…"}
        </p>
      </div>
    </section>
  );
}
