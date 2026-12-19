import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./env.js";

describe("loadConfig", () => {
  it("uses defaults when nothing is set", () => {
    expect(loadConfig({})).toEqual({
      nodeEnv: "development",
      port: 9000,
      dbFile: path.resolve("./db.json"),
      publicDir: path.resolve("./public"),
      corsOrigin: true,
      bodyLimit: "50mb",
      logLevel: "info",
    });
  });

  it("coerces PORT and resolves file paths", () => {
    const config = loadConfig({ PORT: "8080", DB_FILE: "data/db.json", PUBLIC_DIR: "static" });
    expect(config.port).toBe(8080);
    expect(config.dbFile).toBe(path.resolve("data/db.json"));
    expect(config.publicDir).toBe(path.resolve("static"));
  });

  it.each(["1", "65535"])("accepts PORT %s at the edge of the valid range", (port) => {
    expect(loadConfig({ PORT: port }).port).toBe(Number(port));
  });

  it.each([
    ["0", "PORT"],
    ["65536", "PORT"],
    ["80.5", "PORT"],
    ["abc", "PORT"],
    ["staging", "NODE_ENV"],
    ["verbose", "LOG_LEVEL"],
  ])("rejects invalid value %j for %s with ConfigError", (value, key) => {
    const env = { [key]: value };
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow(
      new RegExp(`^Invalid environment configuration: ${key}: `),
    );
  });

  it("lists every invalid variable in one ConfigError", () => {
    let error: unknown;
    try {
      loadConfig({ NODE_ENV: "staging", PORT: "abc" });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).name).toBe("ConfigError");
    expect((error as Error).message).toContain("NODE_ENV:");
    expect((error as Error).message).toContain("PORT:");
  });

  it("parses a comma-separated CORS_ORIGIN list, trimming and dropping empty entries", () => {
    expect(loadConfig({ CORS_ORIGIN: " http://a.test , ,http://b.test " }).corsOrigin).toEqual([
      "http://a.test",
      "http://b.test",
    ]);
  });

  it("keeps a single CORS_ORIGIN as a one-item allow-list", () => {
    expect(loadConfig({ CORS_ORIGIN: "http://only.test" }).corsOrigin).toEqual([
      "http://only.test",
    ]);
  });
});
