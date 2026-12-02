# PHASE 3 SECURITY REMEDIATION & AI TELEMETRY LOG

**Student Name:** Alexa Stein

**Track A (Own Service):** Domain 1: Project Artifact & Repository Indexer, Node.js 22 / TypeScript / Express 5 / PostgreSQL 16

**Track B (Swapped Service):** [Domain X: peer service name, peer stack]

**AI Tools / Models Used (if changed from Phase 2):** Same as Phase 2: Claude Code with `claude-sonnet-5-5`, default permission mode. Claude chat (claude.ai) helped design the prompt architecture and this journal.

**Telemetry Log Files / Links:**
- Track A: `/.ai_logs/pa3/own-iter1-session.md`, `/.ai_logs/pa3/own-iter2-session.md` (if used), `/.ai_logs/pa3/own-iter1-prompt.txt`, post-tag sessions `/.ai_logs/pa3/own-hardening-*.md`
- Track B: `/.ai_logs/pa3/peer-iter1-session.md`, `/.ai_logs/pa3/peer-iter2-session.md` (if used), `/.ai_logs/pa3/peer-iter1-prompt.txt`
- Scan results: `/pipeline-logs/pa3/{baseline,iter1,iter2,measured,peer}/`
- claude.ai share link: [link]

---

## 1 Defensive Architecture & Crypto Verification (How the Fixes Work)

> Draft written from the design in my prompt architecture. On 2026-12-01 I replaced every `[file:lines]` with the real location from the README "JWT / Authorization Reference" table (the line ranges are also checked by `tests/readme-reference.test.ts`) and rewrote or deleted anything the agent didn't actually build.

**Asymmetric JWT verification (CWE-306, CWE-347).** I had the agent add an authentication middleware (`src/auth.ts:139-162`, mounted at `src/app.ts:79-80`) that runs before every `/api/v1` router, so only `/health` is public. It uses the `jose` library (`src/auth.ts:60-114`) to check the token's signature locally against the RS256 public key from the mock token issuer. The key path comes from `JWT_PUBLIC_KEY_PATH` and is loaded at startup (`src/config.ts:50-114`), so no identity provider is called over the network. The algorithm list is passed to `jwtVerify` (`src/auth.ts:29-31`, `src/config.ts:32-37`). It defaults to `RS256`, and the code would only ever accept RS256 or ES256 if I turned ES256 on, so `alg: none`, HS256 (including the trick of using the public key as an HMAC secret) and PS256 are all rejected. Next it checks `exp` and `sub` (required), `nbf`, `iss` and `aud` (`src/auth.ts:79-102`). The issuer and audience come from `JWT_ISSUER` and `JWT_AUDIENCE`; the compose defaults are `http://localhost:9000` and `cs763-api`. The clock-skew allowance is 60 seconds. Any failure returns a generic `401` with `WWW-Authenticate: Bearer error="invalid_token"`. The caller's identity (`sub`, `roles`) is taken only from the verified token (`src/auth.ts:116-126`), never from the request body.

**Row-level BOLA checks (CWE-639, CWE-862).** The authorization rules follow the PA3 Domain 1 definitions. Any authenticated user can read and search projects. Only project members or `admin` can update or delete a project and its artifacts. Only members, the `faculty_instructor` of the project's course or lab, or `admin` can download manuscripts. The check is part of the SQL query itself (an `EXISTS` membership subquery keyed on the token `sub`, in `src/policy.ts:36-49` and used in `src/projects-repo.ts:170-242`, `src/artifacts-repo.ts:126-220` and `src/manuscript-files-repo.ts:29-183`), so a request for someone else's project ID never touches that project's data. A denied request returns `403` everywhere; an unknown ID returns `404`. When a project is created, the creator's `sub` from the token is added as a member (`src/projects-repo.ts:118-168`). A member listed only by free-text e-mail gets no access at all (T-S4). One thing I found when I tested by hand: an entry in the request body can carry a `user_id`, and the agent accepts that from a project member, so a member can give another `sub` access (see the T-S4 row in Section 2).

**Input validation and database locks (CWE-1333, CWE-434, CWE-770, CWE-362).** Every write body goes through a strict zod schema (`src/validation.ts:16-96` for projects and members, `src/validation.ts:235-288` for the three artifact types) that rejects unknown fields and wrong types and checks lengths and http(s) URLs. The search query parameters are checked by hand-written code (`src/validation.ts:98-232`) and path ids must be UUIDs, otherwise 404 (`src/routes/params.ts:18-29`). I wrote earlier that everything used zod, but the query and path checks are not zod. Lengths are checked *before* any regex, and the backtracking e-mail regex was replaced, which fixes the ReDoS. Uploads must be PDFs, checked by extension and by the `%PDF-` magic bytes, and there is a size cap. Search has a capped `page` and `page_size`, a statement timeout, and rate limiting. For lost updates, `PUT` must include the expected `revision_version`, and the `UPDATE ... WHERE revision_version = $n` returns `409` if someone else changed the project first.

