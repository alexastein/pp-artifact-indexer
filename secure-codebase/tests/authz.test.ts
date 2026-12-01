// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 T2: row-level authorization, privacy, optimistic concurrency and membership-by-sub tests"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: this file is the test; it runs against src/policy.ts, the repos and the routes
// Confidence: Medium

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../src/migrate.js";
import { seed } from "../src/seed.js";
import { asUser, buildApp, makeTestAuth } from "./auth-helpers.js";
import type { Api, TestAuth } from "./auth-helpers.js";
import { createTestSchema } from "./helpers.js";

let pool: pg.Pool;
let drop: () => Promise<void>;
let auth: TestAuth;
let app: ReturnType<typeof buildApp>;
let storage: string;
let alice: Api; // member of the project (creator)
let bob: Api; // student, not a member
let carol: Api; // faculty_instructor of lab-sail, not a member
let erin: Api; // faculty_instructor of another lab
let root: Api; // admin
let anon: Api;

const MISSING = "00000000-0000-4000-8000-000000000000";
const pdf = Buffer.from("%PDF-1.4\nrow level test file\n");
const projectBody = (title = "Authz project") => ({
  title,
  members: [{ name: "Alice A", email: "alice@x.edu", role: "student" }],
  unit_ids: ["lab-sail"],
});
const base = (pid: string) => `/api/v1/projects/${pid}`;

let pid: string; // alice's project
let manuscriptId: string; // has an uploaded file
let videoId: string;

beforeAll(async () => {
  ({ pool, drop } = await createTestSchema());
  await runMigrations(pool);
  await seed(pool);
  await pool.query("DELETE FROM projects");
  auth = await makeTestAuth();
  app = buildApp(pool, auth);
  storage = await mkdtemp(path.join(os.tmpdir(), "pp-authz-"));
  process.env.FILE_STORAGE_DIR = storage;

  alice = asUser(app, await auth.tokenFor("alice", ["student"]));
  bob = asUser(app, await auth.tokenFor("bob", ["student"]));
  carol = asUser(app, await auth.tokenFor("carol", ["faculty_instructor"]));
  erin = asUser(app, await auth.tokenFor("erin", ["faculty_instructor"]));
  root = asUser(app, await auth.tokenFor("root", ["admin"]));
  anon = asUser(app, null);

  // alice creates a project with a video, a manuscript and an uploaded file
  const created = await alice.post("/api/v1/projects").send(projectBody());
  expect(created.status).toBe(201);
  pid = created.body.id;
  manuscriptId = (await alice.post(`${base(pid)}/artifacts/manuscripts`).send({ title: "Paper" })).body.id;
  videoId = (await alice.post(`${base(pid)}/artifacts/videos`).send({ video_url: "https://v.example.com/1" })).body.id;
  const up = await alice.post(`${base(pid)}/artifacts/manuscripts/${manuscriptId}/file`).attach("file", pdf, "paper.pdf");
  expect(up.status).toBe(201);
});
afterAll(async () => {
  await drop();
  await rm(storage, { recursive: true, force: true });
  delete process.env.FILE_STORAGE_DIR;
});

