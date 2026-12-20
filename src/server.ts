import { createApp } from "./app.js";
import { createLogger } from "./common/logger.js";
import { loadConfig } from "./config/env.js";
import { connectPostgres } from "./storage/database.js";
import { PgSentEmailRepository, PgTemplateRepository } from "./storage/pg-repositories.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);

  const postgres = connectPostgres(config.databaseUrl, (err) => {
    logger.error({ err }, "Postgres connection error");
  });
  await postgres.migrate();
  logger.info("Database migrations applied");

  const app = createApp({
    config,
    templates: new PgTemplateRepository(postgres.db),
    sentEmails: new PgSentEmailRepository(postgres.db),
    logger,
  });
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port }, "Server listening");
  });

  server.on("error", (err) => {
    logger.fatal({ err }, "HTTP server error");
    process.exit(1);
  });

  const shutdown = (signal: NodeJS.Signals) => {
    logger.info({ signal }, "Shutting down");
    const timer = setTimeout(() => {
      logger.error("Forced shutdown after timeout");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();

    server.close((err) => {
      if (err) {
        logger.error({ err }, "Error during shutdown");
        process.exit(1);
      }
      postgres.close().then(
        () => process.exit(0),
        (closeErr: unknown) => {
          logger.error({ err: closeErr }, "Error closing the database pool");
          process.exit(1);
        },
      );
    });
    server.closeIdleConnections();
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);

  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "Unhandled promise rejection");
  });
}

main().catch((err: unknown) => {
  // Logger may not exist yet (e.g. invalid config), so fall back to stderr.
  process.stderr.write(`Failed to start server: ${describeError(err)}\n`);
  process.exit(1);
});

/**
 * The error with every `cause` under it. Drizzle wraps database errors ("Failed query: …"), so
 * the reason (connection refused, wrong password, missing database) is only in the cause.
 */
function describeError(err: unknown): string {
  const lines: string[] = [];
  for (let current = err, depth = 0; current !== undefined && depth < 5; depth++) {
    lines.push(current instanceof Error ? (current.stack ?? current.message) : String(current));
    current = current instanceof Error ? current.cause : undefined;
  }
  return lines.join("\nCaused by: ");
}
