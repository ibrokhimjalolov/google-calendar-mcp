import { readFileSync } from "node:fs";
import { z } from "zod";

export const configSchema = z
  .object({
    // --- Auth: set EXACTLY ONE of the two methods below ---

    // Method 1 — service account. Path to the SA JSON key file (relative to
    // this config). Works headless. For personal @gmail.com calendars the
    // target calendar must be SHARED with the service-account email (and even
    // then, consumer accounts often can't grant a SA effective access — use
    // OAuth instead). For Google Workspace, optionally set impersonateSubject.
    serviceAccountKeyFile: z.string().min(1).optional(),
    // OPTIONAL, service-account only: the Workspace user to impersonate via
    // domain-wide delegation. Not valid for personal @gmail.com accounts.
    impersonateSubject: z.string().email().optional(),

    // Method 2 — user OAuth (the path for personal @gmail.com accounts). Path
    // to a Google OAuth client JSON of type "Desktop app" (client id/secret).
    // Run `node dist/index.js auth <config>` once to grant consent; the refresh
    // token is stored in oauthTokenFile and refreshed headlessly thereafter.
    oauthCredentialsFile: z.string().min(1).optional(),
    // Where the OAuth refresh token is stored (relative to this config).
    // Defaults to "google-calendar-token.json" next to the config.
    oauthTokenFile: z.string().min(1).optional(),

    // --- Calendar behavior ---
    // Default calendar when a tool omits calendarId. For a shared/secondary
    // calendar set this to its id (often the owner's email). "primary" means
    // the authenticated identity's own calendar.
    defaultCalendarId: z.string().min(1).default("primary"),
    // IANA tz applied to created events / get_current_time when unspecified.
    defaultTimeZone: z.string().min(1).default("UTC"),
    // When true, write tools are NOT registered and the calendar.readonly
    // scope is used. (For OAuth, scope is fixed at auth time — re-run auth if
    // you flip this from true to false.)
    readOnly: z.boolean().default(false),
  })
  .superRefine((cfg, ctx) => {
    const hasSa = !!cfg.serviceAccountKeyFile;
    const hasOauth = !!cfg.oauthCredentialsFile;
    if (hasSa === hasOauth) {
      ctx.addIssue({
        code: "custom",
        message: "Set exactly one of serviceAccountKeyFile or oauthCredentialsFile.",
      });
    }
    if (cfg.impersonateSubject && !hasSa) {
      ctx.addIssue({
        code: "custom",
        path: ["impersonateSubject"],
        message:
          "impersonateSubject is only valid with serviceAccountKeyFile (Workspace domain-wide delegation).",
      });
    }
  });

export type Config = z.infer<typeof configSchema>;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function parseConfig(raw: unknown): Config {
  const result = configSchema.safeParse(raw);
  if (!result.success) {
    const detail = result.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new ConfigError(`Invalid config:\n${detail}`);
  }
  return result.data;
}

export function loadConfig(path: string): Config {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new ConfigError(`Cannot read config file at "${path}".`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ConfigError(`Config file at "${path}" is not valid JSON.`);
  }
  return parseConfig(json);
}
