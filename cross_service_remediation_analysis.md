# Cross-Service Remediation Analysis (PA3)

> Draft written on 2026-12-01 from the scan output in `pipeline-logs/pa3/`, the four session exports in `.ai_logs/pa3/` and both `SECURITY_NOTES.md` files. Every cell is based on a log, a test result or a file I looked at. `[TODO]` marks what I could not verify or what needs my own words. "Iteration" means one agent session; the measured run had at most two per repository.

## AI Deliverable Metadata

| Field | Value |
|---|---|
| Author | Alexa Stein |
| Engine / model | Claude Code / `claude-sonnet-5-5` (own iterations 1–2 and peer iteration 1 on Claude Code 2.1.333, peer iteration 2 on 2.1.334) |
| Prompt architecture | `prompt-architecture.md` (Sections 3.1–3.3 hash `1cb7cb073fee33fa4a327f14cf5414d0a620d818aeeeb7ca394105f48772b596`, identical for both repos; only Section 3.4 differs) |
| Own repo | `alexastein/pp-artifact-indexer`, start tag `pa2` → `pa3-measured` (`e5e0594`) |
| Peer repo | `arastella625/cs763-resource-hub` (my fork: `alexastein/cs763-resource-hub`), start tag `pa2` (`2f20cdc`) → `pa3-measured` (`bcd1051`) |
| Scanners | Own: Semgrep (local) + Trivy (local, after the measured run); SonarQube Cloud and the CI run were not available to me. Peer: Semgrep (same rulesets, `pipeline-logs/pa3/SEMGREP_COMMAND.txt`) |
| AI contribution | 70% AI generated / 30% human (my estimate for this analysis document: Claude Code drafted the tables and text from the logs, and I reviewed it, chose the framing and wrote or edited the discussion) |

## 1. Summary (3–4 sentences)

On my own Domain 1 service, all 15 in-scope items (12 CWEs and 3 STRIDE threats) were marked resolved after iteration 1, backed by 186 passing tests. Iteration 2 only removed the one Semgrep finding that was already in the baseline. On the peer's Domain 2 service all 9 in-scope items (6 CWEs and 3 STRIDE threats) were marked resolved after iteration 1 (191 passing tests), but iteration 1 added one new Semgrep finding in the agent's own encryption code, which iteration 2 fixed (192 tests). Both repos ended at 0 Semgrep findings (own baseline 1, peer baseline 1) and both Docker stacks build, answer `/health` with 200 and answer 401 without a token. The biggest gap was not in building the controls but in trusting what the agents reported about their own scans: my agent's notes said Semgrep found 0 issues, but that used its own rule set, and the pipeline's six rule sets still showed 1 finding until iteration 2, and the peer's agent added a new finding in iteration 1 that only showed up when I ran the pipeline's rule sets myself. So I only counted a result once I had run the same scan on both repos. On my own repo my manual tests also found one access-control gap the tests had missed (a project member can give another `sub` access through a body `user_id`; see Section 2).

## 2. Results: own repository (Domain 1, Node/TS)

Resolved = iteration 1 / iteration 2 / not resolved (at `pa3-measured`). **Fix tag** = the commit prefix and commit where the fix landed (e.g. `AI` @ `89f6d06`). Evidence for every "Resolved": the agent's ledger in `secure-codebase/SECURITY_NOTES.md`, the named test passing (186/186 at `pa3-measured`, 216/216 after I added 30 README tests), and my own code reading and manual tests (`.ai_logs/security_remediation_journal.md`). None of these fixes needed a human commit. All 15 items resolved in iteration 1; iteration 2 changed no ledger item.

