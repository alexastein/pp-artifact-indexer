// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 A7/C3: startup must fail fast when key, issuer, audience or encryption key configuration is bad"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: this file is the test; it runs against src/config.ts
// Confidence: Medium

import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { exportJWK, exportSPKI, generateKeyPair } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

let dir: string;
let pemPath: string;
let jwksPath: string;
let good: Record<string, string>;

// Step 1: we write a throwaway public key (PEM) and a JWKS file, then build a valid environment from them.
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "pp-config-"));
  const { publicKey } = await generateKeyPair("RS256", { extractable: true });
  pemPath = path.join(dir, "public.pem");
  jwksPath = path.join(dir, "jwks.json");
  await writeFile(pemPath, await exportSPKI(publicKey));
  await writeFile(jwksPath, JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" }] }));
  good = {
    JWT_PUBLIC_KEY_PATH: pemPath,
    JWT_ISSUER: "http://localhost:9000",
    JWT_AUDIENCE: "cs763-api",
    FIELD_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  };
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("loadConfig", () => {
  it("accepts a complete configuration with a PEM key", async () => {
    const cfg = await loadConfig(good);
    expect(cfg.auth.algorithms).toEqual(["RS256"]);
    expect(cfg.auth.keys).toHaveLength(1);
    expect(cfg.fieldKey).toHaveLength(32);
  });

  it("accepts a JWKS file instead of a PEM", async () => {
    const { JWT_PUBLIC_KEY_PATH: _unused, ...rest } = good;
    const cfg = await loadConfig({ ...rest, JWT_JWKS_PATH: jwksPath });
    expect(cfg.auth.keys[0].kid).toBe("k1");
  });

  it.each(["JWT_ISSUER", "JWT_AUDIENCE", "FIELD_ENCRYPTION_KEY", "JWT_PUBLIC_KEY_PATH"])("fails without %s", async (name) => {
    const env = { ...good };
    delete env[name];
    await expect(loadConfig(env)).rejects.toThrow();
  });

  it("fails when both a PEM and a JWKS are configured (ambiguous)", async () => {
    await expect(loadConfig({ ...good, JWT_JWKS_PATH: jwksPath })).rejects.toThrow(/exactly one/i);
  });

  it("fails when the key file is missing or is not a public key", async () => {
    await expect(loadConfig({ ...good, JWT_PUBLIC_KEY_PATH: path.join(dir, "nope.pem") })).rejects.toThrow();
    const junk = path.join(dir, "junk.pem");
    await writeFile(junk, "not a key");
    await expect(loadConfig({ ...good, JWT_PUBLIC_KEY_PATH: junk })).rejects.toThrow();
  });

  it("refuses a private key in place of the public key", async () => {
    const { privateKey } = await generateKeyPair("RS256", { extractable: true });
    const { exportPKCS8 } = await import("jose");
    const priv = path.join(dir, "private.pem");
    await writeFile(priv, await exportPKCS8(privateKey));
    await expect(loadConfig({ ...good, JWT_PUBLIC_KEY_PATH: priv })).rejects.toThrow();
  });

  it("fails for algorithms outside RS256/ES256", async () => {
    for (const alg of ["HS256", "none", "PS256", "RS256,HS256"]) {
      await expect(loadConfig({ ...good, JWT_ALGORITHMS: alg })).rejects.toThrow();
    }
  });

  it("fails when FIELD_ENCRYPTION_KEY is not exactly 32 bytes of base64", async () => {
    for (const bad of ["", "short", randomBytes(16).toString("base64"), randomBytes(33).toString("base64"), "!!!notbase64!!!"]) {
      await expect(loadConfig({ ...good, FIELD_ENCRYPTION_KEY: bad })).rejects.toThrow();
    }
  });

  it("never puts the key material in the error text", async () => {
    const secret = randomBytes(16).toString("base64");
    const err = await loadConfig({ ...good, FIELD_ENCRYPTION_KEY: secret }).catch((e: Error) => e);
    expect((err as Error).message).not.toContain(secret);
  });
});
