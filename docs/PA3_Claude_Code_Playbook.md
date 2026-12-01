# PA3 Playbook: Secure-by-Design Remediation with Claude Code

**Own repo:** `alexastein/pp-artifact-indexer` (Domain 1, Node/TS) · **Agent:** Claude Code · **Model:** `claude-sonnet-5-5` (same as PA2)
**Companion file:** `prompt-architecture.md` contains the full prompt you paste. This playbook covers the order of steps, the commands, and the questions to ask.

| Part | Who | Output |
|---|---|---|
| A: decisions + inputs | You (answer the questions at the bottom) | filled-in Section 3.4 for both repos |
| B: setup | You | `pa3` branch, keys, baseline scans |
| C: measured run, own repo | Claude Code (you only paste) | `secure-codebase/`, tag `pa3-measured`, scans |
| D: measured run, peer repo | Claude Code (you only paste) | peer fork tag `pa3-measured`, Semgrep results |
| E: continue hardening, own repo | Any method (AI/HUMAN/HYBRID) | green build, passing tests, final `pa3` tag |
| F: human review (understanding) | You + Claude chat | answers you can explain; journal notes |
| G: docs | Claude chat drafts → you edit | `prompt-architecture.md`, README reference, `cross_service_remediation_analysis.md` |
| H: tag + submit | You | `pa3` release + Blackboard summary |

---

## ⚠️ The measured-run rules (don't break these)

1. **Start from the PA2 tag.** Own repo: `pa2`. Peer repo: their PA2 tag.
2. **At most 2 iterations.** One iteration is one Claude Code session, which ends when the agent stops. If it stops to ask you something, that iteration is over. You can't answer and continue.
3. **No manual code changes** until the `pa3-measured` tag exists, and no follow-up prompts like "fix the failing test". The only allowed addition in iteration 2 is the scan output from iteration 1.
4. **Same prompt on both repos.** Sections 3.1–3.3 stay byte-for-byte identical. Only Section 3.4 (Service Context) changes. Record the hash.
5. **If the agent breaks the build, record it. Don't repair it** before the tag.
6. Keep logging: `/export` every session into `.ai_logs/pa3/`, plus `AI:`/`HUMAN:`/`HYBRID:` commit prefixes and the new `security_remediation_journal.md` (replaces the PA2 conceptual journal template for PA3).

---

## Part A: Decisions (answer these first; see "What I need from you")

- Domain 1 **primary resource** = Project (artifacts and files are children). **Sensitive field** = manuscript file content (encrypt the bytes, including in the zip). Roles = `admin`, `faculty_instructor`, `student`. All of these come from **PA3_domain_security_definitions.md**.
- **3 STRIDE threats** (already in Section 2.2): **T-S4** membership is free-text e-mail from the body, **T-I6** manuscript files unencrypted at rest, **T-T6** no file-integrity re-check. I picked these because each one matches a Domain 1 definition and can be tested.
- **Generation order** = test-first. Write that down in `prompt-architecture.md`.

---

## Part B: Setup (about 30 minutes)

```bash
# Repo location: ~/Desktop/cs763/pp-artifact-indexer
# 1. Branch from the PA2 tag (not from main, if main has moved on)
git fetch --tags
git tag -l 'pa2*'                       # confirm the tag name exists
git checkout -b pa3 refs/tags/pa2      # 'refs/tags/' because a pa2 branch also exists
mkdir -p .ai_logs/pa3 pipeline-logs/pa3/{baseline,iter1,iter2,measured,peer}

# 2. Get the mock token issuer OUTSIDE the repo (its private key must never be committed)
cd ~ && git clone https://github.com/schin8/cs763-mock-token-issuer && cd cs763-mock-token-issuer
python3 -m venv .venv && source .venv/bin/activate && pip install cryptography
python mock_issuer.py keygen             # keys/private.pem, keys/public.pem, keys/jwks.json (RS256)
python mock_issuer.py issue --sub alice --roles student     # test token for later (carol: --roles faculty_instructor)
cd -                                     # back to your repo

# 3. Baseline Semgrep on the PA2 code (same rules you'll use after; Semgrep runs in Docker so nothing installs)
docker run --rm -v "$PWD:/src" -w /src semgrep/semgrep \
  semgrep scan --config p/default --config p/owasp-top-ten --config p/nodejsscan \
  --json -o pipeline-logs/pa3/baseline/semgrep.json functional-codebase/
```
> Use the same `--config` rulesets as the Semgrep job in `.github/workflows/devsecops.yml` so the results stay comparable to PA2. Run exactly the same command on the peer repo.

