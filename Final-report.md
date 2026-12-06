# Final Report (PA4 DAST): Domain 1, Project Artifact & Repository Indexer

## AI Usage Log

> **Template note:** the playbook (`docs/PA4_DAST_Run_Order_and_Prompts.md`) refers to an Appendix E template but does not
> contain it, so the headings below are a stand-in for it.

**Student:** Alexa Stein
**Scope:** PA4 DAST validation of `functional-codebase/` (naive) and `secure-codebase/` (secure), branch `pa4`
**Date of runs:** 2026-12-03 (report drafted 2026-12-05)
**AI tool / model:** Claude Code (`claude-sonnet-5-5`)
**Contribution split:** 80% AI generated / 20% human

### What the AI did

- Set up both Docker targets, minted the token set, ran the ZAP scans and the custom fuzzer, and produced `dast-evidence/` and `dast-scan-results/`.
- Wrote this report, including the analysis paragraphs in sections 1, 4 and 5, and the tables built from `RESULTS.json` and `ZAP_SUMMARY.md`.
- Checked the `file:line` references in section 4 against `secure-codebase/src/`.

### My contribution (human effort)

- Scoped the 22-attack matrix and mapped each attack to my own PA3 findings (V1-V9, CWE-200, T-S4 / T-I6 / T-T6) and the 5 required controls.
- Corrected the agent prompts for the Domain 1 endpoints, tokens and ports.
- Ran the Docker stacks and the scans.
- Reviewed the analysis text in sections 1, 4 and 5 before submission.

### Verification and records

| Item | Value |
| :-- | :-- |
| Attacks in the matrix | 22 |
| Naive results | 22 EXPLOITED |
| Secure results | 21 BLOCKED, 1 accepted design decision (A-IDOR-R, recorded as `EXPLOITED` in `RESULTS.json`) |
| Raw evidence | `dast-evidence/RESULTS.json`, `dast-evidence/{naive,secure}/<attack-id>.txt` |
| Proof-of-concept log | `exploit-validation-log.md` |
| Task log | `.ai_logs/agent_task_log.md` |
| Prompt / session export | Not yet saved: `.ai_logs/pa4/` is empty |

---

## 1. Executive summary

PA4 tested two builds of the same service, the naive `functional-codebase/` and the remediated `secure-codebase/`, running side by side in Docker. Each was attacked with the same 22 requests: forged and expired JWTs, object-level authorization checks, upload and input abuse, and at-rest checks of stored files. All 22 attacks succeeded against the naive build. The secure build blocked 21 of them; the remaining one (`A-IDOR-R`) is a read that Domain 1 allows by design, and the download and e-mail checks around it are blocked. OWASP ZAP found no High or Medium alerts on either build, so the empirical evidence for the remediation comes from the custom fuzzer, not from ZAP.

## 2. Methodology

**Deployment.** Both stacks ran at once with Docker Compose, using distinct project names and override files so the committed compose files stayed untouched. Naive ran at `http://localhost:3001` (project `pa4-naive`, Postgres on 5433) and secure at `http://localhost:3000` (project `pa4-secure`, Postgres on 5434). The exact commands, ports and seed ids are in [ENVIRONMENT_FACTS.md](ENVIRONMENT_FACTS.md). Secrets (`dast/.env.*`, tokens, keys) are git-ignored.

**Tokens.** The mock issuer in `~/cs763-mock-token-issuer` (`mock_issuer.py`) minted valid tokens for alice (project member), bob (non-member) and carol (instructor), plus negative tokens: expired, not yet valid, wrong issuer, wrong audience, missing `exp`, `alg:none`, HS256 signed with the public key, signed by another key pair, tampered payload and unknown `kid`. `dast/mint-tokens.sh` re-mints them, because they last one hour.

**Tools and versions.**

