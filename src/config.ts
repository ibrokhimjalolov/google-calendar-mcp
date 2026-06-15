import { readFileSync } from "node:fs";
import { z } from "zod";

export const configSchema = z.object({
  // Path to the service-account JSON key file. Resolved relative to the
  // config file's directory when not absolute.
  serviceAccountKeyFile: z.string().min(1),
  // OPTIONAL. Set ONLY for Google Workspace domain-wide delegation: the user
  // the service account impersonates (every call acts as this user). Leave
  // unset for the calendar-sharing model — where the target calendar is shared
  // directly with the service-account email — incl. personal @gmail.com
  // accounts, which CANNOT be impersonated via domain-wide delegation.
  impersonateSubject: z.string().email().optional(),
  // Default calendar when a tool omits calendarId. With impersonation,
  // "primary" = the impersonated user's calendar. Without impersonation (the
  // sharing model), set this to the SHARED calendar's id (usually the owner's
  // email) — "primary" would be the service account's own empty calendar.
  defaultCalendarId: z.string().min(1).default("primary"),
  // IANA tz applied to created events / get_current_time when unspecified.
  defaultTimeZone: z.string().min(1).default("UTC"),
  // When true, write tools (create/update/delete) are NOT registered and the
  // narrower calendar.readonly scope is requested.
  readOnly: z.boolean().default(false),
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
