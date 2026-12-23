import path from "node:path";
import { z } from "zod";

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;

/** True for a bare origin, written exactly as browsers send it in the Origin header. */
function isOrigin(value: string): boolean {
  return URL.canParse(value) && new URL(value).origin === value;
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(9000),
  DATABASE_URL: z
    .string({ error: "DATABASE_URL is required, e.g. postgres://user:pass@localhost:5432/db" })
    .min(1, "DATABASE_URL must not be empty"),
  PUBLIC_DIR: z.string().min(1).default("./public"),
  CORS_ORIGIN: z
    .string()
    .default("http://localhost:3000")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .refine((origins) => origins.length > 0, "must list at least one origin")
    .refine((origins) => origins.every(isOrigin), {
      error:
        'must be a comma-separated list of origins such as https://app.example.com (no path or trailing slash; "*" is not possible because the API uses cookies)',
    }),
  REGISTRATION_ENABLED: z.stringbool().default(true),
  COOKIE_SECURE: z.stringbool().optional(),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  BODY_LIMIT: z.string().min(1).default("50mb"),
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
});

export interface AppConfig {
  nodeEnv: "development" | "production" | "test";
  port: number;
  databaseUrl: string;
  /** Static example files; nothing is written there. */
  publicDir: string;
  /** Origins whose pages may call the API with the session cookie. */
  corsOrigins: string[];
  registrationEnabled: boolean;
  /** Send the session cookie over HTTPS only. */
  cookieSecure: boolean;
  /** Number of reverse proxies in front of the API (Express "trust proxy"). */
  trustProxy: number;
  bodyLimit: string;
  logLevel: (typeof LOG_LEVELS)[number];
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(`Invalid environment configuration: ${details}`);
  }

  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    publicDir: path.resolve(e.PUBLIC_DIR),
    corsOrigins: e.CORS_ORIGIN,
    registrationEnabled: e.REGISTRATION_ENABLED,
    cookieSecure: e.COOKIE_SECURE ?? e.NODE_ENV === "production",
    trustProxy: e.TRUST_PROXY,
    bodyLimit: e.BODY_LIMIT,
    logLevel: e.LOG_LEVEL,
  };
}
