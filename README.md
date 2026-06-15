# google-calendar-mcp

Local stdio MCP server for Google Calendar, authenticated with a **Google
service account** (no browser OAuth, no token expiry). Designed for headless /
always-on MCP clients where an interactive browser OAuth flow isn't possible.

## Why a service account (not user OAuth)

User-OAuth servers store tokens that expire every 7 days in Google "Testing"
mode and need a browser to re-auth — unworkable for a headless daemon. A
service account is fully non-interactive and never expires.

## Two ways to grant access

**Mode 1 — calendar sharing (works for ANY account, incl. personal `@gmail.com`).**
The target user shares their calendar with the service-account email; the server
accesses it directly, **no impersonation**. Leave `impersonateSubject` unset.

**Mode 2 — domain-wide delegation (Google Workspace only).**
The service account impersonates a user in your Workspace domain. Set
`impersonateSubject`. ⚠️ Personal `@gmail.com` accounts cannot be impersonated —
attempting it returns `unauthorized_client`.

## One-time Google setup

Common to both modes:

1. Create a GCP project and **enable the Google Calendar API**.
2. Create a **service account** and generate a **JSON key** → save as
   `service-account.json` here, `chmod 600`. Note the service account's
   **email** (`…@….iam.gserviceaccount.com`).

**Mode 1 (sharing):** each user opens Google Calendar → *Settings → [their
calendar] → Share with specific people or groups* → add the **service-account
email** with *"Make changes to events"* (or *"See all event details"* for
read-only). Then set `defaultCalendarId` to that calendar's id (usually the
owner's email). Leave `impersonateSubject` unset.

**Mode 2 (delegation):** on the service account, **enable domain-wide
delegation** and copy its numeric **Client ID**. A **Workspace super-admin**
authorizes that Client ID in *Admin console → Security → Access and data
control → API controls → Domain-wide delegation* with **both**
`https://www.googleapis.com/auth/calendar` **and**
`https://www.googleapis.com/auth/calendar.readonly` (scope matching is exact;
the smoke script requests the readonly scope). Set `impersonateSubject` to the
target user. Until this is done every call returns `unauthorized_client`.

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
| `serviceAccountKeyFile`| path to the SA JSON key (relative to this config)    |
| `impersonateSubject`   | **optional**; Workspace user to impersonate (Mode 2 only) |
| `defaultCalendarId`    | calendar when a tool omits `calendarId`; in Mode 1 set to the shared calendar's id (the owner's email) |
| `defaultTimeZone`      | IANA tz for created events / `get_current_time`      |
| `readOnly`             | `true` → write tools not registered, readonly scope  |

## Tools

Read: `list_calendars`, `list_events`, `search_events`, `get_event`,
`get_freebusy`, `get_current_time`.
Write (only when `readOnly: false`): `create_event`, `update_event`,
`delete_event`.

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