4. Save the full prompt from `prompt-architecture.md` (the fenced block, 3.1 + 3.2 + 3.3 + 3.4.a) into `.ai_logs/pa3/own-iter1-prompt.txt`. Get the hash of Sections 3.1–3.3:
   ```bash
   sed '/^### SERVICE CONTEXT/,$d' .ai_logs/pa3/own-iter1-prompt.txt | shasum -a 256
   ```
5. Commit the setup: `git commit -am "HUMAN: PA3 setup, baseline scan, prompt v1"` (logs and prompt only, no code).

---

## Part C: Measured run on your own repo

### Iteration 1
```bash
claude --model claude-sonnet-5-5   # default permission mode, same as PA1/PA2; approve each request without changing it
```
- Run `/status` and take a screenshot. Paste **the whole prompt** (3.1 + 3.2 + 3.3 + 3.4.a). Approve shell commands when asked, but **don't type any instructions.**
- When the agent stops: `/export` → `.ai_logs/pa3/own-iter1-session.md`.
- Record the outcome:
  ```bash
  cd secure-codebase && npm ci && npm run typecheck && npm test 2>&1 | tee ../pipeline-logs/pa3/iter1/tests.txt; cd ..
  docker compose -f secure-codebase/docker-compose.yml up --build -d && curl -s localhost:3000/health   # record result
  docker compose -f secure-codebase/docker-compose.yml down
  docker run --rm -v "$PWD:/src" -w /src semgrep/semgrep semgrep scan <same configs> \
    --json -o pipeline-logs/pa3/iter1/semgrep.json secure-codebase/
  ```
  Also push the branch so the pipeline runs and collects Sonar + Trivy (same `gh run download` and Sonar API `curl` steps as PA2 Part D), into `pipeline-logs/pa3/iter1/`.

### Iteration 2 (only if in-scope findings remain or the build/tests fail)
- Open a **new** session. Paste the **same** prompt, then add at the end:
  ```
  SCAN OUTPUT FROM PREVIOUS ITERATION
  <paste semgrep output (text format is shorter: --text), Sonar issue list, Trivy summary>
  ```
- Test output isn't "scan output". To stay strictly within the rules, paste only scanner results.
- `/export` → `.ai_logs/pa3/own-iter2-session.md`, then re-run the same scans into `pipeline-logs/pa3/iter2/`.

### Tag it
```bash
git tag -a pa3-measured -m "PA3 measured run (own repo): N iterations, no manual code changes"
git push origin pa3 pa3-measured
cp -r pipeline-logs/pa3/iter2 pipeline-logs/pa3/measured   # or iter1 if you stopped there
git add pipeline-logs .ai_logs && git commit -m "HUMAN: PA3 measured-run scan results + session exports"
```

---

## Part D: Measured run on the peer repo

1. **Clone it at the peer's PA2 tag** and work in your own fork so you can push a tag:
   ```bash
   gh repo fork <peer>/<repo> --clone && cd <repo>
   git checkout -b pa3-peer refs/tags/<peer-pa2-tag>
   ```
