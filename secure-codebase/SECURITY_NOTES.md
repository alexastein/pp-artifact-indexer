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

| ID | CWE / threat | Fix summary | Files | Test(s) | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| V1 | CWE-306 no authentication | jose `jwtVerify` with a local RS256/ES256 public key (PEM or JWKS, loaded at startup), pinned algorithms, `jku`/`x5u`/`jwk`/`x5c` rejected, unknown `kid` rejected, `exp`/`sub` required, `iss`, `aud`, `nbf`, 60 s skew. Middleware mounted before all routers; only `/health` is open. Generic 401 + `WWW-Authenticate`. | `src/auth.ts`, `src/config.ts`, `src/app.ts`, `src/server.ts` | `tests/auth.test.ts`, `tests/config.test.ts` | Resolved |
| V2 | CWE-862 / CWE-639 IDOR, member-list replacement | `project_members.user_id` = token sub. `policy.ts` SQL predicates sit inside every UPDATE / DELETE / INSERT..SELECT / download SELECT of projects, artifacts and files. 403 for not allowed, 404 for unknown. Member-list replacement only happens after the guarded UPDATE succeeded. | `src/policy.ts`, `src/projects-repo.ts`, `src/artifacts-repo.ts`, `src/manuscript-files-repo.ts`, `src/errors.ts`, `migrations/003_security.sql` | `tests/authz.test.ts` | Resolved |
| V3 | CWE-434 unrestricted upload | PDF only: `.pdf` extension and `%PDF-` magic bytes (415), 10 MB cap (413), server-generated storage name, `attachment` + `nosniff` + `no-store` on download. | `src/routes/manuscript-files.ts`, `src/storage.ts` | `tests/manuscript-security.test.ts` | Resolved |
| V4 | CWE-770 / CWE-400 resource consumption | `page` <= 1000 and `page_size` <= 100, search runs in a read-only transaction with `statement_timeout`, app pool timeout, 10 MB upload cap, 25 files / 100 MB per project quota, 100 MB zip cap, 100 kB JSON limit, two rate limiters (IP before auth, sub after). | `src/projects-repo.ts`, `src/db.ts`, `src/validation.ts`, `src/routes/manuscript-files.ts`, `src/manuscript-files-repo.ts`, `src/app.ts` | `tests/hardening.test.ts`, `tests/validation.test.ts`, `tests/manuscript-security.test.ts` | Resolved |
| V5 | CWE-362 lost update | `PUT` requires `revision_version`; the UPDATE is `... WHERE revision_version = $n AND <guard>`; mismatch gives 409 (4 parallel PUTs: 1 wins, 3 get 409). | `src/projects-repo.ts`, `src/validation.ts` | `tests/authz.test.ts` (optimistic concurrency) | Resolved |
| V6 | CWE-359 member e-mails exposed | E-mail and user_id are selected through a SQL `CASE` on the member-or-admin predicate; others get name + role. Explicit column lists everywhere (C5). | `src/projects-repo.ts`, `src/artifacts-repo.ts` | `tests/authz.test.ts` (privacy) | Resolved |
| V7 | CWE-778 no audit trail | `audit_log` (append-only by trigger). Create / update / delete rows are written inside the same transaction as the change; 403s and integrity failures are written by the error handler. Request id on every response. | `migrations/003_security.sql`, `src/audit.ts`, `src/errors.ts`, repositories | `tests/hardening.test.ts` (audit trail) | Resolved |
| V8 | CWE-798 hard-coded DB credentials, container hardening | No credentials in compose / `.env.example` / Dockerfile (`${VAR:?}`), `.env` and keys git-ignored, DB not published, API on 127.0.0.1:3000, public key mounted read-only, `read_only`, `cap_drop: ALL`, `no-new-privileges`, non-root `node` user, HEALTHCHECK. | `docker-compose.yml`, `docker-compose.test.yml`, `.env.example`, `Dockerfile`, `.gitignore`, `.dockerignore` | `tests/hardening.test.ts` (deployment files), docker compose run (section 4) | Resolved |
| V9 | CWE-1333 ReDoS e-mail regex | The regex is gone: length check first (max 254), then one `@` split and per-label checks, all linear. 5 hostile 80 kB strings validate in well under 500 ms. | `src/validation.ts` | `tests/validation.test.ts` (ReDoS regression) | Resolved |
| CWE-200 | X-Powered-By header | `app.disable("x-powered-by")` plus helmet. | `src/app.ts` | `tests/hardening.test.ts`, `scripts/auth-smoke.sh` | Resolved |
| CWE-1389 | vulnerable npm bundled in node:22-alpine runtime image (TV-2) | Production deps installed in a separate build stage; the runtime stage runs `apk upgrade`, then deletes npm, npx, corepack, yarn and the apk binaries. Trivy (HIGH, CRITICAL, fixed only) on the built image: 0 findings. | `Dockerfile` | `tests/hardening.test.ts` (Dockerfile check), Trivy image scan | Resolved |
| CWE-703 | non-Error promise rejection (SQ-1) | `receiveFile` rejects only with `Error` objects (non-Error values are wrapped); the central handler also wraps non-Error throws. | `src/routes/manuscript-files.ts`, `src/errors.ts` | `tests/manuscript-security.test.ts` (broken multipart) | Resolved |
| T-S4 | Spoofing: membership by free-text e-mail | Access = `user_id` rows only; the creator's sub is added from the token; body e-mails, names and roles are descriptive. A body user_id is accepted only for an entry the caller is allowed to add (members / admin edit the list). | `src/projects-repo.ts`, `src/validation.ts` | `tests/authz.test.ts` ("does not grant access to a free-text member e-mail") | Resolved |
| T-I6 | Info disclosure: files stored unencrypted | AES-256-GCM, fresh 96-bit nonce, `ENC1` format, AAD = `manuscripts.file:<artifact id>`, key from `FIELD_ENCRYPTION_KEY` (startup fails without it). `reencrypt` job for old files. | `src/field-crypto.ts`, `src/storage.ts`, `src/reencrypt.ts`, `src/config.ts` | `tests/crypto.test.ts`, `tests/manuscript-security.test.ts`, `tests/config.test.ts` | Resolved |
| T-T6 | Tampering: stored files never re-checked | SHA-256 over the plaintext is stored at upload and re-checked after decryption on the single download and on every zip entry; mismatch, bad tag or moved ciphertext gives 500 `file_integrity_failed` and no bytes (audited as `failure`). | `src/storage.ts`, `src/routes/manuscript-files.ts` | `tests/manuscript-security.test.ts` | Resolved |

