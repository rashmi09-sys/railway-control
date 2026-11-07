# Deploying Railway Control: step-by-step

This walkthrough takes you from nothing to a verified, Railway-hosted app. It assumes no prior Railway experience. Allow 45–60 minutes.

**Nothing in this file has been run by me (Claude).** My workspace cannot reach Railway, so every live result in TESTING.md stays *pending* until you record it. Dashboard button labels change over time. If a label here doesn't match exactly, look for the nearest equivalent, and note the difference in TESTING.md.

---

## 0. Before you start

**You need:**

- A Railway account. **Hobby plan recommended** (1,000 API requests/hour). The Free plan works, but its limit is 100/hour, so the app polls every 3 minutes when nothing is happening.
- A GitHub account, with Railway linked to it (Railway prompts you the first time you deploy from GitHub).
- On your computer: `git`, and Node.js 22+ (for the optional local check and the read-only API check).
- A password manager, or another safe place for two generated secrets and one Railway token.

**You'll create two Railway projects:**

```
control-sandbox          ← the TARGET. One tiny container (traefik/whoami) that the app starts and stops.
railway-control-app      ← THIS APP. Holds a token that can only touch control-sandbox.
```

Keeping them separate means the app can never stop itself, and its own deploys never appear in the target's history.

**Cost:** one small Go container while running, plus the app. No databases, no volumes.

**Three rules for the token, throughout:**

1. Never paste it into a chat, an issue, a commit or a screenshot.
2. Keep it only in your password manager, your shell for one command, and Railway's variable store.
3. If you think it leaked, delete it in Railway (project Settings → Tokens) and create a new one. Nothing else needs to change.

---

## 1. Optional: run it locally in mock mode (5 min)

This shows you the app before anything real exists. It simulates Railway inside the app process.

```bash
git clone railway-control.bundle railway-control     # or unzip railway-control.zip
cd railway-control
npm install
cat > .env.local <<'EOF'
RAILWAY_MODE=mock
OWNER_PASSPHRASE=local-demo-passphrase
SESSION_SECRET=local-demo-session-secret-0123456789abcdef
EOF
npm run dev
```

Open http://localhost:3000 and sign in with `local-demo-passphrase`. You'll see an amber **Mock mode** banner. To try failure paths, stop the server and start it with a scenario:

```bash
MOCK_SCENARIO=fail npm run dev          # deploy fails
MOCK_SCENARIO=lost-start npm run dev    # start times out and never arrives
MOCK_SCENARIO=late-start npm run dev    # start times out, arrives 35s later
```

`.env.local` is git-ignored. Mock mode refuses to run on Railway.

---

## 2. Create the target project

1. Go to https://railway.com/dashboard and choose **New Project → Empty Project**.
2. Open the project's **Settings** and rename it to `control-sandbox`.
3. Back on the project canvas, click **Create** (or press ⌘K / Ctrl+K and type "new service") and choose **Docker Image**.
4. Enter exactly:
   ```
   traefik/whoami:v1.12.0
   ```
   This tag is a real whoami release (verified from its source repository on 2026-11-07). It's a tiny HTTP server with a `/health` endpoint.
5. Click the new service. In **Settings**, rename it to `hello-container`.
6. Open the service's **Variables** tab and add two variables:

   | Name | Value | Why |
   |---|---|---|
   | `WHOAMI_PORT_NUMBER` | `8080` | whoami listens on this (its default is 80) |
   | `PORT` | `8080` | Railway's healthcheck connects to `PORT` |

7. **Settings → Deploy → Healthcheck Path**: enter `/health`. Railway then reports the deployment Active only after `/health` answers 2xx, not merely when the process starts.
8. **Settings → Networking → Generate Domain**. If asked for a port, enter `8080`.
9. Railway deploys it. Open the **Deployments** tab and wait for **Active**, which usually takes under a minute.
10. Open the generated domain in your browser. You should see a few plain-text lines starting with `Hostname:`.
11. Optional: so the app starts from *Stopped*, open the active deployment's **⋯** menu and choose **Remove**. The service, its variables and its domain all stay.

✅ **Checkpoint:** `control-sandbox` has one service, `hello-container`, and you've seen whoami's output once.

## 3. Copy three IDs

All three are UUIDs that look like `1a2b3c4d-....`. Paste them into a scratch note; they aren't secret.

| Value | Where to find it |
|---|---|
| **Project ID** | The browser address bar while in the project: `railway.com/project/`**`<this>`**`/...`. Also under project **Settings**. |
| **Environment ID** | Click `hello-container`; the address bar ends with `?environmentId=`**`<this>`** |
| **Service ID** | With `hello-container` open, the address bar contains `/service/`**`<this>`**. Or ⌘K → "Copy Service ID". |

