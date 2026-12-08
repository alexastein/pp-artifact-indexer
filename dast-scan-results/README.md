# DAST scan results

Dynamic testing of two builds of the Project Artifact & Repository Indexer:

| Target | Code | URL during the runs |
| :-- | :-- | :-- |
| naive (Phase 2) | `functional-codebase/` | `http://localhost:3001` |
| secure (Phase 3) | `secure-codebase/` | `http://localhost:3000` |

Two tools were used: OWASP ZAP (reports in this folder) and a custom API fuzzer (evidence in `../dast-evidence/`).

## OWASP ZAP reports (`zap/`)

ZAP 2.17.1, image `ghcr.io/zaproxy/zaproxy:stable`, script `zap-baseline.py` (spider and passive rules, no attack
traffic), run on 2026-12-03.

| Files in `zap/naive/` and `zap/secure/` | What was scanned |
| :-- | :-- |
| `baseline.{html,json,md}` | The base URL. The spider reached only `/`, `/robots.txt` and `/sitemap.xml`. |
| `baseline-api.{html,json,md}` | Four real `GET` endpoints under `/api/v1/` (the secure run sent a valid token). |
| `baseline-authed.{html,json,md}` (secure only) | The base URL with a valid token. |
| `*.requests.tsv` | The requests ZAP made, with status codes and whether a token was sent. |

**Result:** no High or Medium alerts on either target. Three Low alerts on the naive build are absent on the secure
build: `X-Powered-By` disclosure, missing `X-Content-Type-Options` and missing or invalid
`Cross-Origin-Resource-Policy`.

[`zap/ZAP_SUMMARY.md`](zap/ZAP_SUMMARY.md) has the alert counts, how to read them and the commands to repeat the scans.

**Limits:** passive rules do not test authentication or authorization. `zap-api-scan.py` was not run because neither
application serves an OpenAPI file.

## Fuzzer evidence (`../dast-evidence/`)

The attacks that matter for this assignment (forged tokens, access to another user's data, uploads, encryption at
rest) were run by [`../dast/pa4-dast-fuzzer.ts`](../dast/pa4-dast-fuzzer.ts) against both targets.

| Path | Content |
| :-- | :-- |
| [`../dast-evidence/RESULTS.json`](../dast-evidence/RESULTS.json) | Verdict, status codes and notes for each attack and target |
| `../dast-evidence/naive/<attack-id>.txt` | Raw requests and responses, naive build |
| `../dast-evidence/secure/<attack-id>.txt` | Raw requests and responses, secure build |

**Result:** 22 attacks. All 22 succeeded on the naive build. The secure build blocked 21. The other one, `A-IDOR-R`
(an authenticated read of a project profile), is allowed by the Domain 1 access rules; `RESULTS.json` still records its
raw verdict as `EXPLOITED`.

To run it again, from the repository root with both stacks up (see `../ENVIRONMENT_FACTS.md`):

```bash
./dast/mint-tokens.sh && node --experimental-strip-types --no-warnings dast/pa4-dast-fuzzer.ts
```

Run it only against these local test stacks: it changes and deletes data, and it overwrites the evidence files.

Step-by-step walk-throughs of each attack are in [`../exploit-validation-log.md`](../exploit-validation-log.md).

The `naive/` and `secure/` folders next to this file hold no reports.
