# Deploy runbook

Every step here creates or changes real Railway resources. **Nothing in this file has been run yet.** Steps are ordered so that read-only checks come before anything that starts, stops or deploys.

Two Railway projects, deliberately separate:

| Project | Contains | Why separate |
|---|---|---|
| `control-sandbox` | The **target**: one service running `traefik/whoami:v1.12.0` | The token this app holds can only touch this project's environment. |
| `railway-control-app` | **This app** (Next.js, deployed from GitHub) | The app can never stop or redeploy itself, and its own deployments never show up in the target's history. |

Expected cost: one tiny Go container while running, plus the app. No volumes, no databases. Cents per day on Hobby.

---

## 1. Create the disposable target project

1. Railway dashboard → **New Project** → **Empty Project**. Rename it `control-sandbox`.
2. In the project: **Create** → **Docker Image** → enter exactly `traefik/whoami:v1.12.0`.
   *(Tag verified to exist in the `traefik/whoami` GitHub releases on 2026-11-07. Confirm it on Docker Hub before using it.)*
3. Open the new service and rename it `hello-container`.
4. **Variables** → add `WHOAMI_PORT_NUMBER` = `8080`.
5. **Settings → Deploy → Healthcheck Path** → `/health`. (whoami serves this path. It makes `SUCCESS` mean the healthcheck passed, not just that the process started.)
6. **Settings → Networking → Generate Domain** → target port `8080`.
7. Railway deploys it automatically. Wait for **Active**, open the domain, and check you see whoami's plain-text output.
8. Optional: open the deployment's ⋯ menu → **Remove**, so the app starts from *Stopped*. The service and its settings remain.

## 2. Collect the three IDs

All three are UUIDs.

| Variable | Where to find it |
|---|---|
| `CONTROL_PROJECT_ID` | Project **Settings → General**, or the `/project/<id>` part of the URL |
| `CONTROL_ENVIRONMENT_ID` | The `environmentId=<id>` query parameter in the URL while viewing the service, or **Settings → Environments** |
| `CONTROL_SERVICE_ID` | The `/service/<id>` part of the URL when the service is open, or **⌘K → Copy Service ID** |

## 3. Create a project token (least privilege)

1. `control-sandbox` → **Settings → Tokens** → **Create token**.
2. Pick the environment (`production`). Name it `railway-control`.
3. Copy it once into your password manager. **Do not paste it into chat, a commit, or a screenshot.**

A project token is scoped to one environment of one project and is sent as `Project-Access-Token`. It is the narrowest token Railway offers.

## 4. Read-only token check (spike step 1)

This command sends one GraphQL *query*. It changes nothing, and it records the real rate-limit headers.

```bash
export RC_TOKEN='paste-token-here'        # stays in your shell
export RC_ENV='<environment id>' RC_SVC='<service id>' RC_PROJ='<project id>'

curl -sS -i https://backboard.railway.com/graphql/v2 \
  -H "Project-Access-Token: $RC_TOKEN" -H 'Content-Type: application/json' \
  -d "{\"query\":\"query(\$s:String!,\$e:String!,\$p:String!){serviceInstance(serviceId:\$s,environmentId:\$e){serviceName source{image}} deployments(first:3,input:{projectId:\$p,environmentId:\$e,serviceId:\$s}){edges{node{id status}}}}\",\"variables\":{\"s\":\"$RC_SVC\",\"e\":\"$RC_ENV\",\"p\":\"$RC_PROJ\"}}"
```

`-i` prints the response headers above the JSON body.

Expected: `HTTP/2 200`, `x-ratelimit-*` headers, and JSON with `"serviceName":"hello-container"` and no `errors`. Record the header values in `docs/TESTING.md`.

- If you get `Not Authorized`, the token is for a different environment, or project tokens can't read this. Try the fallback in step 6.
- If `project(id)` fails in the app for a project token, it still works. The header just shows IDs instead of names.

