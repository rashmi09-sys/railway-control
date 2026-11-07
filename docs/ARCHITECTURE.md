# Architecture

One Next.js app, one process, no database. About 2,000 lines of TypeScript (excluding comments and blank lines) and 590 of CSS, in four layers: transport, domain operations, coordination, UI. The one file worth reading first is `src/server/controller.ts`.

```
 Browser                                  This app (one Railway service, 1 replica)                 Railway
 ───────                                  ──────────────────────────────────────────                ───────
 ControlPanel ──┐                          app/api/state      GET  ─┐
 useControlState│  fetch, same-origin      app/api/container  POST ─┤   guardMutation
   · polls at   ├─ cookie (HttpOnly,  ───▶ app/api/session    POST ─┘   (session + Origin)
     nextPollMs │   SameSite=Strict)                │
   · drops stale│                                   ▼
     responses  │                          server/controller.ts  ◀── the one stateful object
   · one action │                            · read cache (2.5s) + single in-flight read
     in flight  │                            · write lock + pending operation
                │                            · reconcile ambiguous writes
                │                            · timeline + audit ring buffer
                │                                   │ derivePhase()  (domain/phase.ts, pure)
                │                                   ▼
                │                          server/railway/operations.ts  4 fixed GraphQL documents + parsers
                │                          server/railway/client.ts      errors → typed RailwayApiError
                │                          server/railway/transport.ts   fetch + Project-Access-Token ──────▶ backboard.railway.com
                │                                     (or mock.ts in RAILWAY_MODE=mock)                   /graphql/v2
                ◀── ControlState JSON (no secrets, by construction)
```

## The server/client boundary

The browser can do exactly five things: read state, start, stop with a confirmed deployment ID, record an owner decision on an unconfirmed request (`acknowledge`, which sends nothing to Railway), and sign in or out. It never sends GraphQL, project/service IDs, or images. Those come from server config. `import "server-only"` makes any accidental client import of server modules a build error. `npm run check:bundle` then greps the shipped JavaScript for the auth header name, the API host, the operation names and the token value.

## GraphQL operations

Every document is validated against Railway's schema in `tests/schema.test.ts`.

| Operation | Kind | Used for |
|---|---|---|
| `ControlState` | query | `serviceInstance { serviceName source.image domains activeDeployments }` plus the 10 most recent `deployments`, in one request per poll |
| `ControlNames` | query | Project and environment names, fetched once. Failure is tolerated, because a narrow token might not read them. |
| `ControlStart` | mutation | `serviceInstanceDeployV2(environmentId, serviceId): String!`. Returns the new deployment ID, which we track. |
| `ControlStop` | mutation | `deploymentRemove(id): Boolean!` on the deployment the user confirmed |

`activeDeployments` is merged into the recent list because the deployment actually serving might be older than the 10 most recent (for example, after several failed attempts).

## State transitions

What the user sees is a pure function, `derivePhase(observation, pending)`:

```
                 Start (mutation accepted)
   stopped ─────────────────────────────▶ starting ──SUCCESS──▶ running
     ▲  ▲   "Start requested" until the     │  INITIALIZING/QUEUED/   │
     │  │   returned ID is listed           │  BUILDING/DEPLOYING…    │ Stop (confirmed,
     │  │                                   │                         │ mutation accepted)
     │  └──── start again ◀── failed ◀──FAILED                        ▼
     │                    ◀── crashed ◀──CRASHED (after running)   stopping
     │                                                      "Stop requested" → REMOVING
     └───────────────────────────────── REMOVED ◀───────────────────┘

   Any write that gets no clear answer ──▶ reconciling (Start and Stop blocked, never retried)
        ├─ a read shows evidence (new deployment ID / target REMOVING) ──▶ track it as accepted
        ├─ no evidence yet ──▶ keep blocking; after 20s the wording changes to
        │                      "not confirmed" and the owner is offered a decision
        └─ owner chooses "Allow actions again" (only after a fresh read, only for
           that operation) ──▶ actions return; the app keeps watching and logs a late arrival
   Time passing never turns "not seen" into "failed".
```

Rules that keep the UI honest:

1. **A pending operation can only add caution.** It can show "requested" and block actions. It can never produce *Running* or *Stopped*; only a Railway status can.
2. **Pending resolves only on reads that started after the write returned.** Each write bumps an epoch. A read that began earlier can't see the write's effect, so it isn't allowed to conclude anything about it.
3. **Before every write, read fresh and re-derive.** The browser's view might be stale. The server decides from Railway's current answer and returns 409 with the current state if the action no longer makes sense.
4. **Stop carries the deployment ID the user confirmed.** If something else is running now, we refuse rather than stop the wrong thing.
5. **No timeouts on conclusions.** `derivePhase` takes `now` only to decide *when to ask the owner*. It never uses it to decide what happened (`DECISION_AFTER_MS` in `domain/phase.ts`).

## API budget

Railway documents 100 requests/hour on Free and 1,000 on Hobby, plus 10 requests/second on Hobby, with HTTP 429 and `Retry-After` when exceeded. Polling is shaped by the limit Railway actually reports:

- Reads are cached for 2.5s and coalesced: any number of tabs produce at most one upstream request per window.
- The server suggests `nextPollMs`:
  - 3s during a transition;
  - at rest, `max(20s, 1h ÷ (20% × X-RateLimit-Limit))`, which is 20s on Hobby and 3 minutes on Free;
  - 10s and 2 minutes respectively when under 10% of the window remains;
  - *until `Retry-After`* after a 429.
- The browser stops polling while the tab is hidden and resumes immediately when it's visible again.
- On Hobby, one tab at rest is about 180 requests/hour, and a full start→stop cycle adds about 30. With no tab open it makes zero, because nothing polls in the background.
- The first read after boot logs the raw rate-limit headers (`{"evt":"rate_limit_headers"}`). `X-RateLimit-Reset`'s format isn't documented, so it's logged, not parsed.

## Trade-offs

| Chose | Over | Because |
|---|---|---|
| In-memory lock and pending op | Redis/Postgres | One replica (Railway's default, confirmed in service settings during deploy). Cross-process safety comes from "read fresh, refuse if busy" before every write; see Limitations. |
| Dashboard settings for healthcheck and replicas | `railway.json` / `.railway/railway.ts` | Railway deprecated `railway.json`: new services can't opt in, and it stops being read on 2026-12-01. Its replacement is applied by the Railway CLI, not on deploy, and adds an npm dependency. Two dashboard fields are simpler and can't silently be ignored. |
| Polling | GraphQL subscriptions (`deployment(id)` exists) | A subscription needs a long-lived websocket from server to Railway, plus a fan-out channel to browsers. Polling at 3s is indistinguishable for a minute-long deploy and is far easier to make correct. |
| Hand-written response parsers | GraphQL codegen | Four documents. Codegen would add a build step and more dependencies than application code. Instead, documents are validated against the real schema in tests. |
| Passphrase and HMAC cookie | Railway OAuth | Single owner. A half-built OAuth flow would be less secure than a well-built passphrase. |
| Plain CSS with tokens | Tailwind or a component kit | One screen. About 590 lines of CSS that read top to bottom. |

## Limitations

- **One process.** Two replicas would each have their own lock. Reconciliation narrows the race, but two simultaneous Starts on two replicas could still both pass the "is anything running?" check. The fix, if it ever mattered, is a lock in a shared store (a Postgres advisory lock), not more cleverness here.
- **The audit trail lives in memory.** It survives page reloads but not restarts. Structured `{"evt":"audit"}` lines in Railway's logs are the durable copy.
- **The timeline only shows observed statuses.** A status that lasts less than a poll interval doesn't appear. This is deliberate and noted under the rail.
- **Reachability means this server can reach the domain**, not that it's reachable from everywhere.
- **No cancel for an in-progress build.** Stop is offered only for Active, Sleeping or Crashed deployments.
- **A restart forgets an unconfirmed write.** The pending operation is in memory. After a restart, the app shows what Railway reports, which includes any deployment the lost request created, but it no longer knows a request was in doubt.
- **Not verified against the live API yet.** The schema snapshot is Railway's own from 2026-09-28. `npm run check:live-read` checks the live read path before deploying, and DEPLOY.md Part 8 checks the writes.
