# google-calendar-mcp

Local stdio MCP server for Google Calendar, authenticated with a **Google
service account + domain-wide delegation** (no browser OAuth, no token expiry).
Designed for headless / always-on MCP clients where an interactive browser
OAuth flow isn't possible.

## Why service account (not user OAuth)

The popular off-the-shelf servers use user OAuth, whose tokens expire every 7
days in Google "Testing" mode and require a browser to re-auth — unworkable for
a headless daemon. A service account impersonating a Workspace user via
domain-wide delegation is fully non-interactive and never expires.

## One-time Google setup (prerequisites)

1. Create a GCP project (ideally under your Google Workspace org) and **enable
   the Google Calendar API**.
2. Create a **service account** and generate a **JSON key** → save as
   `service-account.json` here, `chmod 600`.
3. On the service account, **enable domain-wide delegation**; copy its numeric
   **Client ID**.
4. **A Google Workspace super-admin** authorizes that Client ID in
   *Admin console → Security → Access and data control → API controls →
   Domain-wide delegation* with scope
   `https://www.googleapis.com/auth/calendar` (or `…/auth/calendar.readonly`).
   Until this is done every call returns `unauthorized_client`.
5. Set `impersonateSubject` to the user whose calendar you manage
   (e.g. `you@your-domain.com`).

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

## Config (`config.json`)

| field                  | meaning                                              |
| ---------------------- | ---------------------------------------------------- |
| `serviceAccountKeyFile`| path to the SA JSON key (relative to this config)    |
| `impersonateSubject`   | Workspace user to act as                             |
| `defaultCalendarId`    | calendar used when a tool omits `calendarId`         |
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
