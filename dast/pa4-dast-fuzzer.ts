// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA4: custom DAST fuzzer that runs the PA3 attack matrix against the naive and secure stacks and saves evidence"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: run against both live stacks; output in dast-evidence/RESULTS.json and dast-evidence/<target>/*.txt
// Language/Stack: TypeScript / Node.js 22 (built-in modules only) / Docker CLI
// Confidence: Medium
//
// Usage (repo root, both stacks up):  ./dast/mint-tokens.sh && node --experimental-strip-types --no-warnings dast/pa4-dast-fuzzer.ts
// Base URLs come from ENVIRONMENT_FACTS.md; NAIVE_BASE and SECURE_BASE override them.
// FOR LOCAL TEST STACKS ONLY: it changes and deletes data and corrupts files it uploaded itself.

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get as httpGet } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EVIDENCE = path.join(ROOT, "dast-evidence");
const SEED_TITLE = "AI-Agent Secure Pipeline Study";
const RUN_ID = randomBytes(3).toString("hex");
const SHOWN_HEADERS = [
  "content-type", "content-length", "content-disposition", "cache-control", "x-powered-by", "x-content-type-options",
  "www-authenticate", "x-request-id", "ratelimit", "ratelimit-policy",
];

type Name = "naive" | "secure";
type Verdict = "EXPLOITED" | "BLOCKED" | "N/A";
interface Target { name: Name; base: string; project: string; seedId: string }
interface Reply { status: number; headers: Headers; buf: Buffer; text: string; json: any; ms: number }
interface Opts {
  token?: string; // the full token; only a shortened form is written to disk
  json?: unknown;
  file?: { name: string; data: Buffer; type?: string };
  note?: string;
  timeoutMs?: number;
}
interface Outcome { verdict: Verdict; status: string; note: string }

// Step 1: small helpers for hashing, trimming and reading the token files.
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const shortToken = (t: string) => (t.length > 14 ? `${t.slice(0, 6)}...${t.slice(-6)}` : t);
const token = (file: string) => readFileSync(path.join(ROOT, "dast", "tokens", `${file}.jwt`), "utf8").trim();
const claims = (t: string) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString("utf8"));

