import { createInterface } from "node:readline/promises";
import { emailSchema, newPasswordSchema } from "../src/modules/auth/auth.schemas.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { connectPostgres } from "../src/storage/database.js";
import { createPgRepositories } from "../src/storage/pg-repositories.js";

// Sets a new password for a user who lost theirs and signs them out everywhere:
//   npm run user:set-password -- <email>
// The password is read from stdin, so it does not end up in the shell history.

const databaseUrl = process.env.DATABASE_URL;
const email = emailSchema.safeParse(process.argv[2]);

if (!email.success || !databaseUrl) {
  process.stderr.write("Usage: DATABASE_URL=postgres://… npm run user:set-password -- <email>\n");
  process.exit(1);
}

const input = createInterface({ input: process.stdin });
process.stderr.write("New password (shown while typing): ");
const line = await input[Symbol.asyncIterator]().next();
input.close();
const password = newPasswordSchema.safeParse(line.value ?? "");
if (!password.success) {
  process.stderr.write(`\n${password.error.issues.map(({ message }) => message).join("\n")}\n`);
  process.exit(1);
}

const postgres = connectPostgres(databaseUrl, (err) => {
  process.stderr.write(`Postgres connection error: ${err.message}\n`);
});

try {
  await postgres.migrate();
  const { users, sessions } = createPgRepositories(postgres.db);
  await new AuthService(users, sessions).setPassword(email.data, password.data);
  process.stdout.write(`Password changed for ${email.data}.\n`);
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
} finally {
  await postgres.close();
}
