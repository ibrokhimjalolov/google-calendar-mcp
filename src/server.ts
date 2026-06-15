import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createCalendarAuth } from "./auth.js";
import { CalendarClient } from "./calendar.js";
import type { Config } from "./config.js";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

async function guard(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Unexpected error.");
  }
}

const AUTH_HINT =
  "Not signed in to Google Calendar (no token, or it expired/was revoked). " +
  "Call auth_start to get a sign-in link, then auth_complete with the code.";

/**
 * Build the MCP server. `configDir` is the directory of the config file, used
 * to resolve relative key/credential/token paths.
 */
export function buildServer(config: Config, configDir: string): { server: McpServer } {
  const auth = createCalendarAuth(config, configDir);
  const { manager } = auth;
  const client = new CalendarClient(auth.client, config.defaultCalendarId, config.defaultTimeZone);
  const server = new McpServer({ name: "google-calendar-mcp", version: "0.1.0" });

  // Map auth failures (OAuth mode) to the chat-based recovery hint.
  function mapErr(err: unknown): string {
    const m = err instanceof Error ? err.message : String(err);
    if (
      manager &&
      /invalid_grant|Token has been expired or revoked|No access, refresh token|No refresh token is set/i.test(m)
    ) {
      return `${AUTH_HINT} (underlying error: ${m})`;
    }
    return m;
  }

  // Calendar-tool wrapper: in OAuth mode, short-circuit when not signed in, and
  // translate expiry/revocation errors into the recovery hint.
  async function calGuard(fn: () => Promise<ToolResult>): Promise<ToolResult> {
    if (manager && !manager.isAuthed()) return fail(AUTH_HINT);
    try {
      return await fn();
    } catch (err) {
      return fail(mapErr(err));
    }
  }

  const calendarIdField = z
    .string()
    .optional()
    .describe(`Calendar id; omit for default ("${config.defaultCalendarId}").`);

  server.registerTool(
    "list_calendars",
    {
      title: "List calendars",
      description: "List calendars the authenticated identity can access.",
      inputSchema: {},
    },
    async () => calGuard(async () => ok(await client.listCalendars())),
  );

  server.registerTool(
    "list_events",
    {
      title: "List events",
      description: "List events in a time window (expands recurring, ordered by start time).",
      inputSchema: {
        calendarId: calendarIdField,
        timeMin: z.string().optional().describe("ISO 8601 lower bound, e.g. 2026-06-16T00:00:00+05:00"),
        timeMax: z.string().optional().describe("ISO 8601 upper bound"),
        q: z.string().optional().describe("Free-text search across event fields"),
        maxResults: z.number().int().min(1).max(250).default(25),
      },
    },
    async (a) => calGuard(async () => ok(await client.listEvents(a))),
  );

  server.registerTool(
    "search_events",
    {
      title: "Search events",
      description: "Full-text search for events matching a query, optionally within a time window.",
      inputSchema: {
        q: z.string().describe("Free-text query"),
        calendarId: calendarIdField,
        timeMin: z.string().optional(),
        timeMax: z.string().optional(),
        maxResults: z.number().int().min(1).max(250).default(25),
      },
    },
    async (a) => calGuard(async () => ok(await client.listEvents(a))),
  );

  server.registerTool(
    "get_event",
    {
      title: "Get event",
      description: "Fetch a single event by id.",
      inputSchema: { eventId: z.string(), calendarId: calendarIdField },
    },
    async ({ eventId, calendarId }) => calGuard(async () => ok(await client.getEvent(eventId, calendarId))),
  );

  server.registerTool(
    "get_freebusy",
    {
      title: "Get free/busy",
      description: "Return busy intervals for one or more calendars in a window (availability check).",
      inputSchema: {
        timeMin: z.string().describe("ISO 8601 start of window"),
        timeMax: z.string().describe("ISO 8601 end of window"),
        calendarIds: z.array(z.string()).optional().describe("Defaults to the default calendar"),
      },
    },
    async ({ timeMin, timeMax, calendarIds }) =>
      calGuard(async () => ok(await client.getFreeBusy(timeMin, timeMax, calendarIds))),
  );

  server.registerTool(
    "get_current_time",
    {
      title: "Get current time",
      description: "Current time as ISO (UTC) plus the configured local time zone — anchor for relative dates.",
      inputSchema: {},
    },
    async () =>
      guard(async () => {
        const now = new Date();
        return ok({
          iso: now.toISOString(),
          timeZone: config.defaultTimeZone,
          local: now.toLocaleString("sv-SE", { timeZone: config.defaultTimeZone }),
        });
      }),
  );

  if (!config.readOnly) {
    server.registerTool(
      "create_event",
      {
        title: "Create event",
        description:
          "Create an event. start/end are ISO 8601 datetimes (timed) or YYYY-MM-DD (all-day).",
        inputSchema: {
          summary: z.string(),
          start: z.string().describe("ISO datetime or YYYY-MM-DD"),
          end: z.string().describe("ISO datetime or YYYY-MM-DD"),
          calendarId: calendarIdField,
          timeZone: z.string().optional().describe(`IANA tz; default "${config.defaultTimeZone}"`),
          description: z.string().optional(),
          location: z.string().optional(),
          attendees: z.array(z.string().email()).optional(),
          sendUpdates: z.enum(["all", "externalOnly", "none"]).default("none"),
        },
      },
      async (a) => calGuard(async () => ok(await client.createEvent(a))),
    );

    server.registerTool(
      "update_event",
      {
        title: "Update event",
        description: "Patch fields on an existing event (only provided fields change).",
        inputSchema: {
          eventId: z.string(),
          calendarId: calendarIdField,
          summary: z.string().optional(),
          start: z.string().optional(),
          end: z.string().optional(),
          timeZone: z.string().optional(),
          description: z.string().optional(),
          location: z.string().optional(),
          sendUpdates: z.enum(["all", "externalOnly", "none"]).default("none"),
        },
      },
      async (a) => calGuard(async () => ok(await client.updateEvent(a))),
    );

    server.registerTool(
      "delete_event",
      {
        title: "Delete event",
        description: "Delete an event by id.",
        inputSchema: {
          eventId: z.string(),
          calendarId: calendarIdField,
          sendUpdates: z.enum(["all", "externalOnly", "none"]).default("none"),
        },
      },
      async ({ eventId, calendarId, sendUpdates }) =>
        calGuard(async () => ok(await client.deleteEvent(eventId, calendarId, sendUpdates))),
    );
  }

  // Chat-based sign-in tools (OAuth mode only). Let the agent recover from a
  // missing/expired token without a terminal or a restart.
  if (manager) {
    server.registerTool(
      "auth_status",
      {
        title: "Auth status",
        description: "Whether Google Calendar sign-in is currently active.",
        inputSchema: {},
      },
      async () => guard(async () => ok({ authenticated: manager.isAuthed() })),
    );

    server.registerTool(
      "auth_start",
      {
        title: "Start Google sign-in",
        description:
          "Get a Google sign-in URL. Use when not signed in or the token expired. Show the URL to the user; after they approve, copy the code (or the full localhost URL the browser is redirected to) and call auth_complete.",
        inputSchema: {},
      },
      async () =>
        guard(async () => {
          const url = await manager.start();
          return ok({
            url,
            next:
              "Open this URL, choose the calendar's Google account, and approve. The browser will then try to open a 'localhost' page that may fail to load — that's expected. Copy the code value (or the whole localhost URL from the address bar) and call auth_complete with it.",
          });
        }),
    );

    server.registerTool(
      "auth_complete",
      {
        title: "Finish Google sign-in",
        description: "Complete sign-in using the code (or full localhost redirect URL) from auth_start.",
        inputSchema: {
          code: z
            .string()
            .describe("The authorization code, or the full http://localhost/...?code=... URL"),
        },
      },
      async ({ code }) =>
        guard(async () => {
          await manager.submitCode(code);
          return ok({ authenticated: true, message: "Signed in — Calendar tools are ready." });
        }),
    );
  }

  return { server };
}
