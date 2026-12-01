// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3: manuscript file repository with download/write predicates, per-project quotas and audit rows"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (started from the PA2 baseline, which was also AI generated)
// Verification: tests/authz.test.ts, tests/manuscript-security.test.ts, tests/manuscript-files.test.ts
// Confidence: Medium

import type pg from "pg";
import type { Principal } from "./auth.js";
import { recordAudit } from "./audit.js";
import type { RequestContext } from "./audit.js";
import { explainDenied } from "./artifacts-repo.js";
import { AppError } from "./errors.js";
import { SqlParams, downloadSql, memberOrAdminSql } from "./policy.js";

export interface StoredFileRow {
  artifact_id: string;
  stored_file_path: string | null;
  original_file_name: string | null;
  file_size_bytes: number | null;
  file_sha256: string | null;
}

export interface UploadLimits {
  maxProjectFiles: number;
  maxProjectBytes: number;
}

// Step 1: may the caller change this manuscript's file? Z1: the predicate is inside the SELECT.
// Returns nothing for the caller; it throws 404 (unknown) or 403 (not a member / admin).
export async function assertCanWriteManuscript(
  db: pg.Pool,
  principal: Principal,
  projectId: string,
  artifactId: string,
  action: string,
): Promise<void> {
  const params = new SqlParams();
  const [aid, pid] = [params.add(artifactId), params.add(projectId)];
  const guard = memberOrAdminSql(principal, "a.project_id", params);
  const r = await db.query(
    `SELECT 1 FROM manuscripts m JOIN artifacts a ON a.id = m.artifact_id
     WHERE a.id = ${aid}::uuid AND a.project_id = ${pid}::uuid AND ${guard}`,
    params.values,
  );
  if (r.rowCount === 0) throw await explainDenied(db, action, { projectId, artifactId, type: "manuscripts" });
}

// Step 2: the file columns of one manuscript, only if the caller may DOWNLOAD (member, instructor of the
// project's lab/course, or admin). The path is only read when the predicate passes (Z1, C5).
export async function getDownloadableFile(
  db: pg.Pool,
  principal: Principal,
  projectId: string,
  artifactId: string,
): Promise<StoredFileRow> {
  const params = new SqlParams();
  const [aid, pid] = [params.add(artifactId), params.add(projectId)];
  const guard = downloadSql(principal, "a.project_id", params);
  const r = await db.query<StoredFileRow>(
    `SELECT m.artifact_id, m.stored_file_path, m.original_file_name, m.file_size_bytes::float8 AS file_size_bytes, m.file_sha256
     FROM manuscripts m JOIN artifacts a ON a.id = m.artifact_id
     WHERE a.id = ${aid}::uuid AND a.project_id = ${pid}::uuid AND ${guard}`,
    params.values,
  );
  if (r.rowCount === 0) throw await explainDenied(db, "manuscript_file.download", { projectId, artifactId, type: "manuscripts" });
  return r.rows[0];
}

// Step 3: every manuscript of the project that has a file, oldest first (this order is used in the zip).
// Same download predicate. An empty list for an allowed caller means "no files"; a denied caller gets 403.
export async function listDownloadableFiles(db: pg.Pool, principal: Principal, projectId: string): Promise<StoredFileRow[]> {
  const params = new SqlParams();
  const pid = params.add(projectId);
  const guard = downloadSql(principal, "p.id", params);
  const allowed = await db.query(`SELECT 1 FROM projects p WHERE p.id = ${pid}::uuid AND ${guard}`, params.values);
  if (allowed.rowCount === 0) throw await explainDenied(db, "manuscript_file.download", { projectId });

  const p2 = new SqlParams();
  const pid2 = p2.add(projectId);
  const guard2 = downloadSql(principal, "a.project_id", p2);
  const r = await db.query<StoredFileRow>(
    `SELECT m.artifact_id, m.stored_file_path, m.original_file_name, m.file_size_bytes::float8 AS file_size_bytes, m.file_sha256
     FROM manuscripts m JOIN artifacts a ON a.id = m.artifact_id
     WHERE a.project_id = ${pid2}::uuid AND m.stored_file_path IS NOT NULL AND ${guard2}
     ORDER BY a.created_at, a.id`,
    p2.values,
  );
  return r.rows;
}

