# ERD: Railway Control

**Status:** built and tested locally against a simulated Railway, then validated live on Railway on 4 Dec 2026: Read, Stop, Start and Restart against a real container, plus signed-out and header checks (DEPLOY.md Part 8, "Live run").
**Author:** Rashmi Basavaraj · **Updated:** 2026-11-07

## Background

The brief: *"Build an application to spin up and spin down a container using our GQL API … deploy on Railway … needs a UI component."*

Calling a mutation is the easy part. The hard part is that a mutation's answer says almost nothing about the container:
- `serviceInstanceDeployV2` returns an ID, then a queue → build → deploy → healthcheck pipeline runs.
- `deploymentRemove` returns `true`, then teardown starts.
- A timeout can mean the write did or didn't happen.

The product problem is therefore **telling the owner the truth while that happens**. Show only what Railway reports, never retry a write that may already have happened, and say plainly when the app doesn't know.

**User:** one developer who owns one service and wants to start and stop it without the dashboard or GraphQL.

**Scope:** one target service, one owner, one controller process. That is all the brief asks for. Each extra dimension (users, services, replicas) adds a real distributed-systems problem with no requirement behind it. The section *What changes at scale* says exactly what each one would need.

## Architectural changes

A Next.js app with two halves, kept apart by `import "server-only"` and a build-time bundle scan:

```
browser ── same-origin JSON ──▶ route handlers ──▶ ContainerController ──▶ GraphQL client ──▶ Railway
(renders ControlState)          (session, origin,    (the only state)        (one typed error,
                                 body limits)                                  `ambiguous` flag)
```

| Change | Why |
|---|---|
| **Start = `serviceInstanceDeployV2`, tracking the returned ID** | The ID lets the app follow *its* deployment instead of guessing "the newest". |
| **Stop = `deploymentRemove` on the deployment the owner confirmed** | Same call as `railway down`. Its end state (`REMOVED`) can be observed. The service, variables and domain survive. The server refuses (409) if a different deployment is serving by the time the request arrives. |
| **Server-owned state; the browser renders it** | Tabs, reloads and devices agree. `derivePhase` (pure) turns Railway's statuses into what's shown. A pending write can only *add caution*, never produce *Running* or *Stopped*. |
| **One shared read, a fresh read before each write, a write lock** | Many tabs cost one upstream call. Writes decide from Railway's current answer, not the browser's copy. |
| **Ambiguous writes are never retried, never assumed failed** | They resolve on evidence (a new deployment ID; the target going to `REMOVING`), or by an explicit owner decision that sends nothing and states the duplicate risk. A late-arrival watch continues afterwards. |
| **Polling sized to Railway's rate limit** | 3s in transitions, about 20% of the hourly budget at rest, and a full stop until `Retry-After` after a 429. Stale or paused data blocks actions. |
| **Single-owner auth** | Passphrase → HMAC cookie: `__Host-`, HttpOnly, SameSite=Strict, and bound to the process, so a restart revokes it. Plus an Origin check, a per-client login throttle and JSON-only 2 KB bodies. The Railway token never leaves the server. |
| **Mock mode on the same transport** | Every layer except the HTTP call runs for real in tests and demos. Mock mode is refused on Railway. |

**Why no database, queue, Temporal or orchestration.** None of them answers the actual open question: *did Railway apply this write?*
- A workflow engine retries an activity; without an idempotency key on Railway's side, retrying is exactly the risk.
- A queue adds a second place for state to be wrong.
- A database fixes two things this app documents as limits (restart amnesia, multi-replica locking). Neither is required for one owner on one replica.

They are the first things to add when the scope grows (below), and not before.

### What changes at scale

| If we supported… | What breaks today | What I'd change |
|---|---|---|
| **Several controller replicas** | Each has its own lock, pending write and sessions. Two simultaneous Starts could both pass the fresh-read check, and a cookie from one replica fails on the other. | Postgres: an advisory lock around fresh-read-then-write, the pending operation in a row, and the session epoch in a table. |
| **Several users** | One passphrase, no identity, no per-user audit | Railway OAuth (or an IdP), with roles (viewer vs operator) and an audit row per action with the actor |
| **Many services** | One `Target` from config, one poll per service | A service allowlist and one batched GraphQL read (aliases) per poll. Then event-driven updates (webhooks/subscriptions) with a reconciliation sweep, because per-service polling exceeds Railway's rate budget quickly. |
| **Durable history** | The activity list lives in memory; `{"evt":"audit"}` log lines are the durable copy | An append-only audit table |

## Open questions

These are things I couldn't settle from docs or schema. The live runs on 4 Dec 2026 answered three of them.
1. ~~Can a **project token** run both mutations?~~ **Answered: yes.** `serviceInstanceDeployV2` and `deploymentRemove` both succeeded with a project token (DEPLOY.md Part 8).
2. Which **rate-limit headers and values** does the live API return? *Still open:* not observed live. The code reads `X-RateLimit-*` and `Retry-After` as documented.
3. ~~Is `Deployment.instances { status }` populated live?~~ **Answered: yes.** The live Details tab shows the container as RUNNING.
4. ~~How long do Start → Active and Stop → Removed take?~~ **Answered:** about 20–30s to Active (built from GitHub source) and about 35s to Removed.
5. Is there, or could there be, an **idempotency key** on deploy mutations? That is the only real fix for duplicate deployments after an unclear write.
6. Does a GraphQL error inside an HTTP 200 on a mutation ever mean "partially applied"? The app treats it as a definite rejection.

## Notes

### Demonstrated (locally, with evidence in TESTING.md)
- Every GraphQL document is valid against Railway's published schema (from `railwayapp/cli`), with no deprecated fields (`schema.test.ts`).
- The full lifecycle, ambiguous writes, 429 handling, stale-data blocking, auth, revocation across restarts and body limits are covered: 159 unit/integration tests and 9 browser tests.
- The token never appears in the client bundle, pages, API responses or logs (bundle scan, plus a production-style run from a fresh clone).

### Observed live (4 Dec 2026, DEPLOY.md Part 8)
- Remove goes `REMOVING` → `REMOVED`, and the service and its configuration survive.
- `serviceInstanceDeployV2` deploys the service's configured source again, with a new deployment ID.

### Assumed (each one is checked by a named step)
- The controller runs as one replica. *DEPLOY Part 7 sets it.*
- `X-Real-IP` is set by Railway's edge. *Railway docs; it only affects the login throttle key.*

### Known limits (deliberate)
- Single replica.
- An unconfirmed write is forgotten on restart (the UI then shows Railway's state).
- A restart signs you out.
- The CSP keeps `'unsafe-inline'` scripts (Next.js bootstrap).
- Statuses shorter than a poll interval may not appear.
- No build cancel.

Detailed rationale per decision: [ENGINEERING-DECISIONS.md](ENGINEERING-DECISIONS.md).
