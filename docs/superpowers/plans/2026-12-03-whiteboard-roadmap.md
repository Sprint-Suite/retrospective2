# Retro Whiteboard — build roadmap

**Spec:** `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md`
**Branch:** `feat/whiteboard-rebuild` (one PR per stage, merged before the next stage's plan is written)

Each stage ends with working, testable software, `npm run verify` green, and a TagTeam **stage-review** debate ("Code review and security audit: Stage N") whose every named defect is fixed or rebutted before the stage merges. Each later stage gets its own detailed plan, written against the code the previous stage actually produced.

| Stage | Delivers | Demo at the end |
|---|---|---|
| **1. Foundation** | Old app stripped; standards wired; new separate database; secrets and signed tokens; board creation (Turnstile + rate limit); ws hello/join with team presence, colours and connection limits; expiry enforcement and sweeps; splash, join and board shell pages | Create a board, open the team link in a second browser, both see each other in Team with colours |
| **2. Realtime core** | Serialized per-board mutation queue with revisions; items (notes/actions) create/move/resize/edit/delete/restore with the permission table; holds (leases); edit leases with versions; activity log; all resource limits | Two browsers drive notes through the protocol (test client + minimal HTML debug view) |
| **3. Canvas client** | Konva board per spike learnings: fit-width + min scale, zoom slider / Ctrl keys / pan / Focus, note tool ghost, lift/settle, resize with font scaling, editor overlay, "is writing…", remote interpolation, Team panel, Activity panel with Restore, reduced motion. **Acceptance gate:** Safari, iPad touch and IME input (outstanding from the spike) | Full note-taking retro without facilitator tools |
| **4. Facilitator** | Tidy / Undo tidy rules; actions (owner, links, drop-into-Actions, drop-on-action); timer with chime; Remove, Lock, Regenerate facilitator link (atomic) | Run a whole retro end to end |
| **5. Export, retention, ship** | CSV (formula-neutralised) / JSON / Copy for Confluence with fallback; HMAC HTTP tokens; delete now; daily counters; privacy page; deploy files; prod cutover with 30-day backup | Live on sprintretro.uk |
