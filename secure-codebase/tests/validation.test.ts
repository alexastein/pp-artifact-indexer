// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 T4: allowlist validation on every write endpoint, query limits and a ReDoS regression"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: this file is the test; it runs against src/validation.ts and the routes
// Confidence: Medium

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../src/migrate.js";
import { seed } from "../src/seed.js";
import { projectBodySchema } from "../src/validation.js";
import { asUser, buildApp, makeTestAuth } from "./auth-helpers.js";
import type { Api } from "./auth-helpers.js";
import { createTestSchema } from "./helpers.js";

let pool: pg.Pool;
let drop: () => Promise<void>;
let api: Api;
let dir: string;
let pid: string;
let ids: Record<string, string>;

const member = { name: "Alice", email: "alice@x.edu", role: "student" };
const project = { title: "Valid", members: [member], unit_ids: ["lab-sail"] };

beforeAll(async () => {
  ({ pool, drop } = await createTestSchema());
  await runMigrations(pool);
  await seed(pool);
  await pool.query("DELETE FROM projects");
  const auth = await makeTestAuth();
  api = asUser(buildApp(pool, auth), await auth.tokenFor("alice"));
  dir = await mkdtemp(path.join(os.tmpdir(), "pp-val-"));
  process.env.FILE_STORAGE_DIR = dir;
  pid = (await api.post("/api/v1/projects").send(project)).body.id;
  ids = {
    manuscripts: (await api.post(`/api/v1/projects/${pid}/artifacts/manuscripts`).send({ title: "M" })).body.id,
    videos: (await api.post(`/api/v1/projects/${pid}/artifacts/videos`).send({ video_url: "https://v.example.com" })).body.id,
    repositories: (await api.post(`/api/v1/projects/${pid}/artifacts/repositories`).send({ repo_url: "https://git.example.com/r" })).body.id,
  };
});
afterAll(async () => {
  await drop();
  await rm(dir, { recursive: true, force: true });
  delete process.env.FILE_STORAGE_DIR;
});

// Step 1: bodies that must be rejected on both POST and PUT of each resource.
const validBodies: Record<string, Record<string, unknown>> = {
  manuscripts: { title: "M" },
  videos: { video_url: "https://v.example.com" },
  repositories: { repo_url: "https://git.example.com/r" },
};
const badBodies: Record<string, [string, Record<string, unknown>][]> = {
  manuscripts: [
    ["unknown field", { title: "M", owner_sub: "bob" }],
    ["wrong type", { title: 5 }],
    ["too long", { title: "x".repeat(501) }],
    ["bad year", { title: "M", year: "1999" }],
  ],
  videos: [
    ["unknown field", { video_url: "https://v.example.com", extra: 1 }],
    ["wrong type", { video_url: 5 }],
    ["too long", { video_url: `https://v.example.com/${"a".repeat(2000)}` }],
    ["bad URL", { video_url: "not a url" }],
    ["javascript URL", { video_url: "javascript:alert(1)" }],
    ["relative URL", { video_url: "/etc/passwd" }],
    ["ftp URL", { video_url: "ftp://v.example.com/x" }],
  ],
  repositories: [
    ["unknown field", { repo_url: "https://git.example.com/r", extra: 1 }],
    ["wrong type", { repo_url: ["https://git.example.com/r"] }],
    ["too long", { repo_url: "https://git.example.com/r", target_branch: "x".repeat(201) }],
    ["bad URL", { repo_url: "git@github.com:a/b.git" }],
  ],
};

describe("artifact write endpoints reject bad input with 400", () => {
  for (const type of Object.keys(badBodies)) {
    it(`POST and PUT ${type}`, async () => {
      for (const [name, body] of badBodies[type]) {
        const post = await api.post(`/api/v1/projects/${pid}/artifacts/${type}`).send(body);
        expect(post.status, `POST ${type} ${name}`).toBe(400);
        const put = await api.put(`/api/v1/projects/${pid}/artifacts/${type}/${ids[type]}`).send(body);
        expect(put.status, `PUT ${type} ${name}`).toBe(400);
        expect(post.body.error.code).toBe("validation_error");
      }
      // the valid body still works
      expect((await api.put(`/api/v1/projects/${pid}/artifacts/${type}/${ids[type]}`).send(validBodies[type])).status).toBe(200);
    });
  }
});

