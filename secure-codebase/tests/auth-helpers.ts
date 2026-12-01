// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3: test helpers that build key pairs, signed tokens and an authenticated supertest client at runtime"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: used by tests/auth.test.ts, tests/authz.test.ts and every API test file
// Confidence: Medium

import { randomBytes } from "node:crypto";
import { SignJWT, calculateJwkThumbprint, exportJWK, generateKeyPair } from "jose";
import type { CryptoKey, KeyObject } from "node:crypto";
import request from "supertest";
import type pg from "pg";
import { createApp } from "../src/app.js";
import type { AppOptions } from "../src/app.js";
import { createTokenVerifier } from "../src/auth.js";
import { createFieldCrypto } from "../src/field-crypto.js";

export const TEST_ISSUER = "http://localhost:9000";
export const TEST_AUDIENCE = "cs763-api";

type AnyKey = CryptoKey | KeyObject | Uint8Array;

// Step 1: every test run creates its own RSA key pair, so no key or token is ever committed.
export async function makeTestAuth() {
  const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
  const publicJwk = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint(publicJwk);
  const verifier = createTokenVerifier({
    issuer: TEST_ISSUER,
    audience: TEST_AUDIENCE,
    algorithms: ["RS256"],
    keys: [{ kid, key: publicKey, alg: "RS256" }],
  });

  // Step 2: signs a token; every claim and header can be overridden to build the bad tokens.
  async function sign(
    opts: {
      sub?: string | null;
      roles?: unknown;
      iss?: string;
      aud?: string | string[];
      exp?: number | null;
      nbf?: number;
      header?: Record<string, unknown>;
      key?: AnyKey;
      alg?: string;
    } = {},
  ): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = { roles: opts.roles ?? ["student"] };
    const jwt = new SignJWT(claims)
      .setProtectedHeader({ alg: opts.alg ?? "RS256", kid, typ: "JWT", ...(opts.header ?? {}) })
      .setIssuer(opts.iss ?? TEST_ISSUER)
      .setAudience(opts.aud ?? TEST_AUDIENCE)
      .setIssuedAt(now);
    if (opts.sub !== null) jwt.setSubject(opts.sub ?? "alice");
    if (opts.exp !== null) jwt.setExpirationTime(opts.exp ?? now + 600);
    if (opts.nbf !== undefined) jwt.setNotBefore(opts.nbf);
    return jwt.sign((opts.key ?? privateKey) as never);
  }

  const tokenFor = (sub: string, roles: string[] = ["student"]) => sign({ sub, roles });
  return { verifier, sign, tokenFor, kid, publicKey, privateKey };
}
export type TestAuth = Awaited<ReturnType<typeof makeTestAuth>>;

// Step 3: a random 32-byte field key per test run (never a real key).
export function makeTestCrypto() {
  return createFieldCrypto(randomBytes(32));
}

// Step 4: options for createApp with very high rate limits, so normal tests are never throttled.
export function testAppOptions(auth: TestAuth, extra: Partial<AppOptions> = {}): AppOptions {
  return {
    verifier: auth.verifier,
    crypto: makeTestCrypto(),
    rateLimit: { windowMs: 60_000, max: 100_000, ipMax: 100_000 },
    ...extra,
  };
}

// Step 5: a supertest-like client that adds the Authorization header to every call,
// so the existing functional tests only have to say WHO is calling.
export function asUser(app: ReturnType<typeof createApp>, token: string | null) {
  const withAuth = (t: request.Test) => (token ? t.set("Authorization", `Bearer ${token}`) : t);
  const agent = request(app);
  return {
    get: (url: string) => withAuth(agent.get(url)),
    post: (url: string) => withAuth(agent.post(url)),
    put: (url: string) => withAuth(agent.put(url)),
    patch: (url: string) => withAuth(agent.patch(url)),
    delete: (url: string) => withAuth(agent.delete(url)),
  };
}
export type Api = ReturnType<typeof asUser>;

export function buildApp(pool: pg.Pool, auth: TestAuth, extra: Partial<AppOptions> = {}) {
  return createApp(() => pool, testAppOptions(auth, extra));
}
