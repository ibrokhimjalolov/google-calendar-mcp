import { describe, it, expect } from "vitest";
import { parseConfig, ConfigError } from "../src/config.js";

describe("parseConfig", () => {
  it("applies defaults for optional fields (service account)", () => {
    const c = parseConfig({ serviceAccountKeyFile: "./service-account.json" });
    expect(c.defaultCalendarId).toBe("primary");
    expect(c.defaultTimeZone).toBe("UTC");
    expect(c.readOnly).toBe(false);
    expect(c.impersonateSubject).toBeUndefined();
  });

  it("accepts service account with Workspace impersonation", () => {
    const c = parseConfig({
      serviceAccountKeyFile: "/abs/sa.json",
      impersonateSubject: "user@example.com",
      defaultCalendarId: "team@group.calendar.google.com",
      readOnly: true,
    });
    expect(c.impersonateSubject).toBe("user@example.com");
    expect(c.readOnly).toBe(true);
  });

  it("accepts a user-OAuth config", () => {
    const c = parseConfig({
      oauthCredentialsFile: "./oauth-credentials.json",
      defaultCalendarId: "you@gmail.com",
    });
    expect(c.oauthCredentialsFile).toBe("./oauth-credentials.json");
    expect(c.serviceAccountKeyFile).toBeUndefined();
  });

  it("rejects setting both auth methods", () => {
    expect(() =>
      parseConfig({ serviceAccountKeyFile: "./sa.json", oauthCredentialsFile: "./o.json" }),
    ).toThrow(ConfigError);
  });

  it("rejects neither auth method", () => {
    expect(() => parseConfig({ defaultCalendarId: "you@gmail.com" })).toThrow(ConfigError);
  });

  it("rejects impersonateSubject without a service account", () => {
    expect(() =>
      parseConfig({ oauthCredentialsFile: "./o.json", impersonateSubject: "u@example.com" }),
    ).toThrow(ConfigError);
  });

  it("rejects a non-email subject", () => {
    expect(() =>
      parseConfig({ serviceAccountKeyFile: "./sa.json", impersonateSubject: "not-an-email" }),
    ).toThrow(ConfigError);
  });

  it("rejects an empty key file path", () => {
    expect(() => parseConfig({ serviceAccountKeyFile: "" })).toThrow(ConfigError);
  });
});