**Application-layer encryption (sensitive field = manuscript file content, T-I6 / T-T6).** Manuscript bytes are encrypted with AES-256-GCM (`src/field-crypto.ts:11-76`, used in `src/storage.ts:65-110`) before they are written to `FILE_STORAGE_DIR`. Each file gets a fresh random 12-byte nonce and the `ENC1` header, and the artifact ID is bound in as AAD, so a stored file can't be swapped onto a different artifact. The key is `FIELD_ENCRYPTION_KEY` (32 bytes, base64), read from the environment (`src/config.ts:116-132`). Docker Compose passes it in with `FIELD_ENCRYPTION_KEY: ${FIELD_ENCRYPTION_KEY:?...}` under `environment:`, taken from my shell or `.env`, not from an `env_file`. The app refuses to start without it. The SHA-256 hash is computed on the plaintext, and after decrypting the file is re-hashed and compared before it is sent (single download `src/routes/manuscript-files.ts:159-169`, zip `src/routes/manuscript-files.ts:76-103`). A changed file fails both the GCM tag and the hash check and is refused.

**How I manually verified that no hardcoded keys or weak algorithms were left behind:**
- `git grep -nE "BEGIN (RSA |EC )?PRIVATE KEY|FIELD_ENCRYPTION_KEY=[A-Za-z0-9+/]{20,}"`: no matches (exit code 1).
- `git log -p pa2..HEAD | grep -nE "PRIVATE KEY|eyJ[A-Za-z0-9_-]{20,}\."`: checks that no key or token was committed and then deleted later. Result: 3 matches, none of them a key or token. One is the line in `src/config.ts` that refuses a private key (`/PRIVATE KEY/.test(pem)`), and two are the text of these grep commands inside this journal.
- `docker run --rm -v "$PWD:/repo" zricethezav/gitleaks detect -s /repo`: 43 commits scanned, no leaks found.
- `grep -rnE "HS256|alg.*none|createHash\('(md5|sha1)'\)|Math\.random|aes-.*-(ecb|cbc)" secure-codebase/src`: no weak algorithms, no non-crypto randomness. Result: no matches in `secure-codebase/src` (HS256 and `alg: none` only appear in the tests, as the negative cases).
- `grep -rn "algorithms" secure-codebase/src`: the allowlist exists and is passed to `jwtVerify`. Result: `src/config.ts:121` parses `JWT_ALGORITHMS`, and `src/auth.ts:62` and `:91` pass it to `jwtVerify`.
- Checked that `.env.example` only has placeholders, that `.env` and `keys/` are in `.gitignore`, and that `docker compose config` shows no literal passwords. Result: `git check-ignore` confirms `secure-codebase/.env` and `secure-codebase/keys/` are ignored, and no `.env`, `.pem` or `keys/` file is tracked. `docker compose config` run with dummy values shows only the values from my shell (the only literal is the public key path `/run/secrets/jwt_public.pem`). [TODO: I did not open `.env.example` myself because access to `.env*` files was blocked in this session, so read it once by eye. The gitleaks run and the `git grep` above found nothing in it.]
- Anything the agent did wrong here: none of the checks above found a hard-coded key, a default key fallback or a weak algorithm in `src/`. Compose also refuses to start without `POSTGRES_PASSWORD` and `FIELD_ENCRYPTION_KEY`.

**What the agent got right vs. what I had to fix (Track A):** [TODO: my own words. e.g. iteration 1 got JWT right but did the membership check after the query; iteration 2 fixed X from the Semgrep output; post-tag I fixed Y as a HYBRID commit]

