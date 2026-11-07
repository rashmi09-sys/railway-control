# Decisions

Eight decisions that shaped the app, each with what was considered and why it lost.

## 1. Stop means `deploymentRemove`, not `deploymentStop`

Both mutations exist, and both are on the Manage Deployments docs page. *An earlier version of this file said `deploymentStop` wasn't documented; that was wrong.* I chose **Remove** for three reasons:

- Its end state is observable: the deployments reference says removed deployments go `Removing` → `Removed`.
- It's what Railway's own `railway down` calls (`src/commands/down.rs`).
- The Deployment Actions docs describe Remove as stopping further usage of the deployment, which is the "spin down" the assignment asks for.

**Stop** has no status of its own in the schema, only a `deploymentStopped` boolean. Reports say the status stays `SUCCESS`, and no resume path is documented. *Trade-off accepted:* Remove means every Start is a fresh deployment, which is slower than resuming a stopped one might be. *Rejected:* scale-to-zero (`numReplicas: 0`), which isn't a documented stop and changes service config; `sleepApplication`, a config toggle that wakes on traffic; `serviceDelete`, which is destructive.

## 2. Start means `serviceInstanceDeployV2` and tracks the returned ID

V2 returns the new deployment's ID. That turns "is it up yet?" from guessing which deployment is newest into following one specific deployment, which is what makes honest status possible. *Rejected:* `serviceInstanceDeploy` (V1 returns only `Boolean`), and `deploymentRedeploy` on the last removed deployment (depends on history retention and `canRedeploy`).

## 3. An unclear write is never retried, and never assumed to have failed

A timed-out `serviceInstanceDeployV2` may already have created a deployment, so retrying could create two. Waiting a fixed time and then calling it failed has the same flaw: Railway might list the deployment at second 31. *An earlier version did exactly that: it cleared after 30 seconds. An audit before submission caught it.*

What happens now:

1. The write is recorded as **unconfirmed**, and Start and Stop are blocked.
2. Every later read looks for evidence: a deployment ID that didn't exist before the write, or the stopped deployment beginning to remove. If found, the app tracks it as accepted.
3. Time passing only changes the wording. After 20 seconds with no evidence, the owner is told plainly that Railway hasn't listed anything, that this doesn't prove failure, and to check the dashboard. They're offered **Allow actions again**.
4. That decision applies only to the operation they were shown, and only if a fresh read still finds no evidence. Otherwise it's refused with 409. It's recorded in the activity log.
5. After that, the app keeps watching. If the deployment turns up, the log says so, and Start is blocked again because Railway now shows it in progress.

The same rule covers accepted operations that stall. If Railway returned an ID but never lists it within 60 seconds, or accepted a stop but the deployment is still active after 2 minutes, the owner is offered the same decision. Nothing clears itself.

A **write epoch** stops a read that began before the write returned from resolving it. That read can't know about the write.

## 4. State lives on the server; the browser renders it

The browser never computes "is it running?". It renders `ControlState`, and its only state of its own is "a request is on the wire". That means a reload, a second tab or a new device all show the same thing, and optimistic UI can't drift from reality. The cost is a round trip before the UI reacts, which is about 150ms and invisible next to a deploy measured in tens of seconds.

## 5. Bounded, shared, rate-limit-aware polling, not subscriptions

Railway documents 100 requests/hour on Free and 1,000 on Hobby. All tabs share one read every 2.5 seconds or less. Polling runs every 3 seconds during a transition. At rest the interval is sized from the `X-RateLimit-Limit` Railway actually returns, so at-rest polling uses at most 20% of the hour: 20s on Hobby, 3 minutes on Free. It slows further when under 10% of the window remains, stops while the tab is hidden, and stops completely on 429 until `Retry-After`. Subscriptions exist (`deployment(id)`), but they would need a long-lived server websocket plus a fan-out channel to browsers, for transitions that last about a minute.

## 6. A narrow, fixed command surface

`POST /api/container` accepts exactly `{action:"start"}`, `{action:"stop", deploymentId:<uuid>}`, or `{action:"acknowledge", operationId:<uuid>}` (an owner decision; it sends nothing to Railway). Extra keys are rejected. Project, environment and service IDs come only from server config. There is no generic GraphQL proxy, so a stolen session can start or stop one container and nothing else.

## 7. Single-owner auth: passphrase → HMAC cookie, plus an Origin check

No user table, no session store, no dependency. The cookie is HttpOnly and SameSite=Strict, expires in 12 hours, and is compared in constant time. State-changing routes also require a same-origin `Origin` header, as defence in depth against CSRF. Login has a global failure throttle. *Rejected:* Railway OAuth, which is the right answer for a multi-tenant product and the wrong amount of surface for a take-home.

## 8. Mock mode speaks GraphQL over the same transport

`RAILWAY_MODE=mock` swaps only the transport. The client, parsers, coordinator and UI run unchanged, so local development and browser tests exercise the real code paths. Mock mode is labelled on every screen, disables the dashboard link, and is **refused at startup when `RAILWAY_ENVIRONMENT_ID` is present**, so it can't run on Railway.

## Deliberately left out

Logs, metrics, multiple services, image selection, a database, websockets, codegen, a component library, Railway OAuth, and a "cancel build" action. Each is a reasonable feature; none makes start/stop more trustworthy.
