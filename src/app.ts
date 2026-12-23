import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Logger } from "./common/logger.js";
import { errorHandler } from "./common/middleware/error-handler.js";
import { notFound } from "./common/middleware/not-found.js";
import { REQUEST_ID_HEADER, requestId } from "./common/middleware/request-id.js";
import { trustedOrigin } from "./common/middleware/trusted-origin.js";
import type { AppConfig } from "./config/env.js";
import { createRoutes } from "./routes.js";
import type { SentEmailRepository, TemplateRepository } from "./storage/repositories.js";

export interface AppDeps {
  config: AppConfig;
  templates: TemplateRepository;
  sentEmails: SentEmailRepository;
  logger: Logger;
}

export function createApp({ config, templates, sentEmails, logger }: AppDeps): Express {
  const app = express();

  app.disable("x-powered-by");
  // Behind a proxy: take the client IP (rate limits) and protocol from X-Forwarded-*.
  app.set("trust proxy", config.trustProxy);

  app.use(
    helmet({
      // Generated email templates are full HTML documents with inline styles and remote
      // images, opened directly in the browser, so a strict CSP would break them. They get a
      // sandbox instead (generate.controller.ts).
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(
    cors({ origin: config.corsOrigins, credentials: true, exposedHeaders: [REQUEST_ID_HEADER] }),
  );
  app.use(requestId());
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).id,
      autoLogging: { ignore: (req) => req.url === "/health" },
    }),
  );
  app.use(trustedOrigin(config.corsOrigins));
  app.use(express.json({ limit: config.bodyLimit }));
  // Static examples only; nothing is written to this directory.
  app.use(express.static(config.publicDir));

  app.use(createRoutes({ templates, sentEmails }));

  app.use(notFound());
  app.use(errorHandler({ logger, exposeStack: config.nodeEnv === "development" }));

  return app;
}