// ---------------------------------------------------------------------------
describe("creator and membership come from the token (Z4, T-S4)", () => {
  it("adds the token's sub as a member when the project is created", async () => {
    const rows = await pool.query("SELECT user_id FROM project_members WHERE project_id = $1 AND user_id IS NOT NULL", [pid]);
    expect(rows.rows.map((r) => r.user_id)).toEqual(["alice"]);
  });

  it("rejects an owner / creator / user id in the body (unknown field)", async () => {
    for (const extra of [{ owner_sub: "bob" }, { created_by: "bob" }, { user_id: "bob" }, { owner: "bob" }]) {
      const res = await bob.post("/api/v1/projects").send({ ...projectBody("Spoof"), ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect((await pool.query("SELECT 1 FROM projects WHERE title = 'Spoof'")).rowCount).toBe(0);
  });

  it("ignores identity headers: the sub from the token is the only identity", async () => {
    const res = await bob.post("/api/v1/projects").set("X-User-Id", "alice").set("X-Owner", "alice").send(projectBody("Header spoof"));
    expect(res.status).toBe(201);
    const rows = await pool.query("SELECT user_id FROM project_members WHERE project_id = $1 AND user_id IS NOT NULL", [res.body.id]);
    expect(rows.rows.map((r) => r.user_id)).toEqual(["bob"]);
  });

  it("does not grant access to a free-text member e-mail (T-S4)", async () => {
    // a body member whose e-mail equals the caller's mock e-mail is only descriptive data
    const p = (await alice.post("/api/v1/projects").send({ ...projectBody("Email spoof"), members: [{ name: "Bob", email: "bob@x.edu", role: "student" }] })).body;
    const res = await bob.put(base(p.id)).send({ ...projectBody("Hijacked"), revision_version: p.revision_version });
    expect(res.status).toBe(403);
  });

  it("an unknown role in the token gives no privilege", async () => {
    const mallory = asUser(app, await auth.tokenFor("mallory", ["superuser", "root"]));
    expect((await mallory.put(base(pid)).send({ ...projectBody("x"), revision_version: 1 })).status).toBe(403);
    expect((await mallory.get(`${base(pid)}/artifacts/manuscripts/download`)).status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
describe("a caller who is not a member is refused (Z1/Z2, status 403)", () => {
  async function snapshot() {
    const p = await pool.query("SELECT title, description, revision_version FROM projects WHERE id = $1", [pid]);
    const m = await pool.query("SELECT user_id, member_name FROM project_members WHERE project_id = $1 ORDER BY id", [pid]);
    const a = await pool.query("SELECT count(*)::int AS n FROM artifacts WHERE project_id = $1", [pid]);
    return JSON.stringify([p.rows, m.rows, a.rows]);
  }

  it("refuses every write on the project and its artifacts, and changes nothing", async () => {
    const before = await snapshot();
    const hijack = { ...projectBody("Hijacked"), revision_version: 1, members: [{ name: "Bob", email: "bob@x.edu", role: "student", user_id: "bob" }] };
    const attempts: [string, Promise<{ status: number }>][] = [
      ["PUT project (member-list replacement)", bob.put(base(pid)).send(hijack)],
      ["DELETE project", bob.delete(base(pid))],
      ["POST manuscript", bob.post(`${base(pid)}/artifacts/manuscripts`).send({ title: "x" })],
      ["POST video", bob.post(`${base(pid)}/artifacts/videos`).send({ video_url: "https://x.example.com" })],
      ["POST repository", bob.post(`${base(pid)}/artifacts/repositories`).send({ repo_url: "https://x.example.com/r" })],
      ["PUT video", bob.put(`${base(pid)}/artifacts/videos/${videoId}`).send({ video_url: "https://evil.example.com" })],
      ["DELETE video", bob.delete(`${base(pid)}/artifacts/videos/${videoId}`)],
      ["PUT manuscript", bob.put(`${base(pid)}/artifacts/manuscripts/${manuscriptId}`).send({ title: "x" })],
      ["DELETE manuscript", bob.delete(`${base(pid)}/artifacts/manuscripts/${manuscriptId}`)],
      ["POST file", bob.post(`${base(pid)}/artifacts/manuscripts/${manuscriptId}/file`).attach("file", pdf, "evil.pdf")],
      ["DELETE file", bob.delete(`${base(pid)}/artifacts/manuscripts/${manuscriptId}/file`)],
    ];
    for (const [name, p] of attempts) expect((await p).status, name).toBe(403);
    expect(await snapshot()).toBe(before);
  });

  it("refuses file download (single and zip) to a student who is not a member", async () => {
    expect((await bob.get(`${base(pid)}/artifacts/manuscripts/${manuscriptId}/file`)).status).toBe(403);
    expect((await bob.get(`${base(pid)}/artifacts/manuscripts/download`)).status).toBe(403);
  });

  it("refuses an artifact reached through another project that the caller belongs to", async () => {
    const bobs = (await bob.post("/api/v1/projects").send(projectBody("Bob's own"))).body;
    expect((await bob.put(`${base(bobs.id)}/artifacts/videos/${videoId}`).send({ video_url: "https://x.example.com" })).status).toBe(404);
    expect((await bob.delete(`${base(bobs.id)}/artifacts/videos/${videoId}`)).status).toBe(404);
    expect((await bob.get(`${base(bobs.id)}/artifacts/manuscripts/${manuscriptId}/file`)).status).toBe(404);
    expect((await bob.post(`${base(bobs.id)}/artifacts/manuscripts/${manuscriptId}/file`).attach("file", pdf, "a.pdf")).status).toBe(404);
  });

  it("returns 404 (not 403) for unknown ids", async () => {
    expect((await bob.get(base(MISSING))).status).toBe(404);
    expect((await bob.put(base(MISSING)).send({ ...projectBody(), revision_version: 1 })).status).toBe(404);
    expect((await bob.delete(base(MISSING))).status).toBe(404);
    expect((await alice.put(`${base(pid)}/artifacts/videos/${MISSING}`).send({ video_url: "https://x.example.com" })).status).toBe(404);
    expect((await alice.delete(`${base(pid)}/artifacts/videos/${MISSING}`)).status).toBe(404);
    expect((await bob.get(`${base(MISSING)}/artifacts/manuscripts/download`)).status).toBe(404);
  });

  it("an authenticated caller may read profiles, artifact metadata and search all projects", async () => {
    expect((await bob.get(base(pid))).status).toBe(200);
    expect((await bob.get(`${base(pid)}/artifacts`)).status).toBe(200);
    expect((await bob.get(`${base(pid)}/artifacts/videos/${videoId}`)).status).toBe(200);
    const search = await bob.get("/api/v1/projects?page_size=100");
    expect(search.status).toBe(200);
    expect(search.body.items.map((i: { id: string }) => i.id)).toContain(pid);
  });
});

// ---------------------------------------------------------------------------
describe("role model", () => {
  it("lets the faculty_instructor of the project's lab download, but not change anything", async () => {
    expect((await carol.get(`${base(pid)}/artifacts/manuscripts/${manuscriptId}/file`)).status).toBe(200);
    expect((await carol.get(`${base(pid)}/artifacts/manuscripts/download`)).status).toBe(200);
    expect((await carol.put(base(pid)).send({ ...projectBody("Faculty edit"), revision_version: 1 })).status).toBe(403);
    expect((await carol.delete(`${base(pid)}/artifacts/videos/${videoId}`)).status).toBe(403);
    expect((await carol.post(`${base(pid)}/artifacts/manuscripts/${manuscriptId}/file`).attach("file", pdf, "x.pdf")).status).toBe(403);
  });

  it("refuses a faculty_instructor of a different lab", async () => {
    expect((await erin.get(`${base(pid)}/artifacts/manuscripts/${manuscriptId}/file`)).status).toBe(403);
    expect((await erin.get(`${base(pid)}/artifacts/manuscripts/download`)).status).toBe(403);
  });

  it("needs BOTH the role claim and the mock-data relationship (a student token for carol's sub is refused)", async () => {
    const carolAsStudent = asUser(app, await auth.tokenFor("carol", ["student"]));
    expect((await carolAsStudent.get(`${base(pid)}/artifacts/manuscripts/download`)).status).toBe(403);
    const stranger = asUser(app, await auth.tokenFor("frank", ["faculty_instructor"]));
    expect((await stranger.get(`${base(pid)}/artifacts/manuscripts/download`)).status).toBe(403);
  });

  it("lets admin read files and change anything", async () => {
    expect((await root.get(`${base(pid)}/artifacts/manuscripts/download`)).status).toBe(200);
    const cur = (await root.get(base(pid))).body;
    const res = await root.put(base(pid)).send({ ...projectBody("Admin edit"), revision_version: cur.revision_version });
    expect(res.status).toBe(200);
    expect(res.body.title).toBe("Admin edit");
    // admin edit without any user_id entries keeps alice's membership
    const members = await pool.query("SELECT user_id FROM project_members WHERE project_id = $1 AND user_id IS NOT NULL", [pid]);
    expect(members.rows.map((r) => r.user_id)).toEqual(["alice"]);
  });
});

// ---------------------------------------------------------------------------
describe("membership changes (Z4)", () => {
  it("a member can add another member by sub; that member can then update, and the list still has an owner", async () => {
    const p = (await alice.post("/api/v1/projects").send(projectBody("Team"))).body;
    const res = await alice.put(base(p.id)).send({
      ...projectBody("Team"),
      revision_version: p.revision_version,
      members: [
        { name: "Alice A", email: "alice@x.edu", role: "student", user_id: "alice" },
        { name: "Dave D", email: "dave@x.edu", role: "student", user_id: "dave" },
      ],
    });
    expect(res.status).toBe(200);
    const dave = asUser(app, await auth.tokenFor("dave", ["student"]));
    expect((await dave.put(base(p.id)).send({ ...projectBody("Team v2"), revision_version: res.body.revision_version })).status).toBe(200);
  });

  it("a PUT without user_id entries keeps the existing access members (a project never ends up without one)", async () => {
    const p = (await alice.post("/api/v1/projects").send(projectBody("Keep"))).body;
    const res = await alice.put(base(p.id)).send({
      ...projectBody("Keep"),
      revision_version: p.revision_version,
      members: [{ name: "Advisor", email: "adv@x.edu", role: "advisor" }],
    });
    expect(res.status).toBe(200);
    const rows = await pool.query("SELECT user_id FROM project_members WHERE project_id = $1 AND user_id IS NOT NULL", [p.id]);
    expect(rows.rows.map((r) => r.user_id)).toEqual(["alice"]);
    expect((await alice.put(base(p.id)).send({ ...projectBody("Keep 2"), revision_version: res.body.revision_version })).status).toBe(200);
  });

  it("rejects the same user_id twice", async () => {
    const p = (await alice.post("/api/v1/projects").send(projectBody("Dup"))).body;
    const m = { name: "A", email: "a@x.edu", role: "student", user_id: "alice" };
    const res = await alice.put(base(p.id)).send({ ...projectBody("Dup"), revision_version: 1, members: [m, { ...m, email: "b@x.edu" }] });
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
describe("member e-mail privacy (V6, CWE-359)", () => {
  it("shows e-mail and user_id only to members and admin; others see name and role", async () => {
    const forAlice: { email?: string; user_id?: string }[] = (await alice.get(base(pid))).body.members;
    expect(forAlice.map((m) => m.email)).toContain("alice@x.edu");
    expect(forAlice.some((m) => m.user_id === "alice")).toBe(true);
    const forAdmin: { email?: string }[] = (await root.get(base(pid))).body.members;
    expect(forAdmin.map((m) => m.email)).toContain("alice@x.edu");

    for (const who of [bob, carol, erin]) {
      const res = await who.get(base(pid));
      expect(res.status).toBe(200);
      for (const m of res.body.members) {
        expect(m).not.toHaveProperty("email");
        expect(m).not.toHaveProperty("user_id");
        expect(m).toHaveProperty("name");
        expect(m).toHaveProperty("role");
      }
      expect(JSON.stringify(res.body)).not.toContain("alice@x.edu");
    }
  });
});

// ---------------------------------------------------------------------------
describe("optimistic concurrency (V5, CWE-362, 409)", () => {
  it("requires revision_version in the body", async () => {
    const res = await alice.put(base(pid)).send(projectBody("No version"));
    expect(res.status).toBe(400);
  });

  it("returns 409 for a stale version and changes nothing", async () => {
    const p = (await alice.post("/api/v1/projects").send(projectBody("Versioned"))).body;
    const ok = await alice.put(base(p.id)).send({ ...projectBody("Versioned 2"), revision_version: p.revision_version });
    expect(ok.status).toBe(200);
    expect(ok.body.revision_version).toBe(p.revision_version + 1);
    const stale = await alice.put(base(p.id)).send({ ...projectBody("Lost update"), revision_version: p.revision_version });
    expect(stale.status).toBe(409);
    expect((await alice.get(base(p.id))).body.title).toBe("Versioned 2");
  });

  it("lets exactly one of two parallel updates with the same version win", async () => {
    const p = (await alice.post("/api/v1/projects").send(projectBody("Race"))).body;
    const results = await Promise.all(
      [1, 2, 3, 4].map((n) => alice.put(base(p.id)).send({ ...projectBody(`Race ${n}`), revision_version: p.revision_version })),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
describe("authentication is required on the data routes", () => {
  it("returns 401 for the anonymous client", async () => {
    expect((await anon.get(base(pid))).status).toBe(401);
    expect((await anon.delete(base(pid))).status).toBe(401);
  });
});
