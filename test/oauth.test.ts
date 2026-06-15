import { describe, it, expect } from "vitest";
import { extractCode } from "../src/oauth.js";

describe("extractCode", () => {
  it("returns a bare code unchanged", () => {
    expect(extractCode("4/0AbCdEf-xyz")).toBe("4/0AbCdEf-xyz");
  });

  it("trims whitespace around a bare code", () => {
    expect(extractCode("  4/0AbCdEf  ")).toBe("4/0AbCdEf");
  });

  it("extracts and url-decodes the code from a full localhost redirect URL", () => {
    const url = "http://localhost:51549/oauth2callback?code=4%2F0AbC-d_eF&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcalendar";
    expect(extractCode(url)).toBe("4/0AbC-d_eF");
  });

  it("stops at the next query parameter", () => {
    expect(extractCode("http://localhost/?code=ABC123&state=x")).toBe("ABC123");
  });
});
