# PA3 peer repo - measured iteration 1 summary

- **Date:** 2026-12-01
- **Repo / branch / HEAD measured:** arastella625/cs763-resource-hub (local clone ~/cs763-resource-hub), branch pa3-peer, HEAD b2c3994, started from tag pa2 (2f20cdc)
- **Agent stop reason:** normal completion ("done", ~23 min, single session). Session export: `.ai_logs/pa3/peer-iter1-session.md` (checked: no tokens, PEM blocks or keys; the only matches were shell command lines with `$(openssl ...)` substitutions, nothing redacted).
- **Agent-reported skips:** optimistic concurrency (H5, tickets have no version field), uploads (V3, no uploads in this service), base-image CVEs S4/S5 (not in scope). It could not run CI. It ran Node 22 locally while the project targets Node 24.

## Build and tests (peer secure-codebase/)
| Check | Result |
| :-- | :-- |
| `npm ci` | ok |
| `npm test` (README: dev compose DB published on 127.0.0.1:5432, secrets via shell env) | **11/11 files, 191/191 tests pass** (`tests.txt`) |

## Docker Compose (`docker.txt`)
Built with a temporary throwaway `.env` (random Postgres password and FIELD_ENCRYPTION_KEY, public key from the mock issuer copied to a scratch folder). `GET /api/v1/health` returned 200 `{"status":"ok"}`; `/api/v1/tickets` without a token returned 401; `down -v` clean. The peer's original `.env` was moved aside and restored afterwards; the peer repo has no uncommitted changes. Result: **pass**.

## Semgrep (same six configs; output written outside the peer repo)
| Scan | Findings |
| :-- | :-- |
| Baseline (functional-codebase, 263 rules) | 1: dockerfile.security.missing-user (functional-codebase/Dockerfile:51) |
| Iteration 1 (secure-codebase, 535 rules) | 1: javascript.node-crypto.security.gcm-no-tag-length (secure-codebase/src/lib/crypto.ts:52) |

The baseline finding is gone (V6, `USER node`). One **new** finding appears in the agent's own encryption code: `createDecipheriv('aes-256-gcm', ...)` without an explicit `authTagLength`. The code does pass a 16-byte tag from `setAuthTag`, so exploitation is unlikely, but the scanner flags it as blocking and it is not in the agent's SECURITY_NOTES.md. The rule count differs between runs (263 vs 535) because the secure scan covers more files and rules.

## In-scope items (Section 3.4.b) per SECURITY_NOTES.md
| Item | Status |
| :-- | :-- |
| V1 CWE-306/290, V2 CWE-862, V3 CWE-200, V4 CWE-312, V5 CWE-209, V6 CWE-250 | Resolved |
| T1 Repudiation, T2 DoS, T3 Info disclosure | Resolved |

No in-scope item is open. Known limitations documented by the agent: base-image CVEs S4/S5, no token revocation, manual key rotation, IP limiter trusts socket address behind a proxy.

## Notes
- Nothing in the peer's secure-codebase/ or functional-codebase/ was edited during measurement.
- Sonar/Trivy are not used for the peer run.