## 4. Create a project token

1. In `control-sandbox`, open **Settings → Tokens**.
2. Create a token for the **production** environment. Name it `railway-control`.
3. Copy it **straight into your password manager**.

Railway's docs say a project token "is scoped to a specific environment within a project" and is sent in a `Project-Access-Token` header. It's the narrowest token type Railway offers.

## 5. Read-only check of the token and the live API (2 min)

This is the first real contact with Railway's API. It sends the app's two **read** queries, never a mutation, and reports:

- whether the token works,
- whether every field the app reads exists on the live API,
- which rate-limit headers Railway sends.

From the `railway-control` folder:

```bash
export CONTROL_PROJECT_ID='<project id>'
export CONTROL_ENVIRONMENT_ID='<environment id>'
export CONTROL_SERVICE_ID='<service id>'
read -rs CONTROL_RAILWAY_TOKEN && export CONTROL_RAILWAY_TOKEN   # paste the token, press Enter (nothing is shown)
npm run check:live-read
unset CONTROL_RAILWAY_TOKEN
```

**Expected:** `HTTP 200` twice, `service: hello-container`, `image: traefik/whoami:v1.12.0`, your domain, `x-ratelimit-*` header values, and `Read check passed. Nothing was changed.`

**Record in TESTING.md (Live evidence):** the time, the HTTP statuses, and the header *values*, plus any GraphQL errors. These are not secrets.

| What you see | What it means |
|---|---|
| `GraphQL error` on **ControlNames** only | The project token can't read project/environment names. That's fine: the app shows IDs instead. |
| `Not Authorized` on **ControlState** | Wrong environment, or a typo in an ID. Re-check §3, and that the token is for `production`. |
| Error naming a field (e.g. `Cannot query field`) | Railway's live schema differs from the vendored copy. **Stop and tell me the exact message**; don't deploy until the query is fixed. |
| `HTTP 429` | Rate limited. Wait for the `retry-after` seconds. |

This check covers reads only. Whether a project token is allowed to **deploy** and **remove** is verified in §8, with your explicit click.

## 6. Put the code on GitHub

1. On github.com, create a **new empty repository** called `railway-control`. Don't add a README, `.gitignore` or license, because the repo already has them.
2. Push:
   ```bash
   cd railway-control
   git remote add origin https://github.com/<your-username>/railway-control.git
   git push -u origin main
   ```
3. **Confirm no secrets went up:**
   ```bash
   git ls-files | grep -i '\.env'               # should print only: .env.example
   git log -p | grep -c '<first 8 characters of your token>'   # should print 0
   ```
4. If the repo is private, add your interviewers as collaborators before the interview.

## 7. Deploy the app on Railway

1. **New Project → Deploy from GitHub repo** → choose `railway-control`.
   Rename the project `railway-control-app`. Railway reads `railway.json` from the repo: Railpack build, `npm start`, healthcheck `/api/health`, exactly 1 replica.
2. **Generate two secrets** on your computer and put them in your password manager:
   ```bash
   openssl rand -base64 24    # → OWNER_PASSPHRASE (you'll type this to sign in)
   openssl rand -base64 48    # → SESSION_SECRET
   ```
   No `openssl`? Use `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`.
3. Open the app service → **Variables → Raw Editor**, paste the following, fill it in, and save:
   ```
   RAILWAY_MODE=live
   CONTROL_PROJECT_ID=<from §3>
   CONTROL_ENVIRONMENT_ID=<from §3>
   CONTROL_SERVICE_ID=<from §3>
   CONTROL_RAILWAY_TOKEN=<from §4>
   CONTROL_RAILWAY_TOKEN_KIND=project
   OWNER_PASSPHRASE=<generated>
   SESSION_SECRET=<generated>
   ```
   If your plan shows a **Seal** option on variables, seal `CONTROL_RAILWAY_TOKEN`, `OWNER_PASSPHRASE` and `SESSION_SECRET`. Sealed values can't be viewed again in the dashboard.
   Use `CONTROL_*` names, not `RAILWAY_*`. Railway injects `RAILWAY_PROJECT_ID` and similar into every service, and those describe *this app's* project, not the target.
4. **Settings → Networking → Generate Domain.** If asked for a port, use the one shown in the deploy logs' `Local: http://localhost:<port>` line (Railway injects `PORT`).
5. Wait for **Active** under Deployments. If the build fails, open its logs; see Troubleshooting.
6. Check health:
   ```bash
   curl -s https://<app-domain>/api/health     # → {"ok":true}
   ```

## 8. Live smoke test

Work through these **in order**. For each one, write the time and what you saw in TESTING.md → *Live evidence*. If a step's result differs, stop and note it: that's a real finding, not something to hide.

