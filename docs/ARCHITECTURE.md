# Architecture

One Next.js app, one process, no database. It's about 2,700 lines of TypeScript and 1,000 of CSS, excluding blank lines and comments.

The app is a **controller** that starts and stops a separate **target** service on Railway, `traefik/whoami`, which lives in its own project. The controller never runs the workload itself.

Read `src/server/controller.ts` first, then `src/domain/phase.ts`.

## Modules

| Layer | Files | Responsibility |
|---|---|---|
| Transport | `server/railway/transport.ts`, `mock.ts` | `fetch` to Railway with `Project-Access-Token`, and a deadline. In mock mode, an in-process GraphQL responder. |
| Client | `server/railway/client.ts` | Turns every failure into one typed `RailwayApiError {kind, ambiguous, retryAfter}`. Reads rate-limit headers. |
| Operations | `server/railway/operations.ts` | 4 fixed GraphQL documents and parsers that refuse unknown shapes. |
| Coordination | `server/controller.ts` | Shared reads, write lock, pending operation, reconciliation, polling budget, audit. The only stateful object. |
| Domain | `domain/phase.ts`, `domain/rail.ts`, `domain/types.ts` | Pure: observation + pending → `PhaseView`, and timeline → lifecycle stations. |
| HTTP | `app/api/*/route.ts`, `server/http.ts`, `server/session.ts` | Session, origin check, body limits, command parsing. |
| UI state | `components/useControlState.ts` | Polling loop, deadlines, version ordering, action dispatch. |
| Presentation | `components/presentation.ts` | Pure: labels, tones, freshness, why a button is unavailable. |
| UI | `components/control/*`, `components/ui/*` | A workspace: ServiceHeader, ServicePanel (state, action, progress), Deployments (Railway's list), Activity (this app's log), Inspector (details). Composed from seven primitives: Button, StatusPill, RawStatus, Section, Callout, CopyId, Time. See UI-DESIGN.md. |

## Diagram

```
 Browser                                   Controller (Railway service, 1 replica)                     Railway
 ───────                                   ───────────────────────────────────────                     ───────
 ControlPanel                              GET  /api/state      ─┐
  └ useControlState ── same-origin fetch ─▶ POST /api/container  ─┤ session cookie (__Host-, HttpOnly,
     · poll at nextPollMs (15s deadline)   POST/DELETE /api/session┘ SameSite=Strict) + Origin check
     · drop responses older than held             │                  + JSON only, ≤2 KB, fixed shapes
     · one action at a time (45s deadline)        ▼
                                           ContainerController
                                             · single-flight read, 2.5s cache
                                             · write lock · fresh read before every write
                                             · pending op + write epoch + late-arrival watch
                                             · blockActions when reads fail / rate-limited
                                             · audit ring buffer → {"evt":"audit"} log lines
                                                  │ derivePhase()  (pure)
                                                  ▼
                                           operations.ts → client.ts → transport.ts ── HTTPS ──▶ backboard.railway.com/graphql/v2
                                                                     (mock.ts in RAILWAY_MODE=mock)        │
                                                                                                           ▼
                                                                                              target project: traefik/whoami
 ◀── ControlState JSON: no token, no GraphQL, no secrets by construction
```

## Request flow: pressing Start

1. **Browser.** The button guards itself synchronously against a double click and sends `POST /api/container {action:"start"}`.
2. **Route.** Checks the session, then the Origin, then the content type and size, then `parseCommand`. Anything else gets 401, 403, 415, 413 or 400.
3. **Controller.**
   - Takes the write lock. If another write is in progress, it returns 409 `conflict`.
   - Does a **fresh read**, bypassing the cache, and re-derives the phase. If Start no longer makes sense, it returns 409 with the current state.
   - Records `attempted`, bumps the write epoch, and sends `serviceInstanceDeployV2`.
4. **Outcome.** One of three:
   - **Accepted:** `pending = {kind:"start", state:"accepted", deploymentId}`.
   - **Rejected (definite):** the error is shown and nothing is pending.
   - **Ambiguous:** `pending = {state:"unconfirmed", knownIds}`, and it is never retried.
5. **Following polls.** Every 3 seconds, `resolvePending` runs on reads that started *after* the write's epoch. It settles the operation when Railway reports a final status for the tracked ID.

Stop follows the same path. It carries the `deploymentId` the user confirmed, and the server refuses if that deployment is no longer the one serving.

## Auth boundary

The browser can do six things: read state, start, stop a confirmed deployment, acknowledge an unconfirmed operation (which sends nothing to Railway), sign in, and sign out. It never sees or sends a Railway token, a GraphQL document, a project/environment/service ID chosen by the client, or an image name.

Three guards keep it that way:
- `import "server-only"` turns any client import of server code into a build error.
- `npm run check:bundle` scans the shipped JavaScript for the token header name, the API host, the operation names and the token value itself.
- The token comes only from `CONTROL_RAILWAY_TOKEN`, a project token scoped to the target's environment.

## State machine

What the user sees is `derivePhase(observation, pending, now)`:

