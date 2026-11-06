# Railway Control — Engineering Requirements

*Independent take-home for Railway's Senior Full-Stack Engineer (Product) role. Not an official Railway product.*

Status: **v0.2 — implemented and tested locally; live API verification pending** (see TESTING.md)
Last updated: 2026-11-07

---

## 1. Problem

The assignment: *"Build an application to spin up and spin down a container using our GQL API… The app needs to have a UI component."*

The hard part is not calling a mutation. It is that a Railway mutation returning `true` tells you almost nothing about the container. Between "request accepted" and "container serving traffic" there is an asynchronous pipeline (queue → build → deploy → healthcheck), and between "stop requested" and "container gone" there is teardown. A developer pressing a button deserves to know which of those moments they are in, and the UI must never claim a state Railway has not reported.

## 2. Target user and core journey

**User:** a single developer (the app owner) who wants to start and stop one known container on Railway without opening the dashboard or knowing GraphQL.

**Journey:**
1. Sign in to the app (owner passphrase).
2. See which project / environment / service is connected, and its *observed* state.
3. Press **Start** → watch real status progress (Queued → Building → Deploying → Running).
4. Press **Stop** → confirm → watch Removing → Stopped.
5. Press **Start** again → a fresh deployment of the same pinned image comes up. Service config is untouched throughout.

## 3. Deployment semantics (the key decision)

Verified against the live schema vendored in `railwayapp/cli` (commit `5a07ac2`, 2026-11-06; 624 types) and the public docs. **Still to be confirmed by a live spike** — see §9.

| Label in UI | GraphQL | Why this one |
|---|---|---|
| **Start** | `serviceInstanceDeployV2(environmentId, serviceId): String!` | Creates a new deployment of the service's current source (our pinned image). **Returns the new deployment ID**, so we can track *that* deployment precisely instead of guessing which one is "latest". Same mutation the CLI's `railway up`/redeploy paths use. |
| **Stop** | `deploymentRemove(id): Boolean!` on the currently active deployment | Docs (Deployment Actions): Remove *"stops the running deployment, marks it REMOVED, and moves it to history."* It is what Railway's own `railway down` calls. Its end state (`REMOVING → REMOVED`) is observable and verifiable. |
| *(setup only)* | Railway dashboard, once (see DEPLOY.md §1) | The target service is created by hand from a pinned image. The app never creates or deletes services, so its write surface is exactly two mutations. *(v0.1 planned a `serviceCreate` script; dropped as unnecessary surface.)* |
| **Never used** | `serviceDelete` | Deletes the service *and all its deployments*. Out of scope by design. |

**Alternatives considered and rejected:**

- **`deploymentStop(id)`** — exists in the schema, but it is not documented on the public docs page I could read, and community reports say the deployment keeps showing `SUCCESS` with only `deploymentStopped: true` flipping. The observable end state is ambiguous, and bringing it back is not documented. A senior choice is the documented action with a verifiable end state. *(I will still observe it in the spike so I can speak to it in the interview.)*
- **Scale to zero (`numReplicas: 0` via `serviceInstanceUpdate`)** — not documented as a supported stop mechanism; mutates service config, which the brief says to preserve. Rejected.
- **`sleepApplication` (serverless)** — puts the app to sleep on inactivity; it is a *config* toggle, not an explicit stop, and wakes on traffic. Rejected.
- **`deploymentRedeploy(id)` for Start** — would also work (redeploys a removed deployment if `canRedeploy`), but it returns a deployment tied to an old one and depends on history retention. V2 deploy is simpler and history-independent.
- **Create service on Start / delete on Stop** — destructive, loses config and domain, slower. Rejected.

**Stop ≠ Delete.** After Stop the service, its variables, image setting and domain all still exist; only the running deployment is gone. The UI says so in the confirmation dialog.

## 4. Requirements

**Functional**
- F1. Show connected project, environment and service names, plus a link to the service in the Railway dashboard.
- F2. Start creates a deployment and the UI tracks *that deployment ID* to a terminal or steady state.
- F3. Stop removes the currently active deployment after a confirmation that names the downtime consequence.
- F4. State shown is always derived from the most recent Railway query, with the raw enum (`SUCCESS`, `REMOVING`, …) visible on inspection and a "last observed" timestamp.
- F5. Distinguish three things: *request accepted* (mutation returned) ≠ *deployment Active* (`SUCCESS`) ≠ *reachable* (optional HTTP probe of the service domain).
- F6. A compact timeline of statuses actually observed for the tracked deployment, with timestamps.
- F7. Exactly one primary action per state; disabled (with reason) while a transition is in flight.
- F8. Honest error states with a next action: unauthorized token, rate limited (with retry time), network failure, deploy Failed/Crashed.

