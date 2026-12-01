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

> Draft written from the design in my prompt architecture. ⚠️ After the run, replace every `[file:lines]` with the real location from the README "JWT / Authorization Reference" table, and delete anything the agent didn't actually build.

**Asymmetric JWT verification (CWE-306, CWE-347).** I had the agent add an authentication middleware [file:lines] that is mounted before every `/api/v1` router, so only `/health` is public. It uses the `jose` library to check the token's signature locally against the RS256 public key from the mock token issuer. The key path comes from `JWT_PUBLIC_KEY_PATH`, so no identity provider is called over the network. The allowed algorithms are pinned to `["RS256"]` in code, so `alg: none`, HS256 (including the trick of using the public key as an HMAC secret) and other algorithms like PS256 are all rejected. Next it checks `exp` (required), `nbf`, `iss = http://localhost:9000` and `aud = cs763-api`, with a small clock-skew allowance. Any failure returns a generic `401` with `WWW-Authenticate: Bearer error="invalid_token"`. The caller's identity (`sub`, `roles`) is taken only from the verified token, never from the request body.

**Row-level BOLA checks (CWE-639, CWE-862).** The authorization rules follow the PA3 Domain 1 definitions. Any authenticated user can read and search projects. Only project members or `admin` can update or delete a project and its artifacts. Only members, the `faculty_instructor` of the project's course or lab, or `admin` can download manuscripts. The check is part of the SQL query itself (an `EXISTS` membership subquery keyed on the token `sub`) [file:lines], so a request for someone else's project ID never touches that project's data. A denied request returns `403` everywhere; an unknown ID returns `404`. When a project is created, the creator's `sub` is added as a member, so a caller can't put someone else in as owner through the request body (T-S4).

**Input validation and database locks (CWE-1333, CWE-434, CWE-770, CWE-362).** Every write endpoint and every path/query parameter goes through a strict zod schema [file:lines] that rejects unknown fields and wrong types and checks lengths, UUIDs and http(s) URLs. Lengths are checked *before* any regex, and the backtracking e-mail regex was replaced, which fixes the ReDoS. Uploads must be PDFs, checked by extension and by the `%PDF-` magic bytes, and there is a size cap. Search has capped `page_size`/offset, a statement timeout, and rate limiting. For lost updates, `PUT` must include the expected `revision_version`, and the `UPDATE ... WHERE revision_version = $n` returns `409` if someone else changed the project first.

**Application-layer encryption (sensitive field = manuscript file content, T-I6 / T-T6).** Manuscript bytes are encrypted with AES-256-GCM [file:lines] before they are written to `FILE_STORAGE_DIR`. Each file gets a fresh random 12-byte nonce and the `ENC1` header, and the artifact ID is bound in as AAD, so a stored file can't be swapped onto a different artifact. The key is `FIELD_ENCRYPTION_KEY` (32 bytes, base64), read from the environment and passed in through Docker Compose `env_file`. The app refuses to start without it. The SHA-256 hash is computed on the plaintext, and after decrypting the file is re-hashed and compared before it is sent (single download and zip). A changed file fails both the GCM tag and the hash check and is refused.

**How I manually verified that no hardcoded keys or weak algorithms were left behind:**
- `git grep -nE "BEGIN (RSA |EC )?PRIVATE KEY|FIELD_ENCRYPTION_KEY=[A-Za-z0-9+/]{20,}"`: [result: no matches]
- `git log -p pa2..HEAD | grep -nE "PRIVATE KEY|eyJ[A-Za-z0-9_-]{20,}\."`: checks that no key or token was committed and then deleted later. [result]
- `docker run --rm -v "$PWD:/repo" zricethezav/gitleaks detect -s /repo`: [result]
- `grep -rnE "HS256|alg.*none|createHash\('(md5|sha1)'\)|Math\.random|aes-.*-(ecb|cbc)" secure-codebase/src`: no weak algorithms, no non-crypto randomness. [result]
- `grep -rn "algorithms" secure-codebase/src`: the allowlist exists and is passed to `jwtVerify`. [result]
- Checked that `.env.example` only has placeholders, that `.env` and `keys/` are in `.gitignore`, and that `docker compose config` shows no literal passwords. [result]
- [Anything the agent did wrong here, e.g. a hard-coded test key, a default key fallback, or HS256 left in a test helper]

**What the agent got right vs. what I had to fix (Track A):** [e.g. iteration 1 got JWT right but did the membership check after the query; iteration 2 fixed X from the Semgrep output; post-tag I fixed Y as a HYBRID commit]

