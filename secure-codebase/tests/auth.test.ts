// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 T1: JWT verification matrix (valid, expired, nbf, iss, aud, alg none, HS256 confusion, PS256, kid, jku...)"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: this file is the test; it runs against src/auth.ts and src/app.ts
// Confidence: Medium

import { createHmac } from "node:crypto";
import { exportSPKI, generateKeyPair } from "jose";
import request from "supertest";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../src/migrate.js";
import { buildApp, makeTestAuth, TEST_AUDIENCE } from "./auth-helpers.js";
import type { TestAuth } from "./auth-helpers.js";
import { createTestSchema } from "./helpers.js";

let pool: pg.Pool;
let drop: () => Promise<void>;
let auth: TestAuth;
let agent: ReturnType<typeof request>;

beforeAll(async () => {
  ({ pool, drop } = await createTestSchema());
  await runMigrations(pool);
  auth = await makeTestAuth();
  agent = request(buildApp(pool, auth));
});
afterAll(async () => {
  await drop();
});

// Step 1: the protected route used by the whole matrix.
const PROTECTED = "/api/v1/projects";
const b64url = (v: object | Buffer) => Buffer.from(v instanceof Buffer ? v : JSON.stringify(v)).toString("base64url");
const call = (token?: string) => {
  const r = agent.get(PROTECTED);
  return token === undefined ? r : r.set("Authorization", `Bearer ${token}`);
};
const now = () => Math.floor(Date.now() / 1000);

// Step 2: every failure must look exactly the same (A5): 401, the challenge header, a generic body.
async function expectRejected(token: string | undefined) {
  const res = await call(token);
  expect(res.status).toBe(401);
  expect(res.headers["www-authenticate"]).toBe('Bearer error="invalid_token"');
  expect(res.body).toEqual({ error: { code: "unauthorized", message: "Invalid or missing bearer token" } });
  if (token) expect(JSON.stringify(res.body)).not.toContain(token);
}

describe("accepted tokens", () => {
  it("accepts a valid token", async () => {
    expect((await call(await auth.sign())).status).toBe(200);
  });
  it("accepts an aud array that contains our audience", async () => {
    expect((await call(await auth.sign({ aud: ["other-api", TEST_AUDIENCE] }))).status).toBe(200);
  });
  it("accepts a token that expired less than 60 s ago (clock skew)", async () => {
    expect((await call(await auth.sign({ exp: now() - 30 }))).status).toBe(200);
  });
});

describe("rejected tokens", () => {
  it("rejects a request without an Authorization header", async () => expectRejected(undefined));
  it("rejects a non-Bearer scheme", async () => {
    const res = await agent.get(PROTECTED).set("Authorization", `Basic ${await auth.sign()}`);
    expect(res.status).toBe(401);
  });
  it("rejects an expired token (more than the skew)", async () => expectRejected(await auth.sign({ exp: now() - 120 })));
  it("rejects a token whose nbf is in the future", async () => expectRejected(await auth.sign({ nbf: now() + 3600 })));
  it("rejects a token without exp", async () => expectRejected(await auth.sign({ exp: null })));
  it("rejects a token without sub", async () => expectRejected(await auth.sign({ sub: null })));
  it("rejects the wrong issuer", async () => expectRejected(await auth.sign({ iss: "https://evil.example.com" })));
  it("rejects the wrong audience", async () => expectRejected(await auth.sign({ aud: "some-other-api" })));
  it("rejects an aud array without our audience", async () => expectRejected(await auth.sign({ aud: ["a", "b"] })));
  it("rejects a roles claim that is not an array of strings", async () => {
    await expectRejected(await auth.sign({ roles: "admin" }));
    await expectRejected(await auth.sign({ roles: [1, 2] }));
  });

  it("rejects alg none", async () => {
    const token = `${b64url({ alg: "none", typ: "JWT" })}.${b64url({ iss: "http://localhost:9000", sub: "alice", aud: TEST_AUDIENCE, exp: now() + 600 })}.`;
    await expectRejected(token);
  });

  it("rejects HS256 signed with the public key as the HMAC secret (key confusion)", async () => {
    const pem = await exportSPKI(auth.publicKey);
    const head = b64url({ alg: "HS256", typ: "JWT", kid: auth.kid });
    const body = b64url({ iss: "http://localhost:9000", sub: "alice", aud: TEST_AUDIENCE, exp: now() + 600, roles: ["admin"] });
    const sig = createHmac("sha256", pem).update(`${head}.${body}`).digest("base64url");
    await expectRejected(`${head}.${body}.${sig}`);
  });

  it("rejects PS256 (not in the allowlist) even with a valid PS256 signature", async () => {
    const pss = await generateKeyPair("PS256");
    await expectRejected(await auth.sign({ alg: "PS256", key: pss.privateKey }));
  });

  it("rejects a token signed by a different key", async () => {
    const other = await generateKeyPair("RS256");
    await expectRejected(await auth.sign({ key: other.privateKey }));
  });

  it("rejects a tampered payload", async () => {
    const [h, p, s] = (await auth.sign({ sub: "alice", roles: ["student"] })).split(".");
    const evil = JSON.parse(Buffer.from(p, "base64url").toString());
    evil.roles = ["admin"];
    await expectRejected(`${h}.${b64url(evil)}.${s}`);
  });

  it("rejects an unknown kid", async () => expectRejected(await auth.sign({ header: { kid: "unknown-kid" } })));

  it("rejects jku, x5u and embedded jwk headers, even when the signature is valid", async () => {
    await expectRejected(await auth.sign({ header: { jku: "http://evil.example.com/jwks.json" } }));
    await expectRejected(await auth.sign({ header: { x5u: "http://evil.example.com/cert.pem" } }));
    await expectRejected(await auth.sign({ header: { jwk: { kty: "RSA", n: "AQAB", e: "AQAB" } } }));
  });

  it("rejects malformed tokens", async () => {
    for (const t of ["not.a.jwt", "abc", "a.b", "....", "x".repeat(9000)]) await expectRejected(t);
  });
});

describe("deny by default (A1)", () => {
  it("returns 401 on every API route, including ones that do not exist, but leaves /health open", async () => {
    const id = "00000000-0000-4000-8000-000000000000";
    const routes: [string, string][] = [
      ["get", "/api/v1/projects"],
      ["post", "/api/v1/projects"],
      ["get", `/api/v1/projects/${id}`],
      ["put", `/api/v1/projects/${id}`],
      ["delete", `/api/v1/projects/${id}`],
      ["get", `/api/v1/projects/${id}/artifacts`],
      ["post", `/api/v1/projects/${id}/artifacts/videos`],
      ["get", `/api/v1/projects/${id}/artifacts/manuscripts/download`],
      ["get", `/api/v1/projects/${id}/artifacts/manuscripts/${id}/file`],
      ["post", `/api/v1/projects/${id}/artifacts/manuscripts/${id}/file`],
      ["get", "/api/v1/some/future/route"],
    ];
    for (const [verb, url] of routes) {
      const res = await (agent as never as Record<string, (u: string) => request.Test>)[verb](url);
      expect(res.status, `${verb} ${url}`).toBe(401);
    }
    expect((await agent.get("/health")).status).toBe(200);
  });

  it("takes the caller identity only from the token, not from custom headers", async () => {
    const res = await agent
      .get(PROTECTED)
      .set("X-User-Id", "alice")
      .set("X-Forwarded-User", "admin");
    expect(res.status).toBe(401);
  });
});
