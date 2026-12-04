# Deploying Railway Control: a beginner's walkthrough

This takes you from no Railway account to a deployed, verified app. No previous Railway experience is assumed. Allow about an hour.

> **Status of this guide.** Everything here was prepared and checked *locally*. The app was built and run from a clean copy exactly as Railway's builder would, and checked against Railway's published docs. **Nothing has been run against your Railway account yet.** Each live result stays ⏳ in `docs/TESTING.md` until you see it and record it.
>
> Dashboard wording changes from time to time. If a button here doesn't match exactly, use the nearest equivalent and note the difference.

---

## Part 0: What you need, and what you'll build

**Accounts**
- **Railway**, on the **Hobby** plan (paid; see railway.com/pricing). The Free plan also works, but its API limit is 100 requests/hour, so the app checks only every 3 minutes when idle.
  **Check first:** if your dashboard shows **Trial expired** / **Limited Access** (it did on 2026-11-07), choose a plan before Part 2. Railway won't deploy anything until you do.
- **GitHub.**

**On your computer**

| Tool | Check it with | You should see |
|---|---|---|
| git | `git --version` | `git version 2.x` |
| Node.js 22 | `node --version` | `v22.…` (install from nodejs.org, "22 LTS", if missing) |
| npm | `npm --version` | `10.x` or newer |

The commands below are for **macOS/Linux Terminal**. Where Windows differs, a **PowerShell** version follows.

**What you'll create**

```
control-sandbox        ← the TARGET: one tiny web server (traefik/whoami) that the app starts and stops
railway-control-app    ← THIS APP: holds a token that can only touch control-sandbox
```

They're separate so the app can never stop itself, and its own deploys never appear in the target's history.

**Three rules for the Railway token**
1. Never paste it into chat, a GitHub issue, a commit or a screenshot.
2. Keep it only in your password manager, briefly in your terminal, and in Railway's variables.
3. If it might have leaked, delete it in Railway (project → Settings → Tokens) and create a new one.

**Evidence.** Make a folder **outside** the project, e.g. `~/railway-evidence/`. Screenshots and notes go there, named `E01…E20` as listed in Part 9. Never commit this folder.

---

## Part 1: Unpack and check the code (10 min)

```bash
cd ~                                   # or wherever you keep projects
unzip railway-control-handoff.zip
cd railway-control
git log --oneline | head -3            # the handoff includes its git history
npm ci
npm run check
```

*Windows:* right-click the ZIP → **Extract All**, then `cd` into `railway-control` in PowerShell and run the last four commands.

**Expected:** `npm ci` ends with `added … packages`. `npm run check` ends with these lines, among others:

```
Tests  159 passed (159)
✓ Compiled successfully
Client bundle clean: 24 files scanned, 7 forbidden strings absent.
```

**Optional: see the app with simulated Railway.** Create a file called `.env.local` in the `railway-control` folder containing:

```
RAILWAY_MODE=mock
OWNER_PASSPHRASE=local-demo-passphrase
SESSION_SECRET=local-demo-session-secret-0123456789abcdef
```

The file must be named exactly `.env.local` (not `.env.local.txt`) and sit next to `package.json`. If `npm run dev` was already running, stop it with Ctrl+C and start it again: Next.js reads `.env.local` only at startup. Without this file the page says *This app isn't configured yet*, and in development Next.js also shows the server's log line (for example `OWNER_PASSPHRASE must be set…`) in a red **Console Error** overlay. That is expected, not a crash.

Then run `npm run dev`, open http://localhost:3000 and sign in with `local-demo-passphrase`. An amber **Mock mode** banner shows it's simulated, and the top bar says **Simulated** (never **Live**, which means a real Railway read). Press Ctrl+C to stop. `.env.local` is git-ignored, and mock mode refuses to run on Railway.

---

## Part 2: Create the target project on Railway (10 min)

1. Sign in at https://railway.com and open the **Dashboard**.
2. Click **New Project** → **Empty Project**.
3. Open the project's **Settings** (top right) and rename the project `control-sandbox`.
4. On the project canvas, click **Create** (or press ⌘K / Ctrl+K) and choose **Docker Image**.
5. Type exactly `traefik/whoami:v1.12.0` and press Enter.
6. Click the new service box. Under **Settings**, rename the service `hello-container`.
7. Open the **Variables** tab and add these two. Use **New Variable** for each, or **Raw Editor** and paste both lines:

   ```
   WHOAMI_PORT_NUMBER=8080
   PORT=8080
   ```

   whoami listens on `WHOAMI_PORT_NUMBER` (its default is 80), and Railway's healthcheck connects to `PORT`. They must match.

