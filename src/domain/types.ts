import type { DeploymentStatus } from "./status";

/** One deployment exactly as Railway reported it. */
export interface DeploymentSnapshot {
  id: string;
  status: DeploymentStatus;
  createdAt: string;
  statusUpdatedAt: string | null;
  /** Railway's `deploymentStopped` flag (set by `deploymentStop`, which this app does not use). */
  stopped: boolean;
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
 * `unconfirmed` = the request may or may not have reached Railway
 * (timeout, network error, 5xx). We never retry those blindly.
 */
export type PendingOperation =
  | { kind: "start"; state: "accepted"; deploymentId: string; requestedAt: string }
  | { kind: "start"; state: "unconfirmed"; requestedAt: string }
  | { kind: "stop"; state: "accepted" | "unconfirmed"; deploymentId: string; requestedAt: string };

export type Phase =
  | "stopped"
  | "starting"
  | "running"
  | "stopping"
  | "failed"
  | "crashed"
  | "sleeping"
  | "reconciling";

export type ActionKind = "start" | "stop";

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
}

export type Reachability =
  | { state: "not_applicable" }
  | { state: "no_domain" }
  | { state: "reachable" | "unreachable"; url: string; checkedAt: string; httpStatus: number | null };

export type ErrorKind =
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

export type AuditOutcome = "attempted" | "accepted" | "rejected" | "unconfirmed" | "observed" | "cleared";

export interface AuditEntry {
  at: string;
  action: ActionKind | "reconcile";
  outcome: AuditOutcome;
  deploymentId?: string;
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