```
                Start accepted
   stopped ───────────────────────▶ starting ──SUCCESS (instances healthy)──▶ running
    ▲  ▲   "Start requested" until    │ QUEUED/INITIALIZING/BUILDING/          │  ▲
    │  │   the returned ID is listed  │ DEPLOYING/WAITING                      │  │ instances recover
    │  │                              │                                         ▼  │
    │  └── Start again ◀── failed ◀── FAILED              instance RESTARTING/CRASHED/EXITED
    │                  ◀── crashed ◀── CRASHED                       ──▶ restarting (Stop available)
    │                                                                 │
    │                            Stop confirmed + accepted            ▼
    └──────────── REMOVED ◀──── stopping ("Stop requested" → REMOVING) ◀── running / restarting / crashed

   Any ambiguous write ──▶ reconciling   (Start and Stop blocked; never retried)
     ├─ evidence on a post-write read ──▶ tracked as accepted
     ├─ no evidence after 20s/60s/120s ──▶ same phase, decision offered to the owner
     └─ "Allow actions again" (fresh read, matching operation ID, risk shown) ──▶ actions return; nothing is sent;
                                                                              late-arrival watch

   Reads failing or rate-limited ──▶ phase unchanged, marked "last known"; Start and Stop blocked with a reason
```

Five rules keep the state machine honest:

1. **Pending can only add caution.** It can show "requested" or block actions. It can never produce Running or Stopped; only Railway's status can.
2. **The epoch rule.** A read that started before a write returned cannot resolve that write.
3. **Read fresh before every write.** The browser's view might be stale. The server decides from Railway's current answer.
4. **Stop names its target.** This prevents the stale-confirmation case: confirming a stop on one deployment and removing another.
5. **`now` only decides when to ask the owner.** It never decides what happened (see `DECISION_AFTER_MS`).

## GraphQL

Every document is validated against Railway's published schema in `tests/schema.test.ts`. The schema is vendored from `railwayapp/cli` and was refreshed upstream on 2026-09-28.

| Operation | Kind | Shape |
|---|---|---|
| `ControlState` | query | `serviceInstance { serviceName source.image domains activeDeployments }` and `deployments(first: 10)`, each with `instances { status }`. One request per poll. |
| `ControlNames` | query | Project and environment names, fetched once. A definite refusal is cached; a transient failure is retried. |
| `ControlStart` | mutation | `serviceInstanceDeployV2(environmentId, serviceId): String!` |
| `ControlStop` | mutation | `deploymentRemove(id): Boolean!` |

`activeDeployments` is merged in because the serving deployment can be older than the 10 most recent.

## Retry and reconciliation policy

| Situation | What the app does |
|---|---|
| Read: network error or timeout | Shows the last good state as **Stale**, blocks actions, and tries again at the next poll. Nothing is retried immediately. |
| Read: 429 | Pauses every Railway call until `Retry-After`. The UI shows **Paused** and blocks actions. |
| Read: 401/403 | Shows "Railway rejected the token" (401) or "The token is not allowed to do this" (403), with the fix. Retrying the same token would not help. |
| Write: definite rejection | Shown with Railway's message. Nothing is pending. |
| Write: ambiguous | Unconfirmed. Never retried. Resolved by evidence or by the owner (decision #3). |
| Write: 429 | Treated as definite: Railway refused before acting. |
| Browser → app: no answer | Polls give up after 15 seconds and the UI shows **Offline**. Actions give up after 45 seconds and say so. The browser never resends an action. |

## Polling budget

The server returns `nextPollMs`:
- 3 seconds during a transition;
- at rest, `max(20s, 1h ÷ (20% × X-RateLimit-Limit))`;
- slower when under 10% of the window remains;
- `Retry-After` after a 429.

Tabs share one upstream read per 2.5 seconds. On Hobby, one open tab at rest is about 180 requests per hour. A start/stop cycle adds about 30. With no tab open, polling stops entirely.

## Assumptions (each one is checked before or during the live run)

- The controller runs **one replica**. DEPLOY.md has you confirm this in the dashboard.
- `serviceInstanceDeployV2` deploys the service's configured image source. It is not "redeploy the last build".
- Removed deployments go `REMOVING` → `REMOVED`, and the service, variables and domain survive.
- The project token can run both mutations. Railway's docs don't list per-mutation token scopes; this is checked in DEPLOY.md Part 8.
- `X-Real-IP` is set by Railway's edge, so it can identify a login client.

## Limitations

- **One process.** Two replicas would each have their own lock, and two simultaneous Starts could both pass the read-before-write check. The fix is a shared lock, such as a Postgres advisory lock.
- **State is lost on restart.** The pending operation and the activity list live in memory. `{"evt":"audit"}` lines in Railway's logs are the durable copy.
- **A restart signs the owner out.** Sessions are bound to the process (ENGINEERING-DECISIONS #7), so no signed-out cookie can come back after a restart.
- **The timeline shows what was observed.** A status that lasts less than one poll interval may not appear.
- **Reachability means *this server* can reach the domain.** It says nothing about reachability from anywhere else. The probe runs inline with a read, at most every 30 seconds, and only while Railway reports the deployment as running.
- **No cancel** for an in-progress build.
- **Not validated live.** The live read check and the DEPLOY.md Part 8 write checks are still pending.
