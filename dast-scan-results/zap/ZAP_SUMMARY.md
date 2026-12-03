# ZAP DAST summary (naive vs secure)

Run 2026-12-03 on branch `pa4` with ZAP 2.17.1 (`ghcr.io/zaproxy/zaproxy:stable`), `zap-baseline.py` (spider + passive rules,
no attack traffic). ZAP reached the apps through `host.docker.internal` (naive port 3001, secure port 3000).

## Headline

**No HIGH or MEDIUM alerts on either target, so there is no HIGH/MEDIUM win to claim.** The one difference above
Informational is a Low alert on naive that does not appear on secure: the `X-Powered-By: Express` header.

**These scans do not test the API.** Every scan requested only `/`, `/robots.txt` and `/sitemap.xml`; all answers were
4xx and no `/api/v1` endpoint was reached. A clean result here says nothing about authentication, authorization,
injection or file handling.

## Alerts

Counts are alert instances (the same path with and without a trailing slash counts twice).

| alert | risk | CWE | naive | secure | secure (alice token) |
| :-- | :-- | :-- | --: | --: | --: |
| Server Leaks Information via "X-Powered-By" HTTP Response Header Field(s) [10037] | Low | CWE-497 | 4 | 0 | 0 |
| Storable and Cacheable Content [10049] | Informational | CWE-524 | 4 | 0 | 0 |
| Non-Storable Content [10049] | Informational | CWE-524 | 0 | 4 | 4 |

All three have ZAP confidence "Medium".

## Reading the differences

- **X-Powered-By:** a real difference. The secure app calls `app.disable("x-powered-by")` (`secure-codebase/src/app.ts`).
- **Storable vs non-storable (rule 10049):** do not count this as a fix. ZAP's evidence for "non-storable" is the `401`
  status in the unauthenticated run and the `Authorization` request header in the authenticated run.

## Coverage per scan

| scan | requests answered | status | Bearer header sent | request list |
| :-- | :-- | :-- | :-- | :-- |
| naive `baseline` | `/`, `/robots.txt`, `/sitemap.xml` | 404 | no | `naive/baseline.requests.tsv` |
| secure `baseline` | same | 401 | no | `secure/baseline.requests.tsv` |
| secure `baseline-authed` | same | 404 | yes | `secure/baseline-authed.requests.tsv` |

The change from 401 to 404 shows that the replacer rule applied and alice's token was accepted.

## Not run

- **`zap-api-scan.py`:** skipped. No OpenAPI/Swagger file is tracked in the repo, and neither app serves one
  (`/openapi.json`, `/openapi.yaml`, `/api-docs`, `/swagger.json`, `/swagger-ui`, `/v3/api-docs`,
  `/api/v1/openapi.json`, `/api/v1/api-docs` gave 404 on naive and on secure with a token).
- **Appendix B:** the PA4 playbook was not available, so the replacer rule below uses ZAP's standard
  `replacer.full_list` options. Compare it with Appendix B.

## Commands

Run from an empty, writable folder `$WRK` (one per scan). Mint tokens first with `./dast/mint-tokens.sh`.

```bash
IMG=ghcr.io/zaproxy/zaproxy:stable
docker run --rm -v "$WRK":/zap/wrk:rw $IMG zap-baseline.py -t http://host.docker.internal:3001 -J baseline.json -r baseline.html -w baseline.md -I   # naive
docker run --rm -v "$WRK":/zap/wrk:rw $IMG zap-baseline.py -t http://host.docker.internal:3000 -J baseline.json -r baseline.html -w baseline.md -I   # secure

TOKEN=$(cat <repo>/dast/tokens/valid_alice.jwt); RF="-config replacer.full_list(0)"
docker run --rm -v "$WRK":/zap/wrk:rw $IMG zap-baseline.py -t http://host.docker.internal:3000 \
  -J baseline-authed.json -r baseline-authed.html -w baseline-authed.md -I \
  -z "$RF.description=auth $RF.enabled=true $RF.matchtype=REQ_HEADER $RF.matchstr=Authorization $RF.regex=false $RF.replacement='Bearer $TOKEN'"
```

The `*.requests.tsv` files came from a temporary `--hook` script (`zap_pre_shutdown`) that listed ZAP's message history
and recorded only whether a Bearer header was present. No token is stored in any file here.
