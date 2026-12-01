<!--
Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
Prompt Summary: "PA3: README for the secured service: running locally, security model, JWT / Authorization Reference"
AI Contribution: 100% AI generated / 0% human refactored
Human Modifications: none yet
Verification: commands in "Running locally" were run against docker compose; line ranges checked against the committed code
Confidence: Medium
-->

# PP Domain 1 — Project Artifact & Repository Indexer (secure-codebase)

Express 5 + TypeScript + PostgreSQL 16. Requirements: `../docs/master-spec-domain1.md`.

This folder is the **remediated copy** of `../functional-codebase/` (PA2 baseline). It adds local JWT authentication,
row-level authorization, AES-256-GCM encryption of manuscript files and the fixes listed in
[`SECURITY_NOTES.md`](SECURITY_NOTES.md). Every API route needs a Bearer token except `GET /health`.

## Database schema

SQL migrations live in `migrations/` (applied in filename order, tracked in `schema_migrations`).

| Table | Purpose |
| :-- | :-- |
| `projects` | Master project record: UUID `id`, `title`, `description`, `created_at`, `updated_at`, `revision_version`. A trigger sets `revision_version` to 1 on insert and adds 1 (and refreshes `updated_at`) on every update. |
| `project_members` | Members of a project: `user_id` (the token `sub`, **this is what grants access**), `member_name`, `email`, `role` (`student`, `faculty`, `advisor`, `teaching_assistant`); the last three are descriptive only. Unique per (project, email) and per (project, user_id). "At least one member" is enforced by the API, not the DB. |
| `audit_log` | Append-only (triggers refuse UPDATE / DELETE / TRUNCATE): `created_at`, `request_id`, `sub`, `action`, `object_type`, `object_id`, `outcome` (`success`, `denied`, `failure`). Ids only, never tokens or file content. |
| `academic_units` | Labs, department programs and courses (`unit_type` = `lab` / `program` / `course`). Courses point to their program via `program_id`. Loaded from `mock-data`. |
| `project_academic_units` | Many-to-many link: a project belongs to one or more units. |
| `artifacts` | One row per artifact (UUID `id`, `project_id`, `artifact_type` = `manuscripts` / `videos` / `repositories`). |
| `manuscripts` | `title`, `abstract`, `authors[]`, `keywords[]`, `year`, optional `publisher`, and file info (`stored_file_path`, `original_file_name`, `file_size_bytes`, `file_sha256`). File columns are all NULL until a file is uploaded, then all must be set. |
| `videos` | `video_url`, `thumbnail_url`, `duration_seconds`, `description`. |
| `repositories` | `repo_url`, `target_branch`, `primary_tech_stack`, `total_commit_count`, `latest_commit_at`. |

Each of `manuscripts`, `videos`, `repositories` shares its primary key with `artifacts.id`; a composite foreign key
`(artifact_id, artifact_type)` stops a video row from pointing at a manuscript artifact. Deleting a project cascades to
its members, unit links and artifacts.

## Running migrations and seeding

```bash
npm run migrate    # apply pending migrations (needs DATABASE_URL)
npm run seed       # migrate, then load mock-data units + seed-projects.json (safe to re-run)
npm run reencrypt  # encrypt manuscript files written by the old, unencrypted version (needs FIELD_ENCRYPTION_KEY)
```

The server (`npm run dev` / `npm start` / the `api` container) also applies pending migrations on startup.
Set `RUN_MIGRATIONS=false` to skip that. In the built image use `node dist/cli.js migrate|seed|reencrypt`.

Seed notes: mock-data users are mapped to project roles (`CONTRIBUTOR` -> `student`, `CURATOR` -> `faculty`) and every
user has a token `sub` in `mock-data/users.json`. The seed project's members get that `sub` as `user_id`:
`alice` = member of seed project 1, `bob` = student who is **not** a member, `carol` = `faculty_instructor` of project 1's
lab and course but not a member (`mock-data/unit-instructors.json`). Projects stored before PA3 have no `user_id` rows,
so only an admin can change them until members are added.

## Running locally

Everything below is run from `secure-codebase/`. The token issuer is the separate mock issuer
(`~/cs763-mock-token-issuer`, kept **outside** this repo because its private key must never be committed).

