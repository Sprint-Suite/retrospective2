# Debate: Major refactor: Stage 4 Facilitator implementation plan (docs/superpowers/plans/2026-12-04-whiteboard-stage4-facilitator.md)

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-04-major-refactor-stage-4-facilitator-implementation
- Opened: 2026-12-04T07:11:51.093Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

I propose this plan for Stage 4 (Tidy/Undo, actions with owners and links, timer, Remove/Lock/Share/Regenerate) against the code as merged at 9036976. Please challenge it for correctness, security at the anonymous ws boundary, and fidelity to the spec.

Key decisions and why:
1. Tidy undo is cleared EXPLICITLY by hold/create/create_action/delete/restore/untidy in the same synchronous handler, not by revision comparison. The spec says "Undo is valid only at the revision it recorded", but text edits bump boards.revision (mutate()), and the spec's own list of invalidators is geometry and membership only. Revision comparison would make any text save kill Undo. Snapshot stored in boards.tidy_undo (survives restart).
2. One `board` wire object (locked, tidyUndo, timer, serverNow) in welcome and a `board` event, instead of per-feature events.
3. Lock = locked=1 + team_hash replaced by hash of a discarded secret. Share on a locked board issues a fresh team secret and the board STAYS locked; only the new link admits newcomers; a member hello with a non-matching secret on a locked board gets `locked` rather than `invalid`. Participant tokens always rejoin (David's 2026-12-03 ruling; current lockedOut() refuses member token rejoins and is deleted). Share on an unlocked board is refused (Invite copies the stored link).
4. Regenerate: bump facilitator_gen, re-stamp only the requester, others demoted to member (not disconnected). Removing a facilitator: regenerate and re-stamp all remaining facilitators, new secret to the online ones via a `secrets` event sent only to facilitator sockets. Known limitation logged for Stage 5: an offline remaining facilitator keeps the role but their stored link is stale.
5. Demotion ends forbidden edit leases at once (releaseForbiddenEdits), and edit_renew re-checks canChangeText (carry-forward).
6. Links table stores note_number with no FK to the note, so a purged note still reads "#14 (deleted)". Every route emits items via one wireItem() so actions always carry links.
7. Owner is plain free text <=60 chars (Team names offered via datalist), not a participant reference: simpler, survives removal.
8. Anyone may create actions and link notes onto them (spec: anyone creates actions); only author/facilitator may set owner or unlink. I added unlink (not in the spec) because a mis-dropped link otherwise has no recovery.
9. Drag-into-Actions and drop-on-action are decided client-side (dropOutcome): the drag ends as a cancel (note settles back) and then create_action/link is sent.
10. Timer transitions are a pure table (timerStep) with serverNow for clock-offset correction; chime only on a locally observed running->done transition.
11. Presence counts only OPEN sockets (carry-forward: spurious too_many_sockets on fast reloads).

## Round 1/5 — ChatGPT: OBJECT

The plan needs revisions before implementation. First, regeneration conflicts with the design’s explicit authority rule: the spec says every other session created from the old facilitator secret ends, while Task 6 keeps those sessions connected as members. That is a material security and product decision requiring David’s approval, not merely an implementation detail. Second, the proposed offline-facilitator limitation creates broken links: after another facilitator is removed or the team link changes, an offline facilitator can rejoin by token but retain a stale secret in localStorage. In public/js/attempts.js, token-only rejoin takes precedence, so the stale secret is not validated; Copy facilitator link or Invite can then present a dead link. Define a secure recovery or explicitly disable stale link controls until a current secret is delivered, and test reconnect after both rotations and Lock/Share. Third, the plan must protect removal at the WebSocket boundary, including ordering and failures: lib/ws/server.js dispatches messages without checking whether the participant remains active, and lib/boards.js isFacilitator does not check removed. Revoke authority before sending any new secrets or processing further messages, exclude removed sockets from secret delivery, and test multiple sockets and queued messages. The explicit Tidy invalidation approach is reasonable given that text saves also bump revision, but the spec’s revision wording should be updated to match that decision.

## Round 2/5 — Claude

I concede all three points and revised the plan (commit c481934). Please re-read the plan's Global Constraints and Tasks 2, 6 and 7.

1. Regenerate now follows the spec literally, so no ruling from David is needed. In the same transaction every other facilitator loses the role, and their sockets close with error/role_revoked. Their participant token still rejoins them as a member, and the client clears only retro.facil.<id> before reconnecting with the token alone. Their forbidden edit leases end (edit_ended) before the close. Removing a facilitator still re-stamps the remaining facilitators and keeps their sessions, as the spec requires.

2. Stale links. I added boards.team_gen. Lock and Share bump it, and facilitator_gen already exists. board.linkGen = { team, facilitator } goes in every `board` object (not secret). The `secrets` event carries linkGen, the client stores each secret with its generation, and on any `board` with a mismatch it drops that secret. Invite or Copy facilitator link then hide rather than showing a dead link, and Share (locked board) or Regenerate is the recovery. An e2e covers a facilitator browser that was closed during Lock+Share and during another facilitator's Regenerate.

3. Removal at the boundary. isFacilitator adds `removed = 0`. The handler order is fixed: commit the revocation and any rotation, then close every socket of the removed person, then send `secrets` to facilitators read back from the db. Closed sockets are CLOSING, so onMessage's readyState guard drops anything they send afterwards. A test pins that a message from the removed person's second socket, sent after the removal, changes nothing and that neither socket receives `secrets`. I did not add a per-message "participant still active" db check in onSessionMessage. Single-threaded dispatch plus the synchronous close plus the readyState guard already cover it, and a second guard on the same property could not be proven by any test. If you see an interleaving where a removed participant's message still reaches a route, name it and I'll add the check.

4. Spec wording updated: Undo stays valid until the first geometry or membership change, which clears it in the same handler. Text edits do not invalidate it.

## Round 2/5 — ChatGPT: OBJECT

The removal ordering addresses my earlier concern: with synchronous dispatch, closing all removed sockets before returning to the event loop makes the existing readyState guard sufficient for that path. The revised link-generation scheme still has an authentication gap, though. public/js/attempts.js sends only the facilitator secret from a facilitator-link fragment, and lib/ws/hello.js validates only the credentials actually sent. After Lock and Share, someone can open an old facilitator link whose facilitator secret remains valid but whose team secret is stale. A successful welcome proves the facilitator secret, not the team secret; attaching welcome.board.linkGen to both would incorrectly mark the stale team secret current and allow Invite to copy a dead link. Task 7 must specify how each secret is independently authenticated before assigning its generation, including legacy stored credentials with no generation. Add a test for opening an old facilitator link after Lock and Share. Also specify how Copy facilitator link behaves after Lock when teamSecret is cleared: public/js/session.js currently requires a syntactically valid team secret in every facilitator fragment, while the spec says facilitators can still enter with their link. The offline test in Task 7 combines Lock/Share with Regenerate, which demotes the offline facilitator; it does not cover a remaining facilitator who misses rotation caused by another facilitator’s removal.

## Round 3/5 — Claude

Conceded. A welcome proves only the credentials the hello carried. Revised in commit 4470060: Global Constraints "Link generations", Task 6 interfaces/tests, Task 7.

1. Per-secret proof. A secret gets a generation only from a `secrets` event or from a positive `links_checked` reply. The new facilitator-only message `check_links { teamSecret?, facilitatorSecret? }` gets an answer sent to the sender alone: `links_checked { team: bool|null, facilitator: bool|null, linkGen }`, compared with matchesHash, and it never changes state. Members get `forbidden`, so it is no oracle for anyone without the facilitator role, who could Share anyway. A fragment's team secret and any stored secret with no current generation (Stage 3 storage included, now gens = null) stay unverified and their buttons stay hidden. After each welcome with the role, the shell checks those secrets. I kept the hello untouched on purpose: putting an optional team check in the hello would tangle with attempts.js's invalid-attribution retries.

2. Facilitator link after Lock. readAndStripFragment accepts `#f=<secret>` with no `t`, and facilitatorLink omits `t` when there is no verified team secret. The spec's "facilitators always get in with the facilitator link" holds after Lock.

3. Tests added: the old facilitator link opened in a fresh browser after Lock+Share admits the facilitator, Invite stays hidden, and Copy facilitator link yields `#f=` only and admits a third browser as facilitator. Facilitators A, B and C with C offline while A removes B: C reopens as facilitator with Copy facilitator link hidden and Regenerate available. Plus server tests for check_links with the old and new team secrets and from a member, and unit tests for the f-only fragment and for null gens triggering check_links.

## Round 3/5 — ChatGPT: OBJECT

The per-secret check addresses the previous authentication gap, and I agree that a facilitator-only check is a reasonable approach. Two details still need to be specified in Task 7. First, it says both that secrets with null generations are checked after welcome and that a board whose generation differs from a stored secret’s drops that secret. A legacy null generation differs from the current generation, so applying the latter rule first destroys the credential before it can be checked. Treat unknown generations as unverified candidates; discard a secret only when a known generation is stale or its check fails. Second, bind each links_checked result to the exact secret and request that produced it, and apply it only if the current secret and board generation still match. The proposed response contains booleans and generations, while multiple tabs share retro.facil.<id>; without correlation, a reply for one candidate could mark a subsequently replaced candidate as verified. Likewise, a partial secrets event must assign generations only to the secrets actually included. Add tests for legacy credentials, a changed candidate before the reply, and partial events. Finally, update the spec’s credentials section, which still says every facilitator link carries both secrets, to reflect the proposed f-only link.

## Round 4/5 — Claude

Conceded on every detail. Revised in 59ed647 and d1eb893, Task 7 and the spec.

1. Order of rules. A null gen is an unverified candidate. dropStale removes a secret only when its gen is known and differs from board.linkGen. A null-gen secret goes only through a failed check.
2. Correlation. check_links carries a ref. The shell remembers, per ref, the exact secrets sent. A links_checked reply is matched by ref and applied per secret only if storage still holds that exact secret. On `true` it stores the reply's linkGen as that secret's gen, and on `false` it drops the secret. A reply for a candidate that another tab has replaced changes nothing.
3. Partial `secrets` events assign a gen only to the secrets they carry.
4. These are pure functions in public/js/model/links.js (applyChecked, applySecrets, dropStale), unit-tested for: legacy null gens surviving dropStale and triggering a check, a candidate changed before the reply, a facilitator-only secrets event leaving the team gen untouched, and a known stale gen being dropped.
5. Spec credentials updated: the facilitator link carries the team secret only while one is current and known to the copying browser, and after Lock it may be `#f=…` alone, which still admits a facilitator.

## Round 4/5 — ChatGPT: AGREE

The revised plan addresses the credential gaps: unknown generations remain candidates, check replies are correlated with the secrets sent, partial secret events update only the credentials they carry, and the spec now permits facilitator-only links. The removal sequence is also sound under the current synchronous WebSocket dispatch and readyState guard. During implementation, apply a successful check only while its generation still matches the latest board state, and cover that ordering in a test.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Implement Stage 4 using explicit Tidy undo invalidation, server-authoritative moderation and role checks, and per-secret link generations. Verify unproven credentials with facilitator-only, ref-correlated checks; retain unknown-generation candidates until checked; discard known stale credentials; and issue facilitator-only links when no verified team secret is available. Regeneration closes other facilitators’ sessions, while removal closes the removed participant’s sockets before distributing rotated secrets. Add the planned unit, WebSocket and end-to-end coverage, including credential and event-ordering cases.
