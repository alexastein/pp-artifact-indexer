// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 T3/T5: encrypted manuscript files, PDF-only upload, integrity re-check, quotas, broken multipart"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: this file is the test; it runs against the manuscript routes, field-crypto and reencrypt
// Confidence: Medium

import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../src/migrate.js";
import { reencryptLegacyFiles } from "../src/reencrypt.js";
import { seed } from "../src/seed.js";
import { asUser, buildApp, makeTestAuth, makeTestCrypto } from "./auth-helpers.js";
import type { Api, TestAuth } from "./auth-helpers.js";
import { createTestSchema } from "./helpers.js";

let pool: pg.Pool;
let drop: () => Promise<void>;
let auth: TestAuth;
let alice: Api;
let carol: Api;
let storage: string;
let pid: string;
const crypto = makeTestCrypto();

const sha256 = (d: Buffer) => createHash("sha256").update(d).digest("hex");
const binary = (res: any, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};
// PDF-looking sample with binary bytes, so we can prove the bytes are identical after decryption
const pdfOne = Buffer.concat([Buffer.from("%PDF-1.4\nSECRET-MARKER-ONE\n"), Buffer.from([0, 1, 2, 255, 254, 128])]);
const pdfTwo = Buffer.from("%PDF-1.7\nSECRET-MARKER-TWO\n".repeat(30));

const url = (suffix: string, p = pid) => `/api/v1/projects/${p}/artifacts/manuscripts${suffix}`;
const upload = (api: Api, id: string, content: Buffer | string, name = "paper.pdf") =>
  api.post(url(`/${id}/file`)).attach("file", Buffer.from(content), name);
const download = (api: Api, suffix: string) => api.get(url(suffix)).buffer(true).parse(binary);
async function newManuscript(title = "Paper"): Promise<string> {
  return (await alice.post(url("")).send({ title })).body.id;
}
async function filesOnDisk(dir = storage): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await filesOnDisk(full)));
    else out.push(full);
  }
  return out;
}
async function storedPathOf(artifactId: string): Promise<string> {
  const r = await pool.query("SELECT stored_file_path FROM manuscripts WHERE artifact_id = $1", [artifactId]);
  return path.join(storage, r.rows[0].stored_file_path);
}

beforeAll(async () => {
  ({ pool, drop } = await createTestSchema());
  await runMigrations(pool);
  await seed(pool);
  await pool.query("DELETE FROM projects");
  auth = await makeTestAuth();
  storage = await mkdtemp(path.join(os.tmpdir(), "pp-msec-"));
  process.env.FILE_STORAGE_DIR = storage;
  const app = buildApp(pool, auth, { crypto });
  alice = asUser(app, await auth.tokenFor("alice"));
  carol = asUser(app, await auth.tokenFor("carol", ["faculty_instructor"]));
  pid = (
    await alice.post("/api/v1/projects").send({
      title: "Encrypted files",
      members: [{ name: "Alice", email: "alice@x.edu", role: "student" }],
      unit_ids: ["lab-sail"],
    })
  ).body.id;
});
afterEach(() => {
  delete process.env.MAX_UPLOAD_BYTES;
  delete process.env.MAX_PROJECT_FILES;
  delete process.env.MAX_ZIP_BYTES;
});
afterAll(async () => {
  await drop();
  await rm(storage, { recursive: true, force: true });
  delete process.env.FILE_STORAGE_DIR;
});

