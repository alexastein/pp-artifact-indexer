// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3: project repository with row-level SQL predicates, membership by sub, e-mail privacy, version check and audit"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (started from the PA2 baseline, which was also AI generated)
// Verification: tests/authz.test.ts, tests/projects.test.ts, tests/hardening.test.ts
// Confidence: Medium

import type pg from "pg";
import type { Principal } from "./auth.js";
import { recordAudit } from "./audit.js";
import type { RequestContext } from "./audit.js";
import { withStatementTimeout } from "./db.js";
import { AppError, forbidden } from "./errors.js";
import { SqlParams, memberOrAdminSql } from "./policy.js";
import { mockUserBySub } from "./seed.js";
import type { ProjectInput, ProjectUpdateInput, SearchParams } from "./validation.js";

export interface ArtifactCounts {
  manuscripts: number;
  videos: number;
  repositories: number;
}

const COUNT_COLUMNS = `
  (SELECT count(*)::int FROM artifacts a WHERE a.project_id = p.id AND a.artifact_type = 'manuscripts') AS manuscripts,
  (SELECT count(*)::int FROM artifacts a WHERE a.project_id = p.id AND a.artifact_type = 'videos') AS videos,
  (SELECT count(*)::int FROM artifacts a WHERE a.project_id = p.id AND a.artifact_type = 'repositories') AS repositories`;

// C5: explicit column list, never SELECT * straight into a response.
const PROJECT_COLUMNS = "p.id, p.title, p.description, p.created_at, p.updated_at, p.revision_version";

interface ProjectRow extends ArtifactCounts {
  id: string;
  [column: string]: any;
}
function shapeSummary(row: ProjectRow) {
  const { manuscripts, videos, repositories, ...project } = row;
  return { ...project, artifact_counts: { manuscripts, videos, repositories } as ArtifactCounts };
}

// Step 1: reads one project with members, units and counts; null if it does not exist.
// V6: e-mail and user_id are selected through a CASE on the member/admin predicate, so the database itself
// returns NULL for them when the viewer is neither a member nor admin. Others only get name + role.
export async function getProject(db: pg.Pool | pg.PoolClient, id: string, viewer: Principal) {
  const base = await db.query(`SELECT ${PROJECT_COLUMNS}, ${COUNT_COLUMNS} FROM projects p WHERE p.id = $1`, [id]);
  if (base.rowCount === 0) return null;

  const params = new SqlParams();
  const idParam = params.add(id);
  const canSee = memberOrAdminSql(viewer, idParam + "::uuid", params);
  const [members, units] = await Promise.all([
    db.query(
      `SELECT pm.id, pm.member_name AS name, pm.role,
              CASE WHEN ${canSee} THEN pm.email END AS email,
              CASE WHEN ${canSee} THEN pm.user_id END AS user_id
       FROM project_members pm WHERE pm.project_id = ${idParam} ORDER BY pm.member_name, pm.id`,
      params.values,
    ),
    db.query(
      `SELECT u.id, u.unit_type, u.code, u.name, u.department, u.term, u.program_id
       FROM project_academic_units pu JOIN academic_units u ON u.id = pu.unit_id
       WHERE pu.project_id = $1 ORDER BY u.unit_type, u.id`,
      [id],
    ),
  ]);
  const shown = members.rows.map((m) => {
    // the keys are removed (not left as null) for viewers who may not see them
    const { email, user_id, ...rest } = m;
    return email === null && user_id === null ? rest : { ...rest, email, user_id };
  });
  return { ...shapeSummary(base.rows[0]), members: shown, academic_units: units.rows };
}

// Step 2: makes sure every unit id exists, so we answer 400 instead of a raw foreign key error.
async function assertUnitsExist(client: pg.PoolClient, unitIds: string[]) {
  const found = await client.query<{ id: string }>("SELECT id FROM academic_units WHERE id = ANY($1)", [unitIds]);
  const known = new Set(found.rows.map((r) => r.id));
  const missing = unitIds.filter((u) => !known.has(u));
  if (missing.length) {
    throw new AppError(400, "unknown_academic_unit", "Some unit_ids do not exist", { unknown_unit_ids: missing });
  }
}

// Runs fn inside a transaction and rolls back if anything throws.
async function inTransaction<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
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

type MemberRow = { user_id: string | null; name: string; email: string | null; role: string };

async function insertMembers(client: pg.PoolClient, projectId: string, rows: MemberRow[]) {
  for (const m of rows) {
    await client.query(
      "INSERT INTO project_members (project_id, user_id, member_name, email, role) VALUES ($1, $2, $3, $4, $5)",
      [projectId, m.user_id, m.name, m.email, m.role],
    );
  }
}

async function insertUnits(client: pg.PoolClient, projectId: string, unitIds: string[]) {
  await assertUnitsExist(client, unitIds);
  for (const unitId of unitIds) {
    await client.query("INSERT INTO project_academic_units (project_id, unit_id) VALUES ($1, $2)", [projectId, unitId]);
  }
}

