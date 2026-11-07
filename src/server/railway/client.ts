import "server-only";
import type { ErrorKind } from "@/domain/types";
import type { GraphQLRequest, Transport } from "./transport";

export class RailwayApiError extends Error {
  override name = "RailwayApiError";
  constructor(
    readonly kind: ErrorKind,
    message: string,
    /**
     * For writes: true when the request may have been applied even though we
     * got no success response (timeout, dropped connection, 5xx, unreadable
     * body). Callers must reconcile by reading, never by retrying.
     */
    readonly ambiguous: boolean,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
  }
}

/** Railway's documented rate-limit headers, as received. `reset`'s format is not documented, so it is kept raw. */
export interface RateLimitInfo {
  limit: number | null;
  remaining: number | null;
  reset: string | null;
}

export interface ExecuteOptions {
  timeoutMs: number;
  /** Strings that must never appear in an error message (the token). */
  secrets: readonly string[];
}

const AUTH_MESSAGE = /not authori[sz]ed|unauthori[sz]ed|unauthenticated|invalid (api )?token|token (has )?expired/i;
const FORBIDDEN_MESSAGE = /forbidden|permission|not allowed|access denied/i;
const DEFAULT_RETRY_MS = 60_000;

export async function execute<T>(
  transport: Transport,
  req: GraphQLRequest,
  opts: ExecuteOptions,
): Promise<{ data: T; rateLimit: RateLimitInfo }> {
  const redact = (s: string) => opts.secrets.reduce((acc, secret) => (secret ? acc.split(secret).join("[redacted]") : acc), s);

  let res;
  try {
    res = await transport(req, AbortSignal.timeout(opts.timeoutMs));
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new RailwayApiError(
      timedOut ? "timeout" : "network",
      timedOut ? `Railway did not respond within ${opts.timeoutMs / 1000}s.` : redact(`Could not reach Railway: ${describe(err)}`),
      true,
    );
  }

  const rateLimit = {
    limit: num(res.headers.get("x-ratelimit-limit")),
    remaining: num(res.headers.get("x-ratelimit-remaining")),
    reset: res.headers.get("x-ratelimit-reset"),
  };

  if (res.status === 429) {
    const retryAfterMs = parseRetryAfter(res.headers.get("retry-after")) ?? DEFAULT_RETRY_MS;
    throw new RailwayApiError("rate_limited", "Railway's API rate limit was reached.", false, retryAfterMs);
  }
  if (res.status === 401) throw new RailwayApiError("unauthorized", "Railway rejected the token.", false);
  if (res.status === 403) throw new RailwayApiError("forbidden", "The token is not allowed to do this.", false);
  if (res.status >= 500) throw new RailwayApiError("http", `Railway returned HTTP ${res.status}.`, true);
  if (res.status !== 200) throw new RailwayApiError("http", `Railway returned HTTP ${res.status}.`, false);

  let body: { data?: unknown; errors?: { message?: unknown }[] };
  try {
    body = JSON.parse(res.body);
  } catch {
    throw new RailwayApiError("invalid_response", "Railway returned a response that was not JSON.", true);
  }

  // GraphQL reports failure inside a 200. Any error means the operation did
  // not do what we asked, even if partial `data` came back.
  if (Array.isArray(body.errors) && body.errors.length > 0) {
    const messages = body.errors.map((e) => (typeof e.message === "string" ? e.message : "Unknown error"));
    const joined = redact(messages.join("; "));
    const kind: ErrorKind = AUTH_MESSAGE.test(joined) ? "unauthorized" : FORBIDDEN_MESSAGE.test(joined) ? "forbidden" : "graphql";
    throw new RailwayApiError(kind, joined, false);
  }

  if (body.data === undefined || body.data === null) {
    throw new RailwayApiError("invalid_response", "Railway returned no data.", true);
  }
  return { data: body.data as T, rateLimit };
}

/** Retry-After is either delta-seconds or an HTTP date (RFC 9110 §10.2.3). */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

function num(v: string | null): number | null {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function describe(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as { cause?: { code?: string } }).cause?.code;
    return cause ? `${err.message} (${cause})` : err.message;
  }
  return "unknown error";
}
