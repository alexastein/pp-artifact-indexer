# PA4 Prompt Architecture & Run Order — **v7**
### Advanced DAST Penetration Testing, Validation & Synthesis
 
**Student:** Alexa Stein
**Course:** BU MET CS 763 — Secure Software Development (Fall 2, 2026)
**Assignment:** Project Assignment 4 (Week 6)
**Domain:** PP Domain 1 — Project Artifact & Repository Indexer
**Repository:** https://github.com/alexastein/pp-artifact-indexer (branch `pa4`, from tag `pa3`)
**Stack:** Node.js 22 / TypeScript / Express 5 / PostgreSQL 16 · Docker Compose
**Agent tool / model:** Claude Code 2.1.334 / `claude-sonnet-5-5` (same as PA2/PA3)
**Document version:** v7 — the consolidated prompt set actually run for PA4
**Date:** December 8, 2026
 
---
 
## AI Usage Log (mandatory first-page disclosure)
- **Conceptual AI contribution to this document: ~60%.** Claude (chat) drafted the prompt wording and the explanatory structure; I chose the scope, mapped every attack to my own PA2/PA3 findings, made the design decisions recorded below, corrected the prompts for my Domain 1 endpoints/tokens/ports, and ran and verified the sessions.
- **Summary of design-aid prompts:** I gave Claude my PA4 assignment text plus my PA3 `prompt-architecture.md`, `sast-triage-report.md` and `security-analysis.md`, and asked for (1) a dummy-proof, self-calibrating run order that deploys both the naive and secure variations and attacks them with OWASP ZAP + a custom JWT/injection fuzzer, and (2) an annotated record of each prompt and the reasoning behind it, which I built up as I questioned the assignment and iterated on the prompts to get them right for my domain.
- **Full AI history:** session exports in `./.ai_logs/pa4/`; this document is the full record of the prompts used and the reasoning behind each, so there is no separate chat link.
- **Commit labeling:** `HYBRID:` by default (collaborative human + AI), `HUMAN:` for work I did by hand, `AI:` only where a commit was >80% untouched agent output.
---
 
## 0. Testing philosophy (why the whole assignment is shaped this way)
PA3 produced two variations of the same service from one master blueprint: `functional-codebase/` (Phase 2 **Naive**, the original AI-generated code with its bugs) and `secure-codebase/` (Phase 3 **Secure**, my remediated build). PA4 is the **empirical proof** that the remediation works: deploy **both** into isolated local runtimes, fire the **same** attacks at each, and show every AI-generated bug is **exploitable on Naive** and **blocked on Secure**.
 
**Two complementary DAST techniques, by design:**
- **OWASP ZAP (automated, black-box)** gives breadth and exported telemetry, but a web scanner cannot forge a JWT or reason about row-level ownership.
- **A custom API fuzzer (targeted, authenticated)** supplies exactly what ZAP cannot: forged/expired/algorithm-confused tokens and object-level authorization tests. The rubric allows "OWASP ZAP *or* custom API fuzzers"; I use both so breadth and depth are each covered, and so the weakness of one is answered by the other.
Each prompt below is given as **Topic → Context → Design decisions → The prompt**. The prompts are the exact text handed to Claude Code; sessions are labeled 🛠 HELPER (my normal working session) because PA4 has no "measured-run" constraints (those applied only to PA3 code generation).
 
---
 
## STEP 1 — Setup & self-calibrating environment recon  🛠 HELPER
 
**Topic.** Reproducible, isolated runtime environments (Docker Compose) and attack fixtures (the JWT token set).
 
**Context.** PA4 requires both variations running live and in isolation. I branch from **tag `pa3`**, which is the frozen, graded artifact, so the code under test is provably the same code that was assessed. Both stacks must run *simultaneously* for a side-by-side comparison and the live demo.
 
