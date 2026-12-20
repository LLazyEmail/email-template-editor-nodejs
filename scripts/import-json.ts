import { readFile } from "node:fs/promises";
import path from "node:path";
import { connectPostgres } from "../src/storage/database.js";
import { importData, normalize } from "../src/storage/json-import.js";

// Imports the old file storage into Postgres:
//   DATABASE_URL=postgres://… npm run db:import-json -- ./db.json
// Applies pending migrations first. Safe to run again: existing ids are skipped.

const file = process.argv[2];
const databaseUrl = process.env.DATABASE_URL;

if (!file || !databaseUrl) {
  process.stderr.write(
    "Usage: DATABASE_URL=postgres://… npm run db:import-json -- <path to db.json>\n",
  );
  process.exit(1);
}

const data = normalize(JSON.parse(await readFile(path.resolve(file), "utf8")));
const postgres = connectPostgres(databaseUrl, (err) => {
  process.stderr.write(`Postgres connection error: ${err.message}\n`);
});

try {
  await postgres.migrate();
  const imported = await importData(postgres.db, data);
  process.stdout.write(
    `Imported ${imported.templates} of ${data.templates.length} templates and ` +
      `${imported.sentEmails} of ${data.sentEmails.length} sent emails ` +
      `(the rest already existed).\n`,
  );
} finally {
  await postgres.close();
}