// Step 3: create. Z4: the creator's sub (from the token) is ALWAYS added as a member. Nothing in the body
// can name the creator. Body entries without user_id stay descriptive.
export async function createProject(pool: pg.Pool, ctx: RequestContext, input: ProjectInput) {
  const id = await inTransaction(pool, async (client) => {
    const created = await client.query<{ id: string }>(
      "INSERT INTO projects (title, description) VALUES ($1, $2) RETURNING id",
      [input.title, input.description],
    );
    const projectId = created.rows[0].id;
    await insertMembers(client, projectId, membersWithCreator(input.members, ctx.principal));
    await insertUnits(client, projectId, input.unit_ids);
    await recordAudit(client, ctx, { action: "project.create", objectType: "project", objectId: projectId });
    return projectId;
  });
  return getProject(pool, id, ctx.principal);
}

// The body's list plus the creator row. If the body already has an entry for the creator's sub we keep it.
function membersWithCreator(members: ProjectInput["members"], creator: Principal): MemberRow[] {
  const rows = toRows(members);
  if (!rows.some((r) => r.user_id === creator.sub)) {
    const known = mockUserBySub(creator.sub);
    // (project, email) must stay unique, so a clashing mock e-mail is simply left out
    const clash = known && rows.some((r) => r.email === known.email.toLowerCase());
    rows.push({
      user_id: creator.sub,
      name: known?.displayName ?? creator.sub,
      email: known && !clash ? known.email.toLowerCase() : null,
      role: creator.roles.includes("faculty_instructor") ? "faculty" : "student",
    });
  }
  return rows;
}

// Why a conditional UPDATE/DELETE changed nothing: no such project (404), caller not allowed (403) or stale version (409).
async function explainFailure(
  db: pg.Pool | pg.PoolClient,
  principal: Principal,
  id: string,
  action: string,
): Promise<AppError> {
  const exists = await db.query("SELECT revision_version FROM projects WHERE id = $1", [id]);
  if (exists.rowCount === 0) return new AppError(404, "project_not_found", "Project not found");
  const params = new SqlParams();
  const guard = memberOrAdminSql(principal, params.add(id) + "::uuid", params);
  const allowed = await db.query(`SELECT ${guard} AS ok`, params.values);
  if (!allowed.rows[0].ok) return forbidden(action, "project", id);
  return new AppError(409, "version_conflict", "The project was changed by someone else; reload and try again", {
    current_revision_version: exists.rows[0].revision_version,
  });
}

// Step 4: update replaces title/description/members/units.
// Z1: the UPDATE itself carries the member-or-admin predicate, so a caller who may not edit never reaches the
// member-list replacement below. V5/H5: it also carries "revision_version = $expected", so a stale writer gets 409.
// Members: entries WITH user_id define the access list; if the body has none, the existing access members stay,
// so a project always keeps at least one member (Z4).
export async function updateProject(pool: pg.Pool, ctx: RequestContext, id: string, input: ProjectUpdateInput) {
  await inTransaction(pool, async (client) => {
    const params = new SqlParams();
    const idParam = params.add(id);
    const title = params.add(input.title);
    const description = params.add(input.description);
    const version = params.add(input.revision_version);
    const guard = memberOrAdminSql(ctx.principal, "projects.id", params);
    const updated = await client.query(
      `UPDATE projects SET title = ${title}, description = ${description}
       WHERE id = ${idParam}::uuid AND revision_version = ${version}::int AND ${guard}`,
      params.values,
    );
    if (updated.rowCount === 0) {
      throw await explainFailure(client, ctx.principal, id, "project.update");
    }

    // Step 4a: if the body names access members (user_id), they replace the whole list; otherwise only the
    // descriptive rows are replaced and the existing access members stay.
    const replacesAccess = input.members.some((m) => m.user_id !== undefined);
    await client.query(
      replacesAccess
        ? "DELETE FROM project_members WHERE project_id = $1"
        : "DELETE FROM project_members WHERE project_id = $1 AND user_id IS NULL",
      [id],
    );
    let rows = toRows(input.members);
    if (!replacesAccess) {
      // an entry whose e-mail already belongs to a kept access member is already represented (unique per project)
      const kept = await client.query<{ email: string | null }>("SELECT email FROM project_members WHERE project_id = $1", [id]);
      const taken = new Set(kept.rows.map((r) => r.email));
      rows = rows.filter((r) => !taken.has(r.email));
    }
    await insertMembers(client, id, rows);
    await client.query("DELETE FROM project_academic_units WHERE project_id = $1", [id]);
    await insertUnits(client, id, input.unit_ids);
    await recordAudit(client, ctx, { action: "project.update", objectType: "project", objectId: id });
  });
  return getProject(pool, id, ctx.principal);
}

