# Railway Control

Start and stop one container on Railway through its public GraphQL API, and see what Railway actually reports while it happens.

*An independent take-home for Railway's Senior Full-Stack Engineer (Product) role. Not an official Railway product; no Railway code, assets or branding are used.*

![Running state](docs/screenshots/current/d05-running.png)

<sub>All screenshots are of the real UI in **mock mode**: Railway is simulated, as the banner says. They are not evidence of a live deployment. Live-mode screenshots will replace them once DEPLOY.md Part 8 has been run.</sub>

## What it does

- **Start** calls `serviceInstanceDeployV2`, which deploys the service's pinned image and returns a deployment ID. The app tracks *that* deployment until Railway reports it Active, Failed or Crashed.
- **Stop** calls `deploymentRemove` on the deployment you confirmed in a dialog. Railway tears it down and reports Removed.
- **Stop is not delete.** The service, its variables, image and domain are untouched. Start brings up a fresh deployment of the same image.

The interface keeps three things apart: *Railway accepted the request*, *Railway reports the deployment active*, and *the public URL answers*. A mutation returning successfully is never shown as the container being up.

| | |
|---|---|
| ![Deploying: progress track, Start unavailable with the reason](docs/screenshots/current/d04-deploying.png) | ![Confirm stop: the exact deployment](docs/screenshots/current/d06-confirm-stop.png) |
| ![Start not confirmed: owner decision with risk](docs/screenshots/current/d10b-decision.png) | ![Token rejected: last known state, actions blocked, Try again](docs/screenshots/current/d11-unauthorized.png) |
| ![Restarting: SUCCESS but the container is crash-looping](docs/screenshots/current/d18-restarting.png) | ![Phone, deploying](docs/screenshots/current/m04-deploying.png) |

Every state has its own screenshot in [`docs/screenshots/current/`](docs/screenshots/current), at desktop and phone sizes (38, plus 1024px and 1600px layout checks). The look follows Railway's dashboard, using values measured from the live product ([docs/RAILWAY-UI-TOKENS.md](docs/RAILWAY-UI-TOKENS.md)). The previous design is in [`previous/`](docs/screenshots/previous), and `compare-*.png` puts the two side by side. Why each change was made: [docs/UI-DESIGN.md](docs/UI-DESIGN.md).

## Quick start (local, mock mode)

```bash
npm install
cp .env.example .env.local     # then set:
#   RAILWAY_MODE=mock
#   OWNER_PASSPHRASE=<anything ≥ 12 chars>
#   SESSION_SECRET=<openssl rand -base64 48>
npm run dev
```

Mock mode simulates Railway in-process over the same GraphQL interface, so every layer except the HTTP call runs for real. Use `MOCK_SCENARIO=fail | crash | slow | lost-start | late-start` to see failure and unclear-write paths. Mock mode refuses to start on Railway.

For live mode and deployment, follow **[docs/DEPLOY.md](docs/DEPLOY.md)**.

## Configuration

| Variable | Required | Purpose |
|---|---|---|
| `RAILWAY_MODE` | | `live` (default) or `mock` |
| `CONTROL_PROJECT_ID` / `CONTROL_ENVIRONMENT_ID` / `CONTROL_SERVICE_ID` | live | The one target service. Named `CONTROL_*` because Railway injects `RAILWAY_PROJECT_ID` and similar into every service. |
| `CONTROL_RAILWAY_TOKEN` | live | Project token for the target environment. Server-only. |
| `CONTROL_RAILWAY_TOKEN_KIND` | | `project` (default, `Project-Access-Token` header) or `workspace` (`Bearer`) |
| `OWNER_PASSPHRASE` | ✓ | Sign-in passphrase (≥ 12 chars) |
| `SESSION_SECRET` | ✓ | Cookie HMAC key (≥ 32 chars) |
| `RAILWAY_GRAPHQL_URL` | | Defaults to `https://backboard.railway.com/graphql/v2` |

## Architecture in one paragraph

The browser renders a `ControlState` it fetches from this app's server, and can ask for exactly two actions, plus an owner decision when a request's outcome is unknown. The server holds the one stateful object, `ContainerController`. It shares one Railway read across all tabs, reads fresh before every write, allows one write at a time, never retries a write whose outcome is unknown (it reconciles by reading instead), blocks actions while its data is stale, and backs off on 429s. A pure function, `derivePhase`, turns Railway's statuses into what you see. Details: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

```
src/
  domain/      status.ts · phase.ts · rail.ts · types.ts     pure, no I/O
  server/      controller.ts · config.ts · session.ts · http.ts · command.ts · runtime.ts
    railway/   transport.ts · client.ts · operations.ts · mock.ts
  app/         page.tsx · login/ · api/{state,container,session,health}
  components/  ControlPanel · useControlState · presentation (pure UI rules)
    control/   TopBar · Shell · ServiceNode · ServicePanel (tabs) · Deployments · Activity · Inspector · Lifecycle · StopDialog
    ui/        Button · StatusPill · RawStatus · Callout · CopyId · Time   (tokens in app/globals.css, measured from Railway)
tests/         152 unit/integration tests     e2e/  9 Playwright tests
scripts/       check-bundle-secrets.mjs · live-read-check.mjs (read-only live API check)
schema/        Railway's GraphQL schema (validated against in tests)
```