// ---------------------------------------------------------------------------
describe("encryption at rest and on every output path (T3, T-I6)", () => {
  let idOne: string;
  let idTwo: string;

  it("stores ENC1 ciphertext, never the plaintext, and records the hash of the PLAINTEXT", async () => {
    idOne = await newManuscript("One");
    idTwo = await newManuscript("Two");
    const one = await upload(alice, idOne, pdfOne, "one.pdf");
    expect(one.status).toBe(201);
    expect(one.body.file_sha256).toBe(sha256(pdfOne));
    expect(one.body.file_size_bytes).toBe(pdfOne.length);
    expect((await upload(alice, idTwo, pdfTwo, "two.pdf")).status).toBe(201);

    const raw = await readFile(await storedPathOf(idOne));
    expect(raw.subarray(0, 4).toString("latin1")).toBe("ENC1");
    expect(raw.includes(Buffer.from("SECRET-MARKER-ONE"))).toBe(false);
    expect(raw.length).toBe(4 + 12 + pdfOne.length + 16);
    for (const f of await filesOnDisk()) expect((await readFile(f)).includes(Buffer.from("SECRET-MARKER"))).toBe(false);
  });

  it("returns byte-identical plaintext on the single download, with safe headers", async () => {
    const res = await download(alice, `/${idOne}/file`);
    expect(res.status).toBe(200);
    expect(Buffer.compare(res.body, pdfOne)).toBe(0);
    expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(res.headers["content-disposition"]).toContain("one.pdf");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-type"]).toMatch(/^application\/pdf/);
  });

  it("returns byte-identical plaintext inside the zip, for a member and for the course instructor", async () => {
    for (const who of [alice, carol]) {
      const res = await download(who, "/download");
      expect(res.status).toBe(200);
      expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
      const files = unzipSync(new Uint8Array(res.body));
      expect(Object.keys(files).sort()).toEqual(["one.pdf", "two.pdf"]);
      expect(Buffer.compare(Buffer.from(files["one.pdf"]), pdfOne)).toBe(0);
      expect(Buffer.compare(Buffer.from(files["two.pdf"]), pdfTwo)).toBe(0);
    }
  });

  it("never returns file bytes to a caller who fails the authorization check", async () => {
    const bob = asUser(buildApp(pool, auth, { crypto }), await auth.tokenFor("bob"));
    const res = await download(bob, `/${idOne}/file`);
    expect(res.status).toBe(403);
    expect(res.body.toString()).not.toContain("SECRET-MARKER");
  });

  it("refuses a ciphertext moved onto another record (AAD binds the artifact id)", async () => {
    await writeFile(await storedPathOf(idTwo), await readFile(await storedPathOf(idOne)));
    const res = await download(alice, `/${idTwo}/file`);
    expect(res.status).toBe(500);
    expect(res.body.toString()).not.toContain("SECRET-MARKER");
    expect(JSON.parse(res.body.toString()).error.code).toBe("file_integrity_failed");
    // restore
    expect((await upload(alice, idTwo, pdfTwo, "two.pdf")).status).toBe(201);
  });

  it("refuses a stored file with one flipped byte, on the single download and on the zip", async () => {
    const file = await storedPathOf(idOne);
    const good = await readFile(file);
    const bad = Buffer.from(good);
    bad[bad.length - 40] ^= 0x01;
    await writeFile(file, bad);
    const single = await download(alice, `/${idOne}/file`);
    expect(single.status).toBe(500);
    expect(single.body.toString()).not.toContain("%PDF");
    const zip = await download(alice, "/download");
    expect(zip.status).toBe(500);
    expect(zip.body.toString()).not.toContain("SECRET-MARKER");
    await writeFile(file, good);
    expect((await download(alice, `/${idOne}/file`)).status).toBe(200);
  });

  it("refuses when the stored SHA-256 no longer matches the decrypted bytes (T-T6)", async () => {
    await pool.query("UPDATE manuscripts SET file_sha256 = $2 WHERE artifact_id = $1", [idOne, "0".repeat(64)]);
    const single = await download(alice, `/${idOne}/file`);
    expect(single.status).toBe(500);
    expect(JSON.parse(single.body.toString()).error.code).toBe("file_integrity_failed");
    expect((await download(alice, "/download")).status).toBe(500);
    await pool.query("UPDATE manuscripts SET file_sha256 = $2 WHERE artifact_id = $1", [idOne, sha256(pdfOne)]);
  });

  it("refuses a plaintext (legacy) file on disk instead of serving it raw", async () => {
    const file = await storedPathOf(idOne);
    const good = await readFile(file);
    await writeFile(file, pdfOne);
    expect((await download(alice, `/${idOne}/file`)).status).toBe(500);
    await writeFile(file, good);
  });

  it("re-encrypts legacy plaintext files in place (migration of existing data)", async () => {
    const id = await newManuscript("Legacy");
    expect((await upload(alice, id, pdfTwo, "legacy.pdf")).status).toBe(201);
    const file = await storedPathOf(id);
    await writeFile(file, pdfTwo); // simulate a file written by the old, unencrypted code
    const result = await reencryptLegacyFiles(pool, crypto);
    expect(result.encrypted).toBeGreaterThanOrEqual(1);
    expect((await readFile(file)).subarray(0, 4).toString("latin1")).toBe("ENC1");
    expect(Buffer.compare((await download(alice, `/${id}/file`)).body, pdfTwo)).toBe(0);
    expect((await reencryptLegacyFiles(pool, crypto)).encrypted).toBe(0); // idempotent
  });
});

