// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3: error classes and the central error handler with audit of 403s, no stack traces in responses"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: tests/hardening.test.ts, tests/authz.test.ts, tests/manuscript-security.test.ts
// Confidence: Medium

import type { ErrorRequestHandler, RequestHandler } from "express";
import type { AuditEntry, AuditLog } from "./audit.js";

// Step 1: one error class so every route can throw "status + code + message" and get a clean JSON reply.
// "audit" is filled for 403s so the error handler can write the authorization failure into the audit log.
export class AppError extends Error {
  audit?: AuditEntry;
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

// Step 2: startup configuration problems (missing key, bad issuer, ...). The message never contains secrets.
export class ConfigError extends Error {}

// Step 3: the one way to say "this caller may not do that" (Z3: always 403, and it is audited).
export function forbidden(action: string, objectType: string, objectId: string): AppError {
  const err = new AppError(403, "forbidden", "You do not have access to this resource");
  err.audit = { action, objectType, objectId };
  return err;
}

// Step 3b: a stored file failed decryption or its SHA-256 check (T-I6, T-T6). The caller learns nothing more than this.
export function integrityFailure(artifactId: string): AppError {
  const err = new AppError(500, "file_integrity_failed", "The stored file failed its integrity check");
  err.audit = { action: "manuscript_file.integrity_failure", objectType: "artifact", objectId: artifactId, outcome: "failure" };
  return err;
}

// Step 4: unknown routes return JSON instead of Express's default HTML page.
export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, "route_not_found", "Route not found"));
};

// Step 5: the last middleware: turns any error into {error: {code, message, details}}.
// Anything that is not an AppError is a generic 500: no message, no stack trace (H1, H6).
export function makeErrorHandler(audit: AuditLog): ErrorRequestHandler {
  return async (thrown, req, res, _next) => {
    // Step 5a: promise rejections may carry non-Error values (strings, undefined): wrap them (H6).
    const err: Error & { type?: string; code?: string } =
      thrown instanceof Error ? thrown : new Error(`Non-Error value thrown: ${typeof thrown}`);

    // Step 5b: if a download/zip already started sending, we cannot send JSON anymore: cut the connection.
    if (res.headersSent) {
      console.error(err);
      res.destroy();
      return;
    }
    if (err instanceof AppError) {
      // Step 5c: authorization and integrity failures are written to the append-only audit log.
      if (err.audit && req.principal) {
        await audit.recordFailure(req.principal.sub, err.audit, String(req.id ?? "unknown"));
      }
      res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    // body-parser errors
    if (err.type === "entity.parse.failed") {
      res.status(400).json({ error: { code: "invalid_json", message: "Request body is not valid JSON" } });
      return;
    }
    if (err.type === "entity.too.large") {
      res.status(413).json({ error: { code: "payload_too_large", message: "Request body is too large" } });
      return;
    }
    // Step 5d: Postgres cancelled a query because it ran longer than statement_timeout (V4).
    if (err.code === "57014") {
      res.status(503).json({ error: { code: "query_timeout", message: "The request took too long" } });
      return;
    }
    // Step 5e: a unique constraint was hit (for example two writers adding the same member): a conflict, not a crash.
    if (err.code === "23505") {
      res.status(409).json({ error: { code: "conflict", message: "The request conflicts with existing data" } });
      return;
    }
    console.error(err);
    res.status(500).json({ error: { code: "internal_error", message: "Internal server error" } });
  };
}