**Design decisions (why this prompt is written this way).**
1. **Branch from the tag, not `main`.** `main` may have moved on; the tag guarantees I test the exact graded build.
2. **Self-calibrating recon → `ENVIRONMENT_FACTS.md`.** Rather than hard-code ports, I have the agent *read* each compose file, health endpoint and API base path and record them. This removes the most common "dummy" error (wrong port) and gives me a single source of truth for the demo.
3. **Run both stacks with distinct `-p` project names + override files**, never by editing the committed compose. This isolates containers/networks/volumes, avoids port collisions, and — importantly — leaves the graded files untouched.
4. **Secrets via git-ignored env only.** The secure app needs the issuer's *public* key and a `FIELD_ENCRYPTION_KEY`; the private key is never copied into the repo. This matches the PA3 secret-handling rule and keeps the submission clean.
5. **Mint a full token set, including forged/negative tokens, plus a re-mint script.** Forged tokens are the core instrument of JWT pen-testing, and tokens expire in one hour, so a repeatable mint step is required for honest results.
**The prompt:**
```
We are starting PA4 (DAST pen-testing & validation) in this repo. This is a HELPER session; there are no measured-run rules in PA4. Keep the repo's file-header + student-comment conventions, and prefix every commit "HYBRID: " (this is collaborative human+AI work).
 
1. git fetch --tags. Show me where tag pa3 and branch main point. Create branch pa4 from refs/tags/pa3 (if pa4 already exists, show where it points and stop). Confirm BOTH functional-codebase/ (Phase 2 Naive) and secure-codebase/ (Phase 3 Secure) exist at this commit.
2. Create folders: dast-scan-results/{naive,secure}, dast-scan-results/zap/{naive,secure}, dast-evidence/{naive,secure}, .ai_logs/pa4, dast/ (git-ignored override + env files). Add dast/.env*, dast/*.secret, *.pem and any keys/ to .gitignore.
3. RECON — read, do not guess. For EACH variation (functional-codebase = naive, secure-codebase = secure): find its docker-compose file and record the app service, db service, in-container port and published host ports; read its README/source for the real health endpoint and API base path; note required env vars (secure needs JWT key path, JWT_ISSUER, JWT_AUDIENCE, FIELD_ENCRYPTION_KEY; naive likely only DB). If functional-codebase has NO compose, generate a minimal one (app + Postgres) mirroring how PA2 ran, and commit "HYBRID: minimal compose for naive DAST target".
4. Bring up BOTH stacks SIMULTANEOUSLY with NO collisions, using override files + distinct -p project names in dast/ (do NOT edit committed compose): naive -> project pa4-naive, host port 3001; secure -> project pa4-secure, host port 3000; each Postgres on its own free host port. Secure secrets: mount ~/cs763-mock-token-issuer/keys/public.pem read-only, set JWT_ISSUER=http://localhost:9000, JWT_AUDIENCE=cs763-api, FIELD_ENCRYPTION_KEY=$(openssl rand -base64 32) via git-ignored dast/.env.secure (never copy a private key in). Seed each DB as PA3/PA2 did; poll each health endpoint until healthy.
5. Mint the attack token set into dast/tokens/ (git-ignored). Check `python ~/cs763-mock-token-issuer/mock_issuer.py --help` first. VALID: alice (student, member of seed project 1), bob (student, NOT a member), carol (faculty_instructor of project 1's lab, not a member). NEGATIVE: expired, not-yet-valid, wrong issuer, wrong audience, missing exp, alg "none", HS256-signed-with-the-public-key (algorithm confusion), signed by a different key pair, tampered payload, unknown kid. Write dast/tokens/INDEX.md mapping file -> defect, and a dast/mint-tokens.sh that re-mints the whole set (tokens last 1 hour).
6. Write ENVIRONMENT_FACTS.md (repo root): a table of variation | base URL | API base | health path | compose | override | app service | db service | project name, plus the exact up/seed/down commands and the token list. Verify from the host that both health endpoints are OK and that unauthenticated GET /api/v1/projects returns 200 on naive and 401 on secure.
7. Copy this playbook into docs/. Commit docs/logs/compose/override/gitignore only (NO secrets) as "HYBRID: PA4 setup, dual-stack bring-up, token set, environment facts" and give me a 6-line summary.
```
 
---
 
## STEP 2 — Automated DAST with OWASP ZAP (in Docker)  🛠 HELPER
 
**Topic.** Automated, black-box dynamic scanning and exported telemetry.
 
**Context.** The rubric asks for raw OWASP ZAP / fuzzing reports against both live targets. ZAP runs as a Docker image, exactly as PA3 ran Semgrep in Docker, so nothing installs on my machine and the run is reproducible by anyone.
 