## 5. Push the code to GitHub

```bash
cd railway-control
git remote add origin git@github.com:<you>/railway-control.git
git push -u origin main
```

The repo can be public or private. If private, add the interviewers as collaborators.

`.env` is git-ignored. Run `git ls-files | grep -i env` and confirm only `.env.example` is listed.

## 6. Deploy the app on Railway

1. **New Project** → **Deploy from GitHub repo** → pick `railway-control`. Rename the project `railway-control-app`.
   Railway reads `railway.json`: Railpack build, `npm start`, healthcheck `/api/health`, 1 replica.
2. **Variables** → **Raw Editor**, paste and fill in:

   ```
   RAILWAY_MODE=live
   CONTROL_PROJECT_ID=<from step 2>
   CONTROL_ENVIRONMENT_ID=<from step 2>
   CONTROL_SERVICE_ID=<from step 2>
   CONTROL_RAILWAY_TOKEN=<from step 3>
   CONTROL_RAILWAY_TOKEN_KIND=project
   OWNER_PASSPHRASE=<openssl rand -base64 24>
   SESSION_SECRET=<openssl rand -base64 48>
   ```

   If your plan offers **sealed variables**, seal `CONTROL_RAILWAY_TOKEN`, `OWNER_PASSPHRASE` and `SESSION_SECRET`. Sealed values can't be read back from the dashboard.

   *Fallback only if step 4 showed project tokens can't operate the service:* use a **workspace** token and set `CONTROL_RAILWAY_TOKEN_KIND=workspace`. Note this in DECISIONS.md; it's broader access.
3. **Settings → Networking → Generate Domain**. The app listens on Railway's injected `PORT`.
4. Wait for **Active**. Then run `curl https://<app-domain>/api/health` and expect `{"ok":true}`.

## 7. Live verification (spike steps 2–6 and acceptance tests)

Do these in order, and tick each one in `docs/TESTING.md` with the time you observed it.

| # | Check | How |
|---|---|---|
| AT1 | Protected | In a private window, `/` redirects to `/login`. `curl -X POST https://<app>/api/container -H 'Origin: https://<app>' -d '{"action":"start"}'` returns **401**. |
| AT9 | No token leak | `curl -s https://<app>/ \| grep -c "$RC_TOKEN"` prints **0**. DevTools → Network: no response contains the token. |
| AT2 | Start | Sign in, press **Start container**. The rail shows Requested → Initializing/Deploying → Active, and *Running* appears only once Railway shows the deployment Active. |
| AT5 | One request | DevTools → Network: exactly one `POST /api/container` per click, even on a double-click. |
| AT8 | Reload mid-start | Reload during *Deploying*; the page resumes in the same state. |
| F5 | Reachable | *Public URL* shows **Responding (HTTP 200)**. Open the whoami domain yourself and compare. |
| AT3 | Stop | **Stop container** → confirm → Removing → *Stopped*. In the Railway dashboard, the **service still exists** with its variables and domain, and the deployment shows Removed. |
| AT4 | Start again | **Start container** brings up a *new* deployment ID that reaches Active. |
| spike 5 | `deploymentStop`, observe only | Optional. Leave it for the interview discussion; don't add it to the app. |
| logs | Clean logs | App service → **Logs**: audit lines (`"evt":"audit"`) with no token, and no unhandled errors. |

When you're done, stop the target from the app to keep costs at zero. After the interview, delete both projects.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| "This app isn't configured yet" | A variable is missing or malformed. The message names it. |
| Unauthorized banner | Token revoked, expired, or for another environment |
| Rate limit banner | Hobby allows 1,000 requests/hour. The app pauses until `Retry-After`. Close extra tabs. |
| *Running* but "Not responding" | Domain port mismatch (should be 8080), or the whoami port variable is missing |
| Healthcheck failing on the target | `/health` path or `WHOAMI_PORT_NUMBER` not set |