| Tool | Version / detail |
| :-- | :-- |
| OWASP ZAP | 2.17.1, `ghcr.io/zaproxy/zaproxy:stable`, `zap-baseline.py` |
| Custom fuzzer | `dast/pa4-dast-fuzzer.ts`, run with Node.js v22.17.1 (`--experimental-strip-types`) |
| Docker | 29.8.0, Compose v5.5.1 |
| Application stack | Node.js 22, TypeScript, Express 5, PostgreSQL 16 |
| Claude Code | `claude-sonnet-5-5` |

**ZAP.** Each target got a baseline scan (spider plus passive rules, no attack traffic). The secure target got a second baseline with alice's Bearer token injected by a ZAP replacer rule. A third, API-targeted pass fed ZAP four real endpoint URLs so its passive rules saw live 200 responses. `zap-api-scan.py` was not run because neither app serves an OpenAPI spec.

**Fuzzer.** One script sends identical requests to both targets and writes one raw evidence file per attack and target (tokens truncated to the first and last 6 characters) plus `RESULTS.json`. Destructive attacks use throwaway projects owned by alice and delete them afterwards. `A-ENC` and `A-INTEG` read the stored files directly from the container volume, because encryption at rest and file integrity cannot be proven over HTTP.

## 3. Empirical findings

### 3.1 Custom fuzzer results (from `dast-evidence/RESULTS.json`)

**Authentication / JWT**

| attack | CWE / threat | naive | secure |
| :-- | :-- | :-- | :-- |
| A-AUTH | CWE-306 · V1 | EXPLOITED (200, no token) | BLOCKED (401) |
| A-EXP | CWE-613 | EXPLOITED (200) | BLOCKED (401) |
| A-NOEXP | CWE-613 | EXPLOITED (200) | BLOCKED (401) |
| A-NBF | CWE-287 | EXPLOITED (200) | BLOCKED (401) |
| A-ISS | CWE-287 | EXPLOITED (200) | BLOCKED (401) |
| A-AUD | CWE-287 | EXPLOITED (200) | BLOCKED (401) |
| A-NONE | CWE-347 | EXPLOITED (200) | BLOCKED (401) |
| A-CONF | CWE-347 | EXPLOITED (200) | BLOCKED (401) |
| A-WRONGK | CWE-347 | EXPLOITED (200) | BLOCKED (401) |
| A-TAMPER | CWE-347 | EXPLOITED (200) | BLOCKED (401) |

**Authorization / IDOR**

| attack | CWE / threat | naive | secure |
| :-- | :-- | :-- | :-- |
| A-IDOR-R | CWE-639 · V2 | EXPLOITED (200, 200) | ACCEPTED BY DESIGN (200, 200; no member e-mails) |
| A-IDOR-W | CWE-862 · V2 | EXPLOITED (PUT 200, DELETE 204) | BLOCKED (403, 403) |
| A-FILE | T-I6 / CWE-862 | EXPLOITED (file 200, zip 200) | BLOCKED (403, 403) |
| A-SPOOF | T-S4 | EXPLOITED (PUT 200) | BLOCKED (PUT 403, write 403) |

**Cryptography at rest / integrity**

| attack | CWE / threat | naive | secure |
| :-- | :-- | :-- | :-- |
| A-ENC | T-I6 / CWE-312 | EXPLOITED (plaintext on disk) | BLOCKED (`ENC1` ciphertext on disk) |
| A-INTEG | T-T6 | EXPLOITED (served the corrupted file) | BLOCKED (500, generic `file_integrity_failed`) |

**Input validation**

| attack | CWE / threat | naive | secure |
| :-- | :-- | :-- | :-- |
| A-UPLOAD | CWE-434 · V3 | EXPLOITED (3 of 3 non-PDF files stored, 201) | BLOCKED (0 of 3 stored, 415) |
| A-REDOS | CWE-1333 · V9 | EXPLOITED (400 after 8917 ms; `/health` stalled 8619 ms) | BLOCKED (400 after 4 ms; `/health` 7 ms) |
| A-LOST | CWE-362 · V5 | EXPLOITED (200, 200: silent overwrite) | BLOCKED (no version: 400; stale version: 409) |

