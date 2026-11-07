# Railway Control — Engineering Requirements

*Independent take-home for Railway's Senior Full-Stack Engineer (Product) role. Not an official Railway product.*

Status: **v0.3 — implemented and tested locally against simulated Railway; live API verification pending** (see TESTING.md)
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

Checked on 2026-11-07 against three sources, each of which can be re-checked:

- **Schema:** `railwayapp/cli` `src/gql/schema.json` (latest CLI commit `5a07ac2`, 2026-11-06; schema file last refreshed by Railway in `4a13c46`, 2026-09-28). Every field we use exists, none are deprecated, and `tests/schema.test.ts` enforces this.
- **CLI source:** what Railway's own tools call.
- **Public docs:** quoted below as currently published.

None of this is the live API. **Live confirmation is pending** (DEPLOY.md Parts 5 and 8).

| Label in UI | GraphQL | Why this one |
|---|---|---|
| **Start** | `serviceInstanceDeployV2(environmentId, serviceId): String!` | Creates a new deployment of the service's configured source (our pinned image). **Returns the new deployment ID**, so we track *that* deployment instead of guessing which one is newest. Railway's CLI sends this exact call in its `ServiceInstanceDeploy` operation (`railway functions new` and `push`). |
| **Stop** | `deploymentRemove(id): Boolean!` on the confirmed active deployment | This is what Railway's own `railway down` calls (`src/commands/down.rs`). Deployment Actions docs: Remove *"will remove the deployment and stop any further project usage."* Deployments reference: removed deployments go *"`Removing` before they are finally `Removed`"*. That's an end state we can observe. |
| *(setup only)* | Railway dashboard, once (see DEPLOY.md Part 2) | The target service is created by hand from a pinned image. The app never creates or deletes services, so its write surface is exactly two mutations. *(v0.1 planned a `serviceCreate` script; dropped as unnecessary surface.)* |
| **Never used** | `serviceDelete` | Deletes the service *and all its deployments*. Out of scope by design. |

**Alternatives considered and rejected:**

- **`deploymentStop(id)`.** *Correction to v0.1/v0.2:* the Manage Deployments docs page does document it ("Stop a running deployment"). It remains the rejected option for three reasons. First, no status in the schema represents "stopped", only the boolean `Deployment.deploymentStopped`. Second, community reports say the status stays `SUCCESS`, so the end state is less observable. Third, no Railway CLI command uses it, and how to resume a stopped deployment isn't documented. If the live spike shows a clear stopped state and a documented resume, it would be a reasonable alternative: it keeps the deployment, so a restart might be faster. The app still reads `deploymentStopped` and won't call such a deployment "Running".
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
- N3. The server performs only two fixed Railway write operations, against IDs from env config. A third command, `acknowledge`, records an owner decision and sends nothing to Railway. No client-supplied GraphQL, project IDs, service IDs or images.
- N4. API budget. Railway documents 100 requests/hour on Free and 1,000 on Hobby (10 requests/second), with HTTP 429 and `Retry-After` when exceeded. Polling is shared by all tabs on the server and adapts. It runs every 3s during a transition. At rest the interval is sized so at-rest polling uses at most 20% of the hourly limit Railway reports: 20s on Hobby, 3 minutes on Free. It slows further when under 10% of the window remains, pauses while the tab is hidden, and stops completely on 429 until `Retry-After`.
- N5. Writes are never retried automatically. On an ambiguous outcome (timeout, 5xx, unreadable response) the operation is "unconfirmed" and blocks further actions. **It is never assumed to have failed because time passed.** It resolves only on evidence from Railway (a new deployment ID appears; the stopped deployment begins removing), or when the owner, told what is and isn't known, explicitly chooses to allow actions again. After that, the app keeps watching and records a late arrival.
- N6. Accessibility: keyboard operable, visible focus, WCAG AA contrast, `prefers-reduced-motion` honored, works at 360px width.

## 5. Explicit non-goals

Multi-tenant use or Railway OAuth · choosing arbitrary images · multiple services · logs/metrics views · volumes/databases · deleting services · scale-to-zero · websocket subscriptions (see Decisions) · a database.

## 6. Assumptions

- A disposable Railway project + environment is designated by the owner; the app operates on exactly one service in it.
- A **project token** (scoped to that one environment, `Project-Access-Token` header) can run `serviceInstance`, `deployments`, `serviceInstanceDeployV2` and `deploymentRemove`. *To verify in spike;* fallback is a workspace token. Project and environment names are fetched in a separate query whose failure is tolerated, in case a project token can't read them.
- The app runs as a single Railway instance, so in-memory operation locks and the audit ring buffer are sufficient. Documented as a limitation.
- Target image: `traefik/whoami:v1.12.0` (latest release tag, checked 2026-11-07). Its `/health` endpoint is used as Railway's healthcheck path. Railway docs say a deployment is marked Active "when the healthcheck succeeds", so `SUCCESS` means the healthcheck passed, not just that the process started. whoami listens on `WHOAMI_PORT_NUMBER` (default 80) and Railway's healthcheck uses `PORT`, so both are set to 8080.
- Railway's dashboard has a **Completed** status (the process exited with code 0), but the schema's `DeploymentStatus` has no `COMPLETED` value, so how the API reports it is unverified. whoami doesn't exit on its own, so the demo shouldn't hit this.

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

## 9. Live spike (pending: see DEPLOY.md Parts 5 and 8)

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
