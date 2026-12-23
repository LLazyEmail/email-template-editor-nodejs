import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { MIGRATIONS_FOLDER, type Database } from "../../src/storage/database.js";
import * as schema from "../../src/storage/schema.js";

/**
 * Postgres for tests: PGlite runs in-process, so no server or Docker is needed (also in CI).
 * Create one per test file (`beforeAll`) and call `reset()` in `beforeEach`: every test then
 * starts from an empty, fully migrated database. (Cloning a fresh PGlite per test is ~10× slower.)
 */
export interface TestDb {
  db: Database;
  /** Empties every table and restarts the identity columns. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return {
    db,
    reset: async () => {
      const { users, workspaces, templates, sentEmails } = schema;
      // CASCADE also empties sessions and workspace_members.
      await db.execute(
        sql`TRUNCATE ${users}, ${workspaces}, ${templates}, ${sentEmails} RESTART IDENTITY CASCADE`,
      );
    },
    close: () => client.close(),
  };
}