**1. Create the signing keys and tokens with the mock issuer**

```bash
cd ~/cs763-mock-token-issuer
python3 -m venv .venv && source .venv/bin/activate && pip install cryptography   # once
python mock_issuer.py keygen                              # keys/private.pem, keys/public.pem, keys/jwks.json (RS256)
python mock_issuer.py issue --sub alice --roles student   # prints a signed JWT (alice: member of seed project 1)
python mock_issuer.py issue --sub bob   --roles student   # not a member
python mock_issuer.py issue --sub carol --roles faculty_instructor
python mock_issuer.py issue --sub root  --roles admin
```

**2. Environment variables** (copy `.env.example` to `.env`, which is git-ignored, and fill it in)

| Variable | Meaning |
| :-- | :-- |
| `JWT_PUBLIC_KEY_PATH` **or** `JWT_JWKS_PATH` | Exactly one: PEM public key or JWKS file, loaded once at startup (no network call). In compose, `JWT_PUBLIC_KEY_FILE` is the host path that is mounted read-only to `/run/secrets/jwt_public.pem`. |
| `JWT_ISSUER` | Required `iss`, e.g. `http://localhost:9000` (mock issuer default). |
| `JWT_AUDIENCE` | Required `aud`, e.g. `cs763-api` (mock issuer default). |
| `JWT_ALGORITHMS` | Optional, `RS256` (default) and/or `ES256`. Nothing else is accepted. |
| `FIELD_ENCRYPTION_KEY` | Required: base64 of exactly 32 random bytes (`openssl rand -base64 32`). |
| `DATABASE_URL`, `POSTGRES_PASSWORD` | Database connection; in compose the URL is built from `POSTGRES_PASSWORD`. |
| `FILE_STORAGE_DIR`, `MAX_UPLOAD_BYTES` (10 MB), `MAX_PROJECT_FILES` (25), `MAX_PROJECT_BYTES` (100 MB), `MAX_ZIP_BYTES` (100 MB) | Storage folder and limits. |
| `DB_STATEMENT_TIMEOUT_MS` (10 s), `SEARCH_TIMEOUT_MS` (5 s) | Query time boxes. |

The server **refuses to start** if the key, issuer, audience or encryption key is missing or invalid.

**3. Start the stack with Docker Compose**

```bash
cp .env.example .env     # then edit: POSTGRES_PASSWORD, FIELD_ENCRYPTION_KEY, JWT_PUBLIC_KEY_FILE
# or pass them from the shell instead of a file:
export POSTGRES_PASSWORD=$(openssl rand -hex 24) FIELD_ENCRYPTION_KEY=$(openssl rand -base64 32)
export JWT_PUBLIC_KEY_FILE=$HOME/cs763-mock-token-issuer/keys/public.pem

docker compose up --build -d
curl -fsS http://127.0.0.1:3000/health                     # {"status":"ok"}
docker compose exec api node dist/cli.js seed              # optional: academic units + seed project
```

Only port 3000 (on 127.0.0.1) is published; the database is not reachable from the host.

**4. Call the API with a token**

```bash
TOKEN=$(cd ~/cs763-mock-token-issuer && .venv/bin/python mock_issuer.py issue --sub alice --roles student)
curl -s -H "Authorization: Bearer $TOKEN" 'http://127.0.0.1:3000/api/v1/projects?page_size=5'
curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -X POST http://127.0.0.1:3000/api/v1/projects \
  -d '{"title":"My project","members":[{"name":"Alice","email":"alice@example.edu","role":"student"}],"unit_ids":["lab-sail"]}'
curl -s -F file=@paper.pdf -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:3000/api/v1/projects/<project_id>/artifacts/manuscripts/<artifact_id>/file
```