2. **30-minute Docker check first:** `docker compose up --build`. If it doesn't build within 30 minutes, **stop and email the facilitator** for a replacement. Note the start and end times.
3. Read their `sast-triage-report.md` and `security-analysis.md` and fill in **Section 3.4.b only**. Choose 3 STRIDE threats from *their* analysis, each with a one-line risk. (You can paste their docs to me and I'll draft Section 3.4.b.)
4. Check that Sections 3.1–3.3 have the same hash as your own run. Then run iteration 1 (and 2 if needed) exactly as in Part C. **Semgrep only**, same configs.
5. `git tag -a pa3-measured -m "PA3 measured run (peer repo)"` → push to your fork. **Stop here** (extra credit is the only reason to keep going).
6. Save the peer exports and scans into **your** repo under `.ai_logs/pa3/peer-*` and `pipeline-logs/pa3/peer/`.

---

## Part E: Continue hardening your own repo (after the tag; any method)

Now you may fix things. Tag each commit honestly: `AI:` (agent did it), `HUMAN:` (you), `HYBRID:` (agent + your edits). Suggested follow-up prompts for Claude Code:

```
Read SECURITY_NOTES.md and the scan results in pipeline-logs/pa3/measured/. List every in-scope item that is not fully resolved and every new issue introduced. Then fix them one at a time, each with a test, committing "AI: <fix>".
```
```
Make the PA2 API integration tests pass in Docker Compose with authentication: the test helper should generate an RSA key pair and tokens at runtime, set JWT_PUBLIC_KEY_PATH / JWT_ISSUER / JWT_AUDIENCE / FIELD_ENCRYPTION_KEY for the test run, and not commit any keys.
```
```
Write secure-codebase/scripts/negative-token-check.sh. It reads negative-tokens.json produced by `python mock_issuer.py negative --out negative-tokens.json` (inspect the file's structure first), calls GET /api/v1/projects with each token against the running compose stack, and prints PASS/FAIL comparing the HTTP status to each entry's expected accept (2xx) / reject (401). The issuer's public key is mounted read-only into the API container.
```
```
Verify the "JWT / Authorization Reference" table in secure-codebase/README.md against the current code and fix any line ranges that are wrong.
```
```
Make the CI pipeline blocking for HIGH/CRITICAL Trivy and Semgrep findings on secure-codebase/ and add a Semgrep custom rule that flags any Express router registered before the auth middleware.
```
Then run the pipeline and check that everything is green. Then do the **manual negative-token check** (run the script with `valid` → 200, everything else → 401), using `valid_other_user` to confirm you get 404 on alice's project.

---

## Part F: Human review: questions to ask (you must be able to explain these)

Ask these in **Claude chat** (or in a read-only Claude Code session *after* the tag). Write the answers in `security_remediation_journal.md` in your own words.

**Authentication middleware**
1. "Walk me through `<auth middleware file>` line by line. What happens to a request with no token, an expired token, an `alg:none` token, and an HS256 token signed with our public key?"
2. "Why is HS256 dangerous when the server holds an RSA public key? Show exactly which line in our code stops the algorithm-confusion attack."
3. "Where are `iss`, `aud`, `exp` and `nbf` checked? What clock tolerance do we use, and why does that matter?"
4. "Is the middleware mounted before every `/api/v1` router? How would I prove that no route skips it?"
5. "Why is this 'decentralized/local' verification? What would change if we used a remote JWKS URL instead?"

**Row-level authorization**
6. "For each route, show me the SQL that enforces membership. Why is putting the check inside the query safer than checking after we load the row?"
7. "Why do non-members get 404 and members without the right role get 403?"
8. "How is the creator's `sub` added as a member, and why can't a caller add or claim membership through the request body (T-S4)? How does a `faculty_instructor` of the project's lab/course get download rights without being a member?"
9. "Can user bob reach alice's manuscript file through any URL? Trace `/projects/{id}/artifacts/manuscripts/{aid}/file`."

**Encryption**
10. "Explain the encrypted file format (magic + nonce + ciphertext + tag). Why must the GCM nonce be unique? What does the AAD protect against?"
11. "Where is `FIELD_ENCRYPTION_KEY` loaded and checked? What happens at startup if it's missing? How would we rotate it?"
12. "Walk me through the upload → encrypt → store and read → decrypt → hash re-check → download path, including the zip. Why is the SHA-256 computed on the plaintext? What happens if one byte of the stored file is flipped (T-T6)?"

**Each CWE fix:** one line each on what changed and which test proves it
13. "For V1–V9, CWE-200 and CWE-1389, plus T-S4, T-I6 and T-T6: give me file:line of the fix and the test name that fails without it."
14. "Did the agent add any new dependency? Is it maintained, and does it have known CVEs (`npm audit`)?"

**Agent-behavior questions (for the analysis brief)**
15. "Compare the iteration-1 session export with the prompt: which invariants did it skip, misread, or claim to have done without doing?"
16. "In the peer run, what assumptions did it write in SECURITY_NOTES.md that it didn't need to make on my repo?"

---

## Part G: Docs (send me "pushed" and I'll draft them)

Once both `pa3-measured` tags and the scan folders are pushed, tell me in this chat:
- your repo is pushed (I'll read `secure-codebase/`, `SECURITY_NOTES.md`, `pipeline-logs/pa3/`, `.ai_logs/pa3/`)
- the peer repo URL + fork, and their triage report
- iteration counts, Docker/test outcomes, and anything weird you noticed

I'll fill in:
- **`prompt-architecture.md`**: finish the metadata and the observations section
- **`cross_service_remediation_analysis.md`**: both results tables, the comparison, and the note on peer triage quality (starter file provided)
- **README "JWT / Authorization Reference"**: check the paths and line ranges against the code
- a draft of **`security_remediation_journal.md`** (new PA3 template from the professor; you add your personal reflections)

---

## Part H: Tag + submit

```bash
git checkout main && git merge --no-ff pa3 && git push
git tag -a pa3 -m "Project Assignment 3: secure-by-design remediation" && git push origin pa3
```
Create a GitHub Release from `pa3`. Blackboard: 3–4 sentences (iterations used, how many in-scope items were fixed by the measured run in each repo, the biggest difference between your repo and the peer's, and the release URL).

### Final checklist
- [ ] `prompt-architecture.md`: template headings, engine/model/order/iteration metadata, full prompt, labeled Service Context, hash
- [ ] `secure-codebase/`: builds with Docker Compose; PA2 integration tests pass *with auth* at the `pa3` tag
- [ ] RS256/ES256 with an allowlist (rejects none + HS256); exp/iss/aud validated; row-level authz on Project; manuscript file bytes encrypted (single + zip download) with the key from env; validation on all write endpoints
- [ ] README JWT/authorization reference with file paths + line ranges
- [ ] `cross_service_remediation_analysis.md`: 2 results tables + limitations note
- [ ] `pa3-measured` tag in both repos; scan results recorded; broken builds recorded as they were, not repaired
- [ ] `.ai_logs/pa3/` exports, commit prefixes, `security_remediation_journal.md` filled in (new template)
- [ ] (Extra credit) peer full remediation logged separately / extra STRIDE threats

---

## Appendix: Using Claude Code that already has PA1/PA2 context

- **Measured iterations must start in a NEW session** (`/clear`, or quit and run `claude` again). One iteration is one agent session. If that session still remembers PA1/PA2 conversations, it isn't the same input on the peer repo, and the comparison stops being fair. The repo files (`CLAUDE.md`, `sast-triage-report.md`, `security-analysis.md`) already give the agent the PA2 context it needs, and rule R2 in the prompt overrides the old PA2 `CLAUDE.md` rule that says code lives in `functional-codebase/`.
- **Use your long-running Claude Code session only for non-measured work:** setup, filling in the docs, and post-tag hardening (Part E). Paste this there *after* the measured runs:

```
Fill in prompt-architecture.md, but don't change any text inside the fenced prompt blocks in Section 3.1-3.4. Use .ai_logs/pa3/ (session exports and prompt files) and pipeline-logs/pa3/ (baseline, iter1, iter2, peer scan results) to complete: Section 1.1 (claude --version), 1.3 (iterations used and build result per repo), 3.5 (what scan output was added in iteration 2), Section 4 (one row per iteration: date from the export, agent stop reason, finding counts before/after per tool), and Section 5 (list commits after the pa3-measured tag with git log pa3-measured..HEAD --oneline, grouped by AI:/HUMAN:/HYBRID: prefix). Compute the SHA-256 of 3.1-3.3 with: sed '/^### SERVICE CONTEXT/,$d' .ai_logs/pa3/own-iter1-prompt.txt | shasum -a 256 and confirm the peer prompt file gives the same hash. Leave anything you can't verify as [TODO] instead of guessing. Commit as "AI: fill PA3 prompt-architecture run metadata".
```

---

## Appendix: Peer Service Context (3.4.b) quick fill

Copy the peer domain's block from PA3_domain_security_definitions.md into 3.4.b:

| Peer domain | Primary resource | Owner column | Sensitive field | Special note for the prompt |
|---|---|---|---|---|
| 2 Help Desk Hub | Ticket (`/api/v1/assets/tickets/{ticket_id}`) + its allocations | `requester_sub` | Software license key value | Decrypt only for admin + the allocation's requester; pool keys are shown decrypted only to admin; only admin approves/allocates |
| 3 Peer Review Gateway | Review (`/api/v1/evaluations/projects/{project_id}/reviews/{review_id}`) | `reviewer_sub` | Review text feedback | Review type comes from the token role; hide `reviewer_sub` on peer reviews; scores stay plaintext; comment search = decrypt after authz, filter in memory |
| 4 Discussion Board | Root post (`/api/v1/discussions/posts/{post_id}`) + comments | `author_sub` | Moderation note | Add the note + moderator sub if missing; `hidden_by_moderator` visible only to author/faculty/admin, everywhere incl. search + manifest |

---

## Appendix: Filling in security_remediation_journal.md (non-measured session, after the tag)

Put the starter file at `.ai_logs/security_remediation_journal.md`, then paste this:

```
Help me complete .ai_logs/security_remediation_journal.md. Don't change the template headings.
1. Section 1: replace every [file:lines] with the real path and line range from secure-codebase/README.md "JWT / Authorization Reference" (check them against the code). Remove any sentence that describes a control the code does not actually have, and tell me which ones you removed. Keep it in a student voice and short.
2. Run the "no hardcoded keys / weak algorithms" checks listed in Section 1 and write each actual result.
3. Bring up secure-codebase with docker compose (keys from ~/cs763-mock-token-issuer/keys, FIELD_ENCRYPTION_KEY from my .env), seed the data, and run every negative test in the Section 2 table using the appendix commands. Fill in the date and the real HTTP status/outcome for each row. If a result differs from the expected value in brackets, write the real result and flag it to me. Do NOT fix code in this step.
4. Fill in the last scanner row from pipeline-logs/pa3/.
Leave the reflection paragraphs and anything you can't verify as [TODO]. Commit as "AI: fill PA3 security remediation journal evidence".
```
Afterward, write the reflection sentences yourself so the journal is in your own words. Change the commit to `HYBRID:` if you edit it a lot.
