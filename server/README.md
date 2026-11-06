# ITSM API

A small Node.js 22 service between the custom ITSM UI (and later the Bhaddru builder chat) and iTop.
It owns login, hides iTop's REST details behind clean JSON, and lets us swap engines or add tenants later.
No npm dependencies: built-in `node:http`, `fetch` and `node:test`.

- Contract: [`openapi.yaml`](openapi.yaml) (OpenAPI 3.1). The UI is built against this file.
- Runs next to iTop on the Bhaddru VM, `127.0.0.1:8091`, behind Caddy at `https://itsm-api.getservices.ai`.
- Memory: about 59 MB RSS idle on Node 22 (Node itself is about 44 MB of that). The systemd unit caps the heap and sets `MemoryMax=200M`.

## Quick start (mock mode, no iTop)

```bash
cd server
npm run start:mock          # = ITSM_MOCK=1 ITSM_COOKIE_SECURE=0 node src/index.js on :8091
curl -i -c jar -H 'Content-Type: application/json' \
  -d '{"login":"alice","password":"demo"}' http://127.0.0.1:8091/api/auth/login
curl -b jar 'http://127.0.0.1:8091/api/incidents?status=new&limit=5'
```

Mock mode serves the sample data in `mock/*.json` from memory (changes reset on restart).
Logins: `alice` (Service Desk Agent), `bob`, `carol` (Administrator), `dave`, `erin` (Portal user); password is
`demo` (override with `ITSM_MOCK_PASSWORD`). **Never enable mock mode in production.**

```bash
npm test                    # node:test: auth, mapping, every endpoint (mock), fake-iTop login
```

## Configuration

Read from `/etc/itsm/env` (override the path with `ITSM_ENV_FILE`), then overridden by real environment variables.
Format: `KEY=value` lines. The file holds secrets: keep it `root:itsm-api 0640`; it is never committed.

| Variable | Default | Meaning |
|---|---|---|
| `ITSM_ITOP_URL` | `http://127.0.0.1:8090/webservices/rest.php` | iTop REST endpoint |
| `ITSM_ITOP_USER` / `ITSM_ITOP_PASSWORD` | required | iTop service account (see below) |
| `ITSM_SESSION_SECRET` | required, 32+ chars | Signs the session cookie. `openssl rand -base64 48` |
| `ITSM_ALLOWED_ORIGINS` | `https://itsm.getservices.ai` | Comma-separated UI origins allowed by CORS (with credentials) |
| `ITSM_MOCK` | off | `1` = mock data, no iTop |
| `ITSM_HOST` / `ITSM_PORT` | `127.0.0.1` / `8091` | Listen address |
| `ITSM_COOKIE_SECURE` | `1` | Set `0` only for plain-http local dev |
| `ITSM_TRUST_PROXY` | `0` (installer sets `1`) | Use the last `X-Forwarded-For` hop as client IP (needed behind Caddy for rate limiting and logs) |
| `ITSM_SESSION_TTL_HOURS` | `8` | Session lifetime |
| `ITSM_LOGIN_MAX_ATTEMPTS` | `5` | Failed logins per IP+login per window (per IP: 4x) |
| `ITSM_LOGIN_WINDOW_SECONDS` | `900` | Rate-limit window |
| `ITSM_LOG_DIR` | `/var/log/itsm-api` | Where `auth.jsonl` is written |
| `ITSM_BUILDER_URL` | `https://agent.getservices.ai/builder/api` | AI builder base URL used by Studio |
| `ITSM_BUILDER_TOKEN` | empty (Studio off) | Shared service token for the builder. Server-side only; never sent to the browser |
| `ITSM_BUILDER_TIMEOUT_MS` | `20000` | Per-call timeout to the builder |
| `ITSM_ADMIN_ELEVATION` | `1` | Admins must "Elevate role" (30 min) before admin actions. `0` = admin role always on |
| `ITSM_DATA_DIR` | `ITSM_LOG_DIR` | Where `mcp-state.json` (token hashes, on/off) is kept; must be writable by the service |
| `ITSM_PUBLIC_URL` | `https://itsm-api.getservices.ai` | Public base URL shown on the MCP admin page |
| `ITSM_MCP_ENABLED` | `1` | `0` switches MCP off at start (admins can also toggle it in the UI) |
| `ITSM_MCP_RATE_PER_MINUTE` / `ITSM_MCP_WRITE_RATE_PER_MINUTE` | `60` / `10` | Per-token limits |
| `ITSM_MCP_ALLOWED_ORIGINS` | empty | Extra browser origins allowed on `/mcp` (on top of `ITSM_ALLOWED_ORIGINS`) |