// ---------------------------------------------------------------------------
describe("upload restrictions (V3, CWE-434)", () => {
  it("accepts a PDF only: extension AND magic bytes", async () => {
    const id = await newManuscript();
    const before = (await filesOnDisk()).length;
    const cases: [string, Buffer | string, string][] = [
      ["wrong extension", pdfOne, "paper.exe"],
      ["no extension", pdfOne, "paper"],
      ["double extension", pdfOne, "paper.pdf.html"],
      ["html with .pdf name", "<html><script>alert(1)</script></html>", "paper.pdf"],
      ["exe with .pdf name", "MZ\x90\x00 not a pdf", "paper.pdf"],
      ["pdf magic not at start", "xx%PDF-1.4", "paper.pdf"],
    ];
    for (const [name, content, filename] of cases) {
      const res = await upload(alice, id, content, filename);
      expect(res.status, name).toBe(415);
    }
    expect((await filesOnDisk()).length).toBe(before); // nothing was written
    expect((await alice.get(url(`/${id}`))).body.has_file).toBe(false);
  });

  it("accepts an upper-case .PDF extension and stores under a server-generated name", async () => {
    const id = await newManuscript();
    const res = await upload(alice, id, pdfOne, "../../etc/PAPER.PDF");
    expect(res.status).toBe(201);
    const stored = await storedPathOf(id);
    expect(path.basename(stored)).toMatch(/^[0-9a-f-]{36}$/);
    expect(stored.startsWith(storage)).toBe(true);
    expect(res.body.original_file_name).toBe("PAPER.PDF");
  });

  it("rejects an empty file and a missing file field", async () => {
    const id = await newManuscript();
    expect((await upload(alice, id, "", "empty.pdf")).status).toBe(400);
    expect((await alice.post(url(`/${id}/file`)).attach("other", pdfOne, "x.pdf")).status).toBe(400);
  });

  it("answers 413 above MAX_UPLOAD_BYTES and writes nothing", async () => {
    process.env.MAX_UPLOAD_BYTES = "1000";
    const id = await newManuscript();
    const before = (await filesOnDisk()).length;
    const res = await upload(alice, id, Buffer.concat([Buffer.from("%PDF-1.4\n"), randomBytes(5000)]), "big.pdf");
    expect(res.status).toBe(413);
    expect((await filesOnDisk()).length).toBe(before);
  });

  it("has a default upload limit of 10 MB or less", async () => {
    const id = await newManuscript();
    const res = await upload(alice, id, Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(11 * 1024 * 1024, 1)]), "big.pdf");
    expect(res.status).toBe(413);
  });
});

// ---------------------------------------------------------------------------
describe("resource limits (V4, CWE-770)", () => {
  it("enforces a per-project file quota (429)", async () => {
    const q = (
      await alice.post("/api/v1/projects").send({
        title: "Quota",
        members: [{ name: "Alice", email: "alice@x.edu", role: "student" }],
        unit_ids: ["lab-sail"],
      })
    ).body.id;
    process.env.MAX_PROJECT_FILES = "2";
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await alice.post(url("", q)).send({ title: `P${i}` })).body.id);
    const put = (i: number) => alice.post(url(`/${ids[i]}/file`, q)).attach("file", pdfOne, "p.pdf");
    expect((await put(0)).status).toBe(201);
    expect((await put(1)).status).toBe(201);
    const third = await put(2);
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe("upload_quota_exceeded");
    expect((await put(0)).status).toBe(201); // replacing an existing file does not need new quota
  });

  it("refuses a zip whose total size is above MAX_ZIP_BYTES (413)", async () => {
    process.env.MAX_ZIP_BYTES = "10";
    const res = await download(alice, "/download");
    expect(res.status).toBe(413);
  });
});

// ---------------------------------------------------------------------------
describe("errors go through the central handler (H6, CWE-703)", () => {
  it("answers a broken multipart body with a JSON 400 error, not a crash", async () => {
    const id = await newManuscript();
    const res = await alice
      .post(url(`/${id}/file`))
      .set("Content-Type", "multipart/form-data; boundary=xyz")
      .send("--xyz\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.pdf\"\r\n\r\n%PDF-1.4 no closing boundary");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_upload");
  });

  it("answers a multipart request with no boundary with a JSON 400", async () => {
    const id = await newManuscript();
    const res = await alice.post(url(`/${id}/file`)).set("Content-Type", "multipart/form-data").send("garbage");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_upload");
  });
});