**Track B (peer) in one paragraph:** [TODO: my own words. how the same prompt did on the peer's stack: which controls it built correctly, what it assumed, what broke]

---

## 2 Manual Security Verification & Negative Testing Log

**Reflection:** [TODO: 2–4 sentences in my own words, e.g.: The automated tests passing wasn't enough for me, so I re-ran the PA2 attacks by hand against the Docker stack using tokens from the mock token issuer. The most useful test was ___ because ___. One thing that surprised me was ___. A scanner couldn't have found ___, because it's a logic flaw.]

Setup for every test: `docker compose up --build` in `secure-codebase/`. Tokens from the mock issuer: alice = project 1 member, bob = student non-member, carol = faculty_instructor of project 1's lab. Commands are in the appendix.

| Date | Target Endpoint / CWE | Negative Test / Re-Scan Method | Verified Outcome |
|---|---|---|---|
| 2026-12-01 | `GET /api/v1/projects` (CWE-306) | Request with no `Authorization` header | Blocked (401) |
| 2026-12-01 | JWT middleware (CWE-347) | Forged `alg: none` token (`alg_none` from `negative-tokens.json`) | Blocked (401) |
| 2026-12-01 | JWT middleware (CWE-347) | HS256 token signed with the RSA public key (`hs256_key_confusion`); token signed by a different key (`bad_signature`); `tampered_payload` | Blocked (401) for all three |
| 2026-12-01 | JWT middleware (CWE-287 / CWE-613) | `expired`, `not_yet_valid`, `missing_exp`, `wrong_issuer`, `wrong_audience`, `unknown_kid`, `jku_injection` | Blocked (401) for all seven (also `expired_2min`, `alg_not_allowed` and `malformed`: 401) |
| 2026-12-01 | JWT middleware | `valid` and `valid_aud_array` tokens (positive control) | Allowed (200) for `valid`, `valid_aud_array` and `valid_other_user` |
| 2026-12-01 | `PUT /projects/{p1}` (CWE-639) | Sent bob's JWT to edit alice's project 1 | **Differs for the appendix command:** the appendix body `{"title":"pwned","revision_version":1}` returned **400**, because the PUT schema also requires `members` and `unit_ids` and validation runs before the ownership check. With a complete valid body, bob gets **Blocked (403)**. I did not change code. |
| 2026-12-01 | `DELETE /projects/{p1}/artifacts/videos/{id}` (CWE-862) | bob tries to delete an artifact of project 1 | Blocked (403) |
| 2026-12-01 | `GET …/manuscripts/{id}/file` and `/download` (CWE-862) | bob downloads alice's manuscript and zip; carol (faculty_instructor of the lab) downloads | bob 403 (file) and 403 (zip); carol 200 (file) and 200 (zip) |
| 2026-12-01 | `POST /projects` (T-S4 spoofing) | bob creates a project with alice listed in the body as owner/member | **Partly differs.** Creator = bob from the token (member row has `user_id` bob). An entry listed only by e-mail grants nothing (alice's PUT: 403). But an entry with `"user_id":"alice"` in the body was **accepted**: alice appears as a member and her PUT on bob's project returned **200**. So the body identity is not always ignored: a project member can grant access to another `sub`. This is a documented design choice in SECURITY_NOTES.md (Assumptions), but it is looser than "members tied to the token `sub` and never to the request body". I did not change code. |
| 2026-12-01 | `GET /projects/{p1}` (CWE-359) | bob reads project 1 | Names + roles only, no e-mails or user_ids (alice, a member, sees both) |
| 2026-12-01 | Stored manuscript file (T-I6 / CWE-311) | `docker compose exec api` → read the first bytes of the stored file | Starts with `ENC1`; the file contains no `%PDF-` text |
| 2026-12-01 | `GET …/file` (T-T6 / CWE-354) | Flipped one byte of the stored file on the volume, then downloaded | Refused: 500 `file_integrity_failed` (generic body) on the single download and 500 on the zip, nothing served |
| 2026-12-01 | `GET …/file` + zip (encryption round-trip) | alice uploads a PDF and downloads it plus the zip; compared `sha256sum` | Identical hash (single download and the zip entry both equal the original, `5a838678…34ff`) |
| 2026-12-01 | `POST …/manuscripts/{id}/file` (CWE-434) | Uploaded `evil.html` and a `.pdf` with no `%PDF-` header | Blocked (415) for both |
| 2026-12-01 | `POST /projects` members e-mail (CWE-1333) | ReDoS payload (very long crafted e-mail), timed with `curl -w %{time_total}` | 400 in 5 ms (76 KB crafted e-mail); a 300-character local part also gave 400 in 4 ms |
| 2026-12-01 | `PUT /projects/{p1}` (CWE-362) | Two updates with the same old `revision_version` | First 200, second 409 (with a complete body; the short appendix-style body gives 400 as in the bob row) |
| 2026-12-01 | `GET /projects?page_size=100000&page=999999` + 200-request burst (CWE-770/400) | Oversized pagination; loop of requests | Pagination: 400 `validation_error` ("page must be an integer between 1 and 1000"). Burst of 350 requests as one user: 300 × 200, then 50 × 429 |
| 2026-12-01 | Response headers (CWE-200) | `curl -I` any endpoint | No `X-Powered-By`; helmet headers present (CSP, HSTS, nosniff, X-Frame-Options, Referrer-Policy), plus `X-Request-Id` |
| 2026-12-01 | `DELETE /projects/{id}` (CWE-778) | Deleted a project as admin, then queried `audit_log` | 204; `audit_log` has `admin | project.delete | project | <id> | success` (and the earlier `bob | project.create` row) |
| 2026-12-01 | Repo + compose (CWE-798) | gitleaks + `git grep` + `docker compose config` | gitleaks: no leaks (43 commits). `git grep`: no matches. `docker compose config`: no literal passwords. [TODO: `.env.example` not opened by me, see Section 1] |
| 2026-12-01 | Runtime image (CWE-1389) | `trivy image <api image>` | 0 HIGH+CRITICAL (fixed vulnerabilities only); Trivy filesystem scan also 0 (`pipeline-logs/pa3/final/trivy-image.txt`, `trivy-fs.txt`) |
| 2026-12-01 | Semgrep & SonarQube & Trivy | Full CI/CD pipeline on `secure-codebase/` at `pa3` | Run locally, not in CI: Semgrep 0 findings (baseline at pa2: 1), Trivy 0 HIGH+CRITICAL. [TODO: SonarQube and the GitHub Actions run, not available to me (no token, no `gh`)] |
| 2026-12-01 | Track B: peer JWT middleware | `alg_none` + `valid_other_user` tokens against the peer's primary resource | Blocked (401) for `alg_none` and all 13 other bad tokens (HS256 key confusion, bad signature, tampered payload, expired, not yet valid, missing exp, wrong issuer, wrong audience, unknown kid, `jku`, disallowed alg, malformed); no token also 401; `valid` and `valid_aud_array` 200. Other user's ticket: Elena (faculty) reading Marcus's ticket 06 = 404, Marcus = 200, admin = 200, student = 404. Spoofed `actorId` in the body: 400 with a token (strict body), 401 without; the PA2 `creditTotal=999999` attack without a token: 401. Raw results: `pipeline-logs/pa3/peer/manual-tests.txt` |
| 2026-12-01 | Track B: Semgrep | Same rulesets on the peer `secure-codebase/` at `pa3-measured` | 1 → 0 (peer baseline at pa2: 1, Dockerfile missing-user; after iteration 1: 1, gcm-no-tag-length; after iteration 2 at `pa3-measured`: 0) (`pipeline-logs/pa3/peer/`) |

**Notes on this run (2026-12-01):** I ran everything against a fresh `docker compose up --build` of `secure-codebase/` with the public key from `~/cs763-mock-token-issuer/keys/public.pem`, seeded data, and a throw-away `FIELD_ENCRYPTION_KEY` and database password generated with `openssl` (I could not use the key from my own `.env` because access to `.env*` files was blocked in the session). Tokens came from `mock_issuer.py issue` and `mock_issuer.py negative` (each token is under the `token` key of the JSON). Two results differ from what I expected and are flagged above: the short `PUT` in the appendix returns 400 instead of 403, and the T-S4 row shows a member can grant access to another `sub` through a body `user_id`. I recorded both as they happened and did not change any code in this step.

---

### Appendix: how I ran the manual tests (for my own notes)

```bash
# tokens (run in the cs763-mock-token-issuer folder; the API container mounts keys/public.pem read-only)
ALICE=$(python mock_issuer.py issue --sub alice --roles student)
BOB=$(python mock_issuer.py issue --sub bob --roles student)
CAROL=$(python mock_issuer.py issue --sub carol --roles faculty_instructor)
ADMIN=$(python mock_issuer.py issue --sub admin1 --roles admin)
python mock_issuer.py negative --out negative-tokens.json   # copy each labeled token from here
API=http://localhost:3000/api/v1

curl -s -o /dev/null -w "%{http_code}\n" $API/projects                                  # no token -> 401
curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer <alg_none token>" $API/projects
curl -s -o /dev/null -w "%{http_code}\n" -X PUT -H "Authorization: Bearer $BOB" \
     -H "Content-Type: application/json" -d '{"title":"pwned","revision_version":1}' $API/projects/<p1_id>
curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $BOB"   $API/projects/<p1_id>/artifacts/manuscripts/<m_id>/file
curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $CAROL" $API/projects/<p1_id>/artifacts/manuscripts/<m_id>/file

# ciphertext at rest + tamper test (stored file name from the DB / container listing)
docker compose exec api sh -c 'ls $FILE_STORAGE_DIR && head -c 4 $FILE_STORAGE_DIR/<stored_name>; echo'
docker compose exec api sh -c 'printf "\x00" | dd of=$FILE_STORAGE_DIR/<stored_name> bs=1 seek=40 count=1 conv=notrunc'
curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $ALICE" $API/projects/<p1_id>/artifacts/manuscripts/<m_id>/file
```
