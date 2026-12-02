// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 A7/C3: load and validate JWT and field-encryption configuration at startup, fail fast"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: tests/config.test.ts
// Confidence: Medium

import { KeyObject, createPublicKey } from "node:crypto";
import { readFile } from "node:fs/promises";
import { calculateJwkThumbprint, exportJWK, importJWK } from "jose";
import type { JWK } from "jose";
import { ALLOWED_ALGORITHMS } from "./auth.js";
import type { Algorithm, AuthConfig, VerificationKey } from "./auth.js";
import { ConfigError } from "./errors.js";
import { parseFieldKey } from "./field-crypto.js";

export interface AppConfig {
  auth: AuthConfig;
  fieldKey: Buffer;
}

const MAX_KEY_FILE_BYTES = 256 * 1024;

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new ConfigError(`${name} is required`);
  if (value.length > 2048) throw new ConfigError(`${name} is too long`);
  return value;
}

// Step 1: JWT_ALGORITHMS is a comma list that may only contain RS256 and ES256 (default RS256).
function parseAlgorithms(raw: string | undefined): Algorithm[] {
  const list = (raw ?? "RS256").split(",").map((a) => a.trim());
  const ok = list.length > 0 && list.every((a): a is Algorithm => (ALLOWED_ALGORITHMS as readonly string[]).includes(a));
  if (!ok) throw new ConfigError("JWT_ALGORITHMS may only contain RS256 and/or ES256");
  return [...new Set(list)];
}

async function readSmallFile(file: string, what: string): Promise<string> {
  try {
    const data = await readFile(file, "utf8");
    if (data.length > MAX_KEY_FILE_BYTES) throw new Error("too big");
    return data;
  } catch {
    throw new ConfigError(`${what} could not be read`);
  }
}

// Step 2: works out which algorithm a public key can verify, and refuses weak or unexpected keys.
function algorithmOf(key: KeyObject, allowed: Algorithm[]): Algorithm {
  const type = key.asymmetricKeyType;
  let alg: Algorithm;
  if (type === "rsa") {
    if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw new ConfigError("RSA keys must be at least 2048 bits");
    alg = "RS256";
  } else if (type === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1") {
    alg = "ES256";
  } else {
    throw new ConfigError("the public key must be RSA (RS256) or EC P-256 (ES256)");
  }
  if (!allowed.includes(alg)) throw new ConfigError(`the key needs ${alg}, which is not in JWT_ALGORITHMS`);
  return alg;
}

// Step 3: a single PEM public key. A private key in this file is refused. The kid is the RFC 7638 thumbprint.
async function keysFromPem(file: string, allowed: Algorithm[]): Promise<VerificationKey[]> {
  const pem = await readSmallFile(file, "JWT_PUBLIC_KEY_PATH");
  if (/PRIVATE KEY/.test(pem) || !/-----BEGIN (PUBLIC KEY|CERTIFICATE)-----/.test(pem)) {
    throw new ConfigError("JWT_PUBLIC_KEY_PATH must contain a PEM public key");
  }
  let key: KeyObject;
  try {
    key = createPublicKey(pem);
  } catch {
    throw new ConfigError("JWT_PUBLIC_KEY_PATH does not contain a valid PEM public key");
  }
  const alg = algorithmOf(key, allowed);
  return [{ kid: await calculateJwkThumbprint(await exportJWK(key)), key, alg }];
}

// Step 4: a JWKS file. Every key needs to be a public key; keys without a kid get their thumbprint.
async function keysFromJwks(file: string, allowed: Algorithm[]): Promise<VerificationKey[]> {
  const text = await readSmallFile(file, "JWT_JWKS_PATH");
  let jwks: { keys?: unknown };
  try {
    jwks = JSON.parse(text);
  } catch {
    throw new ConfigError("JWT_JWKS_PATH is not valid JSON");
  }
  if (!Array.isArray(jwks.keys) || jwks.keys.length === 0 || jwks.keys.length > 20) {
    throw new ConfigError("JWT_JWKS_PATH must contain 1 to 20 keys");
  }
  const out: VerificationKey[] = [];
  for (const raw of jwks.keys as JWK[]) {
    if (!raw || typeof raw !== "object" || "d" in raw || "p" in raw || "q" in raw) {
      throw new ConfigError("JWT_JWKS_PATH must only contain public keys");
    }
    if (raw.use !== undefined && raw.use !== "sig") throw new ConfigError("JWKS keys must be for signatures");
    try {
      const guess = raw.kty === "EC" ? "ES256" : "RS256";
      const imported = await importJWK({ ...raw, alg: raw.alg ?? guess }, raw.alg ?? guess);
      const key = imported instanceof KeyObject ? imported : KeyObject.from(imported as CryptoKey);
      const alg = algorithmOf(key, allowed);
      if (raw.alg !== undefined && raw.alg !== alg) throw new ConfigError("JWKS key alg does not match the key type");
      const kid = raw.kid ?? (await calculateJwkThumbprint(raw));
      out.push({ kid, key, alg });
    } catch (err) {
      if (err instanceof ConfigError) throw err;
      throw new ConfigError("JWT_JWKS_PATH contains a key that cannot be used");
    }
  }
  if (new Set(out.map((k) => k.kid)).size !== out.length) throw new ConfigError("JWKS kids must be unique");
  return out;
}

// Step 5: loads everything the security layer needs. Any problem throws a ConfigError, so the server never
// starts half-configured (A7, C3). Error messages name the variable but never print its value.
export async function loadConfig(env: NodeJS.ProcessEnv): Promise<AppConfig> {
  const issuer = required(env, "JWT_ISSUER");
  const audience = required(env, "JWT_AUDIENCE");
  const algorithms = parseAlgorithms(env.JWT_ALGORITHMS);

  const pem = env.JWT_PUBLIC_KEY_PATH?.trim();
  const jwks = env.JWT_JWKS_PATH?.trim();
  if (Boolean(pem) === Boolean(jwks)) {
    throw new ConfigError("set exactly one of JWT_PUBLIC_KEY_PATH or JWT_JWKS_PATH");
  }
  const keys = pem ? await keysFromPem(pem, algorithms) : await keysFromJwks(jwks!, algorithms);

  const fieldKey = parseFieldKey(env.FIELD_ENCRYPTION_KEY);
  return { auth: { issuer, audience, algorithms, keys }, fieldKey };
}
