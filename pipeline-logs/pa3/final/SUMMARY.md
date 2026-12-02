# PA3 own repo - post-measured audit and final scans

- **Date:** 2026-12-01
- **Baseline for this work:** tag `pa3-measured` (e5e0594). Code under secure-codebase/ was last changed by the agent in 660f127.

## Audit: what was not fully resolved, and what the agent introduced
I checked each Section 2 item (CWE 1-12, T1-T3) against the code and tests, not just the agent's ledger.

| Check | Result |
| :-- | :-- |
| All 12 CWEs and T1-T3 | Each has code and a named test; all pass. None open. |
| Min. req. 1: RS256 allowlist, rejects none/HS256 | `src/auth.ts` passes `algorithms` explicitly (default RS256; ES256 only if the operator opts in). Tests: alg none, HS256 key confusion, PS256 (`tests/auth.test.ts`). |
| Min. req. 2: exp / iss / aud | `jwtVerify` with `requiredClaims: [exp, sub]`, issuer, audience, 60 s skew. Tests for expired, nbf, wrong iss, wrong aud, aud arrays. |
| Min. req. 3: row-level authz on Project | SQL predicates inside every write/download query (`src/policy.ts`); 403 vs 404 rules; tests in `tests/authz.test.ts`. |
| Min. req. 4: file bytes encrypted, single + zip | AES-256-GCM `ENC1`, key from `FIELD_ENCRYPTION_KEY`; tests check ciphertext on disk, byte-identical single download, byte-identical zip entries, tamper refusal. |
| Min. req. 5: validation on all write endpoints | Zod schemas for projects and all 3 artifact types, upload checks (PDF only, magic bytes, size); `tests/validation.test.ts`, `tests/manuscript-security.test.ts`. |
| PA2 API tests with authentication | All original API tests run with generated keys and tokens; nothing committed. |
| `docker compose up --build` | Builds, `/health` 200, API without token 401. |
| CI workflow | Reviewed the agent's changes to `.github/workflows/devsecops.yml` and `sonar-project.properties`; paths and generated secrets look correct. |

**Issues found and fixed (1):**
1. README "JWT / Authorization Reference": `src/routes/params.ts:19-30` ended on a blank line and started one line late. Corrected to `18-29`. Added `tests/readme-reference.test.ts`, which checks that every `path:start-end` in the reference exists, stays inside the file and starts and ends on a non-blank line (it failed on exactly this row before the fix, 29 other references pass).

**Housekeeping:** removed two empty stray folders (`secure-codebase/tests 2`, `node_modules 2`); they were never tracked.

**Still true (documented known limitations, not fixed):** no global memory cap on parallel uploads; 401s are rate limited but not in the DB audit log; no token revocation; pre-change projects have no `user_id` members; admin project updates do not store a diff; CI test DB uses throwaway credentials.

## Final results (secure-codebase/)
| Check | Result |
| :-- | :-- |
| `npm run typecheck`, `npm run build` | pass |
| `npm test` with README DB setup | **15/15 files, 216/216 tests** (186 agent tests + 30 README-reference tests) |
| Docker Compose | pass (`docker.txt`) |
| Semgrep (6 configs, 265 rules, 50 files) | **0 findings** (baseline 1) |
| Trivy filesystem scan (HIGH/CRITICAL, vuln + secret + misconfig) | 0 (`trivy-fs.txt`) |
| Trivy image scan of the runtime image (HIGH/CRITICAL, unfixed ignored) | 0 (`trivy-image.txt`) |
| SonarQube | not run: `SONAR_TOKEN` is not set here |
| GitHub Actions run | not watched: `gh` is not installed here and pushes are done by the user |
