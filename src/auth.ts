import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { JWT, type OAuth2Client } from "google-auth-library";
import { ConfigError, type Config } from "./config.js";
import { OAuthManager, resolveTokenPath } from "./oauth.js";
import { scopesFor } from "./scopes.js";

/** The auth client bound to the Calendar API, plus the OAuth manager (OAuth mode only). */
export interface CalendarAuth {
  client: OAuth2Client;
  manager?: OAuthManager;
}

interface ServiceAccountKey {
  client_email?: string;
  private_key?: string;
}

function rel(baseDir: string, p: string): string {
  return isAbsolute(p) ? p : resolve(baseDir, p);
}

/**
 * Service-account JWT client.
 *
 * - With `subject`: impersonates that user via Google Workspace domain-wide
 *   delegation (super-admin must authorize the SA client ID for the scope,
 *   else `unauthorized_client`). Personal @gmail.com cannot be impersonated.
 * - Without `subject`: a plain service-account token; only sees calendars
 *   explicitly shared with the SA email.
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
    scopes: scopesFor(readOnly),
    // Only set when impersonating (Workspace DWD); omitted = direct/sharing.
    ...(subject ? { subject } : {}),
  });
}

/**
 * Resolve the configured auth method. Service account → a ready JWT (which
 * extends OAuth2Client). User OAuth → an OAuthManager whose client may be
 * un-credentialed until the chat-based sign-in (auth_start/auth_complete)
 * runs; this never throws on a missing/expired token, so the server still
 * starts and can recover interactively.
 */
export function createCalendarAuth(config: Config, configDir: string): CalendarAuth {
  if (config.serviceAccountKeyFile) {
    const client = createAuth(
      rel(configDir, config.serviceAccountKeyFile),
      config.impersonateSubject,
      config.readOnly,
    );
    return { client };
  }
  // config validation guarantees oauthCredentialsFile is set when no SA key.
  const manager = new OAuthManager(
    rel(configDir, config.oauthCredentialsFile!),
    resolveTokenPath(config, configDir),
    config.readOnly,
  );
  return { client: manager.client, manager };
}