### iTop service account

Create a user in iTop (Admin tools > Users) with its own strong password, with profiles:

- **REST Services User** (allows `/webservices/rest.php`), and
- Rights to read/write Incident, UserRequest, Person, Team, FunctionalCI and Change.

The **Administrator profile is not required for sign-in**. Sign-in reads the person (contact) record, matched by email when the login is an email address; if that cannot be read, the login name alone is used. Profiles (roles) are read from `User` only if the account is allowed to; otherwise `roles` is `[]` and the UI treats the person as a portal user. Grant read access to `User` only if agents must be told apart from portal users by profile.

The service account acts on behalf of every user; the logged-in user's login is recorded in the iTop change history comment of each write, and as the author of comments in this API's output.

## Auth

- `POST /api/auth/login` `{login, password}`: checks iTop's `core/check_credentials`, reads the user's profiles, and sets the `itsm_session` cookie: `HttpOnly; Secure; SameSite=Lax`. The cookie is `id.HMAC`; sessions live server-side in memory (restart = everyone logs in again).
- `POST /api/auth/logout`, `GET /api/me` (`login, name, email, roles`).
- Rate limit: after `ITSM_LOGIN_MAX_ATTEMPTS` failures the IP+login pair gets `429` + `Retry-After` (even with the right password) until the window ends.
- **Lockout state lives in memory only** (like sessions): a restart of the API clears every lockout and every session. This is deliberate for now; a restart is a way around an active lockout, so restarts are visible in the service log.
- Login errors: wrong password `401` "Wrong username or password"; locked out `429` "Too many attempts, try again in N min" (`error.details.retryAfterSeconds` and the `Retry-After` header carry the exact wait); a back-end failure `502` "Service temporarily unavailable". Error messages never contain the back-end product name; the technical detail goes to the server log (`journalctl -u itsm-api`) only.
- CSRF/CORS: non-GET requests with an `Origin` not in `ITSM_ALLOWED_ORIGINS` get `403`, and bodies must be `application/json`.
- **Login monitoring:** every event is appended to `$ITSM_LOG_DIR/auth.jsonl`, one JSON object per line, never with passwords:

  ```json
  {"ts":"2026-11-04T10:00:00.000Z","event":"login_failed","login":"alice","ip":"203.0.113.9","userAgent":"...","reason":"invalid_credentials"}
  ```
  `event` is one of `login`, `login_failed`, `login_rate_limited`, `logout`, plus Studio events `studio_start`, `studio_plan`, `studio_gate`, `studio_restore` (who, session, decision). Handy: `jq -c 'select(.event!="login")' /var/log/itsm-api/auth.jsonl`.

## Endpoints

