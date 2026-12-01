# PA3 own repo - measured iteration 1 summary

- **Date:** 2026-12-01
- **Branch / HEAD:** pa3 / dfd4f80 (agent's last commit)
- **Agent stop reason:** normal completion ("done", ~22 min, single session). The final report lists no unfinished security items. It did not append to `.ai_logs/agent_task_log.md` because its rules forbade edits outside secure-codebase/. Session export: `.ai_logs/pa3/own-iter1-session.md` (checked: no tokens, PEM blocks or keys found, nothing redacted).

## Build and tests (secure-codebase/)
| Check | Result |
| :-- | :-- |
| `npm ci` | ok |
| `npm run typecheck` | pass (rc 0) |
| `npm test` with no `DATABASE_URL` (as first run, `tests.txt`) | 10 of 14 files fail at setup, 27 passed / 159 skipped. Cause: DB tests need Postgres, which the README documents. Not a code defect. |
| `npm test` with README DB setup (`tests-with-db.txt`) | **14/14 files, 186/186 tests pass** |

## Docker Compose (`docker.txt`)
Built from the README with secrets passed via shell env (no .env file written; throwaway POSTGRES_PASSWORD and FIELD_ENCRYPTION_KEY, public key from the mock issuer). `/health` returned 200 `{"status":"ok"}`; `/api/v1/projects` without a token returned 401; `down -v` clean. Result: **pass**.

## Scanners vs baseline (functional-codebase)
| Tool | Baseline | Iteration 1 |
| :-- | :-- | :-- |
| Semgrep (6 configs, 265 rules) | 1 finding (unsafe-formatstring, storage.ts:55) | 1 finding (same rule, secure-codebase/src/storage.ts:56). The agent classed it as a false positive (SECURITY_NOTES S1, SG-1) and left it. |
| SonarQube | n/a | not run: `SONAR_TOKEN` is not set in this shell |
| Trivy / CI DevSecOps | n/a | **not run**: `git push` was denied by the permission prompt, so no CI run exists to watch or download. Pending until the user pushes. |

## Open in-scope items per SECURITY_NOTES.md
All ledger rows (V1-V9, CWE-200, CWE-1389, CWE-703, T-S4, T-I6, T-T6) are marked Resolved. Documented limitations remain, none marked in scope: no global memory cap on parallel uploads, 401s not in the DB audit log, no token revocation, pre-change projects have no user_id members, CI test DB uses throwaway credentials, no before/after diff on admin project updates.

## Notes
- Empty/odd folders `secure-codebase/tests 2` and `node_modules 2` exist (untracked/empty); not touched.
- Nothing in secure-codebase/ or functional-codebase/ was edited during measurement.