**A. Security (no sign-in)**

| # | Do | Expect |
|---|---|---|
| A1 | Open `https://<app-domain>/` in a private window | Redirects to `/login` |
| A2 | `curl -s -o /dev/null -w '%{http_code}\n' https://<app-domain>/api/state` | `401` |
| A3 | `curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<app-domain>/api/container -H 'Origin: https://<app-domain>' -H 'Content-Type: application/json' -d '{"action":"start"}'` | `401`, and nothing happens in `control-sandbox` |
| A4 | Same as A3 with `-H 'Origin: https://evil.example'` | `403` |

**B. Read-only view (sign in, don't click Start yet)**

| # | Do | Expect |
|---|---|---|
| B1 | Sign in with `OWNER_PASSPHRASE` | Panel loads with **no Mock mode banner** |
| B2 | Read the header | `control-sandbox / production / hello-container` (or IDs, if names aren't readable). **Open in Railway** goes to the service. |
| B3 | Compare the headline and the status tag with Railway's Deployments tab | They agree (e.g. *Stopped* / `REMOVED`, or *Running* / `SUCCESS`) |
| B4 | App service → **Logs**, search `rate_limit_headers` | One line with the real limit and remaining values. Record them. |

**C. The core flow**

| # | Do | Expect |
|---|---|---|
| C1 | Open DevTools → Network. **Start container** (double-click it) | Exactly **one** `POST /api/container`. Rail shows **Requested**, then Initializing/Building/Deploying. The Start button is hatched with a ⊘ mark. |
| C2 | Reload the page mid-deploy | Same state comes back, still unavailable |
| C3 | Wait | *Running* + `SUCCESS` only once Railway's dashboard shows **Active**. Note the total time. |
| C4 | Look at **Public URL** | **Responding (HTTP 200)**. Open the domain yourself and see whoami's output. |
| C5 | **Stop container** → read the dialog → **Stop container** | *Stop requested* → *Removing deployment* → *Stopped* / `REMOVED` |
| C6 | In Railway: `hello-container` | **Service still exists**, with variables and domain intact. The deployment shows Removed. |
| C7 | **Start container** again | A **new** deployment ID reaches *Running* |
| C8 | Stop it again | Back to *Stopped*. This keeps cost near zero. |

If C1 shows **Rejected start** with "Not Authorized" or similar, the project token can read but not deploy. Switch to the fallback: create a **workspace** token at railway.com/account/tokens, select your workspace, and set `CONTROL_RAILWAY_TOKEN_KIND=workspace`. Record this in TESTING.md and DECISIONS.md, because it's broader access.

**D. Leaks and logs**

| # | Do | Expect |
|---|---|---|
| D1 | In DevTools → Network, open a few `/api/state` responses and the page HTML; search for the first 8 characters of your token | Not found |
| D2 | App **Logs** | `{"evt":"audit",...}` lines for each action, no token, no stack traces |
| D3 | `curl -s https://<app-domain>/login \| grep -c backboard` | `0` (the browser never talks to Railway directly) |

**E. Optional evidence for the interview**

- Screenshots of C1, C3, C5 and C6 for the README (real, live-mode ones).
- Optionally run a `deploymentStop` comparison in Railway's GraphQL playground so you can discuss it. It isn't needed for the app.

When every row has a result, update the README's compliance table from ⏳ to ✅ **only for rows you saw yourself.**

## 9. After the interview

Delete both projects. The delete option is at the bottom of each project's **Settings**. Then confirm the `railway-control` token no longer appears under Tokens.

---

## Troubleshooting

| Symptom | Likely cause → fix |
|---|---|
| "This app isn't configured yet" | A variable is missing or malformed. The message names it. |
| Login says "Cross-origin request refused" | The `Origin` header doesn't match the host Railway forwards. Use the Railway-generated domain exactly. If it persists, tell me the request's Origin and Host values. |
| Build fails on Node version | `package.json` requires Node ≥ 22. Check Railpack picked it up in the build logs. |
| Target stuck in *Deploying*, then *Failed* | The healthcheck can't reach whoami. Make sure `PORT=8080` **and** `WHOAMI_PORT_NUMBER=8080` are both set on `hello-container`. |
| *Running* but **Not responding** | The domain's target port isn't 8080, or the domain was generated before the variables were set. Regenerate it. |
| Unauthorized banner in the app | Token revoked, for another environment, or pasted with spaces. Replace it under Variables, and the app redeploys. |
| Rate-limit banner | Free plan (100/hour) or many tabs. The app pauses itself until Railway's `Retry-After`. |
| *Start not confirmed* | A start got no clear answer. Check Deployments in Railway; if nothing new is there, choose **Allow actions again**. The app never retries on its own. |