function toRows(members: ProjectInput["members"]): MemberRow[] {
  return members.map((m) => ({ user_id: m.user_id ?? null, name: m.name, email: m.email, role: m.role }));
}

// Step 5: delete. We collect the manuscript file paths first, because the rows
// (and their paths) are gone after the delete. Z1: the DELETE carries the member-or-admin predicate.
// Returns the list of stored files the caller must remove from disk.
export async function deleteProject(pool: pg.Pool, ctx: RequestContext, id: string): Promise<string[]> {
  return inTransaction(pool, async (client) => {
    const filesParams = new SqlParams();
    const filesId = filesParams.add(id);
    const filesGuard = memberOrAdminSql(ctx.principal, "a.project_id", filesParams);
    const files = await client.query<{ stored_file_path: string }>(
      `SELECT m.stored_file_path FROM manuscripts m JOIN artifacts a ON a.id = m.artifact_id
       WHERE a.project_id = ${filesId}::uuid AND m.stored_file_path IS NOT NULL AND ${filesGuard}`,
      filesParams.values,
    );

    const params = new SqlParams();
    const idParam = params.add(id);
    const guard = memberOrAdminSql(ctx.principal, "projects.id", params);
    const deleted = await client.query(`DELETE FROM projects WHERE id = ${idParam}::uuid AND ${guard}`, params.values);
    if (deleted.rowCount === 0) throw await explainFailure(client, ctx.principal, id, "project.delete");
    await recordAudit(client, ctx, { action: "project.delete", objectType: "project", objectId: id });
    return files.rows.map((r) => r.stored_file_path);
  });
}

// Step 6: LIKE patterns treat % and _ as wildcards, so we escape them to search for the literal text.
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// Step 7: search. Any authenticated caller may search all projects (access rule). We build the WHERE clause piece by
// piece; every value goes in as a $n parameter. V4: the queries run in one read-only transaction with a
// statement timeout, and page * page_size is capped by the validation.
export async function searchProjects(pool: pg.Pool, s: SearchParams) {
  const params: unknown[] = [];
  const conds: string[] = [];
  const param = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };

  if (s.keyword) {
    const k = param(`%${escapeLike(s.keyword)}%`);
    conds.push(`(
      p.title ILIKE ${k} OR p.description ILIKE ${k}
      OR EXISTS (
        SELECT 1 FROM artifacts a JOIN manuscripts m ON m.artifact_id = a.id
        WHERE a.project_id = p.id AND (
          m.title ILIKE ${k} OR m.abstract ILIKE ${k}
          OR EXISTS (SELECT 1 FROM unnest(m.keywords) kw WHERE kw ILIKE ${k})
        )
      )
    )`);
  }
  if (s.createdFrom) conds.push(`p.created_at >= ${param(s.createdFrom.value)}::timestamptz`);
  if (s.createdTo) {
    // A plain date means "through the end of that day".
    conds.push(
      s.createdTo.dateOnly
        ? `p.created_at < ${param(s.createdTo.value)}::timestamptz + interval '1 day'`
        : `p.created_at <= ${param(s.createdTo.value)}::timestamptz`,
    );
  }
  // Each unit filter also checks unit_type, so lab_id=<a course id> matches nothing.
  const unitFilter = (id: string | undefined, type: "lab" | "program" | "course") => {
    if (!id) return;
    conds.push(`EXISTS (
      SELECT 1 FROM project_academic_units pu JOIN academic_units u ON u.id = pu.unit_id
      WHERE pu.project_id = p.id AND pu.unit_id = ${param(id)} AND u.unit_type = ${param(type)}
    )`);
  };
  unitFilter(s.labId, "lab");
  unitFilter(s.programId, "program");
  unitFilter(s.courseId, "course");

  // A project must have every requested artifact type.
  for (const type of s.hasArtifactTypes) {
    conds.push(`EXISTS (SELECT 1 FROM artifacts a WHERE a.project_id = p.id AND a.artifact_type = ${param(type)})`);
  }

  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const timeoutMs = Number(process.env.SEARCH_TIMEOUT_MS) || 5000;

  return withStatementTimeout(pool, timeoutMs, async (client) => {
    const total = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM projects p ${where}`, params);

    // sort field and direction come from a fixed whitelist, never from raw input.
    const orderBy = s.sortField === "title" ? "lower(p.title)" : "p.created_at";
    const dir = s.sortDir === "asc" ? "ASC" : "DESC";
    const limit = param(s.pageSize);
    const offset = param((s.page - 1) * s.pageSize);
    const rows = await client.query(
      `SELECT ${PROJECT_COLUMNS}, ${COUNT_COLUMNS} FROM projects p ${where}
       ORDER BY ${orderBy} ${dir}, p.id ${dir} LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    return {
      items: rows.rows.map(shapeSummary),
      page: s.page,
      page_size: s.pageSize,
      total: total.rows[0].n,
    };
  });
}