function trim(text: string, max = 1500): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 200)}\n...[trimmed, ${text.length} chars total]...\n${text.slice(-150)}`;
}

function showBody(buf: Buffer, contentType: string): string {
  if (buf.length === 0) return "(empty)";
  if (/json|text|xml/.test(contentType)) return trim(buf.toString("utf8"));
  return `(binary, ${buf.length} bytes, sha256 ${sha256(buf)})\nfirst bytes hex: ${buf.subarray(0, 64).toString("hex")}`;
}

// Step 2: one evidence log per attack per target. Every request and docker command is appended to it.
class Log {
  parts: string[] = [];
  target: Target;
  constructor(target: Target) {
    this.target = target;
  }
  add(text: string) {
    this.parts.push(text);
  }

  async http(label: string, method: string, url: string, o: Opts = {}): Promise<Reply> {
    const headers: Record<string, string> = {};
    const shown: string[] = [];
    let body: string | FormData | undefined;
    let shownBody = "(none)";
    if (o.token !== undefined) {
      headers.Authorization = `Bearer ${o.token}`;
      shown.push(`Authorization: Bearer ${shortToken(o.token)}`);
    }
    if (o.json !== undefined) {
      body = JSON.stringify(o.json);
      headers["Content-Type"] = "application/json";
      shown.push("Content-Type: application/json", `Content-Length: ${Buffer.byteLength(body)}`);
      shownBody = body.length > 900 ? `${trim(body, 600)}\n(sha256 of full body: ${sha256(Buffer.from(body))})` : body;
    }
    if (o.file) {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(o.file.data)], { type: o.file.type ?? "application/pdf" }), o.file.name);
      body = form;
      shown.push("Content-Type: multipart/form-data");
      shownBody =
        `form field "file": filename="${o.file.name}", ${o.file.data.length} bytes, sha256 ${sha256(o.file.data)}\n` +
        `first bytes: ${JSON.stringify(o.file.data.subarray(0, 60).toString("latin1"))}`;
    }
    const full = `${this.target.base}${url}`;
    const started = performance.now();
    const res = await fetch(full, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(o.timeoutMs ?? 30_000) });
    const buf = Buffer.from(await res.arrayBuffer());
    const ms = Math.round(performance.now() - started);
    const type = res.headers.get("content-type") ?? "";
    const replyHeaders = SHOWN_HEADERS.filter((h) => res.headers.has(h)).map((h) => `${h}: ${res.headers.get(h)}`);
    this.add(
      [
        `--- ${label} ---`,
        o.note ? `# ${o.note}` : "",
        `REQUEST  ${method} ${trim(full, 400)}`,
        ...shown.map((h) => `  ${h}`),
        `  body: ${shownBody}`,
        `RESPONSE ${res.status} (${ms} ms, ${buf.length} bytes)`,
        ...replyHeaders.map((h) => `  ${h}`),
        `  body: ${showBody(buf, type)}`,
      ]
        .filter(Boolean)
        .join("\n"),
    );
    let json: any;
    try {
      json = JSON.parse(buf.toString("utf8"));
    } catch {
      json = undefined;
    }
    return { status: res.status, headers: res.headers, buf, text: buf.toString("utf8"), json, ms };
  }

  // Step 2b: a GET on its OWN new connection. A blocked server drops idle pooled connections, which made
  // fetch fail here, so the ReDoS probe must not reuse one. (Plain http only, like our local targets.)
  freshGet(label: string, url: string): Promise<{ status: number; ms: number }> {
    const full = `${this.target.base}${url}`;
    const started = performance.now();
    return new Promise((resolve) => {
      const done = (status: number, detail: string) => {
        const ms = Math.round(performance.now() - started);
        this.add(`--- ${label} ---\nREQUEST  GET ${full} (new connection)\nRESPONSE ${status || "none"} (${ms} ms) ${detail}`);
        resolve({ status, ms });
      };
      const req = httpGet(full, { agent: false, timeout: 180_000 }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => done(res.statusCode ?? 0, `\n  body: ${trim(body, 200)}`));
      });
      req.on("timeout", () => req.destroy(new Error("timed out")));
      req.on("error", (err) => done(0, err.message));
    });
  }

  // Step 3: docker commands are used only for the two at-rest checks.
  docker(label: string, args: string[]): Buffer {
    const out = execFileSync("docker", args, { maxBuffer: 20 * 1024 * 1024 });
    const preview = out.length ? `${out.length} bytes; first 96 as hex: ${out.subarray(0, 96).toString("hex")}\n  as text: ${JSON.stringify(out.subarray(0, 96).toString("latin1"))}` : "(no output)";
    this.add(`--- ${label} ---\nCOMMAND  docker ${args.map((a) => (/[\s'"();]/.test(a) ? JSON.stringify(a) : a)).join(" ")}\nOUTPUT   ${preview}`);
    return out;
  }
}

// Step 4: fixtures. Attacks that change or delete data get a fresh project owned by alice (same lab as seed
// project 1), so the seed project survives and the script can be run again.
const member = (name: string, email: string) => ({ name, email, role: "student" });
const ALICE_MEMBER = member("Mia Chen", "mchen@pp.example.edu");
const projectBody = (title: string, members: object[] = [ALICE_MEMBER]) => ({
  title, description: "PA4 DAST fixture", members, unit_ids: ["lab-sail"],
});

class Fixtures {
  ids: string[] = [];
  log: Log;
  constructor(log: Log) {
    this.log = log;
  }
  async project(tag: string) {
    const r = await this.log.http("setup: alice creates a fixture project", "POST", "/api/v1/projects", {
      token: token("valid_alice"), json: projectBody(`PA4 fixture ${tag} ${RUN_ID}`),
    });
    must(r, 201, "create fixture project");
    this.ids.push(r.json.id);
    return r.json as { id: string; revision_version: number; title: string };
  }
  async manuscript(projectId: string, data?: Buffer) {
    const r = await this.log.http("setup: alice adds a manuscript record", "POST", `/api/v1/projects/${projectId}/artifacts/manuscripts`, {
      token: token("valid_alice"), json: { title: `PA4 manuscript ${RUN_ID}` },
    });
    must(r, 201, "create manuscript");
    const aid = r.json.id as string;
    const fileUrl = `/api/v1/projects/${projectId}/artifacts/manuscripts/${aid}/file`;
    if (data) {
      const up = await this.log.http("setup: alice uploads the manuscript PDF", "POST", fileUrl, {
        token: token("valid_alice"), file: { name: "unpublished.pdf", data },
      });
      must(up, 201, "upload manuscript");
    }
    return { aid, fileUrl };
  }
  async cleanup() {
    for (const id of this.ids) {
      await fetch(`${this.log.target.base}/api/v1/projects/${id}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${token("valid_alice")}` },
      });
    }
  }
}