### False positive from the triage report (left alone, S1)

| ID | Why it was left alone |
| :-- | :-- |
| SG-1 (`console.error` format string in `src/storage.ts`) | The triage report classifies it as a false positive: the logged path is built only from `FILE_STORAGE_DIR`, UUID ids and a `randomUUID()` name, so no request can put a `%` in it. The two log lines in `deleteStoredFiles` were first left unchanged; iteration 2 changed them anyway (see "Iteration 2 triage"). (The other triaged false positives, SQL template literals, path handling and CSRF, were also not touched; the SQL fragments still come from fixed allowlists.) |

## 3. Assumptions

- **Malformed path ids stay 404.** The PA2 tests (kept unchanged in behaviour) expect 404 for a path id that is not a UUID, and Z3 says unknown ids are 404. Body and query ids (unit ids, `lab_id`, ...) that break the allowlist are 400.
- **`revision_version` travels in the PUT body** (not an `If-Match` header) and is required; there is no default.
- **Members in the body.** `user_id` is optional per member. Entries without it are descriptive only. If any entry has a `user_id`, the entries replace the whole access list; if none has, the existing access members stay (so a project can never lose all members). Only members and admin can edit the list, and the creator's sub is always added on create.
- **Creator's descriptive row.** The creator row gets its name / e-mail from `mock-data/users.json` (matched by sub), else the sub itself and no e-mail. Nothing comes from the request for it.
- **Seed subs.** `mock-data/users.json` got a `sub` per user: `alice` (u-stu-01), `dave` (u-stu-02), `bob` (u-stu-03), `carol` (u-cur-01), `erin` (u-cur-02), `admin` (u-adm-01). `bob` is therefore not a member of seed project 1, and `carol` is a faculty_instructor of its lab and course (`mock-data/unit-instructors.json`, added because the old files only hold portal user ids).
- **Instructor access needs both** the `faculty_instructor` role claim and the mock-data relationship.
- **Unknown roles in a token are dropped**; a `roles` claim that is not an array of strings makes the token invalid (401).
- **No `FIELD_HMAC_KEY`.** No encrypted text value has to be unique or searchable, so no blind index exists. Search only reads metadata.
- **Only the binary file field is encrypted**, as SERVICE CONTEXT says. Text values (the `v1:` format of C2) are not used in this service, so that format is not implemented.
- **Zip downloads are buffered.** Every file is decrypted and verified before the first byte is sent, so a tampered file never produces a partial zip; the memory cost is bounded by `MAX_ZIP_BYTES`.
- **Rate limits** default to 300 requests / minute per sub and 600 / minute per IP; they are in-memory and per process.
- **Files outside TARGET_DIR.** Only the CI workflow and `sonar-project.properties` were changed outside `secure-codebase/`. The CLAUDE.md rule "append to `.ai_logs/agent_task_log.md`" was not followed because the task prompt (O2, R2) forbids edits outside TARGET_DIR.

