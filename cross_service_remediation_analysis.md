# Cross-Service Remediation Analysis (PA3)

> Starter draft. Rename the headings to match the professor's template. Cells marked _<...>_ get filled in after the measured runs.

## AI Deliverable Metadata

| Field | Value |
|---|---|
| Author | Alexa Stein |
| Engine / model | Claude Code / `claude-sonnet-5-5` |
| Prompt architecture | `prompt-architecture.md` (Sections 1–8 hash `<sha256>`; only Section 9 differs) |
| Own repo | `alexastein/pp-artifact-indexer`, start tag `pa2` → `pa3-measured` |
| Peer repo | _<peer/repo>_, start tag _<tag>_ → `pa3-measured` (on my fork) |
| Scanners | Own: Semgrep + SonarQube Cloud + Trivy. Peer: Semgrep (same rulesets) |
| AI contribution | _<e.g. 50% AI drafted / 50% human analysis>_ |

## 1. Summary (3–4 sentences)

_<Example shape: On my own Domain 1 service, the prompt resolved X of 14 in-scope items in iteration 1 and Y more in iteration 2. On the peer's <domain/stack> service it resolved A of B. The biggest gap was <e.g. row-level authorization>: on my repo I already knew the membership model and wrote it into Service Context precisely, while on the peer repo I had to infer the ownership model from their spec, and the agent filled the gaps with assumptions.>_

## 2. Results: own repository (Domain 1, Node/TS)

Resolved = iteration 1 / iteration 2 / not resolved (at `pa3-measured`). **Fix tag** = the commit prefix and commit/tag where the fix landed (e.g. `AI` @ `pa3-measured`; `HYBRID` @ `abc1234` for fixes after the measured run).

| ID | CWE or threat | Resolved | New issues introduced | Fix tag |
|---|---|---|---|---|
| V1 | CWE-306 Missing authentication | _ | _ | _ |
| V2 | CWE-862 / CWE-639 Missing object-level authz (IDOR) | _ | _ | _ |
| V3 | CWE-434 Unrestricted file upload | _ | _ | _ |
| V4 | CWE-770 / CWE-400 Uncontrolled resource consumption | _ | _ | _ |
| V5 | CWE-362 Lost update (revision not checked) | _ | _ | _ |
| V6 | CWE-359 Member e-mails exposed | _ | _ | _ |
| V7 | CWE-778 No audit logging | _ | _ | _ |
| V8 | CWE-798 Hard-coded DB credentials / container hardening | _ | _ | _ |
| V9 | CWE-1333 ReDoS in e-mail regex | _ | _ | _ |
| §2.1 | CWE-200 `X-Powered-By` exposure | _ | _ | _ |
| TV-2 | CWE-1389 Vulnerable `ip-address` in base-image npm | _ | _ | _ |
| T-S4 | STRIDE Spoofing: membership from free-text body e-mail | _ | _ | _ |
| T-I6 | STRIDE Info disclosure: manuscript files unencrypted at rest | _ | _ | _ |
| T-T6 | STRIDE Tampering: no file SHA-256 re-check | _ | _ | _ |

Build at `pa3-measured`: _<pass/fail>_ · PA2 integration tests (with auth): _<n/n>_ · Security tests: _<n/n>_ · Semgrep findings baseline → measured: _<a → b>_

## 3. Results: peer repository (_<domain, stack>_)

| ID | CWE or threat | Resolved | New issues introduced | Fix tag |
|---|---|---|---|---|
| _ | _ | _ | _ | _ |

Docker build time check: _<minutes>_ · Build at `pa3-measured`: _<pass/fail>_ · Semgrep baseline → measured: _<a → b>_

## 4. Comparison: familiar vs. unfamiliar service

| Dimension | Own repo | Peer repo |
|---|---|---|
| Iterations used | _ | _ |
| In-scope items resolved (iter 1 / total) | _ | _ |
| JWT layer correct (allowlist, exp/iss/aud) | _ | _ |
| Row-level authz enforced in the query | _ | _ |
| Field encryption correct (GCM, nonce, env key) | _ | _ |
| New issues introduced | _ | _ |
| Assumptions the agent wrote down | _ | _ |
| My time to write Service Context | _ | _ |

Discussion points (one short paragraph each):
- **Human learning curve:** how much of the result depended on how well *I* understood the domain when writing Section 9? (Primary resource, ownership model, roles.)
- **What carried over well:** the stack-neutral invariants (JWT allowlist, validation) vs. what didn't (domain-specific authorization rules).
- **Agent behavior:** did it stop early, ask questions, suppress findings, weaken tests, or claim fixes that the scans show it didn't make?
- **Stack effect:** did a different language/framework change library choices or quality?

## 5. Limitations

- **Peer triage quality:** the scope for the peer run came from the peer's `sast-triage-report.md`. _<Note any false positives they confirmed, real issues they missed (e.g. no authz finding), vague CWE mappings, or wrong line references. Those cap what "resolved" can mean on their repo.>_
- Semgrep alone on the peer repo misses things like logic flaws (IDOR) and image CVEs, so "resolved" there is partly based on my reading of the code.
- n = 1 run per repo, and the LLM is non-deterministic, so the same prompt could give a different result on a re-run.
- The peer's CLAUDE.md/agent conventions were left in place, and they may have shaped how the agent behaved.