**Track B (peer) in one paragraph:** [how the same prompt did on the peer's stack: which controls it built correctly, what it assumed, what broke]

---

## 2 Manual Security Verification & Negative Testing Log

**Reflection:** [2–4 sentences in my own words, e.g.: The automated tests passing wasn't enough for me, so I re-ran the PA2 attacks by hand against the Docker stack using tokens from the mock token issuer. The most useful test was ___ because ___. One thing that surprised me was ___. A scanner couldn't have found ___, because it's a logic flaw.]

Setup for every test: `docker compose up --build` in `secure-codebase/`. Tokens from the mock issuer: alice = project 1 member, bob = student non-member, carol = faculty_instructor of project 1's lab. Commands are in the appendix.

| Date | Target Endpoint / CWE | Negative Test / Re-Scan Method | Verified Outcome |
|---|---|---|---|
| 2026-11-__ | `GET /api/v1/projects` (CWE-306) | Request with no `Authorization` header | [Blocked (401)] |
| 2026-11-__ | JWT middleware (CWE-347) | Forged `alg: none` token (`alg_none` from `negative-tokens.json`) | [Blocked (401)] |
| 2026-11-__ | JWT middleware (CWE-347) | HS256 token signed with the RSA public key (`hs256_key_confusion`); token signed by a different key (`bad_signature`); `tampered_payload` | [Blocked (401)] |
| 2026-11-__ | JWT middleware (CWE-287 / CWE-613) | `expired`, `not_yet_valid`, `missing_exp`, `wrong_issuer`, `wrong_audience`, `unknown_kid`, `jku_injection` | [Blocked (401) for all] |
| 2026-11-__ | JWT middleware | `valid` and `valid_aud_array` tokens (positive control) | [Allowed (200)] |
| 2026-11-__ | `PUT /projects/{p1}` (CWE-639) | Sent bob's JWT to edit alice's project 1 | [Blocked (403)] |
| 2026-11-__ | `DELETE /projects/{p1}/artifacts/videos/{id}` (CWE-862) | bob tries to delete an artifact of project 1 | [Blocked (403)] |
| 2026-11-__ | `GET …/manuscripts/{id}/file` and `/download` (CWE-862) | bob downloads alice's manuscript and zip; carol (faculty_instructor of the lab) downloads | [bob 403; carol 200] |
| 2026-11-__ | `POST /projects` (T-S4 spoofing) | bob creates a project with alice listed in the body as owner/member | [creator = bob from token; body identity ignored] |
| 2026-11-__ | `GET /projects/{p1}` (CWE-359) | bob reads project 1 | [names + roles only, no e-mails] |
| 2026-11-__ | Stored manuscript file (T-I6 / CWE-311) | `docker compose exec api` → read the first bytes of the stored file | [starts with `ENC1`, not `%PDF-`] |
| 2026-11-__ | `GET …/file` (T-T6 / CWE-354) | Flipped one byte of the stored file on the volume, then downloaded | [Refused (500/409 generic), not served] |
| 2026-11-__ | `GET …/file` + zip (encryption round-trip) | alice uploads a PDF and downloads it plus the zip; compared `sha256sum` | [Identical hash] |
| 2026-11-__ | `POST …/manuscripts/{id}/file` (CWE-434) | Uploaded `evil.html` and a `.pdf` with no `%PDF-` header | [Blocked (415/400)] |
| 2026-11-__ | `POST /projects` members e-mail (CWE-1333) | ReDoS payload (very long crafted e-mail), timed with `curl -w %{time_total}` | [400 in < 50 ms] |
| 2026-11-__ | `PUT /projects/{p1}` (CWE-362) | Two updates with the same old `revision_version` | [first 200, second 409] |
| 2026-11-__ | `GET /projects?page_size=100000&page=999999` + 200-request burst (CWE-770/400) | Oversized pagination; loop of requests | [400/capped; 429 after limit] |
| 2026-11-__ | Response headers (CWE-200) | `curl -I` any endpoint | [no `X-Powered-By`; helmet headers present] |
| 2026-11-__ | `DELETE /projects/{id}` (CWE-778) | Deleted a project as admin, then queried `audit_log` | [row with sub, action, object id] |
| 2026-11-__ | Repo + compose (CWE-798) | gitleaks + `git grep` + `docker compose config` | [no secrets / literal passwords] |
| 2026-11-__ | Runtime image (CWE-1389) | `trivy image <api image>` | [ip-address finding gone / 0 HIGH+CRITICAL] |
| 2026-11-__ | Semgrep & SonarQube & Trivy | Full CI/CD pipeline on `secure-codebase/` at `pa3` | [x High/Critical remaining (baseline at pa2: y)] |
| 2026-11-__ | Track B: peer JWT middleware | `alg_none` + `valid_other_user` tokens against the peer's primary resource | [result] |
| 2026-11-__ | Track B: Semgrep | Same rulesets on the peer `secure-codebase/` at `pa3-measured` | [before → after] |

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
