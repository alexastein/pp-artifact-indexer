# PA4 Technical Report — DAST Penetration Testing & Validation

**Student:** Alexa Stein\
**Course:** BU MET CS 763 — Secure Software Development (Fall 2, 2026)\
**Assignment:** Project Assignment 4 — Advanced DAST Penetration Testing, Validation & Synthesis\
**Domain:** PP Domain 1 — Project Artifact & Repository Indexer\
**Repository:** <https://github.com/alexastein/pp-artifact-indexer> (branch `pa4`, from tag `pa3`)\
**Date:** December 8, 2026
x

## AI Usage Log

- Conceptual AI contribution to this report: ~60%. Claude drafted the factual sections (methodology, findings, appendix); I wrote the analysis with Claude's help with final wording and reviewed and edited the rest. I defined the attack scope, mapped every attack to my own PA2/PA3 findings, directed and approved the runs, and rehearsed the live demonstration, and I am responsible for the contents of this report.
- My contribution (human effort): chose the 22-attack scope and mapped each attack to my confirmed PA3 CWEs/STRIDE threats and the five required controls; iterated the agent prompts for my Domain 1 endpoints, tokens and ports; drove the Claude Code sessions (opened Docker, approved each step); rehearsed the demo runbook end to end; wrote the analysis sections (§1, §4, §5) myself; reviewed and edited this report.
- Full AI history: the prompts I developed for each step and the reasoning behind them are in `docs/PA4_Prompt_Architecture_and_Run_Order_v7.md`, which I am submitting as my AI log.
- Commit labeling: `HYBRID:` by default, `HUMAN:` for work I did by hand, `AI:` only where a commit was >80% untouched agent output.

## 1. Executive summary

This report validates, at runtime, that the vulnerabilities in the naive (Phase 2) build of the Project Artifact & Repository Indexer are genuinely exploitable, and that my secure (Phase 3) build blocks them. I deployed both variations side by side in isolated Docker Compose stacks, scanned each with OWASP ZAP, and attacked each with the same payloads from a purpose-built, JWT-aware fuzzer. Across 22 attacks, the naive build was exploitable in every case, while the secure build blocked every attack that represents a real vulnerability. The one attack the secure build did not reject — an authenticated read of another user's project profile — is intended behavior under the Domain 1 access rules, and I confirmed that the sensitive operations gated behind authorization (file download and member-email exposure) remained blocked.

The headline result is that the remediation holds where it matters: authentication, row-level authorization, encryption at rest, and input validation all behaved as designed under live attack, not merely in static review. The most useful finding for me was that "it compiles and passes tests" and "it resists a live attacker" are different claims — several defenses (the AES-GCM authentication tag, the optimistic-concurrency check) fired in ways that only a runtime test could reveal, and a few of my original expectations about the naive build turned out to be too strong once I watched it respond.

## 2. Methodology

**Deployment.** Starting from tag `pa3` (commit `fb222b4`, the frozen, graded build containing both variations), I ran both applications at the same time in separate Docker Compose stacks with distinct project names and non-colliding ports, recorded in `ENVIRONMENT_FACTS.md`: the naive build (`functional-codebase/`, project `pa4-naive`) on `http://localhost:3001` and the secure build (`secure-codebase/`, project `pa4-secure`) on `http://localhost:3000`, each with its own PostgreSQL instance. The secure build received its `FIELD_ENCRYPTION_KEY` and the path of its public verification key through a git-ignored environment file, and the public key was mounted read-only; no private key was placed in the repository.

**Tools.**

- OWASP ZAP 2.17.1, run from the official Docker image `ghcr.io/zaproxy/zaproxy:stable` (digest `sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c`), using `zap-baseline.py` (spider and passive rules, no attack traffic) for black-box scanning and exported telemetry.
- A custom API fuzzer (`dast/pa4-dast-fuzzer.ts`, run on Node.js) for the authenticated, JWT-aware attacks a baseline scan does not perform. It fired each attack at both targets and wrote raw request/response evidence to `dast-evidence/` plus a machine-readable `RESULTS.json`. The two at-rest attacks (A-ENC, A-INTEG) work directly on the stored files in the container.
- A mock token issuer (RS256; `iss` = `http://localhost:9000`, `aud` = `cs763-api`) to mint the valid identities (alice, bob, carol) and the negative-token set.
- Stack: Node.js 22 / TypeScript / Express 5 / PostgreSQL 16.
- Versions: Node.js v22.17.1 (host); Docker 29.8.0 (build 88096ef); Docker Compose v5.5.1; Claude Code 2.1.334 (model `claude-sonnet-5-5`).
- This report is converted to PDF with the `pandoc/latex` Docker image.

**Why two tools.** ZAP gives breadth and standardized reports, but its baseline scan does not forge a JWT or judge whether one user may read another's record; the custom fuzzer supplies exactly that depth.

## 3. Empirical findings

