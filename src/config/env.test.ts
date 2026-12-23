import { describe, expect, it } from "vitest";
import { loadConfig } from "./env.js";

const load = (env: Record<string, string> = {}) =>
  loadConfig({ DATABASE_URL: "postgres://unused", ...env });

describe("loadConfig", () => {
  it("allows the local frontend by default", () => {
    expect(load()).toMatchObject({
      corsOrigins: ["http://localhost:3000"],
      registrationEnabled: true,
      trustProxy: 0,
    });
  });

  it("reads a list of origins", () => {
    expect(load({ CORS_ORIGIN: "https://a.test, http://b.test:8080" }).corsOrigins).toEqual([
      "https://a.test",
      "http://b.test:8080",
    ]);
  });

  it.each(["*", "", "a.test", "https://a.test/", "https://a.test/app", "https://a.test,*"])(
    "rejects CORS_ORIGIN %j",
    (value) => {
      expect(() => load({ CORS_ORIGIN: value })).toThrow(/CORS_ORIGIN/);
    },
  );

  it("sends the cookie over HTTPS only in production, unless told otherwise", () => {
    expect(load({ NODE_ENV: "development" }).cookieSecure).toBe(false);
    expect(load({ NODE_ENV: "production" }).cookieSecure).toBe(true);
    expect(load({ NODE_ENV: "production", COOKIE_SECURE: "false" }).cookieSecure).toBe(false);
  });

  it("can turn registration off", () => {
    expect(load({ REGISTRATION_ENABLED: "false" }).registrationEnabled).toBe(false);
  });
});