`scripts/auth-smoke.sh` runs a full allow/deny check (including the issuer's negative tokens) against the running stack.

## Tests

The DB tests run against a real PostgreSQL. Each test file creates its own temporary schema and drops it afterwards.
Tests create their own RSA key pairs, tokens and encryption keys at runtime: no key or token is committed.

```bash
docker compose -f docker-compose.yml -f docker-compose.test.yml up -d db   # publishes the DB on 127.0.0.1:5432 for tests only
export DATABASE_URL=postgres://pp_user:$POSTGRES_PASSWORD@127.0.0.1:5432/pp_indexer
npm ci && npm run typecheck && npm test      # or: npm run test:coverage ; npm run build
```

Without `DATABASE_URL` the DB tests fail with a message explaining this.

## Security model

| Caller | Read profiles, artifact metadata, search | Update / delete project, add / change / delete artifacts, upload / delete files | Download manuscript files (single + zip) | See member e-mails |
| :-- | :-- | :-- | :-- | :-- |
| any authenticated user | yes | no (403) | no (403) | no (name + role only) |
| member of the project (`project_members.user_id` = token `sub`) | yes | yes | yes | yes |
| `faculty_instructor` of the project's lab or course (`mock-data/unit-instructors.json`) | yes | no (403) | yes | no |
| `admin` | yes | yes | yes | yes |

- **Status codes:** no/invalid token = **401** (`WWW-Authenticate: Bearer error="invalid_token"`, generic body); authenticated but not allowed =
  **403** everywhere (reads are public, so 404 would hide nothing); unknown id = **404** (this includes path ids that are not UUIDs).
  A stale `revision_version` = **409**; non-PDF upload = **415**; too large = **413**; quota or rate limit = **429**.
- The caller is only ever the token's `sub`. Owner/creator/user ids in a body are rejected (unknown field), identity headers are ignored.
- The creator's `sub` is added as a member on create. A `PUT` may list members with a `user_id`; those entries then replace the
  access list. A `PUT` without any `user_id` keeps the existing access members, so a project never ends up with none.
- Manuscript files are encrypted with AES-256-GCM before they touch the disk (`ENC1` + nonce + ciphertext + tag, AAD =
  `manuscripts.file:<artifact id>`). SHA-256 is stored for the **plaintext** and re-checked after decryption on every download and zip entry.
  A bad tag, a moved ciphertext or a wrong hash gives 500 `file_integrity_failed` and no bytes.

## Project endpoints (`/api/v1/projects`)

Errors are JSON: `{"error": {"code", "message", "details"}}`. Unknown (or malformed) project ids return 404. All calls need a Bearer token; see the security model above for who may do what.

| Verb + path | What it does |
| :-- | :-- |
| `POST /api/v1/projects` | Create. Body: `title`, optional `description`, `members` (1+ of `{name, email, role, user_id?}`), `unit_ids` (1+ academic unit ids). Unknown fields are a 400. The caller becomes a member. Returns 201 with the full project. |
| `GET /api/v1/projects/{id}` | Project with `members`, `academic_units` and `artifact_counts`. Member `email` and `user_id` are only included for members and admin. |
| `PUT /api/v1/projects/{id}` | Members or admin only (403). Full replacement of title, description, members and units (same body as POST **plus the required `revision_version` you last read**; a stale value is a 409). Bumps `revision_version` and `updated_at`. |
| `DELETE /api/v1/projects/{id}` | Members or admin only (403). Deletes the project, its artifacts and stored manuscript files (only files under `FILE_STORAGE_DIR`). Returns 204. |
| `GET /api/v1/projects` | Search, see below. Returns `{items, page, page_size, total}`. |

Search is open to every authenticated caller and returns all projects. Queries run under a statement timeout. Query parameters (all optional, combined with AND):

- `keyword` (max 200 characters) — case-insensitive substring of the project title/description or of any manuscript title, abstract or keyword.
- `created_from`, `created_to` — `YYYY-MM-DD` or an ISO timestamp with a time zone. A date-only `created_to` includes that whole day (UTC).
- `lab_id`, `program_id` (alias `dept_id`), `course_id` — the project must be linked to that unit of that type.
- `has_artifact_type` — `manuscripts`, `videos`, `repositories`, or a comma-separated list; the project must have **all** listed types.
- `page` (default 1, max 1000), `page_size` (default 20, max 100), `sort` = `created_at` or `title`, optionally `:asc` / `:desc` (default `created_at:desc`; `title` alone means ascending).

## Artifact endpoints (`/api/v1/projects/{project_id}/artifacts`)

`{artifact_type}` is `manuscripts`, `videos` or `repositories` (anything else is 404). Unknown projects, artifacts,
an artifact of a different type, or an artifact that belongs to another project are all 404.

| Verb + path | What it does |
| :-- | :-- |
| `GET .../artifacts` | All artifacts of the project: `{project_id, manuscripts: [], videos: [], repositories: []}`. |
| `POST .../artifacts/{type}` | Members or admin only (403). Add metadata of that type. 201 with the artifact (own UUID). Unknown fields are a 400. |
| `GET .../artifacts/{type}` | `{project_id, artifact_type, total, items}`, oldest first. |
| `GET .../artifacts/{type}/{artifact_id}` | One artifact. |
| `PUT .../artifacts/{type}/{artifact_id}` | Members or admin only (403). Replaces the metadata fields (omitted optional fields are cleared). Refreshes `updated_at`. |
| `DELETE .../artifacts/{type}/{artifact_id}` | Members or admin only (403). 204. A manuscript's stored file is removed from disk too. |

Fields per type (required ones marked `*`):

- **manuscripts**: `title*`, `abstract`, `authors[]`, `keywords[]`, `year` (1900-2100), `publisher` (only if published).
  Responses also show `has_file`, `original_file_name`, `file_size_bytes`, `file_sha256`; these are set by the file
  upload endpoint, never by POST/PUT, and a PUT leaves them untouched. The server-side path is never exposed.
- **videos**: `video_url*`, `thumbnail_url`, `duration_seconds`, `description`.
- **repositories**: `repo_url*`, `target_branch`, `primary_tech_stack`, `total_commit_count`, `latest_commit_at`.
  If `repo_url` matches `mock-data/git-host-repos.json` (github.com / gitlab.com, case-insensitive, `.git` and trailing
  slash ignored), the missing `target_branch`, `primary_tech_stack` and `latest_commit_at` are filled from the mock.
  Values you send always win. With no match, `target_branch` defaults to `main`. This also applies on PUT.

URLs must be `http` or `https`.

## Manuscript files (`/api/v1/projects/{project_id}/artifacts/manuscripts/...`)

Files are **PDF only** (extension `.pdf` and `%PDF-` magic bytes, otherwise 415). They are encrypted and stored on disk under
`FILE_STORAGE_DIR` (default `./uploads`; the `manuscript_files` volume in `docker-compose.yml`) as
`<project_id>/<artifact_id>/<random id>`. The user's file name is only kept in the database.
Limits: `MAX_UPLOAD_BYTES` (default 10 MB) per file, `MAX_PROJECT_FILES` (25) and `MAX_PROJECT_BYTES` (100 MB) per project, `MAX_ZIP_BYTES` (100 MB) per zip.

| Verb + path | What it does |
| :-- | :-- |
| `POST .../manuscripts/{artifact_id}/file` | Members or admin only (403, checked before any byte is read). Upload as `multipart/form-data`, field name `file`. Saves original file name, size and SHA-256 (of the plaintext) on the manuscript and returns it (201). Uploading again replaces the old file. 400 if the file is missing or empty, 413 if too large, 415 if not a PDF, 429 above the project quota. |
| `GET .../manuscripts/{artifact_id}/file` | Members, instructors of the project's lab/course, or admin (403 otherwise). Decrypts, re-checks the SHA-256 and sends `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`. 404 if the manuscript has no file; 500 `file_integrity_failed` if the stored file was tampered with. |
| `DELETE .../manuscripts/{artifact_id}/file` | Members or admin only (403). Removes the file from disk and clears the file fields; the manuscript record stays. 204. |
| `GET .../manuscripts/download` | Same access as the single download. One zip with every manuscript file of the project (decrypted, each hash-checked before anything is sent), using each file's original name (duplicates become `name (2).pdf`). 404 if the project has no files, 413 above `MAX_ZIP_BYTES`. |

`/manuscripts/download` is registered before the generic `/{artifact_type}/{artifact_id}` routes (see `src/app.ts`),
so it is never read as an artifact id. Deleting a manuscript or a project also deletes its files.
Original file names are reduced to their last path part (`../../x.pdf` becomes `x.pdf`).

## JWT / Authorization Reference

File paths are relative to `secure-codebase/`. Line ranges match the committed code.

| # | Topic | File : lines | What is there |
| :-- | :-- | :-- | :-- |
| 1 | Token verification + algorithm allowlist | `src/auth.ts:29-31` | Allowed algorithms are only `RS256` / `ES256`. |
| | | `src/auth.ts:60-114` | `createTokenVerifier`: header check (`jku`, `x5u`, `jwk`, `x5c` rejected), `jwtVerify` with `algorithms` passed explicitly, key picked by `kid` from our own table (unknown `kid` rejected). |
| | | `src/config.ts:32-37` | `JWT_ALGORITHMS` is parsed and pinned (anything but RS256/ES256 stops startup). |
| | | `src/config.ts:50-114` | Public key loading from `JWT_PUBLIC_KEY_PATH` (PEM) or `JWT_JWKS_PATH` (JWKS); private keys and weak RSA keys are refused. |
| 2 | Claim validation | `src/auth.ts:79-102` | `exp` + `sub` required, `nbf` checked, `iss` must equal `JWT_ISSUER`, `aud` (string or array) must contain `JWT_AUDIENCE`, 60 s clock skew. |
| | | `src/auth.ts:116-126` | `toPrincipal`: typed `{sub, roles}`; unknown roles dropped, wrong shapes rejected. |
| 3 | Auth middleware mount point | `src/auth.ts:139-162` | `authenticate`: Bearer parsing, generic 401 with `WWW-Authenticate: Bearer error="invalid_token"`. |
| | | `src/app.ts:79-80` | Mounted before every router and before the body parser (deny by default). Only `/health` (line 62-65) is above it. |
| | | `src/app.ts:96-110` | Body parser, routers, 404 and central error handler, all after authentication. |
| 4 | Row-level authorization checks / queries | `src/policy.ts:36-49` | The role model and the SQL predicates (`memberOrAdminSql`, `downloadSql`). |
| | | `src/projects-repo.ts:41-72` | `getProject`: e-mail / user_id only returned (by SQL `CASE`) to members and admin. |
| | | `src/projects-repo.ts:118-168` | Create (creator sub added as member), `explainFailure` (404 / 403 / 409). |
| | | `src/projects-repo.ts:170-242` | `updateProject` (predicate + `revision_version` inside the UPDATE) and `deleteProject`. |
| | | `src/artifacts-repo.ts:53-70` | `explainDenied`: 404 for unknown, 403 for not allowed. |
| | | `src/artifacts-repo.ts:126-220` | Artifact create / update / delete, each with the member-or-admin predicate in the query. |
| | | `src/manuscript-files-repo.ts:29-183` | File upload / delete (member-or-admin) and download (`downloadSql`: member, instructor, admin) predicates, project quota. |
| | | `src/errors.ts:29-33` | `forbidden()`: the single way to answer 403 (and it is audited). |
| | | `src/unit-instructors.ts:13-32` | Which sub teaches which lab / course (from `mock-data/unit-instructors.json`, never from the token). |
| 5 | Encryption / decryption and key loading | `src/field-crypto.ts:11-76` | `parseFieldKey` (32 bytes, base64), `createFieldCrypto`: AES-256-GCM, random 96-bit nonce, `ENC1` format, AAD. |
| | | `src/config.ts:116-132` | `FIELD_ENCRYPTION_KEY` loaded at startup; startup fails if it is missing or wrong. |
| | | `src/storage.ts:65-110` | AAD, `writeEncryptedFile`, `readVerifiedFile` (decrypt + SHA-256 re-check, refuse on any failure). |
| | | `src/routes/manuscript-files.ts:76-103` | Zip: every file decrypted and verified before anything is sent. |
| | | `src/routes/manuscript-files.ts:105-157` | Upload: authorization first, PDF checks, hash of plaintext, encrypt, store. |
| | | `src/routes/manuscript-files.ts:159-169` | Single download. |
| | | `src/reencrypt.ts:13-45` | Re-encrypts legacy plaintext files. |
| 6 | Validation schemas | `src/validation.ts:16-96` | Unit id allowlist, linear-time e-mail check, strict member / project / update schemas. |
| | | `src/validation.ts:98-232` | Query parameter validation (page and page_size caps, ids, dates, sort). |
| | | `src/validation.ts:235-288` | Strict artifact schemas (http / https URLs only). |
| | | `src/routes/params.ts:19-30` | Path id checks (UUID or 404). |