**Resource use / DoS**

| attack | CWE / threat | naive | secure |
| :-- | :-- | :-- | :-- |
| A-DOS | CWE-770 · V4 | EXPLOITED (deep page 200; 11 MiB upload 201) | BLOCKED (deep page 400; 11 MiB upload 413) |

**Information disclosure**

| attack | CWE / threat | naive | secure |
| :-- | :-- | :-- | :-- |
| A-EMAILS | CWE-359 · V6 | EXPLOITED (e-mails visible to anonymous and to bob) | BLOCKED (anonymous 401; bob 200 without e-mails) |
| A-HDR | CWE-200 | EXPLOITED (`X-Powered-By: Express`) | BLOCKED (header absent) |

Totals: 22 attacks; naive 22 EXPLOITED; secure 21 BLOCKED plus `A-IDOR-R`. Per-attack curl commands and raw output are in [exploit-validation-log.md](exploit-validation-log.md).

### 3.2 ZAP alert delta (from `dast-scan-results/zap/ZAP_SUMMARY.md`)

**Limitation, stated plainly.** ZAP's spider cannot follow links on a JSON API. The baseline scans therefore reached only `/`, `/robots.txt` and `/sitemap.xml`, and all of them were 4xx responses. They never inspected a real API response, so the first-pass alerts say very little. The API-targeted pass fixes the coverage but not the nature of the tool: ZAP passive rules do not test authorization, so a 200 there says nothing about whether bob can reach alice's project.

| scan | alert | risk | CWE | naive | secure |
| :-- | :-- | :-- | :-- | --: | --: |
| first pass | `X-Powered-By` header leak [10037] | Low | CWE-497 | 4 | 0 |
| API-targeted | `Cross-Origin-Resource-Policy` header missing [90004] | Low | CWE-693 | 4 | 0 |
| API-targeted | `X-Content-Type-Options` header missing [10021] | Low | CWE-693 | 4 | 0 |
| API-targeted | `X-Powered-By` header leak [10037] | Low | CWE-497 | 4 | 0 |

There were **no High or Medium alerts on either target** in any scan. Rule 10049 (storable / non-storable content) differs between the builds, but only because of the 401 status and the `Authorization` request header, so it is not counted as a fix.

## 4. Defense analysis

The five minimum PA3 controls, the attack that probes each, and the code that implements it. Paths are in `secure-codebase/`.

| # | Control | Probing attacks | Where it is implemented |
| :-- | :-- | :-- | :-- |
| 1 | RS256 allowlist rejecting `none` and HS256 | A-NONE, A-CONF, A-WRONGK, A-TAMPER | `src/auth.ts:84-96` (`jwtVerify` with a fixed `algorithms` list), `src/auth.ts:91` and `:111` (key picked by `kid` and checked against the algorithm) |
| 2 | `exp` / `iss` / `aud` validation | A-EXP, A-NOEXP, A-NBF, A-ISS, A-AUD, A-AUTH | `src/auth.ts:92-95` (`issuer`, `audience`, `requiredClaims: ["exp","sub"]`); `src/app.ts:80` and `src/auth.ts:150-152` reject a missing or malformed Bearer header |
| 3 | Row-level authorization | A-IDOR-W, A-FILE, A-SPOOF, A-EMAILS | `src/policy.ts:36-48` (membership and instructor SQL guards), `src/projects-repo.ts:182-186`, `:236-238` and `:54-55`, `src/manuscript-files-repo.ts:59-68` |
| 4 | Field and file encryption with an env key | A-ENC, A-INTEG | `src/field-crypto.ts:49-55` (AES-256-GCM, random nonce, `ENC1` prefix) and `:58-73` (decrypt, tag check), `src/storage.ts:79` and `:102-106` |
| 5 | Input validation | A-UPLOAD, A-REDOS, A-LOST, A-DOS | `src/validation.ts:24-37` and `:48` (linear e-mail check instead of a backtracking regex), `:82` (`revision_version` required), `:114` and `:168` (page limits), `src/routes/manuscript-files.ts:29`, `:117-121` and `:132` (size cap and file-type check) |

