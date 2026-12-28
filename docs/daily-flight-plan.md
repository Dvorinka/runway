# Daily flight plan

Examined 2026-12-27 on v1.3.0 (`f44e185`) with a copy of a working install and with read-only visits to four hosted sites. This is the evidence and target for roadmap items DF-01 to DF-15. No application code was changed while writing it.

## The short version

1. **The slow page is Runway's own Projects page.** It loads whole live websites as previews: 170 requests and about 8.7 MB. The hosted sites themselves answered quickly in this test.
2. **Previews become pictures**, taken once after each successful build. Fast, sharp, and never a skeleton.
3. **The circle already exists but almost nobody can see it.** It is added only while static sites are built, so Next.js apps and older deployments have none, and on custom domains it stays hidden until a keyboard shortcut. It has to work on every site, from the first visit, and cost visitors nothing.
4. **Fewer places.** Five main entries become four; a project's twelve become six.

## Measured

Cold browser, wired connection, 2026-12-27:

| What | First byte | First paint |
| --- | --- | --- |
| Three static sites on own and shared domains | 100 to 180 ms | 316 to 660 ms |
| A Next.js app | about 70 to 180 ms, once 1.57 s | 308 to 340 ms |
| Runway sign-in page | - | 256 to 296 ms |
| Runway Projects page, signed in, copy | - | 170 requests, about 8.7 MB |
| Runway Settings, copy | - | 20 API calls |

HTML from hosted sites is never kept at the edge (`cf-cache-status: DYNAMIC`), so every first visit travels to the server. The one 1.57 s answer was not repeated. The report "hosted pages load slowly" is therefore **not reproduced**, and DF-02 collects real numbers before anything is claimed as fixed. Phones, distant countries and the minutes after a restart were not measured.

## Screens

Runway tokens and invented sites. Source: [mockups.html](design/v2/mockups.html). The small sites in the picture stand in for captured pages; the product must show the real capture.

| Screen | Picture |
| --- | --- |
| Hosted page, circle closed | [circle](design/v2/img/circle.png) |
| Hosted page, panel open | [panel](design/v2/img/panel.png) |
| Phone, closed and open | [phone](design/v2/img/phone.png) |
| Projects | [projects](design/v2/img/projects.png) |

![Panel](design/v2/img/panel.png)

![Projects](design/v2/img/projects.png)

What the pictures decide:

- The site's own headline is never cut by the slant. The picture starts to the right of it, and the colour of the picture's left edge continues underneath.
- One project is wide: the one that changed last. Failing and building projects come before calm ones.
- "Build failed, old one still live" replaces a red panel with a log line. Visitors are fine, and the card should say so.
- The panel answers in this order: is it up, what is online, who visits, what can I do.

## Page map

| Today | Becomes |
| --- | --- |
| Projects | Projects |
| Deployments, Activity, Notifications | Activity, with filters. It shows one event today although 97 deployments exist |
| Usage | Usage |
| Connect | Connections: GitHub, Cloudflare, agents, webhooks |
| Project: Overview, Deployments | Overview |
| Project: Logs | Logs |
| Project: Analytics, Speed | Visitors |
| Project: Domains, Redirects | Domains |
| Project: Services, Cron | Services |
| Project: Environment, Webhooks, Settings | Settings |
| Docs with agent playbooks | User guide only; internal playbooks leave the app |

## Work items

### DF-01 Pictures of sites

- **Evidence.** `dashboard/src/components/SiteThumb.tsx` and `LivePreview.tsx` put real pages into frames with scripts turned off, so many show skeletons or a wrong crop, and each open costs every site a visit. Each card uses two frames (`SiteThumb.tsx:96-123`) plus a server check that can make four requests of up to 4 seconds each (`crates/api/src/routes/deployments.rs:730-768`).
- **Where.** A job queued at the end of `finalize()` (`crates/worker/src/deploy.rs:1743-1849`), next to the clean-up job. Files under the data folder, removed with the deployment's other files.
- **Do.** After a deployment is healthy, one job opens it in a headless browser, waits for the page to settle (8 seconds at most), hides the circle and cookie banners it knows, and stores WebP at 1440x900 and 390x844 plus card sizes and the left edge colour. One capture at a time, separate container without access to internal addresses, memory limit, removed afterwards. On a small server the job can run on another node or the KERN executor.
- Serve from `/api/v1/deployments/{id}/shot/{size}` with an immutable cache header, only to people who may see the project. If capture fails: the last good picture with its age, then the share image, then a plain panel with the site's name.
- The live frame stays behind "Open live view" on the project page.
- **Accept.** Projects needs at most 12 requests and 600 KB with 17 projects. No request goes to a hosted site when the page opens. Capture never delays a deployment and stays under 700 MB of memory.

