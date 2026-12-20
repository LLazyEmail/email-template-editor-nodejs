import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";

// Same variables as `npm run dev`: .env is read when it exists.
if (existsSync(".env")) process.loadEnvFile(".env");

// `npm run db:generate` writes SQL migrations to drizzle/ from the schema (no database needed).
// `npm run db:migrate` applies them to DATABASE_URL; the server also applies them on startup.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/storage/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
