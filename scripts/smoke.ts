/**
 * Auth smoke test — run BEFORE wiring into MCP:
 *   npm run smoke -- ./config.json
 *
 * Resolves the configured auth (service account OR user OAuth), lists calendars
 * + the next 7 days of events. Works for whichever auth method the config uses.
 *
 * `unauthorized_client` (service account + impersonateSubject) => domain-wide
 * delegation isn't authorized. `404 Not Found` => the identity has no access to
 * defaultCalendarId. OAuth config with no token => run `node dist/index.js auth`.
 */
import { dirname } from "node:path";
import { loadConfig } from "../src/config.js";
import { createCalendarAuth } from "../src/auth.js";
import { CalendarClient } from "../src/calendar.js";

const configPath = process.argv[2] ?? "./config.json";
const config = loadConfig(configPath);
const auth = createCalendarAuth(config, dirname(configPath));
const client = new CalendarClient(auth, config.defaultCalendarId, config.defaultTimeZone);

console.log(`Auth: ${config.serviceAccountKeyFile ? "service account" : "user OAuth"}`);
console.log(`Default calendar: ${config.defaultCalendarId}\n`);

const calendars = await client.listCalendars();
console.log("Calendars:");
console.log(JSON.stringify(calendars, null, 2));

const now = new Date();
const weekLater = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
const events = await client.listEvents({
  timeMin: now.toISOString(),
  timeMax: weekLater.toISOString(),
  maxResults: 10,
});
console.log("\nUpcoming events (next 7 days):");
console.log(JSON.stringify(events, null, 2));