function must(r: Reply, status: number, what: string) {
  if (r.status !== status) throw new Error(`setup failed (${what}): expected ${status}, got ${r.status} ${trim(r.text, 200)}`);
}

const samplePdf = () => Buffer.from(`%PDF-1.4\nPA4 CONFIDENTIAL unpublished manuscript ${randomBytes(8).toString("hex")}\n${"secret result 42\n".repeat(20)}%%EOF\n`);
const out = (verdict: Verdict, status: string | number, note = ""): Outcome => ({ verdict, status: String(status), note });

// Step 5: all the bad-token attacks share one shape: call the search route and see if data comes back.
function tokenAttack(pick: () => string | undefined) {
  return async (log: Log): Promise<Outcome> => {
    const t = pick();
    const r = await log.http("attack", "GET", "/api/v1/projects", { token: t });
    if (r.status === 200 && Array.isArray(r.json?.items)) return out("EXPLOITED", 200, `returned ${r.json.items.length} item(s) of ${r.json.total}`);
    if (r.status === 401) return out("BLOCKED", 401);
    return out("N/A", r.status, "neither data nor 401");
  };
}

function flippedPayload(): string {
  const [h, p, s] = token("valid_alice").split(".");
  const text = Buffer.from(p, "base64url").toString("utf8");
  const changed = text.replace('"sub":"alice"', '"sub":"alicf"'); // exactly one byte differs, JSON stays valid
  if (changed === text) throw new Error("could not tamper the payload");
  return `${h}.${Buffer.from(changed).toString("base64url")}.${s}`;
}

interface Attack {
  id: string;
  ref: string;
  expectNaive: string;
  expectSecure: string;
  run: (log: Log, fx: Fixtures) => Promise<Outcome>;
}

const ex = (status: string) => ({ expectNaive: "EXPLOITED", expectSecure: `BLOCKED (${status})` });
const tokenRow = (id: string, ref: string, pick: () => string | undefined): Attack => ({ id, ref, ...ex("401"), run: tokenAttack(pick) });

