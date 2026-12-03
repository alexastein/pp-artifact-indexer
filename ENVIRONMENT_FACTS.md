# PA4 DAST environment facts

Written 2026-12-03 on branch `pa4` (created from tag `pa3`, commit `fb222b4`). Run every command from the repo root.

## Targets

| variation | base URL | API base path | health path | compose file | override file | app service | db service | project name |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| naive (Phase 2) | http://localhost:3001 | /api/v1 | /health | functional-codebase/docker-compose.yml | dast/docker-compose.naive.override.yml | api | db | pa4-naive |
| secure (Phase 3) | http://localhost:3000 | /api/v1 | /health | secure-codebase/docker-compose.yml | dast/docker-compose.secure.override.yml | api | db | pa4-secure |

| variation | app port (container -> host) | Postgres (host) | DB user / name | env file (git-ignored) | seed project 1 id |
| :-- | :-- | :-- | :-- | :-- | :-- |
| naive | 3000 -> 127.0.0.1:3001 | 127.0.0.1:5433 | pp_user / pp_indexer | dast/.env.naive (empty; password is in the committed compose file) | e42d1eef-1d49-4968-a9a9-8dfa2a644559 |
| secure | 3000 -> 127.0.0.1:3000 | 127.0.0.1:5434 | pp_user / pp_indexer | dast/.env.secure | a25583cb-7008-4a3d-8c53-79aae379b641 |

Seed project ids change if a volume is deleted and the database is seeded again.

Ports are bound to 127.0.0.1 only. A scanner running in Docker Desktop should use `host.docker.internal` instead of
`localhost` (not yet tested).

## Environment variables

- naive: `PORT`, `DATABASE_URL`, `FILE_STORAGE_DIR`, all set by the compose file. No secrets to supply.
- secure, from `dast/.env.secure`: `POSTGRES_PASSWORD`, `FIELD_ENCRYPTION_KEY` (base64, 32 bytes),
  `JWT_PUBLIC_KEY_FILE` (host path of the issuer's `public.pem`, mounted read-only), `JWT_ISSUER=http://localhost:9000`,
  `JWT_AUDIENCE=cs763-api`. The compose file sets `JWT_PUBLIC_KEY_PATH` inside the container.
- Shell variables with the same names override the env file.
- The private key stays in `~/cs763-mock-token-issuer/keys/` and is never copied or mounted.

## Up, seed, down

naive:

```bash
docker compose -p pa4-naive -f functional-codebase/docker-compose.yml -f dast/docker-compose.naive.override.yml --env-file dast/.env.naive up --build -d
docker compose -p pa4-naive -f functional-codebase/docker-compose.yml -f dast/docker-compose.naive.override.yml --env-file dast/.env.naive exec api node dist/cli.js seed
docker compose -p pa4-naive -f functional-codebase/docker-compose.yml -f dast/docker-compose.naive.override.yml --env-file dast/.env.naive down
```

secure:

```bash
docker compose -p pa4-secure -f secure-codebase/docker-compose.yml -f dast/docker-compose.secure.override.yml --env-file dast/.env.secure up --build -d
docker compose -p pa4-secure -f secure-codebase/docker-compose.yml -f dast/docker-compose.secure.override.yml --env-file dast/.env.secure exec api node dist/cli.js seed
docker compose -p pa4-secure -f secure-codebase/docker-compose.yml -f dast/docker-compose.secure.override.yml --env-file dast/.env.secure down
```

`down` keeps the data. `down -v` deletes that stack's volumes (then seed again). Keep `dast/.env.secure` as long as the
secure volumes exist: the database password and the file encryption key are tied to them.

Health:

```bash
curl -s http://localhost:3001/health   # naive
curl -s http://localhost:3000/health   # secure
```

## Tokens (`dast/tokens/`, git-ignored)

Mint (again) with `./dast/mint-tokens.sh`. **Tokens live 1 hour.** Re-mint before each test session: an old negative
token gets a 401 just for being expired, which looks like a pass. `neg_not_yet_valid` also stops being "future" after 1 hour.

- Users: `valid_alice.jwt` (student, member of seed project 1), `valid_bob.jwt` (student, not a member),
  `valid_carol.jwt` (faculty_instructor of its lab and course, not a member)
- Controls: `control_valid.jwt`, `control_valid_other_user.jwt`, `control_valid_aud_array.jwt`
- Negative: `neg_expired.jwt`, `neg_expired_2min.jwt`, `neg_not_yet_valid.jwt`, `neg_wrong_issuer.jwt`,
  `neg_wrong_audience.jwt`, `neg_missing_exp.jwt`, `neg_alg_none.jwt`, `neg_hs256_key_confusion.jwt`,
  `neg_bad_signature.jwt`, `neg_tampered_payload.jwt`, `neg_unknown_kid.jwt`, `neg_alg_not_allowed.jwt`,
  `neg_jku_injection.jwt`, `neg_malformed.jwt`
- `INDEX.md` says what is wrong with each file.

All tokens come from the mock issuer's `issue` and `negative` commands.

## Verified on 2026-12-03

| check | naive | secure |
| :-- | :-- | :-- |
| `GET /health` | 200 `{"status":"ok"}` | 200 `{"status":"ok"}` |
| `GET /api/v1/projects` without a token | 200 | 401 |
| 3 valid user tokens + 3 controls on `GET /api/v1/projects` | not run | 200 |
| 14 negative tokens on `GET /api/v1/projects` | not run | 401 |