describe("project write endpoints reject bad input with 400", () => {
  const rv = 1;
  const bad: [string, Record<string, unknown>][] = [
    ["unknown field", { ...project, owner_sub: "bob" }],
    ["unknown member field", { ...project, members: [{ ...member, is_owner: true }] }],
    ["wrong type title", { ...project, title: 5 }],
    ["title too long", { ...project, title: "x".repeat(301) }],
    ["description too long", { ...project, description: "x".repeat(10001) }],
    ["no members array", { ...project, members: "alice" }],
    ["bad member role", { ...project, members: [{ ...member, role: "owner" }] }],
    ["bad e-mail", { ...project, members: [{ ...member, email: "not-an-email" }] }],
    ["too long e-mail", { ...project, members: [{ ...member, email: `${"a".repeat(250)}@x.edu` }] }],
    ["bad unit id characters", { ...project, unit_ids: ["lab sail; DROP TABLE"] }],
    ["unit id too long", { ...project, unit_ids: ["x".repeat(101)] }],
    ["user_id too long", { ...project, members: [{ ...member, user_id: "x".repeat(129) }] }],
    ["user_id with control characters", { ...project, members: [{ ...member, user_id: "a\nb" }] }],
    ["roles smuggled in", { ...project, roles: ["admin"] }],
  ];
  it("POST /projects", async () => {
    for (const [name, body] of bad) expect((await api.post("/api/v1/projects").send(body)).status, name).toBe(400);
  });
  it("PUT /projects/:id", async () => {
    for (const [name, body] of bad) {
      expect((await api.put(`/api/v1/projects/${pid}`).send({ ...body, revision_version: rv })).status, name).toBe(400);
    }
    for (const v of ["1", 0, -1, 1.5, null]) {
      expect((await api.put(`/api/v1/projects/${pid}`).send({ ...project, revision_version: v })).status, `version ${v}`).toBe(400);
    }
  });
  it("rejects non-object bodies", async () => {
    for (const body of ['"text"', "[]", "5", "null"]) {
      const res = await api.post("/api/v1/projects").set("Content-Type", "application/json").send(body);
      expect(res.status, body).toBe(400);
    }
  });
});

describe("path ids", () => {
  it("answers 404 for ids that are not UUIDs (they can never exist)", async () => {
    expect((await api.get("/api/v1/projects/not-a-uuid")).status).toBe(404);
    expect((await api.delete(`/api/v1/projects/${pid}/artifacts/videos/not-a-uuid`)).status).toBe(404);
    expect((await api.put(`/api/v1/projects/${pid}/artifacts/videos/1%20OR%201=1`).send(validBodies.videos)).status).toBe(404);
  });
});

describe("query parameters (V4)", () => {
  it("caps page and page_size and rejects junk", async () => {
    const bad = [
      "page=0", "page=1001", "page=-1", "page=abc", "page_size=0", "page_size=101", "page_size=1e3",
      `keyword=${"x".repeat(201)}`, "lab_id=a;b", "lab_id=" + "x".repeat(101), "course_id=%27%20OR%201=1", "program_id=a b",
      "sort=title;drop", "has_artifact_type=videos,evil", "created_from=yesterday",
    ];
    for (const q of bad) expect((await api.get(`/api/v1/projects?${q}`)).status, q).toBe(400);
    expect((await api.get("/api/v1/projects?page=1000&page_size=100")).status).toBe(200);
  });
});

describe("ReDoS regression (V9, CWE-1333)", () => {
  it("validates hostile e-mail strings quickly", () => {
    const hostile = [
      `a@${"a.".repeat(40_000)}`,
      `${"a".repeat(80_000)}@`,
      `a@${"a".repeat(80_000)}`,
      `${"@".repeat(80_000)}`,
      `a@a.${"a@".repeat(40_000)}`,
    ];
    const started = Date.now();
    for (const email of hostile) {
      expect(projectBodySchema.safeParse({ ...project, members: [{ ...member, email }] }).success).toBe(false);
    }
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("still accepts normal addresses", () => {
    for (const email of ["a@b.co", "first.last+tag@sub.example.edu", "ALICE@X.EDU"]) {
      expect(projectBodySchema.safeParse({ ...project, members: [{ ...member, email }] }).success, email).toBe(true);
    }
    for (const email of ["a@b", "@b.co", "a b@c.de", "a@@b.co", "a@b..co", "a@.co", "a@b."]) {
      expect(projectBodySchema.safeParse({ ...project, members: [{ ...member, email }] }).success, email).toBe(false);
    }
  });
});
