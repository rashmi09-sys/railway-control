const DEPLOYMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Command = { action: "start" } | { action: "stop"; deploymentId: string };

/**
 * The browser may ask for exactly two things. Everything else — unknown
 * actions, extra fields, malformed IDs — is refused before reaching Railway.
 */
export function parseCommand(body: unknown): Command | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const keys = Object.keys(b).sort().join(",");
  if (b.action === "start" && keys === "action") return { action: "start" };
  if (b.action === "stop" && keys === "action,deploymentId" && typeof b.deploymentId === "string" && DEPLOYMENT_ID.test(b.deploymentId)) {
    return { action: "stop", deploymentId: b.deploymentId };
  }
  return null;
}
