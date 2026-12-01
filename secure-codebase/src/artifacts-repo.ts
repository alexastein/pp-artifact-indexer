// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3: artifact repository with member-or-admin predicates inside every write query, plus audit rows"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (started from the PA2 baseline, which was also AI generated)
// Verification: tests/authz.test.ts, tests/artifacts.test.ts, tests/hardening.test.ts
// Confidence: Medium

import type pg from "pg";
import { recordAudit } from "./audit.js";
import type { RequestContext } from "./audit.js";
import { AppError, forbidden } from "./errors.js";
import { lookupMockRepo } from "./git-mock.js";
import { SqlParams, memberOrAdminSql } from "./policy.js";
import type { ArtifactType } from "./validation.js";

type Fields = Record<string, unknown>;

// Step 1: for each artifact type: its child table, the editable columns (a fixed whitelist,
// so column names in our SQL never come from user input) and the columns we show in responses.
// Manuscript file columns (path, name, size, hash) are managed by the file endpoints, not by metadata PUT/POST.
// stored_file_path is never in a visible list (C5).
const TYPES = {
  manuscripts: {
    table: "manuscripts",
    editable: ["title", "abstract", "authors", "keywords", "year", "publisher"],
    visible: `c.title, c.abstract, c.authors, c.keywords, c.year, c.publisher,
      (c.stored_file_path IS NOT NULL) AS has_file, c.original_file_name, c.file_size_bytes::float8 AS file_size_bytes, c.file_sha256`,
  },
  videos: {
    table: "videos",
    editable: ["video_url", "thumbnail_url", "duration_seconds", "description"],
    visible: "c.video_url, c.thumbnail_url, c.duration_seconds, c.description",
  },
  repositories: {
    table: "repositories",
    editable: ["repo_url", "target_branch", "primary_tech_stack", "total_commit_count", "latest_commit_at"],
    visible: "c.repo_url, c.target_branch, c.primary_tech_stack, c.total_commit_count, c.latest_commit_at",
  },
} as const;

function selectSql(type: ArtifactType): string {
  const t = TYPES[type];
  return `SELECT a.id, a.project_id, a.artifact_type, a.created_at, a.updated_at, ${t.visible}
          FROM artifacts a JOIN ${t.table} c ON c.artifact_id = a.id`;
}

// Step 2: does the project exist? (routes answer 404 before touching artifacts)
export async function projectExists(db: pg.Pool, projectId: string): Promise<boolean> {
  const r = await db.query("SELECT 1 FROM projects WHERE id = $1", [projectId]);
  return (r.rowCount ?? 0) > 0;
}

// Step 3: a conditional write changed nothing. Z3: no such record -> 404, record exists but the caller may not -> 403.
export async function explainDenied(
  db: pg.Pool | pg.PoolClient,
  action: string,
  what: { projectId: string; artifactId?: string; type?: ArtifactType },
): Promise<AppError> {
  if (what.artifactId) {
    const found = await db.query(
      "SELECT 1 FROM artifacts WHERE id = $1 AND project_id = $2 AND ($3::text IS NULL OR artifact_type = $3)",
      [what.artifactId, what.projectId, what.type ?? null],
    );
    if (found.rowCount === 0) return new AppError(404, "artifact_not_found", "Artifact not found");
    return forbidden(action, "artifact", what.artifactId);
  }
  const project = await db.query("SELECT 1 FROM projects WHERE id = $1", [what.projectId]);
  if (project.rowCount === 0) return new AppError(404, "project_not_found", "Project not found");
  return forbidden(action, "project", what.projectId);
}

// Step 4: repositories get missing branch / tech stack / latest commit from the mock git host.
// Values the client sent always win; target_branch finally falls back to "main" (the column is NOT NULL).
async function enrich(type: ArtifactType, input: Fields): Promise<Fields> {
  if (type !== "repositories") return input;
  const mock = await lookupMockRepo(String(input.repo_url));
  return {
    ...input,
    target_branch: input.target_branch ?? mock?.target_branch ?? "main",
    primary_tech_stack: input.primary_tech_stack ?? mock?.primary_tech_stack ?? null,
    latest_commit_at: input.latest_commit_at ?? mock?.latest_commit_at ?? null,
  };
}

// Reads are open to every authenticated caller (access rule), so these have no member predicate.
export async function getArtifact(db: pg.Pool, projectId: string, type: ArtifactType, id: string) {
  const r = await db.query(`${selectSql(type)} WHERE a.id = $1 AND a.project_id = $2 AND a.artifact_type = $3`, [
    id,
    projectId,
    type,
  ]);
  return r.rows[0] ?? null;
}

export async function listArtifacts(db: pg.Pool, projectId: string, type: ArtifactType) {
  const r = await db.query(`${selectSql(type)} WHERE a.project_id = $1 ORDER BY a.created_at, a.id`, [projectId]);
  return r.rows;
}

