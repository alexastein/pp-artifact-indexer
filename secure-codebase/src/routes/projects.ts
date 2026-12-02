// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "Implement project CRUD and search endpoints (POST/GET/PUT/DELETE /api/v1/projects); PA3 V2/V5: routes pass the principal to the repository; PUT needs revision_version"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (PA3 changes were made by the agent; baseline notes in .ai_logs/conceptual_journal.md)
// Verification: tests/authz.test.ts, tests/projects.test.ts
// Confidence: Medium

import { Router } from "express";
import type pg from "pg";
import { AppError } from "../errors.js";
import { createProject, deleteProject, getProject, searchProjects, updateProject } from "../projects-repo.js";
import { deleteStoredFiles } from "../storage.js";
import { UUID_RE, parseOrThrow, parseSearchQuery, projectBodySchema, projectUpdateSchema } from "../validation.js";
import { ctxOf } from "./params.js";

// Step 1: a malformed id can never exist, so it is a 404 too (and never reaches Postgres, which would error).
function projectIdOf(raw: string | string[] | undefined): string {
  if (typeof raw !== "string" || !UUID_RE.test(raw)) {
    throw new AppError(404, "project_not_found", "Project not found");
  }
  return raw.toLowerCase();
}

const notFound = () => new AppError(404, "project_not_found", "Project not found");

// Step 2: the router gets a function that returns the pool, so tests can plug in a test-schema pool.
export function projectsRouter(db: () => pg.Pool): Router {
  const router = Router();

  // Step 3: search
  router.get("/", async (req, res) => {
    const params = parseSearchQuery(req.query as Record<string, unknown>);
    res.json(await searchProjects(db(), params));
  });

  // Step 4: create -> 201 with the full project
  router.post("/", async (req, res) => {
    const input = parseOrThrow(projectBodySchema, req.body ?? {});
    const project = await createProject(db(), ctxOf(req), input);
    res.status(201).location(`/api/v1/projects/${project!.id}`).json(project);
  });

  // Step 5: read one
  router.get("/:project_id", async (req, res) => {
    const project = await getProject(db(), projectIdOf(req.params.project_id), ctxOf(req).principal);
    if (!project) throw notFound();
    res.json(project);
  });

  // Step 6: update (full replacement of title, description, members and units; needs the current revision_version)
  router.put("/:project_id", async (req, res) => {
    const id = projectIdOf(req.params.project_id);
    // Step 6a: the body must carry revision_version (the version the client saw). The repository does the
    // authorization (403), existence (404) and version (409) checks inside the UPDATE itself.
    const input = parseOrThrow(projectUpdateSchema, req.body ?? {});
    const project = await updateProject(db(), ctxOf(req), id, input);
    if (!project) throw notFound();
    res.json(project);
  });

  // Step 7: delete the project, then remove its stored manuscript files from disk
  router.delete("/:project_id", async (req, res) => {
    const files = await deleteProject(db(), ctxOf(req), projectIdOf(req.params.project_id));
    await deleteStoredFiles(files);
    res.status(204).end();
  });

  return router;
}