| ID | CWE or threat | Resolved | New issues introduced | Fix tag |
|---|---|---|---|---|
| V1 | CWE-306 Missing authentication | Iteration 1 (RS256 default allowlist, `none`/HS256/PS256 rejected, exp/iss/aud checked; 13+ token tests and the 17 mock-issuer negative tokens all 401) | None found | `AI` @ `89f6d06` (`src/auth.ts`, `src/config.ts`), mounted in `3ed053d` |
| V2 | CWE-862 / CWE-639 Missing object-level authz (IDOR) | Iteration 1 (SQL `EXISTS` membership predicate in every write/download query; bob 403, carol 200, unknown id 404) | One looser spot found by my manual test: a project member can add another `sub` as a member through a body `user_id`, and that user then got 200 on a PUT. SECURITY_NOTES lists it as an assumption. Not a CWE from the triage report | `AI` @ `db7ef54` (`src/policy.ts`, repositories) |
| V3 | CWE-434 Unrestricted file upload | Iteration 1 (`.pdf` extension + `%PDF-` magic bytes; `evil.html` and a fake `.pdf` both 415) | None found | `AI` @ `3ed053d` (`src/routes/manuscript-files.ts`, `src/storage.ts`) |
| V4 | CWE-770 / CWE-400 Uncontrolled resource consumption | Iteration 1 (page ≤ 1000, page_size ≤ 100, statement timeout, upload/zip caps, rate limits; `page_size=100000` gave 400, 350 requests gave 300 × 200 then 50 × 429) | None found. Documented limit: no global memory cap for many parallel 10 MB uploads | `AI` @ `3ed053d` and `db7ef54` |
| V5 | CWE-362 Lost update (revision not checked) | Iteration 1 (PUT needs `revision_version`; first PUT 200, stale PUT 409) | None found | `AI` @ `db7ef54` (`src/projects-repo.ts`) |
| V6 | CWE-359 Member e-mails exposed | Iteration 1 (non-members see names and roles only) | None found | `AI` @ `db7ef54` |
| V7 | CWE-778 No audit logging | Iteration 1 (append-only `audit_log`; admin delete produced a `project.delete` row) | None found. Documented limit: 401s are rate limited but not written to the audit table | `AI` @ `db7ef54` (`migrations/003_security.sql`, `src/audit.ts`) |
| V8 | CWE-798 Hard-coded DB credentials / container hardening | Iteration 1 (compose uses `${VAR:?}`, gitleaks found no leaks in 43 commits, non-root user, DB port not published) | None found | `AI` @ `dbb566b` (`Dockerfile`, `docker-compose.yml`) |
| V9 | CWE-1333 ReDoS in e-mail regex | Iteration 1 (regex removed; a 76 KB crafted e-mail got 400 in 5 ms) | None found | `AI` @ `3ed053d` (`src/validation.ts`) |
| §2.1 | CWE-200 `X-Powered-By` exposure | Iteration 1 (header absent, helmet headers present) | None found | `AI` @ `3ed053d` (`src/app.ts`) |
| TV-2 | CWE-1389 Vulnerable `ip-address` in base-image npm | Iteration 1 (runtime stage built without npm; my post-run Trivy image scan: 0 HIGH/CRITICAL fixed vulnerabilities) | None found | `AI` @ `dbb566b` (`Dockerfile`) |
| SQ-1 | CWE-703 Non-Error promise rejection (added row: it is in Section 2.1 of `prompt-architecture.md`) | Iteration 1 (broken multipart test passes) | None found | `AI` @ `3ed053d` |
| T-S4 | STRIDE Spoofing: membership from free-text body e-mail | Iteration 1 for the e-mail case (an e-mail-only member got 403). Partly open: a body `user_id` from a member is accepted (see V2) | The same body `user_id` behavior | `AI` @ `db7ef54` |
| T-I6 | STRIDE Info disclosure: manuscript files unencrypted at rest | Iteration 1 (AES-256-GCM, stored file starts with `ENC1`, no `%PDF-` text in it, key from `FIELD_ENCRYPTION_KEY`, startup fails without it) | None found | `AI` @ `89f6d06` (`src/field-crypto.ts`) and `3ed053d` (`src/storage.ts`) |
| T-T6 | STRIDE Tampering: no file SHA-256 re-check | Iteration 1 (one flipped byte: single download and zip both 500 `file_integrity_failed`, nothing served; plaintext hashes match on the round trip) | None found | `AI` @ `3ed053d` and `db7ef54` |