## Requirements compliance

| Assignment requirement | How it's met | Evidence | Status |
|---|---|---|---|
| Spin **up** a container using the GQL API | `serviceInstanceDeployV2` on a pinned-image service | `operations.ts`, schema-validated in `schema.test.ts`; lifecycle in `controller.test.ts` | ✅ local · ⏳ live |
| Spin **down** a container using the GQL API | `deploymentRemove` on the active deployment | same | ✅ local · ⏳ live |
| Has a UI, not just a backend | Railway-style workspace: a canvas node and a service panel with Deployments / Activity / Details tabs, a stage track, inspectable activity, and a confirm dialog naming the exact deployment | Screenshots above (38 states); 9 Playwright tests | ✅ |
| Deployed on Railway before the interview | Builds with Railway's default builder (Railpack, Node 22.x from `engines`); healthcheck and replica count set in service settings; beginner runbook | `docs/DEPLOY.md` | ⏳ needs your Railway account |
| Code reviewable in the interview | Small layered app, docs, walkthrough plan | `docs/INTERVIEW-PREP.md` | ✅ |

| Brief requirement | Evidence |
|---|---|
| Real states, not success-on-200 | `phase.test.ts` "a pending write can add caution but never invent state" |
| Token never exposed | `check:bundle` + redaction tests (`client.test.ts`, `controller.test.ts`) |
| Protected mutations + CSRF | `routes.test.ts` (401/403/400/413/415), e2e "is not usable without signing in" and "security headers…" |
| Stale data never offers an action | `controller.test.ts` "while reads fail, the server stops offering Start/Stop" and the 429 test; fixtures in the screenshots mirror the server contract |
| Ambiguous writes never retried, never assumed failed | `controller.test.ts` "ambiguous writes…" (7 tests) + e2e "an unconfirmed start…" |
| Unavailable actions are unmistakable and accessible | e2e: `aria-disabled`, focusable, described, inert; hatched style in screenshots |
| Matches Railway's current schema and docs | `schema.test.ts` (validity + no deprecated fields) and the dated source table in docs/TESTING.md |
| Rate limits respected | `controller.test.ts` 429 test; polling budget in ARCHITECTURE.md |
| Accessible and responsive | Native `<dialog>`, skip link and keyboard e2e, 360px no-overflow e2e, reduced-motion e2e, status text never relies on colour alone, AA contrast on the dark tokens |
| Typecheck, lint, test and build pass | `npm run check`. Results in [docs/TESTING.md](docs/TESTING.md) |

## Limitations

- **Single process.** Locking and pending state are in memory, so the service must run **1 replica** (Railway's default; DEPLOY.md Part 7 has you confirm it). Two replicas could race on simultaneous starts.
- **In-memory state is lost on restart:** the activity list and an unconfirmed write. Railway's logs hold the durable `{"evt":"audit"}` lines.
- **A restart or redeploy signs you out.** Sessions are bound to the server process, so a signed-out cookie can never work again after a restart.
- **CSP allows inline scripts**, because Next's App Router inlines its bootstrap. No third-party script and no user HTML is rendered, and `connect-src 'self'` limits what injected script could reach.
- **At most one app-initiated write per click, not exactly-once.** Railway documents no idempotency key for these mutations.
- **Statuses shorter than a poll interval (3s) don't appear on the timeline.** This is stated under the timeline.
- **"Responding" means this server reached the URL**, not that it's reachable from every network.
- **No cancel for an in-progress build.**
- **Not yet verified against the live API.** Static checks against Railway's schema, CLI and docs pass. Whether a project token can run both mutations, the real rate-limit header values, and real timings are still pending (docs/TESTING.md → Live evidence).
- **A restart forgets an unconfirmed write.** The UI then shows Railway's state, which includes anything the lost request created, but no longer flags the doubt.
- **The dashboard's "Completed" status** (process exited 0) has no value in the API's `DeploymentStatus` enum, so how the API reports it is unverified. whoami doesn't exit on its own.

## Docs

[Railway research](docs/RAILWAY-RESEARCH.md) · [Product study](docs/RAILWAY-PRODUCT-STUDY.md) · [Measured UI tokens](docs/RAILWAY-UI-TOKENS.md) · [UI design](docs/UI-DESIGN.md) · [Engineering requirements](docs/ENGINEERING-REQUIREMENTS.md) · [Architecture](docs/ARCHITECTURE.md) · [Engineering decisions](docs/ENGINEERING-DECISIONS.md) · [Testing](docs/TESTING.md) · [Deploy runbook](docs/DEPLOY.md) · [Interview prep](docs/INTERVIEW-PREP.md)
