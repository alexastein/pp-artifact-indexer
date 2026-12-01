// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "Implement manuscript file upload, download, delete and zip download"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: Reviewed line by line, no code changes (kept naive on purpose); notes in .ai_logs/conceptual_journal.md
// Verification: Read through it and ran tests/artifacts.test.ts, tests/manuscript-files.test.ts, all pass
// Confidence: Medium

import type { Request } from "express";
import type pg from "pg";
import type { RequestContext } from "../audit.js";
import { projectExists } from "../artifacts-repo.js";
import { AppError } from "../errors.js";
import { UUID_RE } from "../validation.js";

export const projectNotFound = () => new AppError(404, "project_not_found", "Project not found");
export const artifactNotFound = () => new AppError(404, "artifact_not_found", "Artifact not found");

// Step 1: shared path-parameter helpers. A value that cannot exist is a 404.
export async function requireProject(db: pg.Pool, raw: unknown): Promise<string> {
  if (typeof raw !== "string" || !UUID_RE.test(raw)) throw projectNotFound();
  const id = raw.toLowerCase();
  if (!(await projectExists(db, id))) throw projectNotFound();
  return id;
}

export function artifactIdOf(raw: unknown): string {
  if (typeof raw !== "string" || !UUID_RE.test(raw)) throw artifactNotFound();
  return raw.toLowerCase();
}

// Routers mounted with mergeParams see :project_id, but Express types do not know that.
export function projectParam(req: { params: unknown }): unknown {
  return (req.params as Record<string, unknown>).project_id;
}

// Step 2: who is calling and which request this is. The identity comes ONLY from the verified token (A6).
// The auth middleware always runs first, so a missing principal means a wiring bug: we fail closed with 401.
export function ctxOf(req: Request): RequestContext {
  if (!req.principal) throw new AppError(401, "unauthorized", "Invalid or missing bearer token");
  return { principal: req.principal, requestId: req.id ?? "unknown" };
}