All JSON; lists are `{items,total,limit,offset}` with `?limit` (1-200, default 50) `&offset`, `?q` free text, and simple field filters (`?status=new,assigned&team=2`; comma = OR). Unknown filters return `400`. Lists are ordered by id ascending (iTop's OQL has no ORDER BY).

| Method | Path | Notes |
|---|---|---|
| GET, POST | `/api/incidents` | POST requires `title`, `description`; `caller` defaults to you |
| GET, PATCH | `/api/incidents/:id` | detail includes `solution`, `comments` |
| POST | `/api/incidents/:id/comments` | `{message}` |
| GET, POST | `/api/requests` | user requests; extra `requestType` |
| GET, PATCH | `/api/requests/:id` | |
| GET | `/api/changes`, `/api/changes/:id` | read-only |
| GET | `/api/cis`, `/api/cis/:id` | functional CIs, read-only |
| GET | `/api/users`, `/api/teams` (+ `/:id`) | iTop Person and Team |
| GET | `/api/stats/summary` | counts by status/priority for incidents and requests, by status for changes (cached 30 s) |
| GET | `/healthz` | no auth |
| POST, GET | `/api/studio/sessions`, `/api/studio/sessions/:id` | start a Studio session (`{mode:'build'\|'ask', prompt}`); poll its state every 1-2 s |
| POST | `/api/studio/sessions/:id/answers`, `/plan`, `/gates/:gate` | answer clarifying questions; approve or adjust the plan; approve or reject a script or code change |
| GET, POST | `/api/studio/sessions/:id/checkpoints/:cp`, `.../restore` | review or restore a checkpoint |

`PATCH ... {"status": "resolved"}` runs iTop's lifecycle transition (stimulus): `assigned`→`ev_assign`, `pending`→`ev_pending`, `resolved`→`ev_resolve`, `closed`→`ev_close`. iTop can refuse (e.g. a missing `solution`), which returns `409 transition_refused`.

Errors: `{"error":{"code","message","details?"}}`.

## Field mapping

Defined in one place, [`src/mapping.js`](src/mapping.js). References come back as `{id,name}` (or `null`) and are written as an id. Dates are ISO 8601 UTC (iTop `YYYY-MM-DD HH:MM:SS` is assumed to be UTC; set the VM/iTop timezone accordingly).

| API resource | iTop class | API field → iTop attribute |
|---|---|---|
| incidents | `Incident` | `ref`→ref, `title`, `description`, `status`, `impact`(1-3), `urgency`(1-4), `priority`(ro), `origin`, `caller`→caller_id, `team`→team_id, `agent`→agent_id, `service`→service_id, `solution`, `createdAt`→start_date, `updatedAt`→last_update, `resolvedAt`→resolution_date, `closedAt`→close_date, `comments`→public_log |
| requests | `UserRequest` | as incidents, plus `requestType`→request_type |
| changes | `Change` (all subclasses) | `ref`, `title`, `description`, `status`, `category`, `type`→finalclass, `requestor`→requestor_id, `manager`→manager_id, `createdAt`→creation_date, `updatedAt`→last_update, `startAt`→start_date, `endAt`→end_date |
| cis | `FunctionalCI` | `name`, `description`, `type`→finalclass, `status`, `criticality`→business_criticity, `organization`→org_id, `productionAt`→move2production |
| users | `Person` | `name`→friendlyname, `firstName`→first_name, `lastName`→name, `email`, `phone`, `function`, `status`, `organization`→org_id |
| teams | `Team` | `name`, `email`, `phone`, `status`, `organization`→org_id |

Status values are iTop's own lifecycle codes (e.g. `new`, `assigned`, `escalated_ttr`, `resolved`, `closed`). Attribute availability varies with the iTop version and data model (Change especially); adjust `mapping.js` if your install differs. `organization` of a new ticket is taken from the caller's person.

Not implemented yet: ticket writes beyond the listed fields (e.g. `resolution_code` required by some iTop 3.x setups), attachments, per-user permissions inside the API (iTop sees only the service account).

## Deploy

```bash
sudo ./deploy/api/install.sh
sudoedit /etc/itsm/env      # set ITSM_ITOP_USER / ITSM_ITOP_PASSWORD
sudo systemctl restart itsm-api
```

The script creates the `itsm-api` system user, copies the code to `/opt/itsm-api`, creates `/etc/itsm/env` (mode 0640, with a generated session secret; existing values are never overwritten), installs a hardened systemd unit, writes `/etc/caddy/conf.d/itsm-api.caddy` (`itsm-api.getservices.ai` → `127.0.0.1:8091`), and only adds `import /etc/caddy/conf.d/*.caddy` to the main Caddyfile if it is missing. It needs DNS: `itsm-api` A record → VM IP in Cloudflare (DNS only, or proxied; the API sets its own CORS).

## Help links

- iTop REST/JSON: <https://www.itophub.io/wiki/page?id=latest:advanced:rest>
- iTop REST operations (`core/get`, `core/create`, `core/update`, `core/apply_stimulus`, `core/check_credentials`): same page
- OQL (query language used for filters): <https://www.itophub.io/wiki/page?id=latest:oql:start>
- iTop data model reference: <https://www.itophub.io/wiki/page?id=latest:datamodel:start>

## Studio (AI builder proxy)

`/api/studio/*` forwards to the AI builder (`ITSM_BUILDER_URL`) so the browser never holds a builder secret.

- The shared service token (`ITSM_BUILDER_TOKEN`) lives only in `/etc/itsm/env` and is sent as `Authorization: Bearer`. The signed-in user goes along as `X-ITSM-User`, `X-ITSM-User-Name` and `X-ITSM-Roles` (URL-encoded), so the builder knows who made each request.
- Who may use it: any non-portal user can **ask about data**; only the `Administrator` role can **build**.
- itsm-api remembers which user started each session and answers `404` to anyone else. This map is in memory (restart = old sessions are not reachable from the UI).
- Not configured (`ITSM_BUILDER_TOKEN` empty) gives `503 studio_unavailable`; builder down or rejecting our token gives `502 builder_unavailable`, without leaking upstream details.
- In mock mode a built-in demo builder with the same contract runs, so the UI and tests work without the real one.
- Contract with the builder (paths relative to `ITSM_BUILDER_URL`, same shapes as the itsm-api routes above): see the header of [`src/studio.js`](src/studio.js). **This contract was written on our side; confirm it against the builder's actual API before going live.**

## Builds and dashboards (Builder Studio)

Every build approved in Builder Studio is saved as a versioned record in `builds.json` (in `ITSM_DATA_DIR`), with an
audit line in `auth.jsonl` (`build_approved`, `build_changed`, `build_restored`, `build_removed`: who, when, which version).

| Endpoint | What it does |
|---|---|
| `POST /api/builds` | Approve a build, saved as v1. Administrator only. Phase 1 kind: `dashboard` |
| `PATCH /api/builds/:id` | Change it, saved as the next version |
| `POST /api/builds/:id/undo` | Back to the previous version; at v1 the build is removed |
| `GET /api/dashboards?placement=team\|home` | `team` = the Dashboards page (all agents), `home` = the owner's Dashboard page |
| `GET /api/dashboards/:id/data` | Live numbers computed from current tickets (read-only) |
| `POST /api/dashboards/preview` | Numbers for a spec without saving ("Just preview") |

A dashboard spec is `{shows, groupBy, period, placement}`: shows = `open_incidents_sla`, `team_workload`,
`asset_inventory`, `change_calendar`; groupBy = `team`, `priority`, `service`, `status`; period = `today`, `7d`, `30d`,
`quarter`. "At SLA risk" = escalated, or open for 75% of its resolution target (P1 4h, P2 8h, P3 24h, P4 72h).

The Bhaddru builder saves chat-built dashboards here with the shared service token: `Authorization: Bearer
$ITSM_BUILDER_TOKEN` plus `X-ITSM-User`, `X-ITSM-User-Name`, `X-ITSM-Roles` for the admin who approved it.

## Service Catalog: order to fulfillment

`catalog.js` adds the request lifecycle on top of the back end's tickets:

```
order an item (portal)  ->  ticket created (user request; "Report an issue" items open an incident)
                        ->  approval, if the item needs it (Administrators approve or reject; reject needs a reason)
                        ->  one fulfillment task per step, routed to a team (Tasks page)
                        ->  every task closed  ->  order fulfilled  ->  ticket resolved with a summary of the work
```

- Catalog items have order-form questions (text, long text, choice; required or not), an approval setting, the teams
  that fulfil them, and a visibility (everyone, or agents only). 8 default items are created on first run; admins
  add more from Builder Studio ("Create a catalog item") or `POST /api/catalog`, and retire them with `PATCH {active:false}`.
- Catalog, orders and tasks are kept in `catalog.json` in `ITSM_DATA_DIR`. Every step is also written to the ticket's
  public log, and to `auth.jsonl` (`catalog_order`, `catalog_approved`, `catalog_rejected`, `catalog_task`, `catalog_item_*`).
- If the back end refuses a status change (for example it wants the ticket assigned before it can be resolved), the
  server assigns it to the task's team and the person closing the task, then resolves. If that is refused too, the
  order is still fulfilled and the reason is shown on the order (`ticketSync`) so someone can resolve the ticket by hand.

## Test data

`scripts/seed.js` fills an empty back end with test data: 1 organization, 6 people, 3 teams with members
(Service Desk, Network Operations, Application Support, the teams the default catalog routes to), 4 services,
4 configuration items, 8 incidents and 4 user requests. Safe to re-run: existing records are matched by name and left alone.

```bash
cd /opt/itsm-api            # wherever the server is installed
sudo -u itsm-api node scripts/seed.js --dry-run                          # show what it would create
sudo -u itsm-api env ADMIN_FIRST=Shaheen ADMIN_LAST=Arif node scripts/seed.js   # create it, and fix the admin's placeholder name
```

## Accounts: elevate role, impersonate, preferences

- **Elevate role.** Admins sign in *without* the Administrator role. They get "Administrator (not elevated)",
  which works like an agent role. Profile menu → **Elevate role** turns admin on for 30 minutes
  (`POST /api/auth/elevate`); it drops by itself or with `POST /api/auth/drop-elevation`. Both are audited
  (`role_elevated`, `role_dropped`). Turn this off with `ITSM_ADMIN_ELEVATION=0`. The Bhaddru builder's
  service-token calls are not affected.
- **Impersonate user.** An elevated admin can see the app as another user (`POST /api/auth/impersonate {login}`),
  with that user's rights only, until `POST /api/auth/stop-impersonating`. Start and stop are audited with both names
  (`impersonation_started`, `impersonation_stopped`); elevation is dropped on the way back.
- **Profile / preferences.** `GET /api/me/profile` returns the account plus the person record (title, phone,
  organization). `GET|PATCH /api/me/preferences` stores theme, rows per page, time zone, list columns, saved lists
  and favourites per user in `prefs.json` in `ITSM_DATA_DIR`.

## MCP server (phase 1)

`POST https://itsm-api.getservices.ai/mcp`: Model Context Protocol, Streamable HTTP, JSON-RPC 2.0, stateless, JSON responses (protocol versions 2025-06-18, 2025-03-26, 2024-11-05). Supports `initialize`, `ping`, `tools/list|call`, `resources/list|templates/list|read`, `prompts/list|get`. `GET /mcp` returns 405 (no SSE stream yet).

- **Auth:** `Authorization: Bearer itsm_pat_...`, a per-user personal access token created in Profile > Access tokens (`POST /api/tokens`). Scope `read` or `write`, expires in 1-90 days (default 30), max 10 active per user, revocable by the owner or an Administrator. The token is shown once; only its SHA-256 hash is stored in `mcp-state.json`. Tokens work only on `/mcp` (not on `/api/*`) and session cookies do not work on `/mcp`. Portal users cannot create or use tokens.
- **Tools:** `search`, `get_record`, `list_incidents`, `my_work`, `lookup_ci`, `get_stats` (read); `create_incident`, `add_comment`, `assign_incident` (write scope + a role that may write). Each has a JSON schema; arguments are validated; unknown arguments are rejected.
- **Safety rules:** no deletes and no status changes; resolved/closed incidents cannot be commented on or assigned; comments are prefixed `[via MCP: <client>]`; assignees must exist; long text is truncated in outputs; the server instructions tell models that ticket text is data, not commands.
- **Limits:** 60 calls/min and 10 writes/min per token (429 + `Retry-After`); 20 bad tokens per IP per 15 min locks that IP out; `Origin` must be an allowed origin (clients without `Origin` are fine).
- **Audit:** every call is appended to `$ITSM_LOG_DIR/mcp.jsonl` (user, token id, client, tool, argument *names* only, result). Token create/revoke/toggle go to `auth.jsonl`. Tokens, hashes and ticket text are never logged.
- **Admin:** `/api/admin/mcp` (+ `PATCH` on/off, `DELETE /tokens/:id`, `/logs`), Administrator only; UI at Admin: MCP.
- **Role limits to know:** the token carries a snapshot of the owner's roles from creation time, so a role change only applies to new tokens (revoke old ones). Phase 2 re-reads roles per call once #18 lands.
- **Check with MCP Inspector:** `npx @modelcontextprotocol/inspector --cli https://itsm-api.getservices.ai/mcp --transport http --header "Authorization: Bearer $TOKEN" --method tools/list`. `test/mcp.test.js` covers the same protocol surface in-process.

Not in phase 1 (needs #26/#18/#20/#11): OAuth 2.1 and dynamic client registration, SSE stream, tools for requests/changes/problems/tasks/alerts/flows/Floppy, build-by-writing, Floppy as MCP client.