8. **Settings → Deploy → Healthcheck Path:** type `/health`. Railway then only marks the deployment Active once whoami actually answers.
9. **Settings → Networking → Public Networking → Generate Domain.** If asked for a port, enter `8080`.
10. If Railway shows an **Apply / Deploy** button for the staged changes, click it.
11. Open the **Deployments** tab and wait for **Active**, usually under a minute.
12. Click the generated domain, which looks like `hello-container-production-xxxx.up.railway.app`.

**Expected in the browser:** a few plain-text lines starting with `Hostname:`, `IP:` and `RemoteAddr:`.

📸 **E01**: the Deployments tab showing **Active**. 📸 **E02**: the whoami page.

13. **Optional:** to have the app start from *Stopped*, open the active deployment's **⋯** menu and choose **Remove**. The service, its variables and its domain all stay.

## Part 3: Copy three IDs (2 min)

They're not secret. Paste them into a note.

| Value | Where |
|---|---|
| **Project ID** | Address bar inside the project: `railway.com/project/`**`<this>`**`/…`, or project Settings |
| **Environment ID** | With `hello-container` open, the address bar ends `?environmentId=`**`<this>`** |
| **Service ID** | With `hello-container` open, the address bar contains `/service/`**`<this>`**, or ⌘K → "Copy Service ID" |

Each looks like `1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d`.

## Part 4: Create a project token (2 min)

1. In `control-sandbox`: **Settings → Tokens**.
2. Create a token for the **production** environment, named `railway-control`.
3. Copy it straight into your password manager.

Railway's docs describe a project token as scoped to one environment of one project, and sent in a `Project-Access-Token` header. It's the narrowest token type.

## Part 5: Read-only check against the real API (3 min)

This is the first real contact with Railway's API. It sends the app's two **read** queries (never a change) and reports whether the token works, whether the live API has every field the app reads, and which rate-limit headers Railway sends.

**macOS / Linux**

```bash
cd railway-control
export CONTROL_PROJECT_ID='<project id>'
export CONTROL_ENVIRONMENT_ID='<environment id>'
export CONTROL_SERVICE_ID='<service id>'
read -rs CONTROL_RAILWAY_TOKEN && export CONTROL_RAILWAY_TOKEN   # paste the token, press Enter; nothing is shown
npm run check:live-read
unset CONTROL_RAILWAY_TOKEN
```

**Windows (PowerShell 7)**

```powershell
cd railway-control
$env:CONTROL_PROJECT_ID = '<project id>'
$env:CONTROL_ENVIRONMENT_ID = '<environment id>'
$env:CONTROL_SERVICE_ID = '<service id>'
$env:CONTROL_RAILWAY_TOKEN = Read-Host -MaskInput 'Token'
npm run check:live-read
Remove-Item Env:CONTROL_RAILWAY_TOKEN
```

**Expected output** (your values will differ):

```
== ControlNames: HTTP 200
   x-ratelimit-limit: …
   x-ratelimit-remaining: …
   project: control-sandbox   environment: production

== ControlState: HTTP 200
   x-ratelimit-limit: …
   service: hello-container
   image:   traefik/whoami:v1.12.0
   domain:  hello-container-production-xxxx.up.railway.app
   active deployments: 1a2b3c4d SUCCESS        (or "(none)" if you removed it)
   recent deployments: SUCCESS                 (or REMOVED, …)

Read check passed. Nothing was changed.
```

📝 **E03**: copy this whole output into a text file. It contains no secrets: the script never prints the token, and replaces it with `[redacted]` if Railway ever echoes it.

| If you see | It means | Do this |
|---|---|---|
| `GraphQL error` under **ControlNames** only | The project token can't read project/environment names | Nothing. The app shows IDs instead. Note it. |
| `Not Authorized` under **ControlState** | Wrong environment, or a typo in an ID | Re-check Part 3, and that the token is for `production` |
| `Cannot query field …` | Railway's live API differs from the schema the app was built against | **Stop. Send me the exact message.** Don't deploy yet. |
| `HTTP 429` | Rate limited | Wait the `retry-after` seconds, then retry |
| `Could not reach Railway` | Network problem on your side | Check your connection and VPN |

## Part 6: Put the code on GitHub (5 min)