// Step 5: all three types at once, grouped by type.
export async function listAllArtifacts(db: pg.Pool, projectId: string) {
  const [manuscripts, videos, repositories] = await Promise.all([
    listArtifacts(db, projectId, "manuscripts"),
    listArtifacts(db, projectId, "videos"),
    listArtifacts(db, projectId, "repositories"),
  ]);
  return { project_id: projectId, manuscripts, videos, repositories };
}

// Runs fn in a transaction (commit on success, rollback on any error).
async function inTransaction<T>(db: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Step 6: create = one row in artifacts (gives the UUID) + one row in the type table, in a transaction.
// Z1: the INSERT ... SELECT only produces a row when the caller is a member of the project or admin.
export async function createArtifact(db: pg.Pool, ctx: RequestContext, projectId: string, type: ArtifactType, input: Fields) {
  const data = await enrich(type, input);
  const t = TYPES[type];
  const cols = t.editable;
  const id = await inTransaction(db, async (client) => {
    const params = new SqlParams();
    const pid = params.add(projectId);
    const typeParam = params.add(type);
    const guard = memberOrAdminSql(ctx.principal, "p.id", params);
    const a = await client.query<{ id: string }>(
      `INSERT INTO artifacts (project_id, artifact_type)
       SELECT p.id, ${typeParam} FROM projects p WHERE p.id = ${pid}::uuid AND ${guard} RETURNING id`,
      params.values,
    );
    if (a.rowCount === 0) throw await explainDenied(client, "artifact.create", { projectId });
    const newId = a.rows[0].id;
    const placeholders = cols.map((_, i) => `$${i + 2}`).join(", ");
    await client.query(`INSERT INTO ${t.table} (artifact_id, ${cols.join(", ")}) VALUES ($1, ${placeholders})`, [
      newId,
      ...cols.map((c) => data[c]),
    ]);
    await recordAudit(client, ctx, { action: "artifact.create", objectType: "artifact", objectId: newId });
    return newId;
  });
  return getArtifact(db, projectId, type, id);
}

// Step 7: update replaces all editable metadata (stored file info is left alone).
// Z1: the first UPDATE both checks the artifact belongs to this project/type AND that the caller may edit it.
export async function updateArtifact(
  db: pg.Pool,
  ctx: RequestContext,
  projectId: string,
  type: ArtifactType,
  id: string,
  input: Fields,
) {
  const data = await enrich(type, input);
  const t = TYPES[type];
  const cols = t.editable;
  await inTransaction(db, async (client) => {
    const params = new SqlParams();
    const [aid, pid, typeParam] = [params.add(id), params.add(projectId), params.add(type)];
    const guard = memberOrAdminSql(ctx.principal, "artifacts.project_id", params);
    const touched = await client.query(
      `UPDATE artifacts SET updated_at = now()
       WHERE id = ${aid}::uuid AND project_id = ${pid}::uuid AND artifact_type = ${typeParam} AND ${guard}`,
      params.values,
    );
    if (touched.rowCount === 0) {
      throw await explainDenied(client, "artifact.update", { projectId, artifactId: id, type });
    }
    const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(", ");
    await client.query(`UPDATE ${t.table} SET ${sets} WHERE artifact_id = $1`, [id, ...cols.map((c) => data[c])]);
    await recordAudit(client, ctx, { action: "artifact.update", objectType: "artifact", objectId: id });
  });
  return getArtifact(db, projectId, type, id);
}

// Step 8: delete. For manuscripts we return the stored file path so the route can remove the file after the commit.
// Z1: both the path lookup and the DELETE carry the member-or-admin predicate.
export async function deleteArtifact(
  db: pg.Pool,
  ctx: RequestContext,
  projectId: string,
  type: ArtifactType,
  id: string,
): Promise<string[]> {
  return inTransaction(db, async (client) => {
    let files: string[] = [];
    if (type === "manuscripts") {
      const fp = new SqlParams();
      const [aid, pid] = [fp.add(id), fp.add(projectId)];
      const fguard = memberOrAdminSql(ctx.principal, "a.project_id", fp);
      const f = await client.query<{ stored_file_path: string | null }>(
        `SELECT m.stored_file_path FROM manuscripts m JOIN artifacts a ON a.id = m.artifact_id
         WHERE a.id = ${aid}::uuid AND a.project_id = ${pid}::uuid AND ${fguard}`,
        fp.values,
      );
      files = f.rows.map((r) => r.stored_file_path).filter((p): p is string => p !== null);
    }
    const params = new SqlParams();
    const [aid, pid, typeParam] = [params.add(id), params.add(projectId), params.add(type)];
    const guard = memberOrAdminSql(ctx.principal, "artifacts.project_id", params);
    const del = await client.query(
      `DELETE FROM artifacts WHERE id = ${aid}::uuid AND project_id = ${pid}::uuid AND artifact_type = ${typeParam} AND ${guard}`,
      params.values,
    );
    if (del.rowCount === 0) throw await explainDenied(client, "artifact.delete", { projectId, artifactId: id, type });
    await recordAudit(client, ctx, { action: "artifact.delete", objectType: "artifact", objectId: id });
    return files;
  });
}

