// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "Scaffold functional-codebase Express 5 + TypeScript service with health route, DB module, Docker setup; PA3 V4: statement timeout on the pool and a withStatementTimeout helper"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (PA3 changes were made by the agent; baseline notes in .ai_logs/conceptual_journal.md)
// Verification: tests/hardening.test.ts
// Confidence: Medium

// Why node-postgres ("pg") and not an ORM like Prisma/TypeORM:
// - The spec needs multi-field search (keyword, lab, program, course, artifact types),
//   which is easiest to write and tune as plain parameterized SQL.
// - pg is small, mature, has built-in connection pooling and no code generation step,
//   so the Docker build and the tests stay simple.
// - Parameterized queries ($1, $2, ...) protect us from SQL injection.
import pg from "pg";

let pool: pg.Pool | undefined;

// Step 1: we create the pool lazily so importing this file never needs a database
// (that keeps unit tests like /health fast and independent).
export function getPool(): pg.Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set");
    }
    // V4: every statement from the app pool is also capped (DB_STATEMENT_TIMEOUT_MS, default 10 s)
    const timeout = Number(process.env.DB_STATEMENT_TIMEOUT_MS) || 10_000;
    pool = new pg.Pool({ connectionString, max: 10, statement_timeout: timeout });
  }
  return pool;
}

// Step 2: small helper so routes can run a query in one line.
export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  return getPool().query<T>(text, params);
}

// Step 3: close the pool on shutdown and at the end of tests.
export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}

// Step 4: runs fn inside a read-only transaction with a statement timeout, so an expensive query (like a
// keyword search) is cancelled by Postgres after "ms" milliseconds instead of tying up the pool (V4).
export async function withStatementTimeout<T>(
  pool: pg.Pool,
  ms: number,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    // SET LOCAL cannot take a $1 parameter, so we only ever paste a validated whole number
    await client.query(`SET LOCAL statement_timeout = ${Math.max(1, Math.floor(ms))}`);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
