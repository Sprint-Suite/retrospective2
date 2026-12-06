# Debate: Code review and security audit: Turnstile lazy-load on the splash page (commit 351a0f5, branch fix/turnstile-lazy-load)

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-06-code-review-and-security-audit-turnstile-lazy-load
- Opened: 2026-12-06T17:19:08.776Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

Commit range: c6882e4..351a0f5 (one commit) on branch fix/turnstile-lazy-load. Files: public/js/splash.js, tests/e2e/splash.spec.js (new).

Purpose: Cloudflare's dashboard flags the Sprintretro Turnstile widget with "Siteverify isn't being called". Server-side verification exists and is unchanged: POST /api/boards calls verifyTurnstile (lib/boardRoutes.js:49 -> lib/turnstile.js), which fails closed and checks hostname. The cause is that the splash page rendered the widget on every page load (including crawlers), issuing tokens that are never submitted, so the issued:verified ratio looks like a missing siteverify. The fix defers mountTurnstile until the first focusin or pointerdown inside #create-form; both listeners remove themselves before mounting so it mounts once. Same approach Scrum Poker shipped as its PR #83 (/var/www/scrumpoker commit 61eb9d1).

Why it is safe: no server change, so no bot can create a board without a verified token. The Create button stays disabled until a token arrives (syncButton), so there is no submit-before-token race. state.widget?.reset() was already null-safe. Failure paths (blocked script, timeout, /api/config failure) still go through onUnavailable, now after first interaction. Keyboard users reach the form by Tab, which fires focusin.

Tests: new e2e spec asserts no request to challenges.cloudflare.com before interaction and that focusing the form loads it and enables Create (test keys); and a blocked script shows the unavailable message only once the form is used. Both fail against the old splash.js and pass on the new one. Existing board-creating e2e helper fills the fields, so it triggers the load.

Please check correctness, auth/access control, input handling, injection, secrets and error paths. I believe there are no defects; known minor: pointerdown path has no dedicated test.

## Round 1/5 — ChatGPT: AGREE

I found no blocking correctness or security defect in the commit. In public/js/splash.js, the first focusin or pointerdown removes both listeners before starting the asynchronous mount, so ordinary keyboard and pointer interactions mount the widget once. The Create button remains disabled until a token arrives. lib/boardRoutes.js still validates the request and calls the fail-closed verifier before inserting a board; lib/turnstile.js requires an explicit successful response for the expected hostname. The new tests cover deferred loading and a blocked script, though not pointerdown separately. The dashboard warning’s cause remains a hypothesis: the code supports reducing unused tokens, but the repository does not establish that the issued-to-verified ratio caused the warning. I did not run the browser tests in this read-only review.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Keep the lazy load on first form interaction and retain server-side verification. After deployment, check the Cloudflare dashboard and actual verification traffic to confirm whether the warning clears.