1. On github.com: **New repository** → name `railway-control` → **don't** tick README, .gitignore or licence → **Create repository**.
2. In your terminal:

   ```bash
   cd railway-control
   git remote add origin https://github.com/<your-username>/railway-control.git
   git push -u origin main
   ```

   **Expected:** `branch 'main' set up to track 'origin/main'`.
3. **Confirm no secrets went up:**

   ```bash
   git ls-files | grep -i env        # expected: only  .env.example
   git log -p | grep -c '<the first 8 characters of your token>'   # expected: 0
   ```

   *Windows:* `git ls-files | Select-String env` and `(git log -p | Select-String -SimpleMatch '<first 8 characters>').Count`, which should print `0`.

4. If the repo is private, invite your interviewers as collaborators before the interview.

## Part 7: Deploy the app on Railway (10 min)

1. Railway Dashboard → **New Project** → **Deploy from GitHub repo**. The first time, Railway asks to install its GitHub app. Allow it access to `railway-control` (all repositories, or just this one).
2. Pick `railway-control`. Once created, open project **Settings** and rename the project `railway-control-app`.
3. **Generate two secrets** and save both in your password manager. This command works on any OS:

   ```bash
   node -e "console.log(require('crypto').randomBytes(24).toString('base64'))"   # → OWNER_PASSPHRASE (you'll type this to sign in)
   node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"   # → SESSION_SECRET
   ```

4. Click the app's service → **Variables** → **Raw Editor**, paste the block below, fill in the values, and save:

   ```
   RAILWAY_MODE=live
   CONTROL_PROJECT_ID=<from Part 3>
   CONTROL_ENVIRONMENT_ID=<from Part 3>
   CONTROL_SERVICE_ID=<from Part 3>
   CONTROL_RAILWAY_TOKEN=<from Part 4>
   CONTROL_RAILWAY_TOKEN_KIND=project
   OWNER_PASSPHRASE=<generated>
   SESSION_SECRET=<generated>
   ```

   - If your plan offers **Seal** on a variable, seal `CONTROL_RAILWAY_TOKEN`, `OWNER_PASSPHRASE` and `SESSION_SECRET`. Sealed values can't be viewed again in the dashboard.
   - Use `CONTROL_*`, not `RAILWAY_*`. Railway sets `RAILWAY_PROJECT_ID` and similar on every service, describing *this app's* project, not the target.

5. **Settings → Deploy:**
   - **Healthcheck Path:** `/api/health`.
   - **Replicas:** confirm it's **1**, the default. The app coordinates actions in memory and assumes a single instance.
   - Leave **Custom Start Command** empty. Railway's builder runs `npm start` from `package.json`.
6. **Settings → Networking → Generate Domain.** If asked for a port, use the one in the deploy logs' line `- Local: http://localhost:<port>` (typically 8080).
7. Apply or deploy the staged changes if prompted. Then open **Deployments** → the newest one → **Build Logs**.

   **Expected in the build logs**, roughly: Railpack detecting Node, Node **22.x** (from `"engines": {"node": "22.x"}`), `npm ci`, `next build`, `✓ Compiled successfully`, and the route list.

   **Expected in the deploy logs:** `▲ Next.js 16.4.5`, `✓ Ready in …ms`, then a line containing `"evt":"rate_limit_headers"` once you first open the app.
8. Wait for **Active**, then:

   ```bash
   curl -s https://<app-domain>/api/health
   ```

   **Expected:** `{"ok":true}`

📸 **E04**: app Deployments tab showing **Active**. 📸 **E05**: the app's Settings → Deploy section showing the healthcheck path and 1 replica. *(Don't screenshot Variables.)*

## Part 8: Live smoke test (15 min)

Go through these in order. For each one, write the time and what you saw in `docs/TESTING.md` → **Live evidence**. If something differs from **Expect**, stop and note exactly what you saw. That's a useful finding, not a failure on your part.

### Live status (observed 30 Nov 2026)

| Check | Result |
|---|---|
| Build and deploy from GitHub (`main`) on Railway | ✅ Deployment **Active**, Node 22, 1 replica, US West |
| `GET /api/health` on the public domain | ✅ `{"ok":true}` |
| `/` with the token and owner secrets unset | ✅ Fails closed: "This app isn't configured yet". No setting is named on the page. |
| Target service (`deploy-orchestra/demo-app/api`) deployed alongside | ✅ Online |
| Read / Start / Stop / Restart against the target | Not possible on the Limited Trial (no project tokens, restricted outbound network). Run on 4 Dec after upgrading to Hobby: see below. |

