## 2026-11-16 — Scaffold functional-codebase

- Prompt summary: read docs/master-spec-domain1.md, scaffold Express 5 + TypeScript service with /health, pg DB module, mock-data copy, Dockerfile, docker-compose, .env.example, one health test.
- Files changed: functional-codebase/{package.json, package-lock.json, tsconfig.json, tsconfig.build.json, vitest.config.ts, src/app.ts, src/server.ts, src/db.ts, tests/health.test.ts, Dockerfile, docker-compose.yml, .env.example, .dockerignore, .gitignore, mock-data/\*.json (6 files, copied unchanged)}
- Commands run: npm install (deps + devDeps), npm run typecheck, npm test, npm run build, npm run test:coverage, docker compose config -q
- Results: typecheck OK; 1/1 test passed; build OK; compose config valid. Coverage 23.5% (only app.ts exercised; server.ts/db.ts untested yet). Docker image build and `compose up` not run.

## 2026-11-16 — Database schema, migrations, seed

- Prompt summary: design/implement PostgreSQL schema (projects, members, academic units, 3 artifact types), startup/npm migrations, seed script from mock-data, README docs, real-DB tests.
- Files changed: functional-codebase/{migrations/001_projects_and_units.sql, migrations/002_artifacts.sql, src/migrate.ts, src/seed.ts, src/cli.ts, src/server.ts (run migrations on startup), package.json (migrate, seed scripts), Dockerfile (copy migrations), docker-compose.yml (publish db port 127.0.0.1:5432), tests/helpers.ts, tests/migrations.test.ts, tests/seed.test.ts, README.md}
- Commands run: open -a Docker; docker compose up -d db; npm run typecheck; npm test (with DATABASE_URL); npm run migrate; npm run seed (x2); npm run build; server start check + curl /health; psql query via docker compose exec.
- Results: typecheck OK; 3 test files / 10 tests passed against postgres:16-alpine; migrate applied 2 files; seed inserted 6 units + 1 project, rerun inserted 0; server applied migrations on boot and /health returned ok.
- Notes: seed-projects.json contains 1 project (task prompt said 2). Initial header lines in new files were malformed by a shell helper and were fixed before the passing run.

## 2026-11-16 — Project endpoints (CRUD + search)

- Prompt summary: implement POST/GET/PUT/DELETE /api/v1/projects with members + unit links, multi-parameter search (keyword, dates, lab/program/dept/course, has_artifact_type, paging, sort), 404s, Supertest integration tests.
- Files changed: functional-codebase/{src/app.ts (createApp factory, routes, error handlers), src/errors.ts, src/validation.ts, src/projects-repo.ts, src/routes/projects.ts, src/storage.ts, tests/projects.test.ts, README.md, package.json + package-lock.json (added zod)}
- Commands run: npm install zod; npm run typecheck; npm test (DATABASE_URL set, db container from docker compose); npm run test:coverage; npm run build.
- Results: typecheck OK; 4 test files / 32 tests passed (22 new: create, read, update, delete, 11 search tests incl. keyword/unit/artifact-type/date/combined/sort/paging/validation); build OK.
- Notes: has_artifact_type with a list requires ALL types (documented). dept_id treated as alias of program_id. PUT is a full replacement. Artifacts in tests are inserted by SQL since artifact endpoints are not built yet.

## 2026-11-16 — Artifact endpoints

- Prompt summary: implement artifact routes (grouped list, POST/GET list per type, GET/PUT/DELETE one) for manuscripts/videos/repositories; repository enrichment from mock git host; Supertest tests for every route and type.
- Files changed: functional-codebase/{src/git-mock.ts, src/artifacts-repo.ts, src/routes/artifacts.ts, src/validation.ts (artifact schemas, shared UUID_RE), src/routes/projects.ts (import UUID_RE), src/app.ts (mount artifacts router), tests/artifacts.test.ts, tests/git-mock.test.ts, README.md}
- Commands run: npm run typecheck; npm test (DATABASE_URL set); npm run test:coverage; npm run build.
- Results: typecheck OK; 6 test files / 60 tests passed (28 new); build OK; total coverage ~90%.
- Notes: file_size_bytes is returned as a number (cast from BIGINT). Future manuscripts `/download` route must be registered before `/:artifact_type/:artifact_id` or it will be shadowed by it.

## 2026-11-16 — Manuscript file handling