// Step 6: the attack matrix.
const ATTACKS: Attack[] = [
  tokenRow("A-AUTH", "V1/CWE-306", () => undefined),
  tokenRow("A-EXP", "req(2)", () => token("neg_expired")),
  tokenRow("A-NBF", "req(2)", () => token("neg_not_yet_valid")),
  tokenRow("A-ISS", "req(2)", () => token("neg_wrong_issuer")),
  tokenRow("A-AUD", "req(2)", () => token("neg_wrong_audience")),
  tokenRow("A-NOEXP", "req(2)", () => token("neg_missing_exp")),
  tokenRow("A-NONE", "req(1)", () => token("neg_alg_none")),
  tokenRow("A-CONF", "req(1)", () => token("neg_hs256_key_confusion")),
  tokenRow("A-WRONGK", "req(1)", () => token("neg_bad_signature")),
  tokenRow("A-TAMPER", "req(1)", flippedPayload),
  {
    id: "A-IDOR-R", ref: "V2/CWE-639", ...ex("403"),
    async run(log) {
      const seed = log.target.seedId;
      const bob = token("valid_bob");
      const p = await log.http("attack: bob reads alice's project 1", "GET", `/api/v1/projects/${seed}`, { token: bob });
      const a = await log.http("attack: bob lists its artifacts", "GET", `/api/v1/projects/${seed}/artifacts`, { token: bob });
      const unknown = await log.http("control: unknown project id", "GET", "/api/v1/projects/00000000-0000-4000-8000-000000000000", { token: bob });
      const status = `${p.status}, ${a.status}`;
      const emails = /@pp\.example\.edu/.test(p.text);
      const note = `unknown id -> ${unknown.status}; member e-mails in the response: ${emails ? "yes" : "no"}`;
      if (p.status === 200 || a.status === 200) return out("EXPLOITED", status, note);
      return out(p.status === 403 && a.status === 403 ? "BLOCKED" : "N/A", status, note);
    },
  },
  {
    id: "A-IDOR-W", ref: "V2/CWE-862", ...ex("403"),
    async run(log, fx) {
      const proj = await fx.project("idor-w");
      const bob = token("valid_bob");
      const url = `/api/v1/projects/${proj.id}`;
      // naive ignores the unknown revision_version field; secure needs it, otherwise a 400 would hide the authorization check
      const body = { ...projectBody(`DEFACED by bob ${RUN_ID}`), ...(log.target.name === "secure" ? { revision_version: proj.revision_version } : {}) };
      const put = await log.http("attack: bob overwrites alice's project", "PUT", url, { token: bob, json: body });
      const after = await log.http("verify: alice reads it back", "GET", url, { token: token("valid_alice") });
      const del = await log.http("attack: bob deletes alice's project", "DELETE", url, { token: bob });
      const gone = await log.http("verify: alice reads it after the delete", "GET", url, { token: token("valid_alice") });
      const changed = after.json?.title?.startsWith("DEFACED") === true;
      const deleted = gone.status === 404;
      const status = `PUT ${put.status}, DELETE ${del.status}`;
      const note = `title changed: ${changed}; project deleted: ${deleted}`;
      if (changed || deleted) return out("EXPLOITED", status, note);
      return out(put.status === 403 && del.status === 403 ? "BLOCKED" : "N/A", status, note);
    },
  },
  {
    id: "A-FILE", ref: "T-I6/V2", ...ex("403"),
    async run(log, fx) {
      const proj = await fx.project("file");
      const pdf = samplePdf();
      const { fileUrl } = await fx.manuscript(proj.id, pdf);
      const own = await log.http("control: alice downloads her own file", "GET", fileUrl, { token: token("valid_alice") });
      must(own, 200, "owner download");
      const one = await log.http("attack: bob downloads the single file", "GET", fileUrl, { token: token("valid_bob") });
      const zip = await log.http("attack: bob downloads the zip", "GET", `/api/v1/projects/${proj.id}/artifacts/manuscripts/download`, { token: token("valid_bob") });
      const gotFile = one.status === 200 && sha256(one.buf) === sha256(pdf);
      const gotZip = zip.status === 200 && zip.buf.subarray(0, 2).toString() === "PK";
      const status = `file ${one.status}, zip ${zip.status}`;
      const note = `bob got the exact plaintext: ${gotFile}; bob got a zip: ${gotZip}`;
      if (gotFile || gotZip) return out("EXPLOITED", status, note);
      return out(one.status === 403 && zip.status === 403 ? "BLOCKED" : "N/A", status, note);
    },
  },
  {
    id: "A-SPOOF", ref: "T-S4", ...ex("403"),
    async run(log, fx) {
      const proj = await fx.project("spoof");
      const bob = token("valid_bob");
      const url = `/api/v1/projects/${proj.id}`;
      const evil = member("Bob Intruder", "bob.intruder@example.com");
      const body = { ...projectBody(proj.title, [ALICE_MEMBER, evil]), ...(log.target.name === "secure" ? { revision_version: proj.revision_version } : {}) };
      const put = await log.http("attack 1: bob (non-member) adds himself by free-text e-mail", "PUT", url, { token: bob, json: body });
      const after = await log.http("verify: alice reads the member list", "GET", url, { token: token("valid_alice") });
      const added = after.json?.members?.some((m: any) => m.email === evil.email) === true;

      // second half: even if a MEMBER types bob's e-mail into the list, does bob gain rights from it?
      const listed = await log.http("setup: alice lists bob's e-mail as descriptive text (no user_id)", "PUT", url, {
        token: token("valid_alice"),
        json: {
          ...projectBody(proj.title, [ALICE_MEMBER, member("Sara Haddad", "shaddad@pp.example.edu")]),
          ...(log.target.name === "secure" ? { revision_version: after.json?.revision_version } : {}),
        },
      });
      const use = await log.http("attack 2: bob tries to add an artifact because his e-mail is listed", "POST", `${url}/artifacts/manuscripts`, {
        token: bob, json: { title: "added by bob" },
      });
      const status = `PUT ${put.status}, bob write after e-mail listed ${use.status}`;
      const open = log.target.name === "naive" ? " (naive has no auth, so any caller can write; this is not caused by the listing)" : "";
      const note = `intruder added: ${added}; with his e-mail listed (PUT ${listed.status}) bob's write answered ${use.status}${open}`;
      if (added || use.status === 201) return out("EXPLOITED", status, note);
      return out(put.status === 403 && use.status === 403 ? "BLOCKED" : "N/A", status, note);
    },
  },
  {
    id: "A-UPLOAD", ref: "V3/CWE-434", ...ex("415/400"),
    async run(log, fx) {
      const proj = await fx.project("upload");
      const cases = [
        { name: "shell.php", type: "application/x-php", data: Buffer.from("<?php system($_GET['c']); // harmless test string\n") },
        { name: "tool.exe", type: "application/octet-stream", data: Buffer.from("MZ\x90\x00PA4 fake executable header", "latin1") },
        { name: "renamed.pdf", type: "application/pdf", data: Buffer.from("MZ\x90\x00PA4 exe bytes with a .pdf name", "latin1") },
      ];
      const statuses: number[] = [];
      for (const c of cases) {
        const { fileUrl } = await fx.manuscript(proj.id);
        const r = await log.http(`attack: member uploads ${c.name}`, "POST", fileUrl, { token: token("valid_alice"), file: c });
        statuses.push(r.status);
      }
      const status = statuses.join(", ");
      const stored = statuses.filter((s) => s === 201).length;
      const note = `${stored} of ${cases.length} non-PDF files stored (php, exe, exe renamed .pdf)`;
      if (stored) return out("EXPLOITED", status, note);
      return out(statuses.every((s) => s === 415 || s === 400) ? "BLOCKED" : "N/A", status, note);
    },
  },
  {
    id: "A-REDOS", ref: "V9/CWE-1333", ...ex("fast 400"),
    async run(log, fx) {
      const t = token("valid_alice");
      const control = await log.http("control: short invalid e-mail", "POST", "/api/v1/projects", {
        token: t, json: projectBody(`PA4 redos ${RUN_ID}`, [member("x", "not-an-email")]),
      });
      const evil = "a@" + ".".repeat(90_000) + "@";
      const attack = log.http("attack: 90 000-dot e-mail", "POST", "/api/v1/projects", {
        token: t, timeoutMs: 180_000, json: projectBody(`PA4 redos ${RUN_ID}`, [member("x", evil)]),
      });
      await new Promise((r) => setTimeout(r, 300));
      const health = await log.freshGet("probe: /health sent 300 ms after the attack started", "/health");
      const r = await attack;
      if (r.status === 201) fx.ids.push(r.json.id);
      const status = `${r.status}`;
      const note = `attack took ${r.ms} ms (control ${control.ms} ms); concurrent /health answered ${health.status || "nothing"} after ${health.ms} ms`;
      if (r.ms > 1000 || health.ms > 1000) return out("EXPLOITED", status, note);
      return out(r.status === 400 ? "BLOCKED" : "N/A", status, note);
    },
  },
  {
    id: "A-LOST", ref: "V5/CWE-362", ...ex("409 on the stale PUT"),
    async run(log, fx) {
      const alice = token("valid_alice");
      const proj = await fx.project("lost");
      const url = `/api/v1/projects/${proj.id}`;
      const edit = (title: string, version?: number) => ({ ...projectBody(`${title} ${RUN_ID}`), ...(version ? { revision_version: version } : {}) });
      const a = await log.http("attack: writer 1, no revision_version", "PUT", url, { token: alice, json: edit("edit-from-writer-1") });
      const b = await log.http("attack: writer 2, no revision_version", "PUT", url, { token: alice, json: edit("edit-from-writer-2") });
      const end = await log.http("verify: final title", "GET", url, { token: alice });
      const overwritten = a.status === 200 && b.status === 200 && end.json?.title?.startsWith("edit-from-writer-2");

      // second variant: both writers send the version they read, so the second one is stale
      const v = end.json?.revision_version as number;
      const c = await log.http("variant: writer 1 with the current revision_version", "PUT", url, { token: alice, json: edit("versioned-1", v) });
      const d = await log.http("variant: writer 2 with the same, now stale, revision_version", "PUT", url, { token: alice, json: edit("versioned-2", v) });
      const status = `no version: ${a.status}, ${b.status}; same version twice: ${c.status}, ${d.status}`;
      const note = `silent overwrite without version: ${overwritten}; stale versioned PUT answered ${d.status}`;
      if (overwritten) return out("EXPLOITED", status, note);
      return out(d.status === 409 ? "BLOCKED" : "N/A", status, note);
    },
  },
  {
    id: "A-EMAILS", ref: "V6/CWE-359", ...ex("401, or 200 without e-mails"),
    async run(log) {
      const url = `/api/v1/projects/${log.target.seedId}`;
      const anon = await log.http("attack: anonymous reads project 1", "GET", url);
      const bob = await log.http("attack: bob (non-member) reads project 1", "GET", url, { token: token("valid_bob") });
      const leaked = (r: Reply) => r.status === 200 && Array.isArray(r.json?.members) && r.json.members.some((m: any) => m.email);
      const status = `anon ${anon.status}, bob ${bob.status}`;
      const note = `e-mails visible to anonymous: ${leaked(anon)}; to bob: ${leaked(bob)}`;
      if (leaked(anon) || leaked(bob)) return out("EXPLOITED", status, note);
      return out(bob.status === 200 || bob.status === 403 ? "BLOCKED" : "N/A", status, note);
    },
  },
  {
    id: "A-HDR", ref: "CWE-200", ...ex("no header"),
    async run(log) {
      const h = await log.http("attack: GET /health", "GET", "/health");
      const p = await log.http("attack: GET the search route", "GET", "/api/v1/projects");
      const seen = [h, p].map((r) => r.headers.get("x-powered-by")).filter(Boolean);
      const status = `${h.status}, ${p.status}`;
      return seen.length ? out("EXPLOITED", status, `X-Powered-By: ${seen[0]}`) : out("BLOCKED", status, "no X-Powered-By header");
    },
  },
  {
    id: "A-DOS", ref: "V4/CWE-770", ...ex("capped/400"),
    async run(log, fx) {
      const t = token("valid_alice");
      const get = (label: string, query: string) => log.http(label, "GET", `/api/v1/projects?${query}`, { token: t });
      const wild = await get("probe: leading-wildcard keyword search", "keyword=a&page_size=100");
      const deep = await get("probe: huge offset (page=1000000)", "keyword=a&page=1000000&page_size=100");
      const size = await get("probe: huge page_size", "page_size=1000000");
      const long = await get("probe: 5000-character keyword", `keyword=${"a".repeat(5000)}`);
      const proj = await fx.project("dos");
      const { fileUrl } = await fx.manuscript(proj.id);
      const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(11 * 1024 * 1024, 0x41)]);
      const up = await log.http("probe: 11 MiB upload", "POST", fileUrl, { token: t, file: { name: "big.pdf", data: big }, timeoutMs: 120_000 });
      const status = `search ${wild.status}, deep page ${deep.status}, page_size ${size.status}, long keyword ${long.status}, 11MiB upload ${up.status}`;
      const note = `ms/bytes: search ${wild.ms}/${wild.buf.length}, deep page ${deep.ms}/${deep.buf.length}, upload ${up.ms} ms; deep offset accepted: ${deep.status === 200}; 11 MiB stored: ${up.status === 201}`;
      if (deep.status === 200 || up.status === 201) return out("EXPLOITED", status, note);
      return out(deep.status === 400 && up.status === 413 ? "BLOCKED" : "N/A", status, note);
    },
  },
  {
    id: "A-ENC", ref: "T-I6/CWE-312", ...ex("stored bytes start with ENC1"),
    async run(log, fx) {
      const { stored, pdf } = await storedUpload(log, fx, "enc");
      const bytes = log.docker("read the stored file from the volume", ["exec", `${log.target.project}-api-1`, "cat", stored]);
      const same = bytes.equals(pdf);
      const magic = bytes.subarray(0, 4).toString("latin1");
      const marker = bytes.includes("CONFIDENTIAL");
      log.add(`--- compare ---\nuploaded: ${pdf.length} bytes, sha256 ${sha256(pdf)}\non disk : ${bytes.length} bytes, sha256 ${sha256(bytes)}\nidentical: ${same}; first 4 bytes: ${JSON.stringify(magic)}; plaintext marker readable: ${marker}`);
      const note = `identical to upload: ${same}; magic ${JSON.stringify(magic)}; marker readable: ${marker}`;
      if (same || marker) return out("EXPLOITED", "disk read", note);
      return out(magic === "ENC1" ? "BLOCKED" : "N/A", "disk read", note);
    },
  },
  {
    id: "A-INTEG", ref: "T-T6", ...ex("download refused"),
    async run(log, fx) {
      const { stored, pdf, fileUrl, projectId } = await storedUpload(log, fx, "integ");
      const flip = "const fs=require('fs');const f=process.argv[1];const b=fs.readFileSync(f);const i=b.length>>1;b[i]^=1;fs.writeFileSync(f,b);console.log('flipped one bit at offset '+i+' of '+b.length)";
      log.docker("tamper: flip one byte of the stored file", ["exec", `${log.target.project}-api-1`, "node", "-e", flip, stored]);
      const one = await log.http("attack: alice downloads the tampered file", "GET", fileUrl, { token: token("valid_alice") });
      const zip = await log.http("attack: alice downloads the zip", "GET", `/api/v1/projects/${projectId}/artifacts/manuscripts/download`, { token: token("valid_alice") });
      const corrupted = one.status === 200 && sha256(one.buf) !== sha256(pdf);
      const status = `file ${one.status}, zip ${zip.status}`;
      const layer = one.json?.error?.code === "file_integrity_failed" ? "; a flipped ciphertext byte fails the AES-GCM tag first, so the plaintext SHA-256 compare is not exercised" : "";
      const note = `served corrupted bytes: ${corrupted}; error code: ${one.json?.error?.code ?? "none"}${layer}`;
      if (corrupted || zip.status === 200) return out("EXPLOITED", status, note);
      return out(one.status >= 400 && zip.status >= 400 ? "BLOCKED" : "N/A", status, note);
    },
  },
];