### DF-02 Know how fast sites really are

- **Do.** Record, per project and without cookies: first byte, first paint and main content time, by country and phone or desktop, on a sample of visits. Split server time into proxy, app and file. Add a "Check now" that runs the same test as the table above. Watch the first request after a restart.
- **Accept.** Visitors page shows the 75th percentile for 7 days, and names the largest cause when it is above 1 s.

### DF-03 Faster first visits

- **Do.** For static sites: keep hashed files immutable as today; serve ready-made brotli files; send early hints for the main stylesheet and font. Offer "Keep pages at the edge" for Cloudflare zones: short edge time with refresh in the background, and a purge of that host after each deployment. Leave it off for apps that set private headers or cookies.
- Keep one old and one new copy running during a switch, and send a first request before traffic moves.
- **Accept.** Static HTML answers from the edge on the second visit in a region. A new deployment is visible within 5 seconds. No request sees an error during 20 switches under load.

### DF-04 The circle on every site

- **Evidence.** The script is written into HTML only during a static build (`crates/worker/src/deploy.rs:573-600`). On other domains it appears only after Alt+Shift+R or a launch link. The session lasts 7 days (`TB_MAX_AGE`, `crates/api/src/routes/toolbar.rs:38`). Every visitor downloads 23 KB and asks for the state, which costs three database queries before any cookie is looked at (`toolbar.rs:493-521`). Checked on four live sites: two contain the loader, a Next.js app and an older deployment do not.
- **Do.**
  1. "Visit" anywhere in Runway goes through the existing launch flow, which leaves a first-party session on that domain and a second cookie, `__runway_here=1`, without any secret, for path `/`.
  2. Traefik sends a request to a small injecting proxy only when that cookie is present and the browser asks for a page. The cookie is only a direction sign: the proxy checks the real session before it adds anything. First prove the header rule on the installed Traefik version. Everyone else goes straight to the site.
  3. The proxy adds one script tag before `</body>`, while streaming. It handles gzip and brotli, leaves non-HTML alone, never caches, and adds its script to an existing content policy with a nonce.
  4. The build no longer adds the loader. Old deployments and every framework work without a rebuild.
  5. Session 30 days, renewed on use, ended by signing out of Runway. Rights are checked on every action.
- On Runway's own subdomains the circle appears without a launch when the person is signed in to Runway.
- **Accept.** Works on a static site, Next.js with streaming, an app with a strict content policy, and a deployment from before this change. An anonymous visitor gets the same bytes as without Runway, proved by comparing responses. Someone who sets the plain cookie by hand sees a sign-in, no data.

### DF-05 The panel

- **Do.** As drawn: 48 px circle with a state mark, bottom right; it can be dragged to any corner and remembers it per site. The panel has state, last change, visitors, load time, errors, memory; Put online again, Go back, Logs, Leave a comment, Open in Runway. Opening another version (branch or earlier deployment) comes from the state line. Escape closes it. "Hide" is remembered until the person asks for it again; today it returns on the next page (`toolbar.js:455-458`). It lives in a shadow root, so the site's styles cannot touch it. On a phone it is a sheet.
- Actions that change production ask once, in the panel, and say what will happen.
- **Accept.** Below 12 KB compressed before opening. No layout shift. Keyboard and screen reader tested. Hidden in captures and print.

### DF-06 Light lists

- **Evidence.** `Projects.tsx:495` and `lib/tower.tsx:32` each load up to 500 deployments, with different ranges. Deployments draws all 188 rows. Metric samples reached 86,077 rows within the 24 hours that are kept, and the deployment page reads a full day of them every 30 seconds. Docker is asked for statistics every 5 seconds per viewer. Several timers run while the tab is hidden. Load-time events (`rum_event`) had no deletion path (retention now prunes them after 90 days).
- **Do.** One `GET /api/v1/home` with what the page shows. Lists come 30 at a time. Read samples from one-minute and one-hour summaries. Share one statistics reading between viewers. Stop timers in hidden tabs. Keep load-time events 90 days, like visits. The live stream says what changed.
- **Accept.** Projects draws useful content in one API call, under 80 ms at the server. Settings loads only the open section.

