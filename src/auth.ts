import { readFileSync } from "node:fs";
import { JWT } from "google-auth-library";
import { ConfigError } from "./config.js";

export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar";
export const CALENDAR_READONLY_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

interface ServiceAccountKey {
  client_email?: string;
  private_key?: string;
}

/**
 * Build a JWT client for the service account.
 *
 * - With `subject`: impersonates that user via Google Workspace domain-wide
 *   delegation. The Workspace super-admin must have authorized this service
 *   account's client ID for the requested scope, else `unauthorized_client`.
 *   Personal @gmail.com accounts CANNOT be impersonated this way.
 * - Without `subject`: a plain service-account token. The account only sees
 *   calendars explicitly shared with its email (the calendar-sharing model),
 *   which works for any account type including personal Gmail.
 */
export function createAuth(keyPath: string, subject: string | undefined, readOnly: boolean): JWT {
  let raw: string;
  try {
    raw = readFileSync(keyPath, "utf8");
  } catch {
    throw new ConfigError(`Cannot read service-account key file at "${keyPath}".`);
  }
  let key: ServiceAccountKey;
  try {
    key = JSON.parse(raw) as ServiceAccountKey;
  } catch {
    throw new ConfigError(`Service-account key at "${keyPath}" is not valid JSON.`);
  }
  if (!key.client_email || !key.private_key) {
    throw new ConfigError(
      `Service-account key at "${keyPath}" is missing client_email/private_key.`,
    );
  }
  return new JWT({
    email: key.client_email,
    key: key.private_key,
    scopes: [readOnly ? CALENDAR_READONLY_SCOPE : CALENDAR_SCOPE],
    // Only set when impersonating (Workspace DWD); omitted = sharing model.
    ...(subject ? { subject } : {}),
  });
}
