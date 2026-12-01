// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 A1-A6: local JWT verification with jose, algorithm allowlist, claim checks and the deny-by-default middleware"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: tests/auth.test.ts, tests/config.test.ts, tests/authz.test.ts
// Confidence: Medium

import type { KeyObject } from "node:crypto";
import { decodeProtectedHeader, jwtVerify } from "jose";
import type { JWTPayload } from "jose";
import type { RequestHandler } from "express";

export const ROLES = ["admin", "faculty_instructor", "student"] as const;
export type Role = (typeof ROLES)[number];

// Step 1: the typed identity every handler gets. It comes ONLY from a verified token (A6).
export interface Principal {
  sub: string;
  roles: Role[];
}

declare module "express-serve-static-core" {
  interface Request {
    principal?: Principal;
    id?: string; // request id, set by the first middleware and written to the audit log
  }
}

// Step 2: the algorithm allowlist is exactly what the operator configured, and only asymmetric ones exist (A3).
export const ALLOWED_ALGORITHMS = ["RS256", "ES256"] as const;
export type Algorithm = (typeof ALLOWED_ALGORITHMS)[number];

export interface VerificationKey {
  kid: string;
  key: KeyObject;
  alg: Algorithm;
}

export interface AuthConfig {
  issuer: string;
  audience: string;
  algorithms: Algorithm[];
  keys: VerificationKey[];
}

export interface TokenVerifier {
  verify(token: string): Promise<Principal>;
}

// Step 3: one error type for every authentication failure; the message is never sent to the caller (A5).
export class AuthError extends Error {}

const MAX_TOKEN_CHARS = 8192; // checked before any parsing
const CLOCK_SKEW_SECONDS = 60; // A4: at most 60 s
// Headers that would let a token point at, or carry, its own key. We refuse them outright (A2).
const FORBIDDEN_HEADERS = ["jku", "x5u", "jwk", "x5c"] as const;
const SUB_RE = /^[^\u0000-\u001f\u007f]{1,128}$/;

// Step 4: builds the verifier. The keys were loaded at startup from a local file (config.ts), so there is no network call.
export function createTokenVerifier(cfg: AuthConfig): TokenVerifier {
  const byKid = new Map(cfg.keys.map((k) => [k.kid, k]));
  const algorithms = [...cfg.algorithms];

  return {
    async verify(token) {
      if (token.length === 0 || token.length > MAX_TOKEN_CHARS) throw new AuthError("bad token size");

      // Step 4a: look at the header first, before trusting anything in the token.
      let header: ReturnType<typeof decodeProtectedHeader>;
      try {
        header = decodeProtectedHeader(token);
      } catch {
        throw new AuthError("malformed token");
      }
      for (const name of FORBIDDEN_HEADERS) {
        if (name in header) throw new AuthError("forbidden header");
      }

      // Step 4b: signature + claims. The key is picked by OUR table, never from the token. "algorithms" is passed
      // explicitly, which rejects "none", every HS* algorithm and PS256. exp is required, nbf is checked if present,
      // iss must match, aud (string or array) must contain ours, and the skew is capped at 60 s.
      let payload: JWTPayload;
      try {
        const result = await jwtVerify(
          token,
          (protectedHeader) => {
            const entry = pickKey(protectedHeader.kid, protectedHeader.alg);
            return entry.key;
          },
          {
            algorithms,
            issuer: cfg.issuer,
            audience: cfg.audience,
            clockTolerance: CLOCK_SKEW_SECONDS,
            requiredClaims: ["exp", "sub"],
          },
        );
        payload = result.payload;
      } catch {
        throw new AuthError("token rejected");
      }
      return toPrincipal(payload);
    },
  };

  // Step 4c: a kid we do not know is rejected. Without a kid we only continue if there is a single key.
  function pickKey(kid: string | undefined, alg: string): VerificationKey {
    let entry: VerificationKey | undefined;
    if (kid !== undefined) entry = byKid.get(kid);
    else if (cfg.keys.length === 1) entry = cfg.keys[0];
    if (!entry || entry.alg !== alg) throw new AuthError("unknown key");
    return entry;
  }
}

// Step 5: turns verified claims into a Principal. Roles outside our model are dropped; a wrong shape is rejected.
function toPrincipal(payload: JWTPayload): Principal {
  const { sub, roles } = payload as { sub?: unknown; roles?: unknown };
  if (typeof sub !== "string" || !SUB_RE.test(sub)) throw new AuthError("bad sub");
  if (roles !== undefined && (!Array.isArray(roles) || roles.length > 20 || !roles.every((r) => typeof r === "string"))) {
    throw new AuthError("bad roles");
  }
  const known = new Set<string>(ROLES);
  const filtered = [...new Set((roles ?? []) as string[])].filter((r): r is Role => known.has(r));
  return { sub, roles: filtered };
}

// A JWT is three base64url parts joined by dots, so only these characters can appear (no regex needed, one pass).
const BEARER_PREFIX = "bearer ";
function hasOnlyTokenChars(token: string): boolean {
  for (let i = 0; i < token.length; i++) {
    const c = token.charCodeAt(i);
    const ok = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 46 || c === 95;
    if (!ok) return false;
  }
  return token.length > 0;
}

// Step 6: the middleware. A1: it is mounted before every API router, so a new route cannot skip it.
// A5: every failure is the same 401 with a generic body, and the header the spec asks for.
export function authenticate(verifier: TokenVerifier): RequestHandler {
  return async (req, res, next) => {
    const reject = () => {
      res
        .status(401)
        .set("WWW-Authenticate", 'Bearer error="invalid_token"')
        .json({ error: { code: "unauthorized", message: "Invalid or missing bearer token" } });
    };
    // Step 6a: exactly one "Bearer <token>". The length is checked FIRST (V2), then the scheme, then the characters.
    const header = req.headers.authorization;
    if (typeof header !== "string" || header.length > MAX_TOKEN_CHARS + BEARER_PREFIX.length) return reject();
    if (header.slice(0, BEARER_PREFIX.length).toLowerCase() !== BEARER_PREFIX) return reject();
    const token = header.slice(BEARER_PREFIX.length);
    if (!hasOnlyTokenChars(token)) return reject();
    try {
      req.principal = await verifier.verify(token);
    } catch {
      return reject();
    }
    next();
  };
}