### Live run (observed 4 Dec 2026, Hobby plan, project token)

Target: service `target-api` (`6f5ac6d1-…`) in project `railway-control-test`, environment `production`. Times are the app's timeline (IST). Each result was checked against the target's Deployments tab in Railway's dashboard.

| Flow | App showed | Railway dashboard showed | Result |
|---|---|---|---|
| **Read** | *Running*; deployment `0100b513` SUCCESS | **ACTIVE**: `0100b513-ae53-487e-877b-401e4276ea2b` | ✅ same ID and status |
| **Stop** | The dialog named `0100b513-ae53-487e-877b-401e4276ea2b`. *Stop requested* → *Removing* (+1 s) → *Removed* (+34 s) → *Stopped* | "Service is offline. There is no active deployment"; `0100b513` **REMOVED**; service kept | ✅ |
| **Start** | *Requested* 17:06:23 → *Initializing* +0 s → *Building* +4 s → *Deploying* +24 s → *Active* +30 s → *Running*; new deployment `d50e8bcb`, "via this app" | **ACTIVE**: `d50e8bcb-b885-4e10-b5f0-d5acb18160e9`; target **Online** | ✅ |
| **Restart** (Stop, then Start) | New ID `d50e8bcb` running; `0100b513` stays REMOVED in History | Same two deployments, same statuses | ✅ |
| **Signed-out access** (browser fetch, cookies omitted) | `/` redirects to sign-in; `GET /api/state` **401**; `POST /api/container` **401** | n/a | ✅ |
| **Headers on `/login`** | CSP includes `frame-ancestors 'none'`; HSTS `max-age=31536000`; `X-Frame-Options: DENY` | n/a | ✅ |
| **No token in responses** | The signed-in page HTML and the `/api/state` JSON contain none of: token, authorization, bearer, Project-Access | n/a | ✅ |

Not observed live: A4 (cross-origin POST returns 403). A browser cannot read the status of a cross-origin request, and this sandbox couldn't reach the domain with curl. It is covered by the route tests. The target has no public domain, so "the URL answers" was judged from Railway's **Online** status rather than an HTTP request.

### Live re-run after the final UI pass (observed 4 Dec 2026, 19:02–19:07 IST)

Commit `16e3eb6` was deployed by Railway from `main`, then the same flows were run again on the live app. Screenshots: [`docs/screenshots/live/`](screenshots/live). Every result was checked against target-api's Deployments tab in Railway's dashboard.

| Flow | App showed | Railway dashboard showed | Result |
| --- | --- | --- | --- |
| **Read** | *Running*; deployment `69bad460` SUCCESS | **ACTIVE**: `69bad460-36cb-42d3-96b2-78de802f1267` | ✅ |
| **Stop** | Dialog named `69bad460-36cb-42d3-96b2-78de802f1267`. Strip: Requested 19:03:21 → Accepted +2s → Confirmed +35s. Lifecycle ended *Removed*; headline *Stopped* | "There is no active deployment for this service"; `69bad460` **REMOVED**; service kept | ✅ |
| **Start** | Strip: Requested 19:05:30 → Accepted +1s → Confirmed +21s. Lifecycle Requested → Initializing → Building +4s → Deploying +14s → Active +20s; new deployment `007da5fe`, "via this app" | **ACTIVE**: `007da5fe-2ba0-4457-804c-7c8b997e2ef0`; `69bad460` stays **REMOVED** | ✅ |
| **Restart** (Stop, then Start) | New ID `007da5fe` running; the activity log's technical details show the same full ID | Same IDs and statuses | ✅ |
| **Signed-out access** (cookies omitted) | `/` redirects to sign-in; `GET /api/state` **401**; `POST /api/container` **401** | n/a | ✅ |
| **Headers on `/login`** | CSP with `frame-ancestors 'none'`; HSTS `max-age=31536000`; `X-Frame-Options: DENY` | n/a | ✅ |
| **No token in responses** | Page HTML and `/api/state` contain none of: token, authorization, bearer, Project-Access | n/a | ✅ |

Same limits as the first run: the cross-origin 403 (A4) was not observed live, and target-api has no public URL.

### Acceptance criteria