**Non-functional**
- N1. Railway token is server-only. Never in client bundles, HTML, responses, or logs.
- N2. Mutations require an authenticated owner session (HttpOnly, Secure, SameSite=Strict signed cookie) and pass an Origin check (CSRF).
- N3. Server only performs two fixed write operations against IDs from env config. No client-supplied GraphQL, project IDs, service IDs or images.
- N4. API budget: Hobby limit is **1,000 req/hour**. Polling is server-coalesced (one upstream call serves all tabs), adaptive (3s while transitioning, 20s at rest, paused when the tab is hidden), and stops on 429 until `Retry-After`.
- N5. Writes are not blindly retried. On an ambiguous outcome (timeout, 5xx) the server marks the operation "unconfirmed" and reconciles by reading state before allowing another write.
- N6. Accessibility: keyboard operable, visible focus, WCAG AA contrast, `prefers-reduced-motion` honored, works at 360px width.

## 5. Explicit non-goals

Multi-tenant use or Railway OAuth · choosing arbitrary images · multiple services · logs/metrics views · volumes/databases · deleting services · scale-to-zero · websocket subscriptions (see Decisions) · a database.

## 6. Assumptions

- A disposable Railway project + environment is designated by the owner; the app operates on exactly one service in it.
- A **project token** (scoped to that one environment, `Project-Access-Token` header) can run `serviceInstance`, `deployments`, `serviceInstanceDeployV2` and `deploymentRemove`. *To verify in spike;* fallback is a workspace token. Project and environment names are fetched in a separate query whose failure is tolerated, in case a project token can't read them.
- The app runs as a single Railway instance, so in-memory operation locks and the audit ring buffer are sufficient. Documented as a limitation.
- Target image: `traefik/whoami:v1.12.0` (latest release tag, checked 2026-11-07). Its `/health` endpoint is used as Railway's healthcheck path, so `SUCCESS` means "healthcheck passed", not just "process started". The port is set with `WHOAMI_PORT_NUMBER`.

## 7. Data model

```ts
type RailwayDeploymentStatus = // from schema enum DeploymentStatus
  | 'INITIALIZING' | 'QUEUED' | 'WAITING' | 'NEEDS_APPROVAL' | 'BUILDING' | 'DEPLOYING'
  | 'SUCCESS' | 'FAILED' | 'CRASHED' | 'REMOVING' | 'REMOVED' | 'SLEEPING' | 'SKIPPED';

type ContainerPhase =            // what the UI reasons about
  | 'stopped' | 'starting' | 'running' | 'stopping' | 'failed' | 'crashed' | 'sleeping' | 'unknown';

interface Observation {          // one server read of Railway
  observedAt: string;            // when we read it, not when Railway changed it
  service: { id; name; image; dashboardUrl };
  active: { id; status; statusUpdatedAt; instances: InstanceStatus[] } | null;
  latest: { id; status; statusUpdatedAt } | null;
  phase: ContainerPhase;         // derived, pure function, unit-tested
}

interface PendingOperation {     // server-held, one at a time
  kind: 'start' | 'stop';
  state: 'sent' | 'accepted' | 'unconfirmed';
  deploymentId?: string;         // returned by V2 deploy / target of remove
  startedAt: string;
}
```

Phase derivation is one pure function over the observation — the single place where "what Railway says" becomes "what we tell the user".

## 8. Risks

| Risk | Mitigation |
|---|---|
| `SUCCESS` without a healthcheck only means "process started" | Configure a healthcheck path on the target service; show reachability separately |
| Eventual consistency: deploy returns an ID before `deployments` lists it | Track by ID via `deployment(id)`; tolerate not-found briefly |
| Double Start creates two deployments | Server single-flight lock + refuse Start when an in-progress/active deployment exists |
| Timeout on a write → unknown if it happened | No retry; reconcile by read first |
| Rate limits (1k/hr Hobby) | Coalesced, adaptive, visibility-aware polling; honour `Retry-After` |
| Token leak | Server-only module, redacted errors, a test that greps the client build for the token |
| Costs | One tiny container, removed when stopped; no volumes |

## 9. Live spike (pending: see DEPLOY.md §4 and §7)

1. Project token can read `serviceInstance` and `deployments` for the environment.
2. `serviceInstanceDeployV2` on an image-source service returns an ID and walks `INITIALIZING → … → SUCCESS`.
3. `deploymentRemove` on that ID walks `REMOVING → REMOVED`; service and config remain.
4. Start again succeeds.
5. Observe (do not adopt) `deploymentStop` behaviour on a throwaway deployment.
6. Capture real `X-RateLimit-*` headers.

## 10. Acceptance tests

- AT1. Signed-out user cannot read state or mutate (401), including direct `curl` POSTs.
- AT2. Start → UI reaches *Running* only after Railway reports `SUCCESS` for the returned deployment ID.
- AT3. Stop → confirm → UI reaches *Stopped* only after `REMOVED`; the service still exists in the dashboard.
- AT4. Start → Stop → Start completes end to end on the deployed app.
- AT5. Double-clicking Start issues exactly one mutation.
- AT6. A GraphQL error inside an HTTP 200 surfaces as an error, not success.
- AT7. A 429 pauses polling until `Retry-After` and the UI says so.
- AT8. Reloading mid-transition resumes the observed state.
- AT9. The token string does not appear in `.next/static` or any API response.