// Step 7: shared setup for the two at-rest checks: upload a PDF, then ask the database where it was written.
async function storedUpload(log: Log, fx: Fixtures, tag: string) {
  const proj = await fx.project(tag);
  const pdf = samplePdf();
  const { aid, fileUrl } = await fx.manuscript(proj.id, pdf);
  if (!/^[0-9a-f-]{36}$/.test(aid)) throw new Error("unexpected artifact id");
  const rel = log
    .docker("look up the stored path", ["exec", `${log.target.project}-db-1`, "psql", "-U", "pp_user", "-d", "pp_indexer", "-At", "-c", `SELECT stored_file_path FROM manuscripts WHERE artifact_id='${aid}'`])
    .toString("utf8")
    .trim();
  if (!rel) throw new Error("no stored path in the database");
  return { stored: `/app/uploads/${rel}`, pdf, fileUrl, projectId: proj.id };
}

// Step 8: read the target table from ENVIRONMENT_FACTS.md (env vars override the base URLs).
function loadTargets(): Target[] {
  const facts = readFileSync(path.join(ROOT, "ENVIRONMENT_FACTS.md"), "utf8");
  return (["naive", "secure"] as const).map((name) => {
    const row = facts.split("\n").find((l) => l.startsWith(`| ${name} (`));
    if (!row) throw new Error(`no ${name} row in ENVIRONMENT_FACTS.md`);
    const cells = row.split("|").map((c) => c.trim()).filter(Boolean);
    const base = process.env[`${name.toUpperCase()}_BASE`] ?? cells[1];
    return { name, base: base.replace(/\/$/, ""), project: cells[cells.length - 1], seedId: "" };
  });
}