| Flow | Passes when | Steps |
|---|---|---|
| **Read** | `check:live-read` prints `Read check passed. Nothing was changed.`, and the signed-in app shows the same deployments and statuses as the target's Deployments tab | Part 5, B1–B4 |
| **Start** | Exactly one `POST /api/container`; the status line goes *Start requested* → *Initializing/Building/Deploying* → *Running*; *Running* appears only after Railway's tab shows **Active**; the whoami URL answers | C1–C4 |
| **Stop** | The dialog names the same deployment ID that Railway shows as Active; the status line goes *Stop requested* → *Removing* → *Stopped*; Railway shows **Removed**; the service, its variables and its domain still exist | C5–C6 |
| **Restart** (Start after Stop) | A **new** deployment ID reaches *Running*; the previous one stays **Removed**; Railway's Deployments tab and the app's Deployments tab list the same IDs and statuses | C7–C8 |
| **No leaks** | Token absent from pages, API responses and logs; signed-out requests get 401, cross-origin 403 | A1–A5, D1–D3 |

"Restart" here means Stop followed by Start. This app does not call Railway's separate *Restart* deployment action.

### A. Security (signed out)

| # | Do | Expect |
|---|---|---|
| A1 | Open `https://<app-domain>/` in a private/incognito window | Lands on the sign-in page (`/login`) |
| A2 | `curl -s -o /dev/null -w '%{http_code}\n' https://<app-domain>/api/state` | `401` |
| A3 | `curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<app-domain>/api/container -H 'Origin: https://<app-domain>' -H 'Content-Type: application/json' -d '{"action":"start"}'` | `401`, and nothing changes in `control-sandbox` |
| A4 | Same as A3, but with `-H 'Origin: https://evil.example'` | `403` |
| A5 | `curl -sI https://<app-domain>/login \| grep -iE 'content-security-policy\|strict-transport\|x-frame-options'` | Three lines: a CSP containing `frame-ancestors 'none'`, HSTS, and `X-Frame-Options: DENY` |

📝 **E06**: paste the five commands and outputs into a text file.

*Windows:* run these in PowerShell 7 with `curl.exe`, not `curl`. For A3 and A4, wrap the JSON as `'{\"action\":\"start\"}'`.

### B. Read-only view (sign in, but don't press Start yet)

| # | Do | Expect |
|---|---|---|
| B1 | Sign in with your `OWNER_PASSPHRASE` | The panel loads, with **no** amber Mock mode banner |
| B2 | Read the top bar and the panel header | Breadcrumb `control-sandbox / production / hello-container` (or short IDs) and a **Live** pill with "read just now". On wide screens the `hello-container` node on the left has a purple border (the selected service). |
| B3 | Compare the status line under the service name, and the badge on the deployment card, with the target's Deployments tab | They agree: *Stopped* + `REMOVED` (or the dashed "There is no active deployment" box), or *Running* + `SUCCESS` |
| B4 | App service → **Logs**, search `rate_limit_headers` | One line with real `limit` and `remaining` values. Copy them into TESTING.md. |

📸 **E07**: the signed-in panel. 📝 **E08**: the `rate_limit_headers` log line.

### C. The core flow

Open the browser's developer tools (F12) → **Network** before C1.

| # | Do | Expect |
|---|---|---|
| C1 | **Double-click** *Start* | Exactly **one** `POST /api/container`. Headline goes *Start requested* → *Initializing/Building/Deploying*. The Start button turns **hatched with ⊘**, and the line under it says why and counts "Waiting …". |
| C2 | Reload the page while it's deploying | Same state returns; Start is still unavailable |
| C3 | Wait | *Running* with `SUCCESS` appears **only once** the target's Deployments tab shows **Active**. Note how long it took from *Requested*. |
| C4 | **Details** tab → **Public URL → Check** | **Responding (HTTP 200)**. Open the whoami domain yourself as well. |
| C5 | *Stop* → read the dialog → *Stop container* | *Stop requested* → *Removing deployment* → *Stopped* with `REMOVED` |
| C6 | Open `hello-container` in Railway | **The service still exists**, with its variables and domain. The deployment shows **Removed**. |
| C7 | *Start* again | A **new** deployment ID (on the deployment card, marked *via this app*) reaches *Running*; the earlier one moves to **History** as `REMOVED`. Compare with the target's Deployments tab in Railway: same IDs, same statuses. |
| C8 | Stop it again | Back to *Stopped*. Leave it stopped to keep cost near zero. |

📸 **E09**: C1 mid-deploy, showing the hatched button and the Progress track. 📸 **E10**: Network tab showing one POST. 📸 **E11**: C3 Running. 📸 **E12**: C5 Stopped, then the **Activity** tab. 📸 **E13**: C6, the target service still present in Railway. 📸 **E14**: C7, a different deployment ID.

