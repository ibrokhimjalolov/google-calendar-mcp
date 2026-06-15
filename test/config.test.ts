import { describe, it, expect } from "vitest";
import { parseConfig, ConfigError } from "../src/config.js";

describe("parseConfig", () => {
  it("applies defaults for optional fields", () => {
    const c = parseConfig({
      serviceAccountKeyFile: "./service-account.json",
      impersonateSubject: "user@example.com",
    });
    expect(c.defaultCalendarId).toBe("primary");
    expect(c.defaultTimeZone).toBe("UTC");
    expect(c.readOnly).toBe(false);
  });

  it("keeps explicit values", () => {
    const c = parseConfig({
      serviceAccountKeyFile: "/abs/sa.json",
      impersonateSubject: "u@example.com",
      defaultCalendarId: "team@group.calendar.google.com",
      defaultTimeZone: "UTC",
      readOnly: true,
    });
    expect(c.defaultCalendarId).toBe("team@group.calendar.google.com");
    expect(c.defaultTimeZone).toBe("UTC");
    expect(c.readOnly).toBe(true);
  });

  it("allows omitting subject (calendar-sharing model)", () => {
    const c = parseConfig({
      serviceAccountKeyFile: "./sa.json",
      defaultCalendarId: "you@gmail.com",
    });
    expect(c.impersonateSubject).toBeUndefined();
    expect(c.defaultCalendarId).toBe("you@gmail.com");
  });

  it("rejects a non-email subject", () => {
    expect(() =>
      parseConfig({ serviceAccountKeyFile: "./sa.json", impersonateSubject: "not-an-email" }),
    ).toThrow(ConfigError);
  });

  it("rejects an empty key file path", () => {
    expect(() =>
      parseConfig({ serviceAccountKeyFile: "", impersonateSubject: "u@example.com" }),
    ).toThrow(ConfigError);
  });
});