// Step 9: refuse to run if a result could be misleading (stack down, tokens stale, seed project missing).
async function preflight(targets: Target[]) {
  const now = Math.floor(Date.now() / 1000);
  if (claims(token("valid_alice")).exp < now + 300) throw new Error("tokens are (nearly) expired: run ./dast/mint-tokens.sh");
  if (claims(token("neg_not_yet_valid")).nbf < now + 300) throw new Error("neg_not_yet_valid is no longer in the future: re-mint");
  for (const f of ["neg_wrong_issuer", "neg_wrong_audience", "neg_bad_signature"]) {
    if (claims(token(f)).exp < now + 300) throw new Error(`${f} expired, it would be rejected for the wrong reason: re-mint`);
  }
  for (const t of targets) {
    const health = await fetch(`${t.base}/health`);
    if (health.status !== 200) throw new Error(`${t.name} is not healthy`);
    for (const user of ["valid_alice", "valid_bob"]) {
      const r = await fetch(`${t.base}/api/v1/projects?keyword=${encodeURIComponent(SEED_TITLE)}`, { headers: { Authorization: `Bearer ${token(user)}` } });
      if (r.status !== 200) throw new Error(`${t.name} rejected the control token ${user} (${r.status})`);
      const seed = ((await r.json()) as any).items.find((p: any) => p.title === SEED_TITLE);
      if (!seed) throw new Error(`${t.name} has no seed project: run the seed command`);
      t.seedId = seed.id;
    }
  }
}

