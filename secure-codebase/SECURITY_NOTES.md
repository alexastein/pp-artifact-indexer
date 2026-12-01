<!--
Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
Prompt Summary: "PA3 security remediation of the Domain 1 service: plan, ledger, assumptions, limitations"
AI Contribution: 100% AI generated / 0% human refactored
Human Modifications: none yet
Verification: every ledger row names the test file that proves it (tests/*.test.ts)
Confidence: Medium
-->

# SECURITY_NOTES.md - PP Domain 1 (secure-codebase)

This folder is a copy of `functional-codebase/` (the PA2 baseline) with the confirmed vulnerabilities fixed and a local
JWT + row-level authorization + field-encryption layer added. `functional-codebase/` was not modified.

## 1. Remediation plan (written before the code, test-first)

| ID | CWE / threat | Planned fix | Proving test |
| :-- | :-- | :-- | :-- |
| V1 | CWE-306 no authentication | `src/auth.ts`: jose `jwtVerify` with a local public key, pinned algorithms, claim checks. Middleware mounted before every API router in `src/app.ts` (only `/health` is public). | `tests/auth.test.ts` (T1 matrix) |
| V2 | CWE-862 / CWE-639 IDOR, member-list replacement | `project_members.user_id` (= token sub). `src/policy.ts` builds SQL predicates that every write / download query includes (`WHERE ... AND EXISTS(member)`). Denied = 403, unknown = 404. | `tests/authz.test.ts` (T2) |
| V3 | CWE-434 unrestricted upload | PDF only: `.pdf` extension AND `%PDF-` magic bytes, 415 otherwise; server-generated storage name; `attachment` + `nosniff` on download. | `tests/manuscript-security.test.ts` |
| V4 | CWE-770 / CWE-400 resource consumption | Page and page_size caps, `SET LOCAL statement_timeout` on search, 10 MB upload cap, per-project file quota, zip size/count cap, JSON body limit, rate limiting. | `tests/hardening.test.ts`, `tests/manuscript-security.test.ts` |
| V5 | CWE-362 lost update | PUT project requires `revision_version`; the UPDATE has `AND revision_version = $n`, mismatch gives 409. | `tests/authz.test.ts` (concurrency) |
| V6 | CWE-359 member e-mail exposure | `getProject` returns e-mail and user_id only to members and admin. | `tests/authz.test.ts` (privacy) |
| V7 | CWE-778 no audit trail | `audit_log` table (append-only triggers). Create / update / delete rows written by routes, 403 rows written by the central error handler. | `tests/hardening.test.ts` |
| V8 | CWE-798 hard-coded DB credentials, container hardening | Compose reads secrets from `.env` / shell (`${VAR:?}`), `.env.example` has placeholders, DB port not published, non-root user, HEALTHCHECK, no npm/apk in runtime image. | `tests/hardening.test.ts` (static checks) + docker compose run |
| V9 | CWE-1333 ReDoS e-mail regex | Replace the regex with zod's `z.email()` after a length check, and a linear-time check for the rest. | `tests/validation.test.ts` |
| CWE-200 | X-Powered-By header | `app.disable("x-powered-by")` and helmet. | `tests/hardening.test.ts` |
| CWE-1389 | vulnerable npm bundled in node:22-alpine | Runtime stage built from production deps copied out of a build stage, npm / npx / corepack removed. | Dockerfile static check in `tests/hardening.test.ts`, Trivy in CI |
| CWE-703 | non-Error promise rejection (SQ-1) | Reject with a real `Error`; central error handler. | `tests/manuscript-security.test.ts` (broken multipart) |
| T-S4 | Spoofing, membership by free-text e-mail | Access comes only from `user_id` rows created from the token sub; e-mails are descriptive. | `tests/authz.test.ts` |
| T-I6 | Info disclosure, files stored in clear | AES-256-GCM (`ENC1` format, AAD binds the artifact id) before writing to disk. | `tests/crypto.test.ts`, `tests/manuscript-security.test.ts` |
| T-T6 | Tampering, stored file never re-checked | SHA-256 over the plaintext is recomputed after decryption on every output path, refuse on mismatch. | `tests/manuscript-security.test.ts` |

## 2. Remediation ledger

(Filled in at the end of the run, see section 3.)
