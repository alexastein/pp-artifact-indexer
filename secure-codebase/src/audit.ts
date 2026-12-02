// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 H4/V7: append-only audit log writer (sub, action, object id, timestamp, request id)"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: tests/hardening.test.ts (audit trail)
// Confidence: Medium

import type pg from "pg";
import type { Principal } from "./auth.js";

// Step 1: who is calling and which request this is; repositories use it to write audit rows.
export interface RequestContext {
  principal: Principal;
  requestId: string;
}

export interface AuditEntry {
  action: string; // e.g. "project.update"
  objectType: string; // e.g. "project"
  objectId: string;
  outcome?: "denied" | "failure"; // only used for entries written by the error handler
}

type Queryable = Pick<pg.Pool, "query">;

const INSERT = `INSERT INTO audit_log (request_id, sub, action, object_type, object_id, outcome)
                VALUES ($1, $2, $3, $4, $5, $6)`;

// Step 2: successful changes are written INSIDE the same transaction as the change, so there is
// never a change without an audit row. We store ids only: no tokens, no file content, no e-mails.
export async function recordAudit(db: Queryable, ctx: RequestContext, entry: AuditEntry): Promise<void> {
  await db.query(INSERT, [ctx.requestId, ctx.principal.sub, entry.action, entry.objectType, entry.objectId, "success"]);
}

// Step 3: authorization failures (and integrity failures) are written by the central error handler.
export class AuditLog {
  constructor(private readonly db: () => pg.Pool) {}

  async recordFailure(sub: string, entry: AuditEntry, requestId: string): Promise<void> {
    try {
      const outcome = entry.outcome ?? "denied";
      await this.db().query(INSERT, [requestId, sub, entry.action, entry.objectType, entry.objectId, outcome]);
    } catch (err) {
      // a failing audit write must not turn a 403 into a crash, but we make noise about it
      console.error("audit write failed", err instanceof Error ? err.message : "unknown error");
    }
  }
}