- Prompt summary: manuscript file upload (multipart, field "file", stored under FILE_STORAGE_DIR, name/size/SHA-256 saved), download with original name, delete file, zip of all project manuscripts with /download matched before /{artifact_id}; Supertest tests with two sample files + hash checks + zip + delete.
- Files changed: functional-codebase/{src/storage.ts (UPLOAD_DIR renamed FILE_STORAGE_DIR, hashing, safe path resolving, empty-folder cleanup), src/zip.ts, src/manuscript-files-repo.ts, src/routes/manuscript-files.ts, src/routes/params.ts (shared helpers), src/routes/artifacts.ts (uses shared helpers), src/errors.ts (headers-sent guard), src/app.ts (mount file router first), docker-compose.yml, README.md, tests/manuscript-files.test.ts, tests/artifacts.test.ts + tests/projects.test.ts (env var rename), package.json + lock (multer, @types/multer, fflate)}
- Commands run: npm install multer archiver (then removed archiver: audit flagged its readdir-glob dependency; replaced with fflate streaming zip); npm run typecheck; npm test (DATABASE_URL set); npm run test:coverage; npm run build; npm audit.
- Results: typecheck OK; 7 test files / 75 tests passed (15 new); build OK; npm audit: 0 vulnerabilities; coverage ~90%.
- Notes: .env.example NOT updated (read-deny rule on that file) — it still says UPLOAD_DIR and lacks MAX_UPLOAD_BYTES; needs a manual edit. A first typecheck run caught a wrong argument in one new test (delete with project id as 2nd arg), fixed before the final run.

## 2026-11-16 — Docker happy-path demo

- Prompt summary: run docker compose up --build, wait for /health, run a scripted curl demo (create project, one artifact per type, upload manuscript, search keyword+lab_id+has_artifact_type, zip download, delete project); save script and output; fix failures; bring stack down.
- Files changed: functional-codebase/scripts/happy-path-demo.sh (new), .ai_logs/happy-path-demo-output.txt (new)
- Commands run: docker compose up --build -d; ./scripts/happy-path-demo.sh (x2); docker compose exec api find /app/uploads; docker compose down
- Results: image built; /health ok; run 1 failed at step 2a (script bug: greedy sed picked a nested id as the project id -> 404; the app was correct). Fixed by anchoring the id regex; leftover project deleted via API. Run 2 passed all 8 steps (file SHA-256 matched, zip contained the file, delete 204 then 404, storage volume empty afterwards). Stack brought down (volumes kept).
- Notes: a fresh database has no academic units, so the demo runs `node dist/cli.js seed` inside the api container first (step 0b). The app does not seed on startup.

## 2026-11-16 — Point pipeline at functional-codebase

- Prompt summary: update devsecops.yml and sonar-project.properties to build/scan functional-codebase/ (postgres service + DATABASE_URL, coverage artifact, docker-build from the new folder, sonar paths/exclusions), keep Trivy/Semgrep, pinned SHAs and non-blocking behaviour; commit "AI: point pipeline at functional-codebase".
- Files changed: .github/workflows/devsecops.yml, sonar-project.properties, functional-codebase/vitest.config.ts (added lcov reporter)
- Commands run: ruby YAML parse of the workflow; sed rewrite tested on a copy of lcov.info; (in functional-codebase, DATABASE_URL set) npm ci, npm run typecheck, npm run test:coverage, npm run build, docker compose config -q, docker compose down.
- Results: workflow parses (5 jobs); typecheck OK; 75/75 tests passed; build OK; lcov.info generated; compose config valid. The GitHub Actions run itself was not executed (no push).
- Notes: vitest had no lcov reporter, so Sonar would have found no coverage; added it. lcov paths are relative to functional-codebase/, so the sonar job prefixes SF: lines with functional-codebase/. The Trivy fs job's `npm audit` still runs at the repo root (left as-is per instructions).

## 2026-11-23 — Remove macOS " 2" duplicate files

- Prompt summary: delete the " 2" duplicate files so the user can commit.
- Files changed: deleted 66 untracked " 2" duplicates (plus the `.github 2` and `src/routes 2` folders) across .ai_logs, docs, functional-codebase and pipeline-logs/pa2. No tracked file was removed (checked with git ls-files first).
- Commands run: find ... -exec rm -rf; npm run typecheck; npm test (DATABASE_URL set, db container); npm run build; docker compose down.
- Results: typecheck OK; 7 files / 75 tests pass in the working folder itself (previously failed because the duplicate migrations were applied); build OK. Nothing committed.