**If C1 shows "Rejected start" with *Not Authorized*:** the project token can read but not deploy. Tell me, then use the fallback:

1. Create a **workspace** token at railway.com/account/tokens, choosing your workspace.
2. Replace `CONTROL_RAILWAY_TOKEN` with it, and set `CONTROL_RAILWAY_TOKEN_KIND=workspace`.
3. Retry C1. This is broader access, so we'll record it in TESTING.md and ENGINEERING-DECISIONS.md.

### D. Leaks and logs

| # | Do | Expect |
|---|---|---|
| D1 | DevTools → Network: open a few `/api/state` responses and the page itself, and search (Ctrl+F) for the first 8 characters of your token | Not found |
| D2 | App service → **Logs** | `{"evt":"audit",…}` lines for each action, no token, no stack traces |
| D3 | `curl -s https://<app-domain>/login \| grep -c backboard` | `0`. The browser never talks to Railway directly. |
| D4 | Sign in on two browsers (say, a normal and a private window). Press **Sign out** in one, then press **Refresh** in the other. | The other window is sent back to sign-in: signing out ends every session. |
| D5 | Note a session cookie's behaviour across a redeploy: while signed in, redeploy the app (Deployments → ⋯ → Redeploy), then press **Refresh** | You're sent to sign-in. Sessions are bound to the running process, so a restart signs everyone out, and no signed-out cookie can come back. |

📝 **E15**: D1–D5 results in a text file. 📸 **E16**: the audit lines in Logs.

## Part 9: Evidence checklist, and what to send me

| ID | What | Type |
|---|---|---|
| E01–E02 | Target Active; whoami page | Screenshots |
| E03 | `check:live-read` output | Text |
| E04–E05 | App Active; app Deploy settings (not Variables) | Screenshots |
| E06 | A1–A5 curl outputs | Text |
| E07–E08 | Signed-in panel; `rate_limit_headers` log line | Screenshot + text |
| E09–E14 | Start, one POST, Running, Stopped, service still present, new deployment ID | Screenshots |
| E15–E16 | Leak checks; audit log lines | Text + screenshot |

**Send me:** the filled-in *Live evidence* table from `docs/TESTING.md`, plus E03, E06, E08 and E15 as text, plus any step where what you saw differed from **Expect**. **Never send the token, the passphrase, the session secret, or a screenshot of the Variables tab.**

After I've reviewed them, the real screenshots replace the mock-mode ones in the README, and the compliance table changes from ⏳ to ✅ only for rows you actually observed.

## Part 10: After the interview

Delete both projects; the delete option is at the bottom of each project's **Settings**. Then confirm the `railway-control` token no longer appears under Tokens.

---

## Troubleshooting

| Symptom | Likely cause → fix |
|---|---|
| "This app isn't configured yet" | A variable is missing or malformed. The message names it. Fix it under Variables; Railway redeploys. |
| Sign-in says "Cross-origin request refused" | Use the Railway-generated domain exactly as shown (https, no port). If it persists, send me the request's `Origin` and the page URL. |
| Build log shows a Node version other than 22 | Something overrides `engines`, e.g. a `RAILPACK_NODE_VERSION` variable. Remove it. |
| Target stuck *Deploying*, then *Failed* | Railway's healthcheck can't reach whoami. Make sure **both** `PORT=8080` and `WHOAMI_PORT_NUMBER=8080` are set on `hello-container`. |
| App deploy *Failed* on healthcheck | Healthcheck Path on the **app** must be `/api/health`. Check the deploy logs for `✓ Ready`. |
| *Running* but **Not responding** | The whoami domain's port isn't 8080, or the domain was generated before the variables. Edit the domain's port or regenerate it. |
| Unauthorized banner in the app | Token revoked, for another environment, or pasted with a space. Replace it under Variables. |
| Rate-limit banner | Free plan, or many open tabs. The app pauses itself until Railway's `Retry-After`. |
| *Start not confirmed* | A start got no clear answer. Check the target's Deployments in Railway; if nothing new is there, click **Allow actions again**. That sends nothing. If the first request did reach Railway, pressing Start afterwards could create a second deployment, so check first. The app never retries by itself. |
| Settings show a "config file" icon | An old `railway.json` is being read. This repo has none (Railway deprecated it), so check you deployed the latest commit. |
