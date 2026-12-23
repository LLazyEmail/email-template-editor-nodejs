import {
  assignWorkspace,
  countUnassigned,
  listWorkspaces,
} from "../src/storage/assign-workspace.js";
import { connectPostgres } from "../src/storage/database.js";

// Moves templates and sent emails that belong to no workspace into one:
//   npm run db:assign-workspace                    lists the workspaces and counts such rows
//   npm run db:assign-workspace -- <workspaceId>   moves them
// Applies pending migrations first.

const workspaceId = process.argv[2];
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  process.stderr.write(
    "Usage: DATABASE_URL=postgres://… npm run db:assign-workspace [-- <workspaceId>]\n",
  );
  process.exit(1);
}

const postgres = connectPostgres(databaseUrl, (err) => {
  process.stderr.write(`Postgres connection error: ${err.message}\n`);
});

try {
  await postgres.migrate();
  if (workspaceId) {
    const moved = await assignWorkspace(postgres.db, workspaceId);
    process.stdout.write(
      `Moved ${moved.templates} templates and ${moved.sentEmails} sent emails to the workspace.\n`,
    );
  } else {
    const unassigned = await countUnassigned(postgres.db);
    process.stdout.write(
      `Without a workspace: ${unassigned.templates} templates, ${unassigned.sentEmails} sent emails.\n`,
    );
    const workspaces = await listWorkspaces(postgres.db);
    process.stdout.write(workspaces.length === 0 ? "There are no workspaces yet.\n" : "\n");
    for (const { id, name, adminEmail } of workspaces) {
      process.stdout.write(`${id}  ${name}  (admin: ${adminEmail})\n`);
    }
  }
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
} finally {
  await postgres.close();
}
