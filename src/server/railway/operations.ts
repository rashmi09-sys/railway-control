import "server-only";
import { isDeploymentStatus } from "@/domain/status";
import type { DeploymentSnapshot } from "@/domain/types";
import { RailwayApiError } from "./client";

/**
 * Every GraphQL document this app can send. The server only ever sends these,
 * with IDs taken from server config — never from the browser.
 * tests/schema.test.ts validates each one against the vendored Railway schema.
 */

const DEPLOYMENT_FIELDS = /* GraphQL */ `
  fragment DeploymentFields on Deployment {
    id
    status
    createdAt
    statusUpdatedAt
    deploymentStopped
    instances { status }
  }
`;

/** One request per poll: the service, its active deployments, and recent history. */
export const STATE_QUERY = /* GraphQL */ `
  query ControlState($projectId: String!, $environmentId: String!, $serviceId: String!) {
    serviceInstance(environmentId: $environmentId, serviceId: $serviceId) {
      serviceName
      source { image }
      domains { serviceDomains { domain } }
      activeDeployments { ...DeploymentFields }
    }
    deployments(first: 10, input: { projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId }) {
      edges { node { ...DeploymentFields } }
    }
  }
  ${DEPLOYMENT_FIELDS}
`;

/**
 * Display names only. Kept separate so a token that can operate the service
 * but not read project metadata still works (names just show as IDs).
 */
export const NAMES_QUERY = /* GraphQL */ `
  query ControlNames($projectId: String!, $environmentId: String!) {
    project(id: $projectId) { name }
    environment(id: $environmentId) { name }
  }
`;

/** Start: deploy the service's configured source (a pinned image). Returns the new deployment ID. */
export const START_MUTATION = /* GraphQL */ `
  mutation ControlStart($environmentId: String!, $serviceId: String!) {
    serviceInstanceDeployV2(environmentId: $environmentId, serviceId: $serviceId)
  }
`;

/** Stop: remove one deployment. The service and its configuration are untouched. */
export const STOP_MUTATION = /* GraphQL */ `
  mutation ControlStop($id: String!) {
    deploymentRemove(id: $id)
  }
`;

// ── Response parsing ─────────────────────────────────────────────────────

export interface ServiceState {
  serviceName: string;
  image: string | null;
  domain: string | null;
  deployments: DeploymentSnapshot[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function bad(what: string): never {
  throw new RailwayApiError("invalid_response", `Unexpected response from Railway: ${what}.`, false);
}

function parseDeployment(v: unknown): DeploymentSnapshot {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.createdAt !== "string") bad("deployment is missing id/createdAt");
  if (!isDeploymentStatus(v.status)) bad(`unknown deployment status "${String(v.status)}"`);
  return {
    id: v.id,
    status: v.status,
    createdAt: v.createdAt,
    statusUpdatedAt: typeof v.statusUpdatedAt === "string" ? v.statusUpdatedAt : null,
    stopped: v.deploymentStopped === true,
    instances: Array.isArray(v.instances)
      ? v.instances.flatMap((i) => (isObj(i) && typeof i.status === "string" ? [i.status] : []))
      : [],
  };
}

export function parseState(data: unknown): ServiceState {
  if (!isObj(data) || !isObj(data.serviceInstance)) bad("serviceInstance is missing");
  const si = data.serviceInstance;
  if (typeof si.serviceName !== "string") bad("serviceName is missing");
  if (!Array.isArray(si.activeDeployments)) bad("activeDeployments is missing");
  if (!isObj(data.deployments) || !Array.isArray(data.deployments.edges)) bad("deployments is missing");

  const recent = data.deployments.edges.map((e) => parseDeployment(isObj(e) ? e.node : undefined));
  const active = si.activeDeployments.map(parseDeployment);

  // Union, newest first. Active deployments can be older than the 10 most recent.
  const byId = new Map<string, DeploymentSnapshot>();
  for (const d of [...active, ...recent]) byId.set(d.id, d);
  const deployments = [...byId.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const source = isObj(si.source) ? si.source : null;
  const domains = isObj(si.domains) && Array.isArray(si.domains.serviceDomains) ? si.domains.serviceDomains : [];
  const first = domains.find((d): d is Obj => isObj(d) && typeof d.domain === "string");

  return {
    serviceName: si.serviceName,
    image: typeof source?.image === "string" ? source.image : null,
    domain: first ? (first.domain as string) : null,
    deployments,
  };
}

export function parseNames(data: unknown): { projectName: string | null; environmentName: string | null } {
  const name = (v: unknown) => (isObj(v) && typeof v.name === "string" ? v.name : null);
  return isObj(data) ? { projectName: name(data.project), environmentName: name(data.environment) } : { projectName: null, environmentName: null };
}

export function parseStart(data: unknown): string {
  if (!isObj(data) || typeof data.serviceInstanceDeployV2 !== "string" || data.serviceInstanceDeployV2 === "") {
    // A 200 without errors means Railway processed it; we just can't read the ID.
    // Treat as ambiguous so the coordinator reconciles instead of allowing a retry.
    throw new RailwayApiError("invalid_response", "Railway accepted the start but returned no deployment ID.", true);
  }
  return data.serviceInstanceDeployV2;
}

export function parseStop(data: unknown): void {
  if (!isObj(data) || data.deploymentRemove !== true) {
    throw new RailwayApiError("graphql", "Railway did not confirm the removal request.", false);
  }
}
