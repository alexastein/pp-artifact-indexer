// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 Z1/Z2/Z6: the one central role model and the SQL predicates for row-level authorization"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: tests/authz.test.ts, tests/manuscript-security.test.ts
// Confidence: Medium

import type { Principal } from "./auth.js";
import { unitsTaughtBy } from "./unit-instructors.js";

// Step 1: the role model lives ONLY in this file. Handlers and repositories call these functions
// and never compare role strings themselves (Z6).
//
//   read profiles, artifact metadata, search ... any authenticated caller
//   update / delete project, artifacts, files  ... project member, or admin
//   download manuscript files (single + zip) ... project member, faculty_instructor of the project's lab/course, or admin
export const isAdmin = (p: Principal): boolean => p.roles.includes("admin");
export const isFacultyInstructor = (p: Principal): boolean => p.roles.includes("faculty_instructor");

// Step 2: lab / course ids the caller teaches. It needs the role claim AND the mock-data relationship (Z5).
export function taughtUnits(p: Principal): string[] {
  return isFacultyInstructor(p) ? unitsTaughtBy(p.sub) : [];
}

// Step 3: collects $n parameters, so predicates can be pasted into any query without string-building user data.
export class SqlParams {
  readonly values: unknown[] = [];
  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

// Step 4: "may this caller change the project?" as a SQL boolean expression (Z1).
// projectIdExpr is a column such as "p.id" or "a.project_id". The check is part of the query itself.
export function memberOrAdminSql(p: Principal, projectIdExpr: string, params: SqlParams): string {
  const admin = params.add(isAdmin(p));
  const sub = params.add(p.sub);
  return `(${admin}::boolean OR EXISTS (
    SELECT 1 FROM project_members pm_guard WHERE pm_guard.project_id = ${projectIdExpr} AND pm_guard.user_id = ${sub}::text))`;
}

// Step 5: "may this caller download manuscript files?" = the write rule, or an instructor of one of the project's units.
export function downloadSql(p: Principal, projectIdExpr: string, params: SqlParams): string {
  const member = memberOrAdminSql(p, projectIdExpr, params);
  const units = params.add(taughtUnits(p));
  return `(${member} OR EXISTS (
    SELECT 1 FROM project_academic_units pu_guard WHERE pu_guard.project_id = ${projectIdExpr} AND pu_guard.unit_id = ANY(${units}::text[])))`;
}