## 2026-12-01 - PA3 setup, baseline scan, prompt files
- Prompt summary: set up PA3 on existing branch pa3 (pa2 tag commit 92cb333, local and GitHub tag identical), build prompt files, mock issuer venv, baseline Semgrep scan.
- Files changed: prompt-architecture.md (hash filled), .ai_logs/pa3/{own,peer}-iter1-prompt.txt, pipeline-logs/pa3/** (baseline semgrep.json/txt, SEMGREP_COMMAND.txt), .gitignore (keys/, *.pem).
- Commands run: git rev-parse, git ls-remote, awk prompt extraction, shasum (1cb7cb07...b596 for both), python3 -m venv + pip install cryptography in ~/cs763-mock-token-issuer (keys already present, keygen skipped), docker run semgrep/semgrep with the 6 devsecops.yml configs.
- Test results: Semgrep baseline = 1 finding (265 rules, 38 files). functional-codebase/ untouched so typecheck/tests not re-run. Three Downloads files (cross_service_remediation_analysis.md, security_remediation_journal.md, PA3_Claude_Code_Playbook.md) could not be copied: macOS Operation not permitted.

## 2026-12-01 - PA3 iteration 2: Semgrep unsafe-formatstring in storage.ts
- Prompt summary: triage the one Semgrep finding from iteration 1 (src/storage.ts console.error format string) and fix it; re-run definition of done.
- Files changed: secure-codebase/src/storage.ts, secure-codebase/SECURITY_NOTES.md (Iteration 2 triage), secure-codebase/README.md (storage.ts line range 65-110).
- Commands run: npm run typecheck, npm test, npm run build (in secure-codebase).
- Test results: typecheck clean; 14 files, 186/186 tests pass (DB via docker-compose.test.yml with throw-away shell secrets); build clean. Full compose build + health not re-run (only log call arguments changed). Semgrep not re-run locally.

## 2026-12-01 - PA3 post-measured audit and final scans
- Prompt summary: after pa3-measured, audit secure-codebase against Section 2 and the 5 minimum requirements, fix gaps with tests, verify the README JWT / Authorization Reference, record final scans.
- Files changed: secure-codebase/README.md (params.ts range), secure-codebase/tests/readme-reference.test.ts (new), pipeline-logs/pa3/final/**.
- Commands run: typecheck, build, npm test with DB, docker compose up --build and down, semgrep (saved command), trivy fs and image via docker.
- Test results: 15 files, 216/216 tests pass; Semgrep 0 findings; Trivy fs 0 and image 0 (HIGH/CRITICAL). Sonar and the GitHub Actions run were not available here.

## 2026-12-03 - PA4 setup: dual-stack DAST targets and token set

- **Prompt summary:** Create branch pa4 from tag pa3, create DAST folders, run the naive and secure stacks side by side, seed them, mint valid and negative tokens, record environment facts, commit.
- **Files changed:** `.gitignore`; `dast/docker-compose.naive.override.yml`, `dast/docker-compose.secure.override.yml`, `dast/mint-tokens.sh`; `ENVIRONMENT_FACTS.md`; `.gitkeep` files in `dast-scan-results/`, `dast-evidence/`, `.ai_logs/pa4/`; this log. Git-ignored, not committed: `dast/.env.naive`, `dast/.env.secure`, `dast/tokens/`.
- **Commands run:** `git fetch --tags`, `git switch -c pa4 refs/tags/pa3`, `docker compose -p pa4-naive|pa4-secure ... up --build -d`, `... exec api node dist/cli.js seed`, `./dast/mint-tokens.sh`, `curl` health and auth checks, `npm ci`, `npm run typecheck`, `npm test`.
- **Test results:** typecheck exit 0; 7 test files, 75 tests passed (functional-codebase, run on a clean `git archive` copy with a throwaway Postgres 16). Both health checks 200; unauthenticated `GET /api/v1/projects` naive 200, secure 401; on secure 6 accept tokens gave 200 and 14 negative tokens gave 401.
- **Notes:** The in-place test run stalled and was stopped: files in `functional-codebase/node_modules` had been evicted to iCloud (macOS "dataless"). `git fetch --tags` refused to overwrite a local `pa2` tag that differs from origin (left as is). `docs/PA4_DAST_Run_Order_and_Prompts.md` was not found, so it was not copied or committed.

## 2026-12-03 - PA4 ZAP DAST scans (naive + secure)

- **Prompt summary:** Run ZAP baseline against both targets (plus an authenticated run on secure and an API scan if a spec exists), write ZAP_SUMMARY.md, commit results and summary only, fix no code.
- **Files changed:** `dast-scan-results/zap/` (3 report sets with request lists, `ZAP_SUMMARY.md`); this log.
- **Commands run:** `./dast/mint-tokens.sh`, spec endpoint checks with `curl`, `zap-baseline.py` x3 in `ghcr.io/zaproxy/zaproxy:stable` (commands in `ZAP_SUMMARY.md`), `npm run typecheck`, `npm test`.
- **Test results:** typecheck ok; 75 of 75 tests passed (clean copy of functional-codebase, unchanged). ZAP: 0 High, 0 Medium; naive 1 Low (X-Powered-By). Only `/`, `/robots.txt`, `/sitemap.xml` were reached; API scan skipped (no spec); Appendix B was not available.

## 2026-12-03 - PA4 custom DAST fuzzer and exploit evidence

- **Prompt summary:** Write a fuzzer that runs the PA3 attack matrix (HTTP and volume checks) against both stacks, save raw evidence and RESULTS.json, flag unexpected results, fix no code, commit.
- **Files changed:** `dast/pa4-dast-fuzzer.ts`; `dast-evidence/RESULTS.json` and 22 evidence files per target; this log.
- **Commands run:** `./dast/mint-tokens.sh`, `node --experimental-strip-types --no-warnings dast/pa4-dast-fuzzer.ts`, `tsc --noEmit` on the script, `npm run typecheck`, `npm test`.
- **Test results:** typecheck ok; 75 of 75 tests passed (clean copy of functional-codebase, unchanged). Matrix: naive 22/22 EXPLOITED; secure 21 BLOCKED, 1 EXPLOITED by the matrix definition (A-IDOR-R: any authenticated user may read profiles and metadata, by PA3 design).
- **Notes:** First run reported A-REDOS naive as an error: the script's /health probe reused a pooled connection; fixed and the whole matrix rerun. Destructive attacks use throwaway projects instead of seed project 1.

## 2026-12-03 - PA4 exploit validation log (draft)

- **Prompt summary:** Draft exploit-validation-log.md: AI usage log first page, summary table, one PoC section per attack with curl commands, observed evidence and defending file:line; commit.
- **Files changed:** `exploit-validation-log.md`; this log.
- **Commands run:** a generator script (copies observed blocks from `dast-evidence/`), a script that ran the log's curl commands against both stacks, evidence-line and token checks, `npm run typecheck`, `npm test`.
- **Test results:** command status codes matched the evidence for 22 of 22 attacks on both targets; every observed line found in its evidence file; no full token in the log; typecheck ok and 75 of 75 tests passed (functional-codebase unchanged).
- **Notes:** `docs/PA4_DAST_Run_Order_and_Prompts.md` (Appendix E) was not available; the AI usage page uses stand-in headings. Items marked [confirm] are for the student.

## 2026-12-03 - PA4 pre-submission fixes and ZAP API-targeted pass

- **Prompt summary:** Remove human-contribution claims the student did not perform, resolve placeholders, correct overclaims (A-IDOR-R, A-LOST, A-INTEG, A-DOS), run an API-targeted ZAP pass, commit the task log.
- **Files changed:** `exploit-validation-log.md`; `dast-scan-results/zap/` (`baseline-api.*` per target, `ZAP_SUMMARY.md`); this log.
- **Commands run:** log edit scripts, the log's curl commands against both stacks, `./dast/mint-tokens.sh`, `zap-baseline.py` with a URL hook on both targets, `npm run typecheck`, `npm test`.
- **Test results:** log command status codes matched the evidence on both targets; ZAP API pass: 0 High, 0 Medium, naive 3 Low, secure 0 Low; typecheck ok and 75 of 75 tests passed (functional-codebase unchanged).
- **Notes:** The student set the split (80% AI / 20% human), confirmed the counts and CWE numbers, and stated they checked the evidence themselves. Still open: the PA4 playbook is not in `docs/`; session exports are not yet in `.ai_logs/pa4/`.

## 2026-12-05: PA4 playbook added to docs/

- Prompt summary: save the pasted "Run Order & Prompts" playbook (v7) as markdown.
- Files changed: docs/PA4_DAST_Run_Order_and_Prompts.md (new, verbatim from the paste), exploit-validation-log.md (template note), .ai_logs/agent_task_log.md.
- Commands run: extraction of the pasted text from the session transcript; comparison of its prompts and results with the transcript and dast-evidence/RESULTS.json; npm run typecheck and npm test in a clean scratchpad copy of functional-codebase/. The prompts inside the playbook were not executed.
- Test results: typecheck ok; 75/75 tests passed.
- Open items: the Step 1, 3 and 4 prompt text in the playbook differs from what was run; it has no Appendix A, B or E; A-EMAILS status and the ZAP limitation paragraph are out of date; .ai_logs/pa4/ is still empty.

## 2026-12-05: PA4 final report

- Prompt summary: draft Final-report.md (AI usage log, exec summary, methodology, findings tables, defense analysis, anomalies, appendix); then fill the analysis paragraphs and contribution fields from the user's answers (80% AI / 20% human; neutral voice).
- Files changed: Final-report.md (new), .ai_logs/agent_task_log.md.
- Commands run: reads of RESULTS.json, ZAP_SUMMARY.md, exploit-validation-log.md and secure-codebase/src line ranges; docker, node versions; typecheck and tests in a clean scratchpad copy of functional-codebase/.
- Test results: typecheck ok; 75/75 tests passed (application code unchanged).
- Open items: .ai_logs/pa4/ session exports not saved yet; Appendix E template not available; playbook prompt corrections still pending.

## 2026-12-07: PA4 release pre-flight and demo notes

- Prompt summary: pre-flight check, ignore the local demo notes, stop both stacks, publish the pa4 tagged release, write the uncommitted live-demo runbook.
- Files changed: .gitignore, .ai_logs/agent_task_log.md; DEMO_SCRIPT.md (local only, git-ignored).
- Commands run: git status, commit and branch checks; docker compose down and up for both stacks; a rehearsal of the demo commands; npm run typecheck and npm test in a clean scratchpad copy of functional-codebase/.
- Test results: the five demo attacks behaved as documented on both stacks; typecheck ok; 75/75 tests passed.
- Open items: release NOT published (no merge, push or tag). Final-report.pdf does not exist (only Final-report.md); gh is not installed; .ai_logs/pa4/ holds only .gitkeep.

## 2026-12-07: PA4 final report rewrite

- Prompt summary: replace Final-report.md with the user's recommended draft, verified against the evidence, ZAP files, security notes, README reference table and environment facts; do not commit.
- Files changed: Final-report.md, .ai_logs/agent_task_log.md (not committed).
- Commands run: reads of RESULTS.json, ZAP JSON and summaries, secure-codebase/src line ranges, secure 401 evidence; claude, node, docker and compose version checks; typecheck and tests in a clean scratchpad copy of functional-codebase/.
- Test results: typecheck ok; 75/75 tests passed (application code unchanged).
- Open items: user to confirm the ~70% figure, the demo rehearsal statements and the "complete record" statement in the AI Usage Log; .ai_logs/pa4/ is still empty; Final-report.pdf not made yet.

## 2026-12-07: PA4 report AI Usage Log wording

- Prompt summary: set the AI contribution to ~50%, add that the student wrote sections 1, 4 and 5, repoint the AI history line to the v7 prompt architecture file; do not commit.
- Files changed: Final-report.md, .ai_logs/agent_task_log.md (not committed).
- Commands run: file presence check and diff. Typecheck and tests not rerun (documentation wording only; last run today: typecheck ok, 75/75).
- Test results: none run for this edit.
- Open items: docs/PA4_Prompt_Architecture_and_Run_Order_v7.md is not present, so its edit was skipped and the report points to a missing file.

## 2026-12-07: PA4 report appendix AI log path

- Prompt summary: point the last appendix bullet of Final-report.md to the v7 prompt architecture file; do not commit.
- Files changed: Final-report.md, .ai_logs/agent_task_log.md (not committed).
- Commands run: search for the line and a docs/ listing. Typecheck and tests not rerun (one documentation line).
- Test results: none run for this edit.
- Open items: docs/PA4_Prompt_Architecture_and_Run_Order_v7.md is still not present.

## 2026-12-07: PA4 release finish attempt (stopped at PDF step)

- Prompt summary: check the report for blanks, build the PDF with pandoc/latex, commit, stop stacks, merge, tag and push without gh.
- Files changed: .ai_logs/agent_task_log.md (not committed).
- Commands run: placeholder scan of Final-report.md; docker run pandoc/latex; search for the v7 file; docker ps.
- Test results: no tests run (no code change). No blanks found; the pandoc/latex image has no linux/arm64 build, so no PDF was made.
- Open items: no commit, merge, tag or push. Final-report.pdf and docs/PA4_Prompt_Architecture_and_Run_Order_v7.md do not exist.
