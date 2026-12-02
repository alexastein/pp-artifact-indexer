# PA3 peer repo - measured iteration 2 summary

- **Date:** 2026-12-01
- **Repo / branch / HEAD measured:** arastella625/cs763-resource-hub (local clone ~/cs763-resource-hub), branch pa3-peer, HEAD bcd1051 (started from tag pa2, 2f20cdc)
- **Agent stop reason:** normal completion ("done", ~2 min). Session export: `.ai_logs/pa3/peer-iter2-session.md` (no tokens, PEM blocks or keys found, nothing redacted).
- **What the agent changed (iteration 2):** fixed the one iteration-1 Semgrep finding (gcm-no-tag-length, crypto.ts:52) by passing `{ authTagLength: 16 }` to createCipheriv and createDecipheriv, added one regression test (it also passes without the fix, so the agent labels it coverage, not proof) and an "Iteration 2 triage" note in SECURITY_NOTES.md. Changed files: crypto.ts, encryption.test.ts, SECURITY_NOTES.md only. It did not re-run Semgrep or the Docker build itself, and left its test DB container running.

## Build and tests (peer secure-codebase/)
| Check | Result |
| :-- | :-- |
| `npm ci` | ok |
| `npm test` (README: dev compose DB on 127.0.0.1:5432, secrets via shell env) | **11/11 files, 192/192 tests pass** (`tests.txt`) |
| First attempt (`tests-first-attempt-stale-volume.txt`) | Failed with a misleading "No test files found": the agent's leftover DB volume held an old password. Environment issue, not a code defect; I removed the leftover container/volume and re-ran. |

## Docker Compose (`docker.txt`)
Temporary throwaway `.env` (restored afterwards), public key from the mock issuer. Health returned 200 `{"status":"ok"}`; `/api/v1/tickets` without a token returned 401; `down -v` clean. Result: **pass**. Peer repo has no uncommitted changes.

## Semgrep (same six configs, output written outside the peer repo)
| Scan | Findings |
| :-- | :-- |
| Baseline (functional-codebase) | 1 (Dockerfile missing-user) |
| Iteration 1 (secure-codebase) | 1 (gcm-no-tag-length, crypto.ts:52) |
| **Iteration 2 (secure-codebase, 535 rules, 58 files)** | **0** |

## In-scope items (Section 3.4.b) per SECURITY_NOTES.md
V1-V6 and T1-T3: all Resolved. None open. Documented limitations: base-image CVEs S4/S5, no token revocation, manual key rotation, IP limiter trusts socket address behind a proxy.

## Notes
- Nothing in the peer's code was edited during measurement. Sonar/Trivy are not used for the peer run.
