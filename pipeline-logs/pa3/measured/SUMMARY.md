# PA3 own repo - measured iteration 2 summary

- **Date:** 2026-12-01
- **Branch / HEAD measured:** pa3 / 660f127 (agent's commit "constant format strings in storage logging")
- **Agent stop reason:** normal completion ("done", ~2 min). It fixed the one iteration-1 Semgrep finding (unsafe-formatstring, storage.ts:56) by using constant log messages instead of suppressing it, and recorded it under "Iteration 2 triage" in SECURITY_NOTES.md. It did not re-run Docker or Semgrep itself. Session export: `.ai_logs/pa3/own-iter2-session.md` (it was written to the repo root; moved here; no tokens, PEM blocks or keys found, nothing redacted).

## Build and tests (secure-codebase/)
| Check | Result |
| :-- | :-- |
| `npm ci` | ok |
| `npm run typecheck` | pass (rc 0) |
| `npm test` with no `DATABASE_URL` | 10 of 14 files fail at setup, 27 passed / 159 skipped (DB tests need Postgres, per README; not a code defect) |
| `npm test` with README DB setup | **14/14 files, 186/186 tests pass** |

## Docker Compose (`docker.txt`)
Built from the README with throwaway secrets in shell env (no .env written). `/health` 200 `{"status":"ok"}`; no-token request to `/api/v1/projects` returned 401; `down -v` clean. Result: **pass**.

## Scanners vs baseline and iteration 1
| Tool | Baseline | Iteration 1 | Iteration 2 |
| :-- | :-- | :-- | :-- |
| Semgrep (6 configs, 265 rules) | 1 | 1 (storage.ts:56) | **0** |
| SonarQube | n/a | not run | not run: `SONAR_TOKEN` unset |
| Trivy / CI DevSecOps | n/a | not run | **not run**: `gh` is not installed and `git push` was not permitted in this session, so no CI artifacts were downloaded |

## Open in-scope items per SECURITY_NOTES.md
None. All ledger rows (V1-V9, CWE-200, CWE-1389, CWE-703, T-S4, T-I6, T-T6) remain Resolved; SG-1 is now fixed rather than left as a false positive. Only the documented known limitations remain (no global upload memory cap, 401s not in DB audit log, no token revocation, pre-change projects have no user_id members, CI test DB throwaway credentials, no before/after diff on admin updates).

## Notes
- Nothing in secure-codebase/ or functional-codebase/ was edited during measurement.