All 22 attacks succeeded against the naive build. The secure build blocked 21; the exception is the intended authenticated read (A-IDOR-R, explained in §5).

| Attack                                                   | CWE / threat   | Naive                                        | Secure                                    |
| :------------------------------------------------------- | :------------- | :------------------------------------------- | :---------------------------------------- |
| A-AUTH (no token)                                        | CWE-306        | 200 + data                                   | 401                                       |
| A-EXP, A-NOEXP (expiry)                                  | CWE-613        | 200                                          | 401                                       |
| A-NBF, A-ISS, A-AUD (bad claims)                         | CWE-287        | 200                                          | 401                                       |
| A-NONE, A-CONF, A-WRONGK, A-TAMPER (bad signature / alg) | CWE-347        | 200                                          | 401                                       |
| A-IDOR-R (read another user's project)                   | CWE-639        | 200, with member e-mails                     | 200, no member e-mails (intended, see §5) |
| A-IDOR-W (write another user's project)                  | CWE-862        | PUT 200, DELETE 204                          | PUT 403, DELETE 403                       |
| A-FILE (download another user's manuscript)              | T-I6 / CWE-862 | file 200, zip 200                            | file 403, zip 403                         |
| A-SPOOF (add member via body e-mail)                     | T-S4           | PUT 200, member added                        | PUT 403, write 403                        |
| A-UPLOAD (non-PDF upload)                                | CWE-434        | 201, stored (3 of 3)                         | 415 (0 of 3 stored)                       |
| A-REDOS (pathological e-mail input)                      | CWE-1333       | 400 after 8917 ms; `/health` stalled 8619 ms | 400 after 4 ms; `/health` 7 ms            |
| A-LOST (concurrent update)                               | CWE-362        | silent overwrite (200, 200)                  | 400 (no version) / 409 (stale)            |
| A-EMAILS (member e-mails to outsiders)                   | CWE-359        | exposed to anonymous and bob                 | anonymous 401; bob 200 without e-mails    |
| A-HDR (framework fingerprint)                            | CWE-200        | `X-Powered-By` present                       | absent                                    |
| A-DOS (resource consumption)                             | CWE-770        | deep page 200; 11 MiB upload 201             | deep page 400; 11 MiB upload 413          |
| A-ENC (stored file confidentiality)                      | T-I6 / CWE-312 | plaintext on disk                            | `ENC1` ciphertext                         |
| A-INTEG (stored file tampering)                          | T-T6           | served corrupted file (200)                  | refused (500)                             |

**By category.**

- **Authentication / JWT.** The naive build ignores tokens entirely. The secure build returned the same 401 body for all ten authentication attacks, including `alg:none` and HS256 algorithm confusion. Separately, the environment setup check recorded 401 for all fourteen negative tokens.
- **Authorization / IDOR.** On the naive build, bob can read, modify, and download alice's project and files and add himself as a member through the request body. On the secure build the modify, download and self-add attempts return 403, because membership is derived from the token subject and enforced in the data-access query; the profile read is allowed by design.
- **Crypto at rest.** The naive build stores manuscript bytes as plaintext; the secure build stores `ENC1` ciphertext and refuses a tampered file.
- **Input validation / resource use.** The naive build accepts non-PDF uploads, a deep page offset, an 11 MiB upload and a ReDoS input. The secure build rejects them with 400, 413 or 415 and answers the ReDoS input in milliseconds.

**ZAP results (and their limit).** ZAP found no High or Medium alerts on either target. On its own, ZAP's spider found no links to follow on a pure JSON API, so the first baseline scan only touched `/`, `/robots.txt` and `/sitemap.xml`. A second, API-targeted pass fed ZAP four real `GET` URLs under `/api/v1/` (all answered 200 on both targets; the secure run carried alice's token). Counts are alert instances.

| Alert (pass)                                                 | Risk          | CWE     | Naive | Secure |
| :----------------------------------------------------------- | :------------ | :------ | ----: | -----: |
| X-Powered-By header leak (first)                             | Low           | CWE-497 |     4 |      0 |
| Storable and cacheable content (first)                       | Informational | CWE-524 |     4 |      0 |
| Non-storable content (first)                                 | Informational | CWE-524 |     0 |      4 |
| X-Powered-By header leak (API)                               | Low           | CWE-497 |     4 |      0 |
| Cross-Origin-Resource-Policy header missing or invalid (API) | Low           | CWE-693 |     4 |      0 |
| X-Content-Type-Options header missing (API)                  | Low           | CWE-693 |     4 |      0 |
| Storable and cacheable content (API)                         | Informational | CWE-524 |     5 |      0 |
| Non-storable content (API)                                   | Informational | CWE-524 |     0 |      1 |

The three Low alerts on the naive build are absent on the secure build, which disables `X-Powered-By` and sets the other two headers with `helmet()` (`secure-codebase/src/app.ts:50` and `:60`). The caching rows are an artifact of the 401 responses and the `Authorization` request header, not a security fix. ZAP's passive rules do not test authorization, so the real evidence of the remediation is the fuzzer.

## 4. Defense analysis — the five required controls

Each control was probed by specific attacks and is implemented in the secure build. File paths are relative to `secure-codebase/`.

1. **Asymmetric signature verification with an algorithm allowlist** (RS256 or ES256 only, configured as RS256 by default; rejects `none` and HS256). Probed by A-NONE, A-CONF, A-WRONGK and A-TAMPER.
   - `src/auth.ts:29-31` and `:60-114` (allowlist and verifier)
   - `src/config.ts:32-37` and `:50-114` (pinned algorithms and public key loading)
   - `src/auth.ts:139-162` and `src/app.ts:79-80` (middleware mounted before every API router; this is what A-AUTH probes)
2. **`exp` / `iss` / `aud` claim validation** (plus `nbf` and a required `sub`). Probed by A-EXP, A-NBF, A-ISS, A-AUD and A-NOEXP.
   - `src/auth.ts:79-102` and `:116-126`
3. **Row-level authorization on the primary resource.** Probed by A-IDOR-W, A-FILE, A-SPOOF and A-EMAILS; membership comes from the token subject and is enforced in the data-access query; a non-member's write or download receives 403.
   - `src/policy.ts:36-49` (SQL predicates)
   - `src/projects-repo.ts:41-72` and `:170-242` (e-mail masking, update and delete)
   - `src/artifacts-repo.ts:126-220` and `src/manuscript-files-repo.ts:29-183` (artifacts and files)
4. **Application-layer field encryption with the key from the environment.** Probed by A-ENC and A-INTEG; AES-256-GCM with `FIELD_ENCRYPTION_KEY`, versioned `ENC1` format, AAD bound to the artifact id.
   - `src/field-crypto.ts:11-76` (cipher)
   - `src/config.ts:116-132` (key loading)
   - `src/storage.ts:65-110` (encrypted write and verified read)
5. **Input validation on all write endpoints.** Probed by A-UPLOAD, A-LOST, A-DOS and A-REDOS; strict schemas, PDF magic-byte check, pagination caps, `revision_version`, and a linear-time e-mail check.
   - `src/validation.ts:16-96`, `:98-232` and `:235-288` (schemas and query limits)
   - `src/routes/manuscript-files.ts:105-157` (upload checks)

Taken together these defend in layers: authentication decides who is calling, authorization decides what they may touch, encryption protects the data at rest, and input validation keeps malformed or abusive requests out of the logic.

## 5. Anomalies and limitations

- **A-IDOR-R is intended behavior, not a vulnerability.** Domain 1 allows any authenticated user to read project profiles and artifact metadata, so bob's 200 on alice's project is correct. The read returns no member e-mails, and the restricted operations — download (A-FILE) and member e-mails (A-EMAILS) — remained blocked. `RESULTS.json` keeps the raw verdict `EXPLOITED` for this row because the test matrix expected 403.
- **A-LOST returns 400 before 409.** A `PUT` with no `revision_version` is rejected with 400; the 409 conflict appears only when two updates send the same version and the second is stale. I had expected a single 409; the two-step behavior is actually stricter.
- **A-INTEG is caught by the AES-GCM authentication tag, not the SHA-256 re-check.** Flipping a byte of the ciphertext fails the GCM tag before the plaintext SHA-256 check is reached. The refusal surfaced as a 500 (`file_integrity_failed`), which I note as a minor rough edge rather than a security gap.
- **The naive build is not fully unbounded on A-DOS.** It caps an oversized `page_size` and a very long keyword but accepted a deep offset and an 11 MiB upload; rate limiting was not tested.

**Testing limitations.** ZAP ran only passive baseline scans (`zap-api-scan.py` was not run because neither app serves an OpenAPI file), so it contributes little beyond the three response-header findings. The authorization tests used a small fixed set of identities, seed project 1 and throwaway projects, demonstrating the enforcement logic rather than exhaustively fuzzing every object id. Every rejected token gets the same 401 body, so the evidence cannot show which individual check rejected it. Tokens expire after one hour, so they are re-minted before each run.

## 6. Appendix — evidence index

- `dast-scan-results/zap/` — ZAP baseline reports (JSON/HTML/Markdown), request lists and `ZAP_SUMMARY.md`.
- `dast-evidence/naive/` and `dast-evidence/secure/` — raw per-attack captures.
- `dast-evidence/RESULTS.json` — machine-readable verdict per attack per target.
- `exploit-validation-log.md` — the 22 proof-of-concept walk-throughs.
- `ENVIRONMENT_FACTS.md` — targets, ports, start and stop commands, token set.
- `dast/` — the fuzzer, the token script and the Compose override files.
- `secure-codebase/SECURITY_NOTES.md` and the "JWT / Authorization Reference" table in `secure-codebase/README.md`.
- `docs/PA4_Prompt_Architecture_and_Run_Order_v7.md` — my AI log.
