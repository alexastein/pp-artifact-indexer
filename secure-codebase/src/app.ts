// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3: Express app with deny-by-default JWT auth, helmet, rate limits, request ids and central error handler"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (started from the PA2 baseline, which was also AI generated)
// Verification: tests/auth.test.ts, tests/hardening.test.ts, tests/health.test.ts, tests/projects.test.ts
// Confidence: Medium

import { randomUUID } from "node:crypto";
import express from "express";
import type { RequestHandler } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import helmet from "helmet";
import type pg from "pg";
import { AuditLog } from "./audit.js";
import { authenticate } from "./auth.js";
import type { TokenVerifier } from "./auth.js";
import { getPool } from "./db.js";
import { AppError, makeErrorHandler, notFoundHandler } from "./errors.js";
import type { FieldCrypto } from "./field-crypto.js";
import { artifactsRouter } from "./routes/artifacts.js";
import { manuscriptFilesRouter } from "./routes/manuscript-files.js";
import { projectsRouter } from "./routes/projects.js";

export interface RateLimitOptions {
  windowMs: number;
  max: number; // per token sub, after authentication
  ipMax: number; // per client IP, before authentication
}

// There is deliberately NO default for the verifier and the crypto: an app without them cannot be built (A7, C3).
export interface AppOptions {
  verifier: TokenVerifier;
  crypto: FieldCrypto;
  rateLimit?: RateLimitOptions;
}

const DEFAULT_RATE_LIMIT: RateLimitOptions = { windowMs: 60_000, max: 300, ipMax: 600 };
const JSON_BODY_LIMIT = "100kb"; // V2: small JSON bodies only

// Step 1: one 429 reply for both limiters, through the central error handler.
const tooMany: RequestHandler = (_req, _res, next) => {
  next(new AppError(429, "rate_limited", "Too many requests, slow down"));
};

// Step 2: we build the app in a function so tests can hand in a pool for their own test schema.
// The default getPool is lazy, so /health works even when no database is configured.
export function createApp(db: () => pg.Pool = getPool, options: AppOptions) {
  const limits = options.rateLimit ?? DEFAULT_RATE_LIMIT;
  const app = express();
  app.disable("x-powered-by"); // CWE-200: do not announce the framework

  // Step 3: a request id for every request; it goes in the response and in the audit log.
  app.use((req, res, next) => {
    req.id = randomUUID();
    res.setHeader("X-Request-Id", req.id);
    next();
  });

  // Step 4: security headers (H1). We send no CORS headers at all, so cross-origin browsers are denied by default.
  app.use(helmet());

  // Step 5: health check used by Docker and by tests. It is the ONLY route without a token (A1).
  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // Step 6: IP rate limit BEFORE authentication, so password-guessing style floods of bad tokens are throttled (H2).
  app.use(
    rateLimit({
      windowMs: limits.windowMs,
      limit: limits.ipMax,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(req.ip ?? "unknown"),
      handler: tooMany,
    }),
  );

  // Step 7: AUTHENTICATION for everything below this line, including routes that do not exist yet (A1, deny by default).
  app.use(authenticate(options.verifier));

  // Step 8: rate limit per token sub, now that we know who is calling.
  app.use(
    rateLimit({
      windowMs: limits.windowMs,
      limit: limits.max,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      keyGenerator: (req) => `sub:${req.principal?.sub ?? "none"}`,
      handler: tooMany,
      validate: { keyGeneratorIpFallback: false },
    }),
  );

  // Step 9: JSON bodies (small limit) are parsed only for callers who passed authentication.
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  // Step 10: the project endpoints from the master spec.
  app.use("/api/v1/projects", projectsRouter(db));

  // Step 11: manuscript file routes come FIRST, so ".../manuscripts/download" is matched here
  // and not by the generic "/:artifact_type/:artifact_id" route below.
  app.use("/api/v1/projects/:project_id/artifacts/manuscripts", manuscriptFilesRouter(db, options.crypto));

  // Step 11b: the other artifact endpoints live under a project.
  app.use("/api/v1/projects/:project_id/artifacts", artifactsRouter(db));

  // Step 12: JSON 404 for unknown routes, then the shared error handler (must come last).
  app.use(notFoundHandler);
  app.use(makeErrorHandler(new AuditLog(db)));
  return app;
}
