/**
 * Railway's `DeploymentStatus` enum, copied from the vendored schema
 * (schema/railway.introspection.json). tests/schema.test.ts fails if this
 * list drifts from the schema.
 */
export const DEPLOYMENT_STATUSES = [
  "INITIALIZING",
  "QUEUED",
  "WAITING",
  "NEEDS_APPROVAL",
  "BUILDING",
  "DEPLOYING",
  "SUCCESS",
  "FAILED",
  "CRASHED",
  "REMOVING",
  "REMOVED",
  "SLEEPING",
  "SKIPPED",
] as const;

export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];

export function isDeploymentStatus(value: unknown): value is DeploymentStatus {
  return typeof value === "string" && (DEPLOYMENT_STATUSES as readonly string[]).includes(value);
}

/** On its way to running, but not there yet. */
const IN_PROGRESS: ReadonlySet<DeploymentStatus> = new Set([
  "INITIALIZING",
  "QUEUED",
  "WAITING",
  "NEEDS_APPROVAL",
  "BUILDING",
  "DEPLOYING",
]);

/** Will not change again on its own. */
const TERMINAL: ReadonlySet<DeploymentStatus> = new Set(["FAILED", "REMOVED", "SKIPPED"]);

export const isInProgress = (s: DeploymentStatus) => IN_PROGRESS.has(s);
export const isTerminal = (s: DeploymentStatus) => TERMINAL.has(s);

/** Human label for the raw enum. The raw value is always shown alongside it. */
export const STATUS_LABEL: Record<DeploymentStatus, string> = {
  INITIALIZING: "Initializing",
  QUEUED: "Queued",
  WAITING: "Waiting",
  NEEDS_APPROVAL: "Needs approval",
  BUILDING: "Building",
  DEPLOYING: "Deploying",
  SUCCESS: "Active",
  FAILED: "Failed",
  CRASHED: "Crashed",
  REMOVING: "Removing",
  REMOVED: "Removed",
  SLEEPING: "Sleeping",
  SKIPPED: "Skipped",
};
