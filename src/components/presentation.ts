import { isInProgress, type DeploymentStatus } from "@/domain/status";
import type { ActionKind, AuditEntry, ControlState, DeploymentSnapshot, Phase, PhaseView } from "@/domain/types";

/**
 * Pure helpers that turn server state into UI vocabulary. No React here, so
 * every rule about what the user sees is unit-tested (tests/presentation.test.ts).
 */

export type Tone = "ok" | "pending" | "warn" | "err" | "idle";

const TONE: Record<Phase, Tone> = {
  running: "ok",
  starting: "pending",
  stopping: "pending",
  reconciling: "warn",
  restarting: "warn",
  failed: "err",
  crashed: "err",
  stopped: "idle",
  sleeping: "idle",
};

const LABEL: Record<Phase, string> = {
  running: "Running",
  starting: "Deploying",
  stopping: "Stopping",
  reconciling: "Not confirmed",
  restarting: "Restarting",
  failed: "Failed",
  crashed: "Crashed",
  stopped: "Stopped",
  sleeping: "Sleeping",
};

export const phaseTone = (p: Phase): Tone => TONE[p];
export const phaseLabel = (p: Phase): string => LABEL[p];
/** Railway (or this app) is actively working on something: the only time the status dot pulses. */
export const isInFlight = (p: Phase): boolean => p === "starting" || p === "stopping" || p === "reconciling";

export interface Freshness {
  tone: Tone;
  label: string;
  /** Plain-language explanation for assistive tech and the tooltip-free UI. */
  detail: string;
  /** When the data shown was last read successfully from Railway. */
  since: string | null;
}

/**
 * Is what's on screen current, and where is it from? Answers the first
 * question a careful operator asks before trusting a status. "Live" is
 * reserved for a fresh read from the real Railway API.
 */
export function freshness(s: ControlState | null, offline: boolean, simulated = s?.mode === "mock"): Freshness {
  const since = s?.observation?.observedAt ?? null;
  if (offline) return { tone: "err", label: "Offline", detail: "This app's server isn't answering. Showing the last data received.", since };
  if (!s) return { tone: "idle", label: "Connecting", detail: simulated ? "Reading the simulated service." : "Reading the service from Railway.", since: null };
  // Mock mode: fresh data, but none of it is from Railway. Never green, never "Live".
  if (simulated && !s.error && !s.rateLimitedUntil) {
    return { tone: "idle", label: "Simulated", detail: "Mock mode: the latest state of the Railway simulation in this server. Nothing here comes from Railway.", since };
  }
  if (s.rateLimitedUntil) return { tone: "warn", label: "Paused", detail: "Railway's API rate limit was reached. Reads resume automatically.", since };
  if (s.error && since) return { tone: "warn", label: "Stale", detail: "The latest read from Railway failed. Showing the last successful read.", since };
  if (s.error) return { tone: "err", label: "No data", detail: "No successful read from Railway yet.", since: null };
  return { tone: "ok", label: "Live", detail: "Showing Railway's latest reported state.", since };
}

/** Which lever to show. During a transition it stays in place but unavailable, so the layout doesn't jump. */
export function lever(view: PhaseView, pending: ControlState["pending"]): ActionKind {
  return view.primary ?? pending?.kind ?? (view.phase === "stopping" ? "stop" : "start");
}

export function leverLabel(kind: ActionKind, view: PhaseView, sending: string | null): string {
  if (sending === kind) return kind === "start" ? "Starting…" : "Stopping…";
  if (kind === "stop") return "Stop";
  return view.phase === "failed" || view.phase === "crashed" ? "Start again" : "Start";
}

/** The sentence under the actions: why they're unavailable, or what pressing one will do. */
export function actionReason(s: ControlState): { text: string; waitingSince: string | null } {
  const v = s.view;
  if (!v) return { text: "", waitingSince: null };
  if (v.phase === "starting" || v.phase === "stopping" || v.phase === "reconciling") {
    const reason = v.start.reason ?? v.stop.reason ?? "A change is in progress";
    return {
      text: v.acknowledge
        ? `${reason}. Start and Stop stay unavailable until Railway confirms or you allow actions again.`
        : `${reason}. Start and Stop come back when Railway reports a settled state.`,
      waitingSince: s.pending?.requestedAt ?? null,
    };
  }
  const blocked = v.primary === "start" ? v.start : v.primary === "stop" ? v.stop : null;
  if (blocked && !blocked.enabled) return { text: `${blocked.reason}.`, waitingSince: null };
  if (v.primary === "start") {
    const image = s.observation?.service.image;
    return { text: image ? `Deploys ${image} on Railway. Usage is billed while it runs.` : "Deploys the service's configured source on Railway.", waitingSince: null };
  }
  if (v.primary === "stop") return { text: "You'll confirm before anything is removed. The service and its settings are kept.", waitingSince: null };
  return { text: "", waitingSince: null };
}

export const OUTCOME: Record<AuditEntry["outcome"], { label: string; tone: Tone }> = {
  attempted: { label: "Sent", tone: "idle" },
  accepted: { label: "Accepted", tone: "pending" },
  observed: { label: "Observed", tone: "ok" },
  rejected: { label: "Rejected", tone: "err" },
  unconfirmed: { label: "Unconfirmed", tone: "warn" },
  acknowledged: { label: "Owner decision", tone: "warn" },
};

/** An observed failure is red even though "observed" is normally good news. */
export function auditTone(e: AuditEntry): Tone {
  if (e.outcome === "observed" && (e.status === "FAILED" || e.status === "CRASHED")) return "err";
  return OUTCOME[e.outcome].tone;
}