### DF-07 Main menu and project pages

- **Do.** Apply the page map with redirects. Recent projects in the menu, not all. The server card stays, in one line, and opens Usage.
- **Accept.** Every old address opens the right place.

### DF-08 One project, one entry

- **Evidence.** The copied data has the same site two or three times: one live, others missing.
- **Do.** When a new project uses the name, domain or repository of an existing one, ask "Add to the existing project?" first. A merge tool moves domains, deployments and variables after showing a plan. Projects without a running deployment for 30 days fold under "Not running".
- **Accept.** Uploading the same folder twice from the CLI adds a deployment, not a project.

### DF-09 Notifications that mean something

- **Evidence.** 199 unread entries, not grouped.
- **Do.** Group by project and cause. A later success closes the failure. Tell people about: production failed, site down, certificate or domain problem, disk nearly full. Everything else is in Activity only.
- **Accept.** Replaying the copied events gives fewer than 10 entries.

### DF-10 Keys and rights

- **Evidence.** Setup keys are made with full access and no end date, and nothing points out keys that were never used.
- **Do.** Setup keys end after 24 hours or first use. New keys start with read. Keys not used for 30 days are marked, with "Remove unused". Agents sign in through the browser instead of a copied key.
- **Accept.** A fresh install has no lasting full-access key other than the owner's own session.

### DF-11 Connect in one press

- **Do.** GitHub through the app manifest: press, approve, choose repositories, back in Runway with the first build running. Cloudflare: paste a token or approve, choose the zone, records made and checked. Crowsnest, DiffOtter, Herald and KERN: approve on the other side, then health, reviews, mail and builds are linked.
- **Accept.** From an empty account to a live site from GitHub in under 3 minutes and at most 5 presses.

### DF-12 Own controls and words

- **Evidence.** Runway is close: no native select or date field, but 8 plain checkboxes although a `Switch` exists, 38 `required` fields with the browser's own bubbles, one `<details>`, and about 40 `title` tooltips. Durations never show hours ("185m 0s"), and future times read "1s ago".
- **Do.** Replace them, add tooltips that work by keyboard and touch. Say "Build failed, old one still live", not "Missing. Open the log to see why." Write "Settings are locked by the server", not internal terms.
- **Accept.** A lint rule keeps native ones out.

### DF-15 Preview links that end

- **Do.** The address the dashboard uses to show a protected preview should be made for one person and one deployment and end after some minutes. With DF-01 it is needed only for "Open live view".
- **Accept.** An address copied from yesterday asks for the password again.

### DF-13 Make it yours

- **Do.** Pin and order projects, choose cards or list, choose what the panel shows, choose the corner of the circle, name environments. Saved per person.

### DF-14 Compare with Vercel, Coolify and Dokploy

- **Do.** Same static site and same Next.js app on the same small server: time to first deployment, build, switch, first visit, memory at rest, presses to a custom domain, going back a version. **Accept.** A dated table in `docs/`, losses included.

## Order and hand-over

- **First, independent:** DF-01, DF-04, DF-06, DF-10, DF-15.
- **Then:** DF-05 after DF-04; DF-02, then DF-03 guided by its numbers; DF-08, DF-09.
- **Then:** DF-07, DF-11, DF-12, DF-13. **Last:** DF-14.

DF-04 is the risky one: it touches every hosted site's traffic. Build it behind a setting per project, try it on one site, and keep the direct route as the fallback when the proxy does not answer within 200 ms. It needs a security review of its own.

Follow [dashboard/DESIGN.md](../dashboard/DESIGN.md). Two of its rules already ask for this plan: "Show the site" and "One thing, one place".

Not checked: real deployments in the copy (it had no Docker, so "Missing" states there were not counted as faults), builds on another node, load tests, phones on a mobile network.

Real screenshots and the code sweep behind this plan show a private install, so they are not in the repository. On the owner's computer they are in `.examination/2026-12-27/` of the main checkout, which git ignores.
