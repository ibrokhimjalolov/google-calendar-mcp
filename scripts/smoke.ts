/**
 * Auth smoke test — run BEFORE wiring into MCP:
 *   npm run smoke -- ./config.json
 *
 * Builds the service-account JWT, impersonates the configured subject, and
 * lists calendars + the next 7 days of events (read-only). A `unauthorized_client`
 * error here means domain-wide delegation has NOT been authorized by a Workspace
 * admin for this service account's client ID + scope.
 */
import { dirname, isAbsolute, resolve } from "node:path";
import { loadConfig } from "../src/config.js";
import { createAuth } from "../src/auth.js";
import { CalendarClient } from "../src/calendar.js";

const configPath = process.argv[2] ?? "./config.json";
const config = loadConfig(configPath);
const keyPath = isAbsolute(config.serviceAccountKeyFile)
  ? config.serviceAccountKeyFile
  : resolve(dirname(configPath), config.serviceAccountKeyFile);

const auth = createAuth(keyPath, config.impersonateSubject, true);
const client = new CalendarClient(auth, config.defaultCalendarId, config.defaultTimeZone);

console.log(`Impersonating: ${config.impersonateSubject}\n`);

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