export function auditTitle(e: AuditEntry): string {
  return e.action === "reconcile" ? OUTCOME[e.outcome].label : `${OUTCOME[e.outcome].label} ${e.action}`;
}

/** "What happened after my last action?", answered from the audit trail. Null before any action. */
export function lastAction(audit: AuditEntry[]): { entry: AuditEntry; title: string; tone: Tone } | null {
  const entry = audit[0];
  if (!entry) return null;
  return { entry, title: auditTitle(entry), tone: auditTone(entry) };
}

export interface OperationStep {
  key: "requested" | "answer" | "result";
  label: string;
  tone: Tone;
  /** done: happened; current: waiting on it now; future: not reached. */
  state: "done" | "current" | "future";
  at: string | null;
}
export interface OperationTrack {
  action: ActionKind;
  steps: [OperationStep, OperationStep, OperationStep];
  /** The worst tone on the track: what the operation amounts to so far. */
  tone: Tone;
}

/**
 * The latest Start or Stop as three facts from the activity log: this app
 * requested it, Railway answered (accepted, rejected, or no clear answer),
 * and the outcome Railway later reported (confirmed or failed), or the
 * owner's decision to stop waiting. Nothing is inferred from timing.
 */
export function operationTrack(audit: AuditEntry[]): OperationTrack | null {
  const chrono = [...audit].reverse(); // audit is newest first
  let start = -1;
  chrono.forEach((e, i) => {
    if (e.outcome === "attempted" && e.action !== "reconcile") start = i;
  });
  if (start < 0) return null;
  const op = chrono.slice(start);
  const sent = op[0]!;
  const action = sent.action as ActionKind;
  const answer = op.find((e) => e.outcome === "accepted" || e.outcome === "rejected" || e.outcome === "unconfirmed") ?? null;
  const observed = op.find((e) => e.outcome === "observed") ?? null;
  const decision = op.find((e) => e.outcome === "acknowledged") ?? null;

  const requested: OperationStep = { key: "requested", label: "Requested", tone: "idle", state: "done", at: sent.at };

  let reply: OperationStep;
  if (!answer) reply = { key: "answer", label: "Waiting for Railway", tone: "pending", state: "current", at: null };
  else if (answer.outcome === "accepted") reply = { key: "answer", label: "Accepted", tone: "ok", state: "done", at: answer.at };
  else if (answer.outcome === "rejected") reply = { key: "answer", label: "Rejected", tone: "err", state: "done", at: answer.at };
  else reply = { key: "answer", label: "No clear answer", tone: "warn", state: "done", at: answer.at };

  let result: OperationStep;
  if (observed) {
    const failed = observed.status === "FAILED" || observed.status === "CRASHED";
    result = { key: "result", label: failed ? "Failed" : "Confirmed", tone: failed ? "err" : "ok", state: "done", at: observed.at };
  } else if (answer?.outcome === "rejected") {
    result = { key: "result", label: "Not applied", tone: "idle", state: "done", at: null };
  } else if (decision) {
    result = { key: "result", label: "Owner decided", tone: "warn", state: "done", at: decision.at };
  } else if (answer) {
    result = { key: "result", label: "Confirming", tone: answer.outcome === "unconfirmed" ? "warn" : "pending", state: "current", at: null };
  } else {
    result = { key: "result", label: "Confirmed", tone: "idle", state: "future", at: null };
  }

  const rank: Record<Tone, number> = { idle: 0, ok: 1, pending: 2, warn: 3, err: 4 };
  const steps: OperationTrack["steps"] = [requested, reply, result];
  const tone = steps.filter((s) => s.state !== "future").reduce<Tone>((t, s) => (rank[s.tone] > rank[t] ? s.tone : t), "idle");
  return { action, steps, tone };
}

/** Where the panel's data comes from, for labels that name the source. */
export const sourceName = (simulated: boolean): string => (simulated ? "the Railway simulation" : "Railway");

/** Tone for one of Railway's raw deployment statuses (the deployments list and badges). */
export function statusTone(s: DeploymentStatus): Tone {
  if (s === "SUCCESS") return "ok";
  if (s === "FAILED" || s === "CRASHED") return "err";
  if (s === "NEEDS_APPROVAL") return "warn";
  if (isInProgress(s) || s === "REMOVING") return "pending";
  return "idle"; // REMOVED, SLEEPING, SKIPPED
}

export interface DeploymentRow {
  deployment: DeploymentSnapshot;
  /** The deployment the headline is about. */
  current: boolean;
  /** Railway accepted a start from this app and returned this ID (from the activity log). */
  startedHere: boolean;
}

/**
 * Railway's deployment list for the service, newest first, exactly as last
 * read. The two tags are this app's own facts, never inferred from timing.
 */
export function deploymentRows(s: ControlState): DeploymentRow[] {
  const deployments = s.observation?.deployments ?? [];
  const focusId = s.view?.focus?.id ?? null;
  const ours = new Set(s.audit.filter((a) => a.action === "start" && a.outcome === "accepted" && a.deploymentId).map((a) => a.deploymentId));
  return [...deployments]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((d) => ({ deployment: d, current: d.id === focusId, startedHere: ours.has(d.id) }));
}

/** How the app is refreshing, from the server's own polling decision. */
export function pollingSummary(s: ControlState): string {
  if (s.rateLimitedUntil) return "Paused by Railway's rate limit";
  const sec = Math.round(s.nextPollMs / 1000);
  return `Every ${sec < 60 ? `${sec}s` : `${Math.round(sec / 60)} min`} while open`;
}
