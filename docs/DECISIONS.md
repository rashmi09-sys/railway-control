# Decisions

Eight decisions that shaped the app, each with what was considered and why it lost.

## 1. Stop means `deploymentRemove`, not `deploymentStop`

Both mutations exist in the schema. **Remove** is the documented dashboard action ("stops the running deployment, marks it REMOVED"). It is what Railway's own `railway down` calls (`src/commands/down.rs` in railwayapp/cli). Its end state, `REMOVING → REMOVED`, is observable. Community reports describe **Stop** as leaving the status at `SUCCESS` and flipping only `deploymentStopped`. Its public docs give no clear lifecycle or resume path. I picked the operation whose outcome I can verify. *Rejected:* scale-to-zero (`numReplicas: 0`), which isn't a documented stop mechanism and mutates service config; `sleepApplication`, a serverless config toggle that wakes on traffic; `serviceDelete`, which is destructive.

## 2. Start means `serviceInstanceDeployV2` and tracks the returned ID

V2 returns the new deployment's ID. That turns "is it up yet?" from guessing which deployment is newest into following one specific deployment, which is what makes honest status possible. *Rejected:* `serviceInstanceDeploy` (V1 returns only `Boolean`), and `deploymentRedeploy` on the last removed deployment (depends on history retention and `canRedeploy`).

## 3. Never retry a write; reconcile by reading

A timed-out `serviceInstanceDeployV2` may already have created a deployment. Retrying could create two. Instead the write is recorded as *unconfirmed*, all actions are blocked, and later reads answer the question. We look for a deployment ID that didn't exist before the write. If none appears within 30 seconds, we clear the pending state and let the user decide. A write epoch stops reads that started before the write returned from deciding anything about it.

## 4. State lives on the server; the browser renders it

The browser never computes "is it running?". It renders `ControlState`, and its only state of its own is "a request is on the wire". That means a reload, a second tab or a new device all show the same thing, and optimistic UI can't drift from reality. The cost is a round trip before the UI reacts, which is about 150ms and invisible next to a deploy measured in tens of seconds.

## 5. Bounded, server-coalesced polling, not subscriptions

Covered under trade-offs in ARCHITECTURE.md. The deciding factor was the 1,000 requests/hour Hobby limit: coalescing plus adaptive intervals keep one tab at about 180 requests/hour, and polling stops when the tab is hidden.

## 6. A narrow, fixed command surface

`POST /api/container` accepts exactly `{action:"start"}` or `{action:"stop", deploymentId:<uuid>}`. Extra keys are rejected. Project, environment and service IDs come only from server config. There is no generic GraphQL proxy, so a stolen session can start or stop one container and nothing else.

## 7. Single-owner auth: passphrase → HMAC cookie, plus an Origin check

No user table, no session store, no dependency. The cookie is HttpOnly and SameSite=Strict, expires in 12 hours, and is compared in constant time. State-changing routes also require a same-origin `Origin` header, as defence in depth against CSRF. Login has a global failure throttle. *Rejected:* Railway OAuth, which is the right answer for a multi-tenant product and the wrong amount of surface for a take-home.

## 8. Mock mode speaks GraphQL over the same transport

`RAILWAY_MODE=mock` swaps only the transport. The client, parsers, coordinator and UI run unchanged, so local development and browser tests exercise the real code paths. Mock mode is labelled on every screen, disables the dashboard link, and is **refused at startup when `RAILWAY_ENVIRONMENT_ID` is present**, so it can't run on Railway.

## Deliberately left out

Logs, metrics, multiple services, image selection, a database, websockets, codegen, a component library, Railway OAuth, and a "cancel build" action. Each is a reasonable feature; none makes start/stop more trustworthy.
