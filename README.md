# Railway Control

Start and stop one container on Railway through its public GraphQL API, and see only what Railway actually reports while it happens.

*An independent take-home for Railway's Senior Full-Stack Engineer (Product) role. Not an official Railway product; no Railway code, logo or assets are used.*

**Live on Railway:** https://railway-control-production-3005888e.up.railway.app (owner sign-in). Read, Stop, Start and Restart were run against a real container on 4 Dec 2026, twice (before and after the final UI pass), and matched Railway's dashboard by deployment ID: [docs/DEPLOY.md, Part 8](docs/DEPLOY.md#live-run-observed-4-dec-2026-hobby-plan-project-token).

![Live: running on Railway after a Start from this app](docs/screenshots/live/LIVE-06-running-after-start.jpg)

<sub>**Live**, real Railway (the green "Live" badge): a Start from this app went Requested → Accepted by Railway (+1s) → Confirmed (+21s), deployment `007da5fe`.</sub>

## What it does

- **Start** calls `serviceInstanceDeployV2` and follows the deployment ID it returns until Railway reports it Active, Failed or Crashed.
- **Stop** calls `deploymentRemove` on the deployment you confirmed. Railway reports Removing, then Removed. The service, its variables and its domain are kept, so Start brings up a fresh deployment of the same image.
- **No guessing.** A mutation that returned is never shown as "running". A request with no clear answer is never retried and never assumed to have failed: the app waits for evidence or for your decision (see [ERD](docs/ERD.md)).

| | |
|---|---|
| ![Live: the Stop dialog names the deployment Railway shows as Active](docs/screenshots/live/LIVE-02-stop-confirmation.jpg) | ![Live: stopping, accepted by Railway, confirming](docs/screenshots/live/LIVE-03-stopping.jpg) |
| **Live.** Stop names the exact deployment it removes. | **Live.** Accepted by Railway is not the same as done: the app waits for Railway to report Removed. |
| ![Simulated: a start with no clear answer asks the owner](docs/screenshots/simulated/14-error-start-not-confirmed.png) | ![Simulated: a failed deployment with the next step](docs/screenshots/simulated/11-error-start-failed.png) |
| **Simulated** (Mock mode banner). A start with no clear answer is never retried; the owner decides. | **Simulated.** A failed deployment says what happened and what to do next. |

All screens: live in [`docs/screenshots/live/`](docs/screenshots/live), simulated failure states in [`docs/screenshots/simulated/`](docs/screenshots/simulated). The previous design is in `docs/screenshots/before-refinement/`.

## Run it locally (mock mode, about 2 minutes)

Requires Node 22.

```bash
npm install
```

Create `.env.local` next to `package.json`:

```
RAILWAY_MODE=mock
OWNER_PASSPHRASE=local-demo-passphrase
SESSION_SECRET=local-demo-session-secret-0123456789abcdef
```

```bash
npm run dev          # http://localhost:3000, sign in with local-demo-passphrase
```

- **Other scenarios:** add `MOCK_SCENARIO=fail | crash | restarting | slow | lost-start | late-start` to `.env.local` and restart.
- **Mock mode** simulates Railway in-process behind the same GraphQL transport, so everything except the HTTP call is the real code. It refuses to run on Railway.
- **Live mode and deployment:** see **[docs/DEPLOY.md](docs/DEPLOY.md)**.

## Test it

```bash
npm run check        # typecheck · lint · 159 unit/integration tests · production build · client-bundle secret scan
npm run e2e          # 9 Playwright browser tests (set CHROME_PATH if Chrome isn't found)
npm run check:live-read   # read-only check against the real API (needs the CONTROL_* variables; DEPLOY.md Part 5)
```

## Configuration

| Variable | Needed | Purpose |
|---|---|---|
| `OWNER_PASSPHRASE` | always | Sign-in passphrase, at least 12 characters |
| `SESSION_SECRET` | always | Cookie HMAC key, at least 32 characters |
| `RAILWAY_MODE` | | `live` (default) or `mock` |
| `CONTROL_PROJECT_ID`, `CONTROL_ENVIRONMENT_ID`, `CONTROL_SERVICE_ID` | live | The one target service. Named `CONTROL_*` because Railway injects `RAILWAY_*` into every service. |
| `CONTROL_RAILWAY_TOKEN` | live | Project token for the target environment. Server-only. |
| `CONTROL_RAILWAY_TOKEN_KIND` | | `project` (default, `Project-Access-Token` header) or `workspace` (`Bearer`) |
| `RAILWAY_GRAPHQL_URL` | | Defaults to `https://backboard.railway.com/graphql/v2`. The token is sent here, so leave it unset. |
| `MOCK_SCENARIO` | | Mock mode only |

## Where to find what

| Question | Document |
|---|---|
| Why does this exist, what was decided, and what's still open? | **[docs/ERD.md](docs/ERD.md)**: start here |
| How does it work: files, the Start/Stop flow, API failures, security boundary? | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Why each decision, with the alternatives considered | [docs/ENGINEERING-DECISIONS.md](docs/ENGINEERING-DECISIONS.md) |
| How do I deploy it and validate it live? | [docs/DEPLOY.md](docs/DEPLOY.md) |
| What's tested, and the latest results | [docs/TESTING.md](docs/TESTING.md) |
| Railway API facts and their sources | [docs/RAILWAY-RESEARCH.md](docs/RAILWAY-RESEARCH.md) |
| UI rationale, and the values measured from Railway's dashboard | [docs/UI-DESIGN.md](docs/UI-DESIGN.md) · [docs/RAILWAY-UI-TOKENS.md](docs/RAILWAY-UI-TOKENS.md) |
| The interview walkthrough and hard questions | [docs/INTERVIEW-PREP.md](docs/INTERVIEW-PREP.md) |

```
src/
  domain/      status.ts · phase.ts · rail.ts · types.ts            pure: no I/O, no React
  server/      controller.ts · config.ts · session.ts · http.ts · command.ts · runtime.ts
    railway/   transport.ts · client.ts · operations.ts · mock.ts
  app/         page.tsx · login/ · api/{state,container,session,health}/route.ts
  components/  ControlPanel · useControlState · presentation.ts (pure UI rules)
    control/   TopBar · Shell · ServiceNode · ServicePanel · Deployments · Activity · Inspector · Lifecycle · StopDialog
    ui/        Button · StatusPill · RawStatus · Callout · CopyId · Time
tests/  e2e/  scripts/  schema/ (Railway's GraphQL schema, validated against in tests)
```

## Limitations

These are deliberate for one owner, one service and one replica. The ERD says what changes beyond that.
- **One replica only.** Locks and the pending write live in memory.
- **A restart forgets an unconfirmed write and signs you out.**
- **At most one app-initiated write per click, not exactly-once.** Railway documents no idempotency key.
- **Live behaviour is unverified until DEPLOY.md Part 8 runs:** token scopes, rate-limit headers, real timings.
