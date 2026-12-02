// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 T5/H1-H4: headers, CORS, rate limit, audit log, body limit, statement timeout, compose/Dockerfile checks"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: this file is the test; it runs against src/app.ts, src/audit.ts, src/db.ts and the deployment files
// Confidence: Medium

import { readFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { withStatementTimeout } from "../src/db.js";
import { runMigrations } from "../src/migrate.js";
import { seed } from "../src/seed.js";
import { asUser, buildApp, makeTestAuth, testAppOptions } from "./auth-helpers.js";
import type { Api, TestAuth } from "./auth-helpers.js";
import { createTestSchema } from "./helpers.js";

let pool: pg.Pool;
let drop: () => Promise<void>;
let auth: TestAuth;
let alice: Api;
let bob: Api;
let dir: string;

const project = { title: "Audited", members: [{ name: "Alice", email: "alice@x.edu", role: "student" }], unit_ids: ["lab-sail"] };

beforeAll(async () => {
  ({ pool, drop } = await createTestSchema());
  await runMigrations(pool);
  await seed(pool);
  await pool.query("DELETE FROM projects");
  auth = await makeTestAuth();
  const app = buildApp(pool, auth);
  alice = asUser(app, await auth.tokenFor("alice"));
  bob = asUser(app, await auth.tokenFor("bob"));
  dir = await mkdtemp(path.join(os.tmpdir(), "pp-hard-"));
  process.env.FILE_STORAGE_DIR = dir;
});
afterAll(async () => {
  await drop();
  await rm(dir, { recursive: true, force: true });
  delete process.env.FILE_STORAGE_DIR;
});

describe("platform headers (H1, CWE-200)", () => {
  it("does not send X-Powered-By, and sends the helmet headers", async () => {
    for (const res of [await request(buildApp(pool, auth)).get("/health"), await alice.get("/api/v1/projects")]) {
      expect(res.headers).not.toHaveProperty("x-powered-by");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers).toHaveProperty("content-security-policy");
      expect(res.headers).toHaveProperty("strict-transport-security");
      expect(res.headers["x-frame-options"]).toBeDefined();
    }
  });

  it("is deny-by-default for CORS", async () => {
    const res = await request(buildApp(pool, auth)).get("/health").set("Origin", "https://evil.example.com");
    expect(res.headers).not.toHaveProperty("access-control-allow-origin");
    const pre = await request(buildApp(pool, auth))
      .options("/api/v1/projects")
      .set("Origin", "https://evil.example.com")
      .set("Access-Control-Request-Method", "DELETE");
    expect(pre.headers).not.toHaveProperty("access-control-allow-origin");
    expect(pre.headers).not.toHaveProperty("access-control-allow-methods");
  });

  it("answers an unexpected error with a generic 500 and no stack trace or message", async () => {
    const broken = createApp(() => {
      throw new Error("boom: secret connection string at /srv/app.js:12");
    }, testAppOptions(auth));
    const res = await asUser(broken, await auth.tokenFor("alice")).get("/api/v1/projects");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: "internal_error", message: "Internal server error" } });
    expect(JSON.stringify(res.body)).not.toMatch(/boom|secret|\.js:|at /);
  });

  it("limits the JSON body size (413)", async () => {
    const res = await alice.post("/api/v1/projects").send({ ...project, description: "x".repeat(300_000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("payload_too_large");
  });

  it("adds a request id to every response", async () => {
    const res = await alice.get("/api/v1/projects");
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("rate limiting (H2)", () => {
  it("throttles per token sub (429), without affecting other users", async () => {
    const app = buildApp(pool, auth, { rateLimit: { windowMs: 60_000, max: 3, ipMax: 1000 } });
    const u1 = asUser(app, await auth.tokenFor("rate-1"));
    const u2 = asUser(app, await auth.tokenFor("rate-2"));
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await u1.get("/api/v1/projects")).status);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    expect((await u2.get("/api/v1/projects")).status).toBe(200);
  });

  it("throttles per client IP before authentication (429 on repeated bad tokens)", async () => {
    const app = buildApp(pool, auth, { rateLimit: { windowMs: 60_000, max: 1000, ipMax: 3 } });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await request(app).get("/api/v1/projects").set("Authorization", "Bearer junk")).status);
    expect(codes).toEqual([401, 401, 401, 429, 429]);
  });
});

describe("audit trail (V7, CWE-778, H4)", () => {
  it("records create, update and delete with sub, object id and request id", async () => {
    const created = await alice.post("/api/v1/projects").send(project);
    const id = created.body.id;
    await alice.put(`/api/v1/projects/${id}`).send({ ...project, revision_version: 1 });
    const del = await alice.delete(`/api/v1/projects/${id}`);
    expect(del.status).toBe(204);
    const rows = (await pool.query("SELECT * FROM audit_log WHERE object_id = $1 ORDER BY id", [id])).rows;
    expect(rows.map((r) => r.action)).toEqual(["project.create", "project.update", "project.delete"]);
    for (const r of rows) {
      expect(r.sub).toBe("alice");
      expect(r.outcome).toBe("success");
      expect(r.request_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(r.created_at).toBeInstanceOf(Date);
    }
    expect(rows[2].request_id).toBe(del.headers["x-request-id"]);
  });

  it("records artifact and file changes", async () => {
    const p = (await alice.post("/api/v1/projects").send(project)).body.id;
    const m = (await alice.post(`/api/v1/projects/${p}/artifacts/manuscripts`).send({ title: "T" })).body.id;
    await alice.post(`/api/v1/projects/${p}/artifacts/manuscripts/${m}/file`).attach("file", Buffer.from("%PDF-1.4 x"), "a.pdf");
    await alice.delete(`/api/v1/projects/${p}/artifacts/manuscripts/${m}/file`);
    await alice.put(`/api/v1/projects/${p}/artifacts/manuscripts/${m}`).send({ title: "T2" });
    await alice.delete(`/api/v1/projects/${p}/artifacts/manuscripts/${m}`);
    const rows = (await pool.query("SELECT action, object_id FROM audit_log WHERE sub = 'alice' AND object_id = $1 ORDER BY id", [m])).rows;
    expect(rows.map((r) => r.action)).toEqual([
      "artifact.create",
      "manuscript_file.upload",
      "manuscript_file.delete",
      "artifact.update",
      "artifact.delete",
    ]);
  });

  it("records authorization failures (403) with the caller's sub", async () => {
    const p = (await alice.post("/api/v1/projects").send(project)).body.id;
    expect((await bob.delete(`/api/v1/projects/${p}`)).status).toBe(403);
    const rows = (await pool.query("SELECT * FROM audit_log WHERE object_id = $1 AND outcome = 'denied'", [p])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sub: "bob", action: "project.delete" });
    // the project is still there
    expect((await alice.get(`/api/v1/projects/${p}`)).status).toBe(200);
  });

  it("never stores tokens in the audit log", async () => {
    const all = JSON.stringify((await pool.query("SELECT * FROM audit_log")).rows);
    expect(all).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(all).not.toContain("Bearer");
  });

  it("is append-only: rows cannot be updated, deleted or truncated", async () => {
    await expect(pool.query("UPDATE audit_log SET sub = 'x'")).rejects.toThrow(/append-only/);
    await expect(pool.query("DELETE FROM audit_log")).rejects.toThrow(/append-only/);
    await expect(pool.query("TRUNCATE audit_log")).rejects.toThrow(/append-only/);
  });
});

describe("time-boxed queries (V4)", () => {
  it("withStatementTimeout cancels a slow query", async () => {
    const started = Date.now();
    await expect(withStatementTimeout(pool, 100, (c) => c.query("SELECT pg_sleep(5)"))).rejects.toMatchObject({ code: "57014" });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("the search endpoint runs its queries under a statement timeout", async () => {
    const seen: string[] = [];
    const spyPool: any = new Proxy(pool, {
      get(target, prop) {
        if (prop === "connect") {
          return async () => {
            const client: any = await target.connect();
            const original = client.query.bind(client);
            client.query = (...args: any[]) => {
              seen.push(String(args[0]?.text ?? args[0]));
              return original(...args);
            };
            return client;
          };
        }
        const value = (target as any)[prop];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const app = createApp(() => spyPool, testAppOptions(auth));
    const res = await asUser(app, await auth.tokenFor("alice")).get("/api/v1/projects?keyword=abc");
    expect(res.status).toBe(200);
    expect(seen.some((s) => /statement_timeout/i.test(s))).toBe(true);
  });
});

describe("deployment files (V8, CWE-798, CWE-1389, H3)", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const read = (f: string) => readFile(path.join(root, f), "utf8");

  it("docker-compose.yml has no hard-coded credentials and publishes only the API port", async () => {
    const compose = await read("docker-compose.yml");
    expect(compose).not.toMatch(/pp_password/);
    expect(compose).toMatch(/POSTGRES_PASSWORD:\s*\$\{POSTGRES_PASSWORD:\?/);
    expect(compose).toMatch(/FIELD_ENCRYPTION_KEY/);
    expect(compose).toMatch(/:ro/); // the public key is mounted read-only
    const ports = compose.match(/^\s+ports:\s*\n(\s+- .*\n)+/gm) ?? [];
    expect(ports).toHaveLength(1);
    expect(ports[0]).toContain("3000");
    expect(compose).not.toMatch(/5432:5432/);
  });

  it(".env.example holds placeholders only and .env is git-ignored", async () => {
    const example = await read(".env.example");
    expect(example).not.toMatch(/BEGIN [A-Z ]*KEY/);
    expect(example).not.toMatch(/pp_password/);
    expect(example).toMatch(/^POSTGRES_PASSWORD=change-me/m);
    expect(example).toMatch(/^FIELD_ENCRYPTION_KEY=\s*(<.*>|change-me.*)?$/m);
    expect((await read(".gitignore")).split("\n")).toContain(".env");
  });

  it("the Dockerfile runs as non-root with a HEALTHCHECK and ships no npm or apk in the runtime stage", async () => {
    const docker = await read("Dockerfile");
    const runtime = docker.slice(docker.lastIndexOf("AS runtime"));
    expect(runtime).toMatch(/^USER node$/m);
    expect(runtime).toMatch(/^HEALTHCHECK /m);
    expect(runtime).toMatch(/rm -rf[^\n]*\/usr\/local\/lib\/node_modules\/npm/);
    expect(runtime).toMatch(/\/sbin\/apk/);
    expect(runtime).not.toMatch(/npm (ci|install)/); // production deps come from a build stage
  });
});
