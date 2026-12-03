# Retrospective

Done means: David's team can run a full retro on it: create a board, invite by link, add and arrange notes, tidy, create actions, run the timer, export, and delete. Anything else (voting, AI, paid tier, accounts) is a new project.

**Where the weight is earned:** the anonymous WebSocket/HTTP input boundary: validation, secret/token checks and role checks. Everything else gets ordinary care.

## Code quality

This repo follows the shared standard. Before changing code, read
`/var/www/CodingStandards/CLAUDE.md`; thresholds are in
`/var/www/CodingStandards/core/THRESHOLDS.md`, scope rules in
`/var/www/CodingStandards/core/SCOPE-DISCIPLINE.md`. Do not copy them here.

The gate is `npm run verify`. Any deviation from a threshold is an
ADR in `docs/adr/`, never an inline disable.