// Step 4: saves the file info. We lock the project row first (this also serializes the quota check) and then the
// manuscript row, so two uploads at once cannot both think they replaced the same old file or both fit the quota.
// V4: a project may hold at most maxProjectFiles files and maxProjectBytes bytes in total.
// Returns the path of the file that was replaced (or null if there was none).
export async function setManuscriptFile(
  db: pg.Pool,
  ctx: RequestContext,
  projectId: string,
  artifactId: string,
  file: { storedPath: string; originalName: string; size: number; sha256: string },
  limits: UploadLimits,
): Promise<{ previous: string | null }> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT 1 FROM projects WHERE id = $1 FOR UPDATE", [projectId]);

    const params = new SqlParams();
    const [aid, pid] = [params.add(artifactId), params.add(projectId)];
    const guard = memberOrAdminSql(ctx.principal, "a.project_id", params);
    const old = await client.query<{ stored_file_path: string | null }>(
      `SELECT m.stored_file_path FROM manuscripts m JOIN artifacts a ON a.id = m.artifact_id
       WHERE a.id = ${aid}::uuid AND a.project_id = ${pid}::uuid AND ${guard} FOR UPDATE OF m`,
      params.values,
    );
    if (old.rowCount === 0) throw await explainDenied(client, "manuscript_file.upload", { projectId, artifactId, type: "manuscripts" });

    const used = await client.query<{ n: number; bytes: number }>(
      `SELECT count(*)::int AS n, coalesce(sum(m.file_size_bytes), 0)::float8 AS bytes
       FROM manuscripts m JOIN artifacts a ON a.id = m.artifact_id
       WHERE a.project_id = $1 AND m.stored_file_path IS NOT NULL AND m.artifact_id <> $2`,
      [projectId, artifactId],
    );
    if (used.rows[0].n + 1 > limits.maxProjectFiles || used.rows[0].bytes + file.size > limits.maxProjectBytes) {
      throw new AppError(429, "upload_quota_exceeded", "This project reached its manuscript file quota");
    }

    await client.query(
      `UPDATE manuscripts SET stored_file_path = $2, original_file_name = $3, file_size_bytes = $4, file_sha256 = $5
       WHERE artifact_id = $1`,
      [artifactId, file.storedPath, file.originalName, file.size, file.sha256],
    );
    await client.query("UPDATE artifacts SET updated_at = now() WHERE id = $1", [artifactId]);
    await recordAudit(client, ctx, { action: "manuscript_file.upload", objectType: "artifact", objectId: artifactId });
    await client.query("COMMIT");
    return { previous: old.rows[0].stored_file_path };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Step 5: clears the four file columns. previous = null means there was no file to remove.
export async function clearManuscriptFile(
  db: pg.Pool,
  ctx: RequestContext,
  projectId: string,
  artifactId: string,
): Promise<{ previous: string | null }> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const params = new SqlParams();
    const [aid, pid] = [params.add(artifactId), params.add(projectId)];
    const guard = memberOrAdminSql(ctx.principal, "a.project_id", params);
    const old = await client.query<{ stored_file_path: string | null }>(
      `SELECT m.stored_file_path FROM manuscripts m JOIN artifacts a ON a.id = m.artifact_id
       WHERE a.id = ${aid}::uuid AND a.project_id = ${pid}::uuid AND ${guard} FOR UPDATE OF m`,
      params.values,
    );
    if (old.rowCount === 0) throw await explainDenied(client, "manuscript_file.delete", { projectId, artifactId, type: "manuscripts" });
    const previous = old.rows[0].stored_file_path;
    if (previous !== null) {
      await client.query(
        `UPDATE manuscripts SET stored_file_path = NULL, original_file_name = NULL, file_size_bytes = NULL, file_sha256 = NULL
         WHERE artifact_id = $1`,
        [artifactId],
      );
      await client.query("UPDATE artifacts SET updated_at = now() WHERE id = $1", [artifactId]);
      await recordAudit(client, ctx, { action: "manuscript_file.delete", objectType: "artifact", objectId: artifactId });
    }
    await client.query("COMMIT");
    return { previous };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
