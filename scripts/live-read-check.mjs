#!/usr/bin/env node
// READ-ONLY check against the real Railway API. Sends the app's two queries
// (never a mutation) with your token and reports what came back:
//   - does the token authenticate, and can it read this service?
//   - do the fields the app selects exist on the live API?
//   - which rate-limit headers does Railway send?
//
// Usage (token stays in your shell; nothing is written to disk):
//   export CONTROL_RAILWAY_TOKEN=...  CONTROL_PROJECT_ID=...  CONTROL_ENVIRONMENT_ID=...  CONTROL_SERVICE_ID=...
//   node scripts/live-read-check.mjs
//
// tests/live-read-check.test.ts keeps these queries identical to the app's.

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
  fragment DeploymentFields on Deployment {
    id
    status
    createdAt
    statusUpdatedAt
    deploymentStopped
    instances { status }
  }
`;

export const NAMES_QUERY = /* GraphQL */ `
  query ControlNames($projectId: String!, $environmentId: String!) {
    project(id: $projectId) { name }
    environment(id: $environmentId) { name }
  }
`;

const URL_ = process.env.RAILWAY_GRAPHQL_URL ?? "https://backboard.railway.com/graphql/v2";

async function main() {
  const env = process.env;
  const token = env.CONTROL_RAILWAY_TOKEN?.trim();
  const kind = env.CONTROL_RAILWAY_TOKEN_KIND ?? "project";
  const vars = { projectId: env.CONTROL_PROJECT_ID, environmentId: env.CONTROL_ENVIRONMENT_ID, serviceId: env.CONTROL_SERVICE_ID };
  const missing = ["CONTROL_RAILWAY_TOKEN", "CONTROL_PROJECT_ID", "CONTROL_ENVIRONMENT_ID", "CONTROL_SERVICE_ID"].filter((k) => !env[k]);
  if (missing.length) {
    console.error(`Set these first: ${missing.join(", ")}`);
    process.exit(2);
  }
  const auth = kind === "workspace" ? { Authorization: `Bearer ${token}` } : { "Project-Access-Token": token };
  const redact = (s) => s.split(token).join("[redacted]");

  let ok = true;
  for (const [name, query, variables] of [
    ["ControlNames", NAMES_QUERY, { projectId: vars.projectId, environmentId: vars.environmentId }],
    ["ControlState", STATE_QUERY, vars],
  ]) {
    const res = await fetch(URL_, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ operationName: name, query, variables }),
    });
    const text = await res.text();
    console.info(`\n== ${name}: HTTP ${res.status}`);
    for (const h of ["x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "ratelimit-policy", "retry-after"]) {
      const v = res.headers.get(h);
      if (v !== null) console.info(`   ${h}: ${v}`);
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      console.error(`   Not JSON: ${redact(text.slice(0, 200))}`);
      ok = false;
      continue;
    }
    if (body.errors?.length) {
      // Names are optional for the app; report but don't fail on them alone.
      for (const e of body.errors) {
        const line = `   GraphQL error: ${redact(String(e.message))}`;
        if (name === "ControlNames") console.warn(line);
        else console.error(line);
      }
      if (name === "ControlState") ok = false;
      continue;
    }
    if (name === "ControlNames") {
      console.info(`   project: ${body.data?.project?.name}   environment: ${body.data?.environment?.name}`);
    } else {
      const si = body.data.serviceInstance;
      const deps = body.data.deployments.edges.map((e) => e.node);
      console.info(`   service: ${si.serviceName}`);
      console.info(`   image:   ${si.source?.image ?? "(not an image source)"}`);
      console.info(`   domain:  ${si.domains.serviceDomains[0]?.domain ?? "(none)"}`);
      console.info(`   active deployments: ${si.activeDeployments.map((d) => `${d.id.slice(0, 8)} ${d.status}`).join(", ") || "(none)"}`);
      console.info(`   recent deployments: ${deps.map((d) => d.status).join(", ") || "(none)"}`);
    }
  }
  console.info(ok ? "\nRead check passed. Nothing was changed." : "\nRead check FAILED. Nothing was changed.");
  process.exit(ok ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(`Could not reach Railway: ${err.message}`);
    process.exit(1);
  });
}