Not an in-scope item but changed in iteration 2: Semgrep `unsafe-formatstring` (`src/storage.ts`), present in the PA2 baseline, left alone in iteration 1 as a false positive and fixed in iteration 2 (`AI` @ `660f127`). After the measured run, the only change under `secure-codebase/` was a corrected README line range plus a test (`AI` @ `470a3fb`).

Build at `pa3-measured`: pass (typecheck, build, Docker compose healthy) · PA2 integration tests (with auth): 75 original API/DB tests kept and updated for tokens, all passing, as part of 186/186 (the 75 comes from SECURITY_NOTES, the 186 I ran myself) · Security tests: 111 new (per SECURITY_NOTES; the 186 total I confirmed) · Semgrep findings baseline → measured: 1 → 0 (iteration 1: 1)

## 3. Results: peer repository (Domain 2, Resource Allocation & Help Desk Hub, Node/TS/Express/Prisma/PostgreSQL)

Evidence for the peer rows is weaker than for my own: I ran their tests (191/191 after iteration 1, 192/192 after iteration 2), their Docker stack (health 200, 401 without token), Semgrep, and read their `SECURITY_NOTES.md`. I also spot-checked their code (JWT algorithms and required claims in `src/auth/jwt.ts`, the requester filter in `ticketRepository.ts`, the key check in `src/lib/crypto.ts`) and ran 13 manual negative tests against their running stack (`pipeline-logs/pa3/peer/manual-tests.txt`): forged and bad tokens, another user's ticket, role checks, spoofed `actorId`, key visibility, ciphertext at rest and a corrupted stored key. Every result matched their notes. I did not do a full code review. All 9 items were marked Resolved by the agent after iteration 1; iteration 2 changed no ledger item.

| ID | CWE or threat | Resolved | New issues introduced | Fix tag |
|---|---|---|---|---|
| V1 | CWE-306 / CWE-290 No authentication, `actorId` trusted | Iteration 1 (per notes: deny-by-default JWT middleware, `actorId` removed from every body; `tests/security/jwt.test.ts`) | None found | `AI` @ `4192bc3` (`src/auth/*`) |
| V2 | CWE-862 Missing authorization | Iteration 1 (per notes: `src/auth/policy.ts`, ticket reads scoped by `requesterSub`, 404 vs 403 rules; `authorization.test.ts`) | None found | `AI` @ `4192bc3` |
| V3 | CWE-200 Keys returned in full | Iteration 1 (per notes: explicit DTO, `token` null unless admin or requester) | None found | `AI` @ `4192bc3` |
| V4 | CWE-312 Keys stored in plaintext | Iteration 1 (per notes: AES-256-GCM `v1:` format, key from env, legacy rows re-encrypted) | **Yes, found by Semgrep after iteration 1:** `gcm-no-tag-length` at `src/lib/crypto.ts:52`, in the agent's own encryption code. The agent says the original was not exploitable (it already sliced 16 tag bytes) and calls the iteration 2 change hardening | `AI` @ `4192bc3`; tag-length fix `AI` @ `0391696` (iteration 2), notes correction `AI` @ `bcd1051` |
| V5 | CWE-209 / CWE-204 Verbose errors | Iteration 1 (per notes: generic 401/403/404, no Prisma `meta`) | None found | `AI` @ `4192bc3` |
| V6 | CWE-250 Container runs as root | Iteration 1 (Semgrep baseline finding `missing-user` is gone; notes say `id -u` returned 1000) | None found | `AI` @ `4192bc3` (`Dockerfile`) |
| T1 | STRIDE Repudiation | Iteration 1 (per notes: append-only `AuditLog` with a DB trigger, events use the token `sub`) | None found | `AI` @ `4192bc3` |
| T2 | STRIDE Denial of service | Iteration 1 (per notes: rate limiting per `sub`, reads no longer open a write transaction) | None found | `AI` @ `4192bc3` |
| T3 | STRIDE Information disclosure (PII in tickets) | Iteration 1 (per notes: opaque subs only; catalog filter scoped to the caller) | None found | `AI` @ `4192bc3` and `7516b29` |