**Design decisions.**
1. **ZAP in Docker** — reproducibility and parity with the PA3 toolchain.
2. **Baseline (passive) scan on both targets** — a fair, low-risk apples-to-apples comparison; passive rules flag headers/cookies/caching differences.
3. **Authenticated pass on the secure target** (valid Bearer via a ZAP *replacer* rule) so the scanner sees behind authentication rather than bouncing off 401s.
4. **Export JSON + HTML + Markdown** — JSON is the machine-readable telemetry deliverable; HTML/MD are human-readable for the report and demo.
5. **Honesty guardrail baked into the prompt.** I tell the agent not to fix code and to flag the known limitation (below) rather than present thin passive alerts as a security verdict.
**The prompt:**
```
Run OWASP ZAP against BOTH live targets from ENVIRONMENT_FACTS.md using ghcr.io/zaproxy/zaproxy:stable. Apps may listen on 127.0.0.1 only, so use host.docker.internal (or --network host) and confirm ZAP can reach each base URL first.
For EACH target: (1) zap-baseline.py -> JSON+HTML+MD into dast-scan-results/zap/<naive|secure>/; (2) if an OpenAPI/Swagger spec exists, zap-api-scan.py against it, else say so and skip; (3) SECURE only: a second baseline with alice's valid Bearer injected via a replacer rule (Appendix B), saved as baseline-authed.*.
Write dast-scan-results/zap/ZAP_SUMMARY.md: alert | risk | CWE | naive count | secure count, sorted by risk, calling out HIGH/MEDIUM present on naive and gone on secure. Do NOT fix code. Commit "HYBRID: PA4 ZAP DAST scans (naive + secure)".
```
 
**Documented limitation (reported honestly).** ZAP's spider finds no links on a pure JSON API, so a plain baseline only reaches `/`, `/robots.txt` and `/sitemap.xml`. Its passive alerts are therefore thin (the only real difference is that the secure build removes the `X-Powered-By` header; the "cacheable content" rows merely follow from the 401 + Authorization header and are **not** a fix). This is why Step 2b exists and why the custom fuzzer, not ZAP, carries the authorization and JWT evidence.
 
---
 
## STEP 2b — Point ZAP at real API URLs (recommended)  🛠 HELPER
 
**Topic.** Targeted DAST of a link-less JSON API.
 
**Context.** Because the spider discovers nothing, ZAP never inspects a real API response. Feeding it explicit, authenticated endpoint URLs lets its passive rules examine genuine 200s.
 
