import "server-only";

export type TokenKind = "project" | "workspace";

export interface LiveConfig {
  mode: "live";
  graphqlUrl: string;
  token: string;
  tokenKind: TokenKind;
  target: Target;
}

export interface MockConfig {
  mode: "mock";
  target: Target;
}

export interface Target {
  projectId: string;
  environmentId: string;
  serviceId: string;
}

export interface AuthConfig {
  passphrase: string;
  sessionSecret: string;
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

const DEFAULT_URL = "https://backboard.railway.com/graphql/v2";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOCK_TARGET: Target = {
  projectId: "00000000-0000-4000-8000-000000000001",
  environmentId: "00000000-0000-4000-8000-000000000002",
  serviceId: "00000000-0000-4000-8000-000000000003",
};

type Env = Record<string, string | undefined>;

/** Read and validate the Railway side of config. Throws ConfigError with a fixable message. */
export function loadRailwayConfig(env: Env = process.env): LiveConfig | MockConfig {
  const mode = env.RAILWAY_MODE ?? "live";

  if (mode === "mock") {
    // Railway sets RAILWAY_ENVIRONMENT_ID in every deployed service. Mock data
    // must never be served from a real deployment.
    if (env.RAILWAY_ENVIRONMENT_ID) {
      throw new ConfigError("RAILWAY_MODE=mock is refused when running on Railway. Use live mode in deployed environments.");
    }
    return { mode: "mock", target: MOCK_TARGET };
  }
  if (mode !== "live") throw new ConfigError(`RAILWAY_MODE must be "live" or "mock", got "${mode}".`);

  const target: Target = {
    projectId: requireId(env, "CONTROL_PROJECT_ID"),
    environmentId: requireId(env, "CONTROL_ENVIRONMENT_ID"),
    serviceId: requireId(env, "CONTROL_SERVICE_ID"),
  };
  const token = env.CONTROL_RAILWAY_TOKEN?.trim();
  if (!token || token === "replace-me") throw new ConfigError("CONTROL_RAILWAY_TOKEN is not set.");

  const tokenKind = (env.CONTROL_RAILWAY_TOKEN_KIND ?? "project") as TokenKind;
  if (tokenKind !== "project" && tokenKind !== "workspace") {
    throw new ConfigError('CONTROL_RAILWAY_TOKEN_KIND must be "project" or "workspace".');
  }

  const graphqlUrl = env.RAILWAY_GRAPHQL_URL ?? DEFAULT_URL;
  if (!graphqlUrl.startsWith("https://")) throw new ConfigError("RAILWAY_GRAPHQL_URL must be https.");

  return { mode: "live", graphqlUrl, token, tokenKind, target };
}

export function loadAuthConfig(env: Env = process.env): AuthConfig {
  const passphrase = env.OWNER_PASSPHRASE ?? "";
  const sessionSecret = env.SESSION_SECRET ?? "";
  if (passphrase.length < 12 || passphrase.startsWith("replace-")) {
    throw new ConfigError("OWNER_PASSPHRASE must be set to at least 12 characters.");
  }
  if (sessionSecret.length < 32 || sessionSecret.startsWith("replace-")) {
    throw new ConfigError("SESSION_SECRET must be at least 32 characters (openssl rand -base64 48).");
  }
  return { passphrase, sessionSecret };
}

function requireId(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value || !ID.test(value)) throw new ConfigError(`${name} must be a Railway UUID.`);
  return value;
}

export function dashboardUrl(t: Target): string {
  return `https://railway.com/project/${t.projectId}/service/${t.serviceId}?environmentId=${t.environmentId}`;
}
