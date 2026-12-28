import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { describe, expect, it } from "vitest";
import { loadConfig } from "./env.js";

describe(".env.example", () => {
  it("passes config validation and allows the default local frontend", () => {
    const example = parseEnv(readFileSync(new URL("../../.env.example", import.meta.url), "utf8"));

    expect(example.CORS_ORIGIN).toBeDefined();
    const config = loadConfig(example);
    expect(config.corsOrigins).toEqual(["http://localhost:3000"]);
  });
});