**Design decision.** This is a *clearly separate, labeled* pass — I do not blend it with the spider results, and I explicitly note it still does not test authorization (that is the fuzzer's job). The goal is credible ZAP evidence without overclaiming.
 
**The prompt:**
```
Run a SECOND, clearly-labelled ZAP pass that reaches the API. Build a URL list of real endpoints from ENVIRONMENT_FACTS.md + seed data: GET /api/v1/projects, GET /api/v1/projects/{seedId}, and its artifacts/manuscripts URLs. Feed that list to ZAP so the passive scanner sees the 200 responses; on SECURE include alice's valid Bearer via the Appendix B replacer. Save as baseline-api.* and add an "API-targeted pass" row set to ZAP_SUMMARY.md, noting ZAP passive rules still do NOT test authorization. Commit "HYBRID: PA4 ZAP API-targeted pass".
```
 
---
 
## STEP 3 — Custom API fuzzer & manual exploit matrix  🛠 HELPER
 
**Topic.** Active penetration testing: forged/expired/manipulated JWTs, object-level authorization (IDOR/BOLA), payload injection, upload abuse, ReDoS, optimistic-concurrency bypass, and at-rest confidentiality/integrity.
 
**Context.** This is the core of PA4. A scanner cannot craft a `none`/HS256-confusion token or decide whether *bob* may read *alice's* project. One script fires the same attack at both targets and records every raw request/response pair, so the evidence is reproducible and auditable.
 
**Design decisions.**
1. **One attack per confirmed PA3 finding.** The matrix maps 1:1 onto my PA3 scope — V1–V9, CWE-200, and STRIDE threats T-S4 / T-I6 / T-T6 — plus the 5 minimum required controls. That way PA4 *validates* exactly what PA3 claimed to fix, with no gaps and no padding.
2. **Same payloads to both targets, raw evidence + `RESULTS.json`.** Identical inputs make the naive-vs-secure delta the only variable; machine-readable results feed the report table directly.
3. **Volume-read checks for A-ENC and A-INTEG.** Encryption-at-rest and file integrity cannot be proven over HTTP, so these two read the stored bytes off the Docker volume directly.
4. **Throwaway, alice-owned projects for destructive attacks** (writes, deletes, uploads), deleted afterward, so the seed data stays clean and reads remain reproducible.
5. **Expected outcomes written in, with explicit "report the real behavior" instructions** for the four cases I anticipated could deviate (see the deviations appendix). I would rather document an honest surprise than force a result into the expected cell.
**The prompt:**
```
Write secure-codebase/scripts/pa4-dast-fuzzer.ts (or /dast/pa4-dast-fuzzer.ts) with the standard AI-contribution header. It reads ENVIRONMENT_FACTS.md (or NAIVE_BASE/SECURE_BASE) and dast/tokens/, runs the matrix below against BOTH targets, and writes per-attack raw evidence to dast-evidence/<naive|secure>/<attack-id>.txt (request with tokens truncated to first/last 6 chars, status, key headers, trimmed body) plus dast-evidence/RESULTS.json {attack_id, cwe_or_threat, target, expected, observed_status, verdict EXPLOITED|BLOCKED|N/A, note}. Re-mint tokens with ./dast/mint-tokens.sh first (they last 1 hour; a 401 from a merely-expired token proves nothing).
 
ATTACK MATRIX (expected = naive EXPLOITED, secure BLOCKED unless noted):
  A-AUTH  V1/CWE-306  GET /api/v1/projects, no Authorization header. secure=401.
  A-EXP A-NBF A-ISS A-AUD A-NOEXP  bad-claim tokens. secure=401 each.
  A-NONE A-CONF A-WRONGK A-TAMPER  bad-signature/alg tokens. secure=401 each.
  A-IDOR-R V2/CWE-639  bob (non-member) reads alice's project 1 + artifacts. NOTE: Domain 1 lets any authenticated user read project profiles/metadata, so a 200 WITHOUT member e-mails on secure is CORRECT (accepted design decision), not a vulnerability; A-FILE + A-EMAILS are the real authorization proof.
  A-IDOR-W V2/CWE-862  bob PUT/DELETE alice's project 1. secure=403.
  A-FILE  T-I6/V2  bob downloads alice's manuscript (single + zip). secure=403.
  A-SPOOF T-S4  add a member via free-text email in the body as a non-member. secure=ignored/403.
  A-UPLOAD V3/CWE-434  upload a non-PDF to manuscripts/{id}/file as a member. secure=415/400.
  A-REDOS V9/CWE-1333  pathological member-email regex input; measure time. secure=fast + 400.
  A-LOST  V5/CWE-362  record BOTH: (a) PUT with no revision_version -> secure=400; (b) two PUTs with the same version, second stale -> secure=409. Report separately.
  A-EMAILS V6/CWE-359  non-member GET project 1, check member emails. secure=masked/absent.
  A-HDR   CWE-200  check X-Powered-By. secure=absent.
  A-DOS   V4/CWE-770  record each sub-check (wildcard search, huge page_size, long keyword, deep offset, oversized upload) separately; note which naive actually caps vs lets through (it is NOT fully unbounded) and that rate limiting was NOT tested. secure=capped/400/413.
  A-ENC   T-I6/CWE-312  upload a manuscript to each app, read stored bytes off the volume. naive=plaintext; secure starts with "ENC1" and != plaintext.
  A-INTEG T-T6  flip one stored byte, then download. naive=serves corrupted; secure refuses. NOTE: on secure the AES-256-GCM auth tag fails FIRST (refused before the plaintext SHA-256 re-check is reached); confirm the refusal is a GENERIC error (no stack trace).
 
Print a compact table (attack | naive | secure). Do NOT fix code; record any deviation from "expected" in the note field and flag it. Commit "HYBRID: PA4 custom DAST fuzzer + exploit evidence".
```
 
---
 
## STEP 4 — `exploit-validation-log.md` (proof-of-concept walk-throughs)  🛠 HELPER → 👤 me
 
**Topic.** Reproducible PoC documentation: for each bug, the attack succeeding on naive and being blocked on secure.
 
**Context.** A required deliverable. It turns the raw evidence into a readable, defensible narrative that I can execute live during the demo.
 
**Design decisions.**
1. **Every line traces to an evidence file**; the agent flags anything it cannot confirm as "unverified" rather than invent a result. The log must be a record of what actually happened.
2. **Each PoC names the defending `file:line`** in `secure-codebase/`, so the log connects the runtime behavior to the specific control that stops it — this is what I explain out loud in the demo.
3. **Tokens truncated** to first/last 6 characters so no usable credential appears in a submitted document.
4. **The AI Usage Log's human-contribution bullets and percentages are left blank for me to complete**, and the prompt explicitly forbids the agent from asserting that I ran any command. This keeps the integrity record accurate — only I can attest to what I personally did.
**The prompt:**
```
Draft exploit-validation-log.md (repo root) with the mandatory AI Usage Log first page (Appendix E template). Leave the "My contribution (human effort)" bullets and all % and counts blank for me to fill in; do NOT assert that I personally ran any command or verification (those ran in the agent session); remind me to complete those blanks before commit (CLAUDE.md forbids unfinished markers in a submitted AI log).
Then one PoC per attack in RESULTS.json, in CWE/threat order: title (attack id + CWE/STRIDE); 1-2 sentence plain description; NAIVE (exact curl + observed result from dast-evidence/naive/<id>.txt, showing success); SECURE (same curl + result from dast-evidence/secure/<id>.txt — for A-IDOR-R state the 200 read is intended per Domain 1 and point to A-FILE/A-EMAILS); "Why it's blocked" = the file:line in secure-codebase/ (from README "JWT / Authorization Reference" + SECURITY_NOTES.md, verified against code; for token attacks note the file:line shows which check SHOULD apply, since every bad token returns the same 401). Truncate tokens; base every line on evidence; summary table at top. Commit "HYBRID: PA4 exploit validation log (draft)".
```
👤 I then read it end to end, fill in every blank in the AI Usage Log, make the human-effort bullets true to what I personally did, and commit `HYBRID: PA4 exploit validation log (reviewed)`.
 
---
 
## STEP 5 — Final report → PDF  🛠 HELPER draft → 👤 me
 
**Topic.** Empirical synthesis of the findings.
 
**Context.** The graded technical report. Claude drafts the factual scaffold from the evidence; **I write the analysis**, which is where the understanding is demonstrated.
 
**Design decisions.** Fixed section structure so findings are grouped by security category; an explicit **Anomalies / limitations** section so the deviations and the ZAP spider limitation are disclosed, not hidden; analysis paragraphs left for me to write in my own words; PDF via a Dockerized pandoc for reproducibility.
 
**The prompt:**
```
Draft Final-report.md (repo root) with the AI Usage Log first page (Appendix E); leave "My contribution", % and counts blank for me to fill in; do not assert I ran commands. Sections: 1) Executive summary (22/22 exploitable on naive; secure blocks every real vulnerability). 2) Methodology: dual-stack Docker Compose (cite ENVIRONMENT_FACTS.md), ZAP in Docker, custom fuzzer; tools + versions. 3) Empirical findings: master table from RESULTS.json + ZAP delta table, grouped by category, stating the ZAP spider limitation. 4) Defense analysis: the 5 minimum controls, each with the attack that probes it + the file:line that implements it. 5) Anomalies/limitations: A-IDOR-R (intended read), A-LOST (400 vs 409), A-INTEG (GCM before SHA-256), A-DOS (naive partially capped; rate limiting untested), ZAP not reaching the API. 6) Appendix: file list + link to .ai_logs/pa4. Leave the analysis/narrative paragraphs in sections 1, 4 and 5 for me to write in my own words. Commit "HYBRID: PA4 final report draft".
```
👤 I write the analysis paragraphs in my own words, set the numbers, commit `HYBRID: PA4 final report`, then convert to PDF:
```
docker run --rm -v "$PWD:/data" -w /data pandoc/latex Final-report.md -o Final-report.pdf
```
 
---
 
## STEP 6 — Tag, release & demo prep  🛠 HELPER + 👤 me
 
**Topic.** Release engineering and the 10-minute live demonstration.
 
**Context.** A tagged release gives one citable, reproducible artifact; the demo must run reliably in front of an audience.
 
**Design decisions.** Tag `pa4` + GitHub release listing the four deliverables; a `DEMO_SCRIPT.md` that re-mints tokens first and uses only clean BLOCKED-on-secure cases (A-AUTH, A-CONF, A-FILE, A-ENC, A-UPLOAD) — I deliberately keep A-IDOR-R *out* of the live run because its intended 200 needs a verbal explanation and would muddy the naive-vs-secure story.
 
**The prompt:**
```
Ensure everything is committed on pa4, INCLUDING the CLAUDE.md task-log entries for every session. Bring both stacks down. Merge pa4 into main (--no-ff), push, create annotated tag pa4 ("Project Assignment 4: DAST pen-testing and validation"), push it, and `gh release create pa4` with notes listing the four deliverables. Write DEMO_SCRIPT.md: re-mint tokens, the up commands, then 4-5 live attacks (A-AUTH, A-CONF, A-FILE, A-ENC, A-UPLOAD) showing naive-succeeds-then-secure-blocks, each with the curl + one sentence on the cryptographic/authz defense. Commit "HYBRID: PA4 release + demo script" and give me the release URL.
```
 
---
 
## Appendix — Empirical results actually observed (summary)
Recorded as I verified each result, so the deviations are documented honestly rather than smoothed over.
 
| Group | Naive | Secure |
|---|---|---|
| A-AUTH + 9 bad-token attacks | EXPLOITED (200) | BLOCKED (401) |
| A-IDOR-W, A-FILE, A-SPOOF | EXPLOITED | BLOCKED (403) |
| A-UPLOAD | EXPLOITED | BLOCKED (415) |
| A-REDOS | EXPLOITED (~8.9 s; /health stalled) | BLOCKED (400, ~4 ms) |
| A-LOST | EXPLOITED | BLOCKED (400 no-version / 409 stale) |
| A-EMAILS, A-HDR, A-DOS | EXPLOITED | BLOCKED (400 / 413 / header removed) |
| A-ENC | EXPLOITED (plaintext on disk) | BLOCKED (ENC1 ciphertext) |
| A-INTEG | EXPLOITED (served corrupted file) | BLOCKED (GCM auth-tag failure) |
| **A-IDOR-R** | EXPLOITED | **200 by design** — any authenticated user may read project metadata; download (A-FILE) and e-mails (A-EMAILS) remain blocked |
 
**Headline:** 22/22 attacks exploitable on Naive; Secure blocks every finding that represents a real vulnerability. The single non-blocked case (A-IDOR-R) is an accepted Domain 1 design decision, confirmed by A-FILE and A-EMAILS.
 
**Documented deviations from the expected matrix:**
- **A-IDOR-R** — intended read access, not a flaw (see above).
- **A-LOST** — secure returns **400** when `revision_version` is missing and **409** only on a genuinely stale version; reported as two separate results.
- **A-INTEG** — the AES-256-GCM authentication tag rejects a tampered stored file *before* the plaintext SHA-256 re-check is reached; both defend integrity, GCM fires first.
- **A-DOS** — the naive app is **not** fully unbounded (it caps an oversized `page_size` and a very long keyword); it failed on the deep offset and an 11 MiB upload. Rate limiting was not tested.
- **ZAP** — the spider reached no API endpoints on this JSON service; the API-targeted pass (Step 2b) and the custom fuzzer carry the real evidence.
## Appendix — AI logging mechanics
- **Commit prefixes:** `HYBRID:` default, `HUMAN:` for hand-only work, `AI:` only for >80% untouched agent output.
- **Script headers:** every generated script carries Tool / Prompt Summary / AI Contribution % / Human Modifications / Verification / Confidence.
- **Session exports:** `/export` from each Claude Code session into `./.ai_logs/pa4/`.
- **Each markdown deliverable** opens with the AI Usage Log shown on this document's first page.