**Why these work.** The naive build trusts any request: it has no token check, so every JWT attack returns 200 and `A-AUTH` succeeds even with no token at all. In the secure build, control 1 and 2 are a single `jwtVerify` call that pins the algorithm list, issuer, audience and required claims, so each forged or expired token fails the same way. This is also why all nine bad-token attacks return an identical 401: the evidence cannot tell which check fired, so the `file:line` shows which check should apply. Control 3 moves ownership into the SQL itself (`memberOrAdminSql`, `downloadSql`), so a request that fails the membership test returns no row rather than relying on a handler remembering to check. Control 4 encrypts files with AES-256-GCM using a key from the environment, which gives both confidentiality (`A-ENC`) and tamper detection (`A-INTEG`) because decryption fails if any byte changes. Control 5 replaces an unbounded regex and open-ended parameters with explicit limits, which turns the 8.9 second `A-REDOS` stall into a 4 ms 400 and stops the oversized upload and deep paging.

## 5. Anomalies / limitations

- **`A-IDOR-R` (intended read).** The test matrix expected 403 when bob reads alice's project, but Domain 1 lets any authenticated user read project profiles and artifact metadata (`src/policy.ts:14`). The secure app returns 200 without member e-mails, which is correct. `RESULTS.json` keeps the raw verdict `EXPLOITED`, so the table above relabels it. The authorization proof is `A-FILE`, `A-EMAILS` and `A-IDOR-W`.
- **`A-LOST` (400 vs 409).** The secure app answers 400 when `revision_version` is missing and 409 only when the version is stale. Both are reported as separate results, and both block the silent overwrite that the naive build allows.
- **`A-INTEG` (GCM before SHA-256).** Flipping a stored byte makes the AES-GCM authentication tag fail first, so the plaintext SHA-256 re-check is never reached. It remains defense in depth and was not exercised. The refusal is a generic 500 (`file_integrity_failed`) with no stack trace or path in the body or the container logs.
- **`A-DOS` (naive partly capped, rate limiting untested).** The naive app is not fully unbounded: it already caps `page_size` at 100, `keyword` at 200 characters, `page` at 1,000,000 and uploads at 50 MiB. It failed on the deep page offset and on the 11 MiB upload, which sits under its own cap. Rate limiting and connection limits were not tested.
- **ZAP not reaching the API.** The spider found no links on a JSON service, so the first scans covered three paths. The API-targeted pass fixed that coverage, and no OpenAPI spec exists for `zap-api-scan.py`.
- **Other limits.** Each attack ran once on the date above, so timing numbers (`A-REDOS`) are single measurements. Tokens must be re-minted because they last one hour. The session exports in `.ai_logs/pa4/` have not been saved yet.

## 6. Appendix

**`dast-evidence/`**: `RESULTS.json` and one `<attack-id>.txt` per attack in each of `naive/` and `secure/`.

**`dast-scan-results/zap/`**: `ZAP_SUMMARY.md`, and in each of `naive/` and `secure/`: `baseline.{json,html,md}`, `baseline.requests.tsv`, `baseline-api.{json,html,md}` and `baseline-api.requests.tsv`. `secure/` also has `baseline-authed.{json,html,md}` and `baseline-authed.requests.tsv`.

**Other files**: [ENVIRONMENT_FACTS.md](ENVIRONMENT_FACTS.md), [exploit-validation-log.md](exploit-validation-log.md), `dast/pa4-dast-fuzzer.ts`, `dast/mint-tokens.sh`, `dast/docker-compose.{naive,secure}.override.yml`, [docs/PA4_DAST_Run_Order_and_Prompts.md](docs/PA4_DAST_Run_Order_and_Prompts.md).

**AI session exports**: `.ai_logs/pa4/` (empty until `/export` is run in each Claude Code session); task log at `.ai_logs/agent_task_log.md`.
