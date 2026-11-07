# Railway product study (for the UI pass)

## Update: the dashboard was inspected later

After this study, the owner signed in and the dashboard was inspected directly, read-only. The measured values are in [RAILWAY-UI-TOKENS.md](RAILWAY-UI-TOKENS.md), and they supersede the "couldn't access" notes below.

## What I could and couldn't access (at the time)

- **I could not inspect the Railway dashboard.** It needs a signed-in account, and this sandbox has none.
- **I could not view any of Railway's screenshots.** The images are hosted on `res.cloudinary.com` and `cms.railway.com`. The sandbox's network refuses those hosts, and the web-fetch tool returns an error for image URLs. I know the screenshots exist, and their captions are listed below, but I have not seen them.
- **What I could read:** the text of Railway's public docs and changelog, listed below. Every pattern under "Verified" comes from that text, quoted or closely paraphrased.
- **No visual from Railway was copied.** Layout choices that resemble general developer-tool conventions are labelled as my own judgement, not as Railway's design.

When you compare the result with the real dashboard, treat the gaps as known. I'm happy to adjust once you share what you saw.

## Sources read (2026-11-07)

| Source | What it says about the product UI |
|---|---|
| [The Basics](https://docs.railway.com/overview/the-basics) | Projects open on a **project canvas**. A service opens with tabs: **Variables, Metrics, Settings** (plus Backups for databases). There's a screenshot captioned *"a service open with a deployment highlighted"*. |
| [Deployments reference](https://docs.railway.com/deployments/reference) | Statuses: Initializing, Building, Deploying, Failed, Active, Completed, Crashed, Removing, Removed. Deployment menu actions: *View logs, Restart, Redeploy, Rollback, Remove, Abort*. Some actions appear only in certain states. |
| [Deployment actions](https://docs.railway.com/deployments/deployment-actions) | Actions sit in the **three-dot menu at the end of a deployment's row** on Service → Deployments. **Rollback asks for confirmation.** Crashed deployments show an **inline Restart button**. |
| [Keyboard shortcuts](https://docs.railway.com/overview/keyboard-shortcuts) | `Cmd+K` opens the command palette. `Escape` goes back, closes a modal or deselects. In a service: `G D` / `G V` / `G M` / `G S` switch tabs. `Escape` closes the service view. |
| [Staged changes](https://docs.railway.com/deployments/staged-changes) | *"Staged changes will appear as purple in the UI"*. A canvas banner counts them, with **Details** for a diff and **Deploy** to apply. |
| [Changelog 2024-05-31](https://railway.com/changelog/2024-05-31-observaboard-pb) | Deployments UI V2: *"you'll now be able to see exactly what stage your service is in during deployment"*. An expanded view shows *"a linear list of tasks Railway is running on your behalf."* |
| [Changelog 2026-03-06](https://railway.com/changelog/2026-03-06-domains-ui-layout) | Navigation moved to a **persistent left sidebar** that *"stays out of your canvas"*. A top bar holds the activity feed and notifications. There's a loading state for deployment logs. Smart Diagnosis shows **what it is doing** instead of a bare spinner. |

## Verified patterns, and what each means for a companion app

1. **The service is the unit, and deployments are its history.** Railway shows a service's deployments as a list, newest first, with per-row actions. *Our gap:* we showed only our own activity log, never Railway's deployment list. The data was already in every read (`deployments(first: 10)`).
2. **Show the stage, not a spinner.** Railway shows which stage a deployment is in, and its diagnosis shows what it's doing. *Our gap:* the lifecycle was a tall vertical list at the bottom of the card, below the fold during a deploy.
3. **Actions live next to the thing they act on.** The row menu and the inline Restart on a crashed row are examples. *Our gap:* the Start/Stop button sat below the headline and description, far from the status on wide screens.
4. **Confirm what's hard to undo.** Rollback is confirmed. *Ours:* Stop is confirmed (kept), but the dialog didn't show *which* deployment it would remove beyond 8 characters of ID.
5. **Escape always gets you out.** Our native `<dialog>` already gives this.
6. **Purple means pending.** Our token system already reserves purple for "in flight" (kept).
7. **Persistent navigation, out of the way.** Railway's sidebar navigates *many* projects and services. *Our app controls one service, so a sidebar would be non-functional navigation.* We keep a slim top bar: breadcrumb, freshness, sign-out.

## Not adopted, on purpose

- **Project canvas, sidebar, tabs, command palette.** Each one helps you navigate many things. We control one service and have nothing to navigate.
- **Logs, metrics, variables.** These are features the brief doesn't need, and showing placeholders would be fabricated.
- **Railway's own labels where they'd mislead.** Railway's docs call a running deployment *Active*. Our API data says `SUCCESS`. We show both: our human label (Running) and Railway's raw enum. We don't rename the enum.
- **Railway's brand marks, logo or exact layout.** This is a companion, not a clone. The footer says it isn't an official Railway product.

## Comparison with our previous UI (screenshots in `docs/screenshots/previous/`)

| Area | Before | Problem |
|---|---|---|
| Screen use | One 880px column in the middle of a 1280px screen | Felt like a status card, not a workspace. The most important facts were spread vertically. |
| First five seconds | Pill, then raw status, then a 28px headline, then a paragraph, then the button | You read four lines before reaching the action |
| Service identity | Name and image in the card; project and environment only in the top-bar breadcrumb; IDs only in tooltips | Not inspectable: you couldn't copy a service ID |
| Lifecycle | Vertical list under the actions | Below the fold mid-deploy; it took more height than it carried information |
| Deployments | Not shown | Railway's own record was invisible; only the app's log was visible |
| Details | Three-up boxes of mixed facts | Unclear which facts came from Railway and which from this app |
| Activity | A flat list | Couldn't inspect the raw fields (full IDs, ISO times, raw status) |
| Stop dialog | Text plus a short ID | Didn't show the target's status or age |