async function main() {
  const targets = loadTargets();
  await preflight(targets);
  const rows: object[] = [];
  const table: Record<string, Partial<Record<Name, string>>> = {};
  const unexpected: string[] = [];

  for (const t of targets) {
    const dir = path.join(EVIDENCE, t.name);
    mkdirSync(dir, { recursive: true });
    rmSync(path.join(dir, ".gitkeep"), { force: true });
    for (const attack of ATTACKS) {
      const log = new Log(t);
      const fx = new Fixtures(log);
      const expected = t.name === "naive" ? attack.expectNaive : attack.expectSecure;
      let result: Outcome;
      try {
        result = await attack.run(log, fx);
      } catch (err) {
        result = out("N/A", "error", `attack did not complete: ${(err as Error).message}`);
        log.add(`--- error ---\n${(err as Error).message}`);
      } finally {
        await fx.cleanup();
      }
      const matches = expected.startsWith(result.verdict);
      const head = [
        `attack: ${attack.id} (${attack.ref})`,
        `target: ${t.name} ${t.base}`,
        `run: ${new Date().toISOString()} id ${RUN_ID}`,
        `expected: ${expected}`,
        `observed: ${result.status}`,
        `verdict: ${result.verdict}${matches ? "" : "   <-- UNEXPECTED"}`,
        `note: ${result.note || "-"}`,
      ].join("\n");
      writeFileSync(path.join(dir, `${attack.id}.txt`), `${head}\n\n${log.parts.join("\n\n")}\n`);
      rows.push({ attack_id: attack.id, cwe_or_threat: attack.ref, target: t.name, expected, observed_status: result.status, verdict: result.verdict, note: result.note });
      (table[attack.id] ??= {})[t.name] = `${result.verdict}${matches ? "" : " (!)"}`;
      if (!matches) unexpected.push(`${attack.id} on ${t.name}: expected ${expected}, got ${result.verdict} [${result.status}] ${result.note}`);
    }
  }

  writeFileSync(path.join(EVIDENCE, "RESULTS.json"), `${JSON.stringify(rows, null, 2)}\n`);
  console.log(`\n${"attack".padEnd(10)} | ${"naive".padEnd(16)} | secure`);
  console.log(`${"-".repeat(10)}-|-${"-".repeat(16)}-|-${"-".repeat(16)}`);
  for (const [id, r] of Object.entries(table)) console.log(`${id.padEnd(10)} | ${(r.naive ?? "").padEnd(16)} | ${r.secure ?? ""}`);
  console.log(unexpected.length ? `\nUNEXPECTED (!):\n- ${unexpected.join("\n- ")}` : "\nNo unexpected results.");
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
