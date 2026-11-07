import type { DeploymentStatus } from "./status";

/** One deployment exactly as Railway reported it. */
export interface DeploymentSnapshot {
  id: string;
  status: DeploymentStatus;
  createdAt: string;
  statusUpdatedAt: string | null;
  /** Railway's `deploymentStopped` flag (set by `deploymentStop`, which this app does not use). */
  stopped: boolean;
  /**
   * Container-level statuses Railway reports for this deployment's instances
   * (`DeploymentInstanceStatus`: RUNNING, RESTARTING, CRASHED, EXITED, …). Kept as
   * raw strings: secondary information that must not fail the whole read.
   */
  instances: string[];
}

export interface TargetService {
  projectId: string;
  projectName: string | null;
  environmentId: string;
  environmentName: string | null;
  serviceId: string;
  serviceName: string;
  image: string | null;
  domain: string | null;
  dashboardUrl: string;
}

/** One server read of Railway. `observedAt` is when *we* read it. */
export interface Observation {
  observedAt: string;
  service: TargetService;
  /** Recent + currently active deployments, deduplicated, newest first. */
  deployments: DeploymentSnapshot[];
}

/**
 * A write this server sent and has not yet seen resolved.
 *
 * `accepted`    Railway answered and accepted it.
 * `unconfirmed` We got no clear answer (timeout, dropped connection, 5xx,
 *               unreadable body). It may or may not have reached Railway.
 *               It is never retried, and never assumed to have failed: it
 *               resolves only on evidence from Railway or an explicit
 *               owner decision (see `acknowledge` in PhaseView).
 *
 * `id` identifies this operation so an owner decision applies to exactly
 * the operation the owner was looking at.
 */
export type PendingOperation =
  | { id: string; kind: "start"; state: "accepted"; deploymentId: string; requestedAt: string }
  | { id: string; kind: "start"; state: "unconfirmed"; requestedAt: string }
  | { id: string; kind: "stop"; state: "accepted" | "unconfirmed"; deploymentId: string; requestedAt: string };

export type Phase =
  | "stopped"
  | "starting"
  | "running"
  /** Railway reports the deployment Active, but a container instance is restarting, crashed or exited. */
  | "restarting"
  | "stopping"
  | "failed"
  | "crashed"
  | "sleeping"
  | "reconciling";

export type ActionKind = "start" | "stop";

/** Everything the browser can ask the server to do. */
export type Command =
  | { action: "start" }
  | { action: "stop"; deploymentId: string }
  | { action: "acknowledge"; operationId: string };

export interface ActionAvailability {
  enabled: boolean;
  /** Why it is disabled — shown to the user. */
  reason: string | null;
}

export interface PhaseView {
  phase: Phase;
  headline: string;
  detail: string;
  /** The deployment the headline is about. */
  focus: DeploymentSnapshot | null;
  primary: ActionKind | null;
  start: ActionAvailability;
  stop: ActionAvailability & { targetId: string | null };
  notice: string | null;
  /**
   * Present only when a pending operation has gone without evidence long
   * enough that the owner may decide to stop waiting. Never offered while
   * Railway shows the operation progressing.
   */
  acknowledge: {
    operationId: string;
    /** What could still happen if the owner proceeds: shown next to the button, never hidden. */
    risk: string;
  } | null;
}

export type Reachability =
  | { state: "not_applicable" }
  | { state: "no_domain" }
  | { state: "reachable" | "unreachable"; url: string; checkedAt: string; httpStatus: number | null };

export type ErrorKind =
  /** The request was valid but the current state doesn't allow it (HTTP 409). Not a Railway error. */
  | "conflict"
  /** The browser sent something this server won't accept (400/413/415). Not a Railway error. */
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "rate_limited"
  | "graphql"
  | "http"
  | "network"
  | "timeout"
  | "invalid_response"
  | "config";

export interface ErrorView {
  kind: ErrorKind;
  message: string;
  /** What the user can do about it. */
  hint: string;
}

export type AuditOutcome = "attempted" | "accepted" | "rejected" | "unconfirmed" | "observed" | "acknowledged";

export interface AuditEntry {
  at: string;
  action: ActionKind | "reconcile";
  outcome: AuditOutcome;
  deploymentId?: string;
  /** For `observed` entries: the Railway status that settled the action. */
  status?: DeploymentStatus;
  detail: string;
}

/** Everything the browser receives. Contains no secrets by construction. */
export interface ControlState {
  /** Identifies the server process; `version` only orders states within one boot. */
  boot: string;
  /** Monotonic per server process. Clients drop responses older than what they have. */
  version: number;
  mode: "live" | "mock";
  observation: Observation | null;
  view: PhaseView | null;
  pending: PendingOperation | null;
  error: ErrorView | null;
  /** True when `observation` is older than our last attempt to read (error or rate limit). */
  stale: boolean;
  rateLimitedUntil: string | null;
  reachability: Reachability;
  /** Observed status history of the focused deployment, oldest first. */
  timeline: TimelineEntry[];
  audit: AuditEntry[];
  /** Server's suggestion for when to poll next. */
  nextPollMs: number;
}

export interface TimelineEntry {
  deploymentId: string;
  status: DeploymentStatus;
  /** When this app first saw the status — not necessarily when Railway set it. */
  firstSeenAt: string;
  /** Railway's statusUpdatedAt when we first saw it, if provided. */
  railwayAt: string | null;
}
