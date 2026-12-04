"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Command, ControlState, PhaseView } from "@/domain/types";
import { actionReason, isInFlight, lever, leverLabel, phaseTone } from "../presentation";
import { Button, LinkButton } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { Elapsed } from "../ui/Time";
import { Activity } from "./Activity";
import { DeploymentsTab } from "./Deployments";
import { Inspector } from "./Inspector";
import { Operation } from "./Operation";
import { ServiceIcon } from "./ServiceNode";
import styles from "./ServicePanel.module.css";

interface Props {
  state: ControlState;
  view: PhaseView;
  sending: Command["action"] | null;
  refreshing: boolean;
  act: (c: Command) => void;
  refresh: () => void;
  requestStop: (deploymentId: string) => void;
  /** Errors about the data or the last action: shown above every tab. */
  banners: ReactNode;
}

const TABS = [
  { id: "deployments", label: "Deployments" },
  { id: "activity", label: "Activity" },
  { id: "details", label: "Details" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/**
 * The service panel, laid out like Railway's: name and the one action in the
 * header, a single status line, then tabs. Renders server state only.
 */
export function ServicePanel({ state, view, sending, refreshing, act, refresh, requestStop, banners }: Props) {
  const [tab, setTab] = useState<TabId>("deployments");
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({ deployments: null, activity: null, details: null });
  const tone = phaseTone(view.phase);
  const kind = lever(view, state.pending);
  const leverState = view[kind];
  const reason = actionReason(state);
  const svc = state.observation!.service;
  // A settled problem gets its own block with the next step; uncertainty keeps its decision callout.
  const problem = (tone === "err" || view.phase === "restarting") && !view.acknowledge;

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const next = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : -1;
    if (next < 0) return;
    e.preventDefault();
    const id = TABS[next]!.id;
    setTab(id);
    tabRefs.current[id]?.focus();
  };

  return (
    <section className={styles.panel} data-tone={tone} aria-labelledby="state-headline">
      <header className={styles.head}>
        <div className={styles.identity}>
          <ServiceIcon size={32} />
          <p className={styles.name}>{svc.serviceName}</p>
        </div>
        <div className={styles.actions}>
          <Button
            variant="ghost"
            busy={refreshing}
            onClick={refresh}
            aria-label="Refresh"
            title="Read the latest state from Railway"
            className={styles.icon}
          >
            {!refreshing && (
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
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
        </div>
      </header>

      <div className={styles.status}>
        <span className={styles.dot} data-pulse={isInFlight(view.phase) || undefined} aria-hidden="true" />
        <h1 id="state-headline" className={styles.headline} aria-live="polite">
          {view.headline}
        </h1>
        {state.stale && <span className={styles.stale}>last known</span>}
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
      <div className={styles.op}>
        <Operation audit={state.audit} />
      </div>

      <div className={styles.tabs} role="tablist" aria-label="Service views">
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-controls={`tabpanel-${t.id}`}
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            className={styles.tab}
            onClick={() => setTab(t.id)}
            onKeyDown={onTabKey}
          >
            {t.label}
            {t.id === "activity" && state.audit.length > 0 && <span className={styles.count}>{state.audit.length}</span>}
          </button>
        ))}
      </div>

      <div className={styles.body}>
        {problem && (
          <Callout
            tone={tone === "err" ? "err" : "warn"}
            role="alert"
            title={problemTitle(view.phase)}
            action={
              state.mode === "live" && (
                <LinkButton href={svc.dashboardUrl} external>
                  Open logs in Railway
                </LinkButton>
              )
            }
          >
            <p>{view.detail}</p>
            <p className={styles.next}>{nextStep(view.phase)}</p>
          </Callout>
        )}
        {banners}
        <div role="tabpanel" id={`tabpanel-${tab}`} aria-labelledby={`tab-${tab}`} className={styles.tabpanel}>
          {tab === "deployments" && <DeploymentsTab state={state} view={view} sending={sending} act={act} />}
          {tab === "activity" && <Activity entries={state.audit} simulated={state.mode === "mock"} />}
          {tab === "details" && <Inspector state={state} />}
        </div>
      </div>
    </section>
  );
}

function problemTitle(phase: PhaseView["phase"]): string {
  if (phase === "crashed") return "The container crashed";
  if (phase === "restarting") return "The container keeps restarting";
  return "The deployment failed";
}

/** One sentence on what the owner can do about a settled problem. */
function nextStep(phase: PhaseView["phase"]): string {
  if (phase === "crashed") return "Start again deploys a fresh copy. Remove crashed deployment stops it without starting another.";
  if (phase === "restarting") return "Railway is restarting the container on its own. Stop it if it keeps exiting.";
  return "Fix the cause shown in Railway's logs, then Start again deploys a fresh copy.";
}