Not addressed, and outside the in-scope list: base-image CVEs (triage S4, S5). Their notes also say optimistic concurrency does not apply (no ticket version field) and file uploads do not exist in this service.

Docker build time check: about 2 minutes (118 s to a healthy `/api/v1/health` at `pa2`, limit 30 minutes) · Build at `pa3-measured`: pass (compose builds, health 200, 401 without token) · Semgrep baseline → measured: 1 → 0 (iteration 1: 1, a different finding)

## 4. Comparison: familiar vs. unfamiliar service

| Dimension | Own repo | Peer repo |
|---|---|---|
| Iterations used | 2 | 2 |
| In-scope items resolved (iter 1 / total) | 15 / 15 | 9 / 9 |
| JWT layer correct (allowlist, exp/iss/aud) | Yes. Verified in code and by manual tests: RS256 default, `none`/HS256/PS256 and all 10 bad-claim tokens rejected with 401 | Yes, verified by manual tests on the running stack: `alg_none`, HS256 key confusion and 11 other bad tokens (expired, wrong iss, wrong aud, unknown kid, `jku`, malformed, ...) all 401, valid tokens 200. Spot check of `src/auth/jwt.ts`: algorithms passed to `jwtVerify`, `exp`, `iss`, `aud`, `sub` required |
| Row-level authz enforced in the query | Yes: predicate is part of every write/download SQL. One looser spot: member-supplied body `user_id` | Yes by behavior: faculty reading another faculty's ticket, deleting it or editing it got 404; own ticket 200; admin 200; student 404; a faculty member's list held only their own tickets. Role checks gave 403 (faculty approving or allocating, faculty creating assets with a valid body, faculty creating a ticket for a course that is not theirs, student creating a ticket). Not a full code review |
| Field encryption correct (GCM, nonce, env key) | Yes: AES-256-GCM, random nonce, AAD binds the artifact id, key from env, tamper refused. Verified on disk and by a flipped-byte test | Yes by behavior: all 7 stored allocation keys start with `v1:` and none looks like plaintext; a stored key I corrupted in the throwaway database made the list fail with a generic 500; the requester and admin see decrypted keys. Iteration 1 omitted an explicit auth-tag length (Semgrep), fixed in iteration 2 |
| New issues introduced | 1 behavior (member can grant access via body `user_id`), 1 docs error (README line range) | 1 scanner finding in iteration 1 (GCM tag length), fixed in iteration 2 |
| Assumptions the agent wrote down | 12 (`SECURITY_NOTES.md` section 3) | 15 (`SECURITY_NOTES.md` section 3) |
| My time to write Service Context | Not recorded (I did not time it) | Not recorded (I did not time it) |