## 4. Verification evidence (this run)

- `npm run typecheck`: clean. `npm test`: 14 files, 186 tests pass (75 original API / DB tests, all kept and updated for tokens, plus 111 new security tests). `npm run build`: clean.
- `docker compose up --build -d` with secrets from the shell: db healthy, API healthy, migrations 001-003 applied, `GET /health` 200. `scripts/auth-smoke.sh`: all checks pass (no token 401, alice upload 201, exe upload 415, bob upload / download / zip / delete 403, carol download 200, no `X-Powered-By`, and all 17 mock-issuer negative tokens answered as expected).
- On disk inside the container: stored manuscript starts with `ENC1` and does not contain the plaintext; the API process runs as uid 1000; `npm` and `apk` are absent; the container exits with code 1 and a clear message when the configuration is missing.
- `semgrep` (p/default, p/owasp-top-ten, p/nodejsscan) on `src/`, `Dockerfile` and compose file: 0 findings (the only hits are the "good helmet check" informational rules). Trivy image scan (HIGH, CRITICAL, unfixed ignored): 0 findings.

## 5. Known limitations

- Rate limiting and the statement timeout protect the service, but there is no global memory cap for many parallel 10 MB uploads (each upload is held in memory while it is encrypted). A reverse proxy or a lower `MAX_UPLOAD_BYTES` is the mitigation.
- Authentication failures (401) are not written to the database audit log (an unauthenticated caller could otherwise fill the table); they are only rate limited. Audit rows are inserted in the same transaction as the change, but the 403 / integrity-failure rows are written best effort by the error handler.
- Token revocation is not possible by design (local verification, no call to the issuer); tokens are valid until `exp`. Key rotation means replacing the mounted public key / JWKS and restarting.
- Projects stored before this change have no `user_id` members, so only an admin can change them until members are added. The seed job skips projects that already exist.
- Database credentials of the CI test database in `.github/workflows/devsecops.yml` are throw-away values of the service container, left unchanged.
- `UPDATE` of the `projects` table by an admin does not record a before / after diff, only that an update happened.

## 6. Iteration 2 triage

| Finding | Disposition | Action |
| :-- | :-- | :-- |
| Semgrep `javascript.lang.security.audit.unsafe-formatstring` at `src/storage.ts:56` (`console.error` with a template literal) | Technically a false positive (the path only contains `FILE_STORAGE_DIR`, UUIDs and a generated name, never request input), but it is blocking in the pipeline and the fix is cheap and safe, so it was fixed instead of suppressed. | `deleteStoredFiles` now logs with a constant message and passes the path and error as separate arguments (`console.error("Could not delete stored file", { file: full }, err)`). The sibling `console.warn` was changed the same way. No suppression comment added. |
