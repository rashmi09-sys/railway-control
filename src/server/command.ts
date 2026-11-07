import type { Command } from "@/domain/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The browser may ask for exactly three things. Everything else (unknown
 * actions, extra fields, malformed IDs) is refused before reaching Railway.
 *
 * `acknowledge` sends nothing to Railway: it records the owner's decision to
 * stop waiting for an unconfirmed request, identified by its operation ID.
 */
export function parseCommand(body: unknown): Command | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const keys = Object.keys(b).sort().join(",");
  const uuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

  if (b.action === "start" && keys === "action") return { action: "start" };
  if (b.action === "stop" && keys === "action,deploymentId" && uuid(b.deploymentId)) {
    return { action: "stop", deploymentId: b.deploymentId };
  }
  if (b.action === "acknowledge" && keys === "action,operationId" && uuid(b.operationId)) {
    return { action: "acknowledge", operationId: b.operationId };
  }
  return null;
}
