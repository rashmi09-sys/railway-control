import "server-only";
import type { LiveConfig } from "../config";

export interface GraphQLRequest {
  operationName: string;
  query: string;
  variables: Record<string, unknown>;
}

export interface TransportResponse {
  status: number;
  headers: Headers;
  body: string;
}

/**
 * The seam between this app and Railway. Production uses `fetchTransport`;
 * tests and mock mode substitute their own. Everything above this line is
 * identical in all three.
 */
export type Transport = (req: GraphQLRequest, signal: AbortSignal) => Promise<TransportResponse>;

export function fetchTransport(cfg: LiveConfig): Transport {
  const auth: Record<string, string> =
    cfg.tokenKind === "project" ? { "Project-Access-Token": cfg.token } : { Authorization: `Bearer ${cfg.token}` };

  return async (req, signal) => {
    const res = await fetch(cfg.graphqlUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "railway-control/0.1", ...auth },
      body: JSON.stringify(req),
      signal,
      cache: "no-store",
    });
    return { status: res.status, headers: res.headers, body: await res.text() };
  };
}