Discussion points (one short paragraph each):
- **Human learning curve:** Knowing the domain did not change how many items the agent resolved, because both repos reached every in-scope item in iteration 1. It changed how well I could check the result. On my own service I knew the primary resource, the membership model and the roles, so I could attack it by hand and found the one gap the tests had missed: a project member can give another `sub` access through a `user_id` in the request body. On the peer service I had to build the Service Context from their `sast-triage-report.md`, `security-analysis.md` and `spec.md`, and I could mostly trust their notes and tests, which is also why their rows say "per notes". Their agent wrote down more assumptions than mine did (15 against 12), which fits an unfamiliar domain, but I did not test that link. I did not time how long each Service Context took to write, so I make no claim about that.
- **What carried over well:** The stack-neutral controls carried over almost completely. JWT verification with an algorithm allowlist and required claims, AES-256-GCM field encryption with the key from the environment, an append-only audit log, rate limiting and a non-root container were all built on both repos in iteration 1. What carried over less well were the rules that depend on the domain, where the agent had to make a call. On my repo that was who may add a member (the body `user_id` gap). On the peer repo it was assumptions such as admins not being able to edit other people's tickets, and faculty seeing allocation rows with the key hidden. The shared 3.1-3.3 text gave the structure, and the service-context section (3.4) decided those details.
- **Agent behavior:** Both agents behaved carefully. Neither stopped early, asked a question or ended on an error, and both finished with a final report. Both kept the original tests and only updated them for tokens (75 on my repo, 48 on the peer's), wrote down their assumptions and listed their known limits. On the peer repo the agent said plainly that its new regression test also passes without the fix, so it is coverage and not proof. The small gaps were that neither agent could run the CI pipeline, and that on my repo the agent first left the Semgrep finding in place as a false positive, then fixed it in iteration 2. I did not find a case where either agent weakened a test or claimed a fix that my scans contradicted.
- **Stack effect:** The stack effect was small because both services are Node.js with Express 5, and both agents picked the same libraries (`jose`, `helmet`, `express-rate-limit`). The main difference was Prisma on the peer service against plain SQL on mine. On mine the row-level checks are SQL predicates inside each query, and on the peer's they are Prisma `where` filters, but both worked and both passed their tests. The peer's one scanner finding was in the encryption code, not the ORM layer. Because the two stacks are so close, this run cannot say how the prompt would do in another language.

## 5. Limitations

- **Peer triage quality:** the scope for the peer run came from the peer's `sast-triage-report.md`. What I checked:
  - **Scanner evidence is thin.** Only 1 of its 6 confirmed vulnerabilities (V6, CWE-250) was found by a scanner. Semgrep's single finding matches mine (same `missing-user` rule on the pa2 Dockerfile), so its Semgrep result reproduces. The other five came from code review by the AI that wrote the report.
  - **Some findings were confirmed by code review only.** V4 (CWE-312) was confirmed from the schema and cleartext tokens in API responses, not by a direct database query. The ticket edit and delete paths in V2 are code review only. V7 (CWE-770) is code review only, not load-tested, and is left out of the confirmed count.
  - **CWE mapping is coarse in places.** V2 is mapped to CWE-862 only, but the PA3 rules need object-level (row) checks, and CWE-639 (as on my own repo) is not listed. I took the row-level rules for the peer from the Service Context in my prompt, not from the report, so "resolved" on those rows is measured against my rules.
  - **SonarQube was not exported.** The report says its project is private, so its issues and hotspots (S8) were never triaged, and I have no Sonar data for the peer.
  - **Verdicts were AI-assigned.** The report states ~90% AI contribution and that Claude Code ran the dynamic tests and assigned the verdicts, so they are not independent human analysis.
  - **Baseline commit named three ways.** The report cites `131f7ce`, `1234186` and `fb3b30f` for the PA2 code. All three are ancestors of the `pa2` tag, and `functional-codebase/` is identical across them (empty `git diff`), so this is a labeling inconsistency only.
  - **Line references.** I checked 10 of them (for V1, V2, V3, V4, V6, V7 and the sweep) against the `pa2` tag and all pointed at the code described. Rule counts differ slightly (their 266 rules include `p/secrets`, my 263 use the devsecops.yml set), but the result is the same single finding.
- Semgrep alone on the peer repo misses things like logic flaws (IDOR) and image CVEs, so "resolved" there rests on their tests, their `SECURITY_NOTES.md` and my 13 manual negative tests on 2026-12-01 (`pipeline-logs/pa3/peer/manual-tests.txt`), not on a full code review. Two things the manual tests did not exercise: their assumption that a second faculty member tied to the same course or lab sees an allocation row with the key hidden (the seed data has no such case), and the rate limits.
- **What the peer manual tests showed besides the pass results:** a write with an incomplete body gets 400 before the role check (a valid body gets 403), the same validation-before-authorization order as on my repo. The allocations list hides returned items by default (`status=all` shows all 7). The audit table refuses UPDATE and DELETE, and denied and not-found requests are written to it.
- **Missing scanner data on my own repo:** no SonarQube export and no GitHub Actions/Trivy CI run (`SONAR_TOKEN` unset, `gh` not installed, pushes done by me). The Trivy numbers above are from local runs after the measured run.
- n = 1 run per repo, and the LLM is non-deterministic, so the same prompt could give a different result on a re-run. One iteration took 22–23 minutes and the second about 2 minutes, because iteration 2 only had to fix one scanner finding.
- The peer's CLAUDE.md/agent conventions were left in place, and they may have shaped how the agent behaved.
