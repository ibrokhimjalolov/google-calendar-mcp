# google-calendar-mcp

Local stdio MCP server for Google Calendar. Two auth options, both built for
headless / always-on MCP clients:

- **Service account** — fully non-interactive, never expires. Best for Google
  Workspace calendars (domain-wide delegation) or any calendar shared with the
  service-account email.
- **User OAuth** — one-time browser consent, then a stored refresh token is
  refreshed headlessly forever. The path for personal `@gmail.com` calendars.

## Choosing an auth method

| Your calendar | Use | Why |
| --- | --- | --- |
| Personal `@gmail.com` | **Mode 3 — user OAuth** | A service account can't impersonate consumer accounts, and a personal calendar shared with a SA usually can't be "accepted" by it. OAuth is the reliable path. |
| Google Workspace | **Mode 2 — domain-wide delegation** | SA impersonates a domain user. Fully headless, no expiry. |
| Any calendar shared with the SA | **Mode 1 — calendar sharing** | Works well for Workspace-shared calendars; access by the shared calendar's id, no impersonation. |

Set **exactly one** of `serviceAccountKeyFile` / `oauthCredentialsFile` in the config.

## Setup

All modes: create a GCP project and **enable the Google Calendar API**.

### Modes 1 & 2 — service account
- Create a **service account**, generate a **JSON key** → save as
  `service-account.json` here, `chmod 600`. Note its **email** and **Client ID**.
- **Mode 1 (sharing):** the owner shares the calendar with the service-account
  email (*Make changes to events*); set `defaultCalendarId` to that calendar's id
  (often the owner's email); leave `impersonateSubject` unset.
- **Mode 2 (delegation, Workspace only):** a **Workspace super-admin** authorizes
  the SA Client ID in *Admin console → Security → Access and data control → API
  controls → Domain-wide delegation* with **both**
  `https://www.googleapis.com/auth/calendar` **and** `…/auth/calendar.readonly`
  (scope matching is exact). Set `impersonateSubject` to the target user.
  ⚠️ Personal `@gmail.com` can't be impersonated (`unauthorized_client`).

### Mode 3 — user OAuth (personal Gmail)
1. Configure the **OAuth consent screen** (User type *External*). To avoid the
   **7-day refresh-token expiry** of "Testing" mode, **publish the app to
   Production** — calendar is a sensitive scope, so you click past an
   "unverified app" warning once, but the token then doesn't expire. (Or add
   yourself as a Test user for short-lived testing.)
2. Create an **OAuth client ID** of type **Desktop app** → download the JSON →
   save as `oauth-credentials.json` here. See `config.oauth.example.json`.
3. Build, then run the one-time consent (opens a browser; choose the target
   Google account and approve):
   ```bash
   npm run build
   node dist/index.js auth ./config.json    # or: npm run auth -- ./config.json
   ```
   After you approve, the browser lands on a `http://localhost` page that fails
   to load — that's expected (no local server runs). Copy the `code` value from
   its address bar (or paste the whole URL) back into the terminal prompt. The
   refresh token is saved to `oauthTokenFile` (default
   `google-calendar-token.json`) and refreshed automatically — no browser again.

## Install & build

```bash
npm install
npm run build          # → dist/
cp config.example.json config.json   # then edit
```

## Verify

```bash
npm test                       # unit (config parsing)
npm run smoke -- ./config.json # live auth + lists calendars/events (read-only)
node dist/index.js ./config.json   # run the MCP server over stdio
```

In **Mode 1 (sharing)**, `list_calendars` may return an empty list — shared
calendars don't automatically appear in a service account's calendar list. That
is normal; access events directly via `defaultCalendarId` (the owner's email),
which is what the smoke script checks.

## Config (`config.json`)

| field                  | meaning                                              |
| ---------------------- | ---------------------------------------------------- |
| `serviceAccountKeyFile`| **(Mode 1/2)** path to the SA JSON key (relative to this config) |
| `impersonateSubject`   | optional, **Mode 2** only; Workspace user to impersonate |
| `oauthCredentialsFile` | **(Mode 3)** path to the Desktop-app OAuth client JSON |
| `oauthTokenFile`       | **(Mode 3)** refresh-token store; default `google-calendar-token.json` |
| `defaultCalendarId`    | calendar when a tool omits `calendarId`; for a shared/secondary calendar set its id (often the owner's email) |
| `defaultTimeZone`      | IANA tz for created events / `get_current_time`      |
| `readOnly`             | `true` → write tools not registered, readonly scope  |

Set **exactly one** of `serviceAccountKeyFile` / `oauthCredentialsFile`.

## Tools

Read: `list_calendars`, `list_events`, `search_events`, `get_event`,
`get_freebusy`, `get_current_time`.
Write (only when `readOnly: false`): `create_event`, `update_event`,
`delete_event`.
Sign-in (OAuth mode only): `auth_status`, `auth_start`, `auth_complete`.

## Re-authentication (chat-based, no terminal)

In OAuth mode the server starts even with **no or expired token**, so a headless
agent can sign in — or recover when the token expires — entirely through chat,
with no terminal and no restart:

1. A calendar tool returns *"Not signed in … Call auth_start"* (this also fires
   when a refresh token expires or is revoked → `invalid_grant`).
2. `auth_start` → returns a Google sign-in URL. The agent shows it to the user.
3. The user opens it, approves, and is redirected to a `http://localhost…` page
   (it may fail to load — that's fine). They copy the `code` value, or the whole
   localhost URL.
4. `auth_complete` with that code/URL → the refresh token is saved and applied
   to the **running** process immediately.

The token then refreshes automatically until it expires/is revoked, at which
point step 1 repeats. (Publishing the OAuth app to Production avoids the 7-day
"Testing"-mode refresh-token expiry.) The terminal `node dist/index.js auth`
command remains for initial/local setup.

## MCP client configuration

Copy the `google-calendar` block from [`mcp.example.json`](mcp.example.json) into
your client, replacing the two paths with the absolute paths on your machine
(build first: `npm install && npm run build`):

- **Claude Code** — a project `.mcp.json` (top-level `mcpServers`).
- **Claude Desktop** — `claude_desktop_config.json` (`mcpServers` under the root).

```json
{
  "mcpServers": {
    "google-calendar": {
      "command": "node",
      "args": [
        "/ABSOLUTE/PATH/TO/google-calendar-mcp/dist/index.js",
        "/ABSOLUTE/PATH/TO/google-calendar-mcp/config.json"
      ]
    }
  }
}
```

For a **headless / non-interactive** client (a daemon that can't interactively
approve project MCP servers), also enable it in the project's
`.claude/settings.json` — `{ "enableAllProjectMcpServers": true }`, or list it
explicitly with `{ "enabledMcpjsonServers": ["google-calendar"] }`.
