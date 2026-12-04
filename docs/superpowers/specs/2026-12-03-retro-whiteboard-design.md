# Retro Whiteboard — design

Date: 2026-12-03. Status: builder-checked, agreed with ChatGPT (design-final), spike passed; pending David's approval.

## Stop condition

**Done means David's team can run a full retro on it: create a board, invite by link, add and arrange notes, tidy, create actions, run the timer, export, and delete.** Anything else (voting, AI, paid tier, accounts) is a new project.

## Intent

Rebuild `/var/www/retrospective` from a suite-login card board into a free, standalone, Jira-whiteboard-style retro board. It stays a member of the Sprint Suite family (suite theme, suite links) but needs no suite login: anyone with a link can create or join.

Why: a good tool for David's own team first; second, a public demo of David's work that drives traffic to the suite. A paid tier (e.g. AI that evaluates notes and drafts actions) may follow later across all tools. This is the first tool in a wider programme to decouple each suite app from the suite login.

**Build mantra: slick over simple.** Where the plain option works but feels flat, spend the extra work on polish.

## Goals

- Create a board from a splash page (board name + your name); creator becomes facilitator.
- Invite by a shared team link; joiners appear in the Team column with a unique colour.
- Sticky notes picked from a tool menu, dropped anywhere in Keep Doing / Stop Doing / Start Doing / Actions, typed into, resized (text scales with size), dragged between columns.
- Tidy: facilitator arranges every note into a grid per column; undoable.
- Actions created from notes, linked back to one or more notes.
- Shared countdown timer controlled by the facilitator.
- Export (CSV, JSON, Copy for Confluence) and delete; automatic expiry.

## Non-goals (this project)

Voting; paid tier; AI; accounts or suite login; a dedicated phone layout; live keystroke streaming; follow-the-facilitator view; per-note spotlight; due dates on actions; undo beyond Tidy-undo and restoring deleted notes.

## Anti-goals

- Storing anything beyond what running the board needs (no IPs on disk, no cookies beyond the board token, no tracking).
- A board where one stranger with the link can wreck a meeting with no recourse.
- A tool that feels like a form with columns rather than a whiteboard.

## Constraints

- No production data exists (the app was never used); cutover replaces the schema outright, no migration.
- Reuse this repo, domain (sprintretro.uk), deploy, suite theme (`/var/www/suite/shared/theme`), pino logging, zod validation, retention script. Remove `@suite/auth-client`, company tables, card-list UI.
- Server patterns (guest join by link, rejoin token, room sweep, facilitator role, ws schemas) are adapted from Scrum Poker (`/var/www/scrumpoker/lib`).
- Third-party libraries only under permissive licences (MIT/BSD/Apache).
- Code standard: `/var/www/CodingStandards` thresholds; not yet wired in this repo (offer `audit-standards`).
- `.env` lives outside the repo (`~/.config/retrospective/.env`) so ChatGPT/Codex reviews never read secrets.

## Approaches considered (how notes are rendered)

1. Plain JS, notes as DOM elements + interact.js — simplest, theme/a11y for free; judged to lack polish without extra work.
2. **Konva (MIT) canvas — chosen by David** for slick dragging, smooth zoom and built-in animations (Tween). Costs accepted: text editing via an HTML overlay, theme colours mirrored in JS, canvas invisible to screen readers.
3. React + react-moveable/dnd-kit — rejected: introduces a framework and build step absent from every sibling app.

Realtime sync stays on the existing `ws` server with the server authoritative. CRDT libraries (Yjs) were considered and not needed: notes are short, single-author edited, and held while dragged.

## Decisions

### Board and screens
- **Fixed logical board** (e.g. 1600 units wide; grows taller as notes are added), rendered on a Konva stage scaled to fit the viewport **width** and scrolled/panned vertically. Everyone sees the identical layout at different scales. A minimum scale keeps text ≥12px at the standard Tidy note size; below it the board pans horizontally instead of shrinking.
- **Zoom and pan** (personal; discussion happens on the facilitator's shared screen, no view syncing):
  - Zoom slider (50–300%) zooming about the viewport centre; Ctrl+wheel zooms at the cursor; **Ctrl + / Ctrl − / Ctrl 0** zoom in / out / fit width (the board takes these over from browser page zoom).
  - **Drag empty board to pan** (grab cursor); wheel scrolls, Shift+wheel pans. Dragging a note still moves the note.
  - ⤢ **Focus column** in each column header animates to that column with a margin either side; panning works from there. Esc returns to Fit width — but Esc inside the note editor only finishes editing.
- **Desktop first; touch works** (iPad/tablet testing deferred to the build, by David): tap tool then tap to place; drag/resize by finger via Konva's pointer handling. No phone-specific layout.
- Banner, toolbar, Team and Activity panels are HTML (themed); the board area is the Konva canvas.

```
┌ Banner: retro name · ⏱ 05:00 ▶ ⏸ ↺ +1 · Tidy · Export · − + Fit ────────┐
├ Tools: [Note] ───────────────────────────────────────────────┬───────────┤
│ Keep Doing ⤢ │ Stop Doing ⤢ │ Start Doing ⤢ │ Actions ⤢      │ Team      │
│  #1    #3    │   #2         │               │  A1 ↳#3        │ ● David   │
│              │              │               │                │ ● Alex    │
│              │              │               │                ├───────────┤
│              │              │               │                │ Activity ▾│
└──────────────┴──────────────┴───────────────┴────────────────┴───────────┘
```

### Identity and roles
- Joining = typing a name on the join page. The server issues a random **participant token** stored in the browser (localStorage, per board). Refresh or rejoin in the same browser keeps identity, colour and authorship. A different browser/device is a new participant.
- Creating a board returns **two links**: the team link (share) and a private **facilitator link**. Opening the facilitator link on any device grants the facilitator role. Both are long unguessable random codes.
- Each participant gets a distinct colour from a fixed palette, shown beside their name in Team; their notes use that colour.

### Permissions

| | Author | Facilitator | Everyone else |
|---|---|---|---|
| Move / drag between columns | ✅ | ✅ | ✅ |
| Resize | ✅ | ✅ | ✅ |
| Edit text | ✅ | ✅ | ❌ |
| Delete | ✅ | ✅ | ❌ |
| Restore deleted note | ✅ | ✅ | ❌ |
| Tidy, timer, export, delete board, remove person, lock board | ❌ | ✅ | ❌ |

- A note being dragged is **held** by the dragger (outlined in their colour); others cannot grab it until it drops. Holds expire if the holder disconnects.
- **Moderation** (decided by David 2026-12-03): facilitator can **Remove** a participant (disconnects them, revokes their token; their notes stay) and **Lock board**.
  - **Lock retires the current team link**: its secret stops working for anyone. People already on the board are unaffected — their participant tokens still rejoin after a reload or network drop.
  - **Share** (the Invite button) on a locked board issues a **fresh team link** for the same board; only the new link admits new people. The old, possibly leaked link stays dead.
  - So a leaked link is handled by: Remove the stranger → Lock (kills the leaked link) → Share a fresh link privately with anyone still to join.
  - Facilitators always get in with the facilitator link (rotated separately with Regenerate facilitator link). Nothing stronger than this is attempted because it would require tracking people.
- **Multiple facilitators** are allowed: anyone opening the facilitator link becomes one, including on a locked board. The facilitator menu offers "Copy facilitator link". A lost facilitator link has no recovery; the board expires normally.

### Notes
- Numbered per board in creation order: `#1, #2, …`; actions `A1, A2, …`.
- Pick the Note tool → a ghost note follows the pointer → click/tap to drop → editor opens immediately.
- **Text becomes visible to others when the author finishes** (blur or Ctrl+Enter). Until then others see an empty note in the author's colour with "Alex is writing…".
- Text scales with note size (font size computed from note dimensions). Max 500 characters.
- Delete is a soft delete: hidden, kept until the board is deleted, excluded from exports, restorable from the Activity log.

### Tidy
- Facilitator only. Every note in each column is resized to a standard size and laid out left-to-right, top-to-bottom in **creation order**; the Actions column too. Text that doesn't fit scrolls within the note.
- One-off: notes remain freely movable afterwards; new notes land where dropped.
- The button becomes **Undo tidy** until anyone moves a note; undo restores previous positions and sizes.

### Actions
- Actions are items like notes with the same permission rules (anyone moves/resizes; author or facilitator edits text and owner, deletes, restores) and count toward the 300-item cap. **Anyone** can create an action.
- A note's column is the one containing its centre. Dragging a note into the Actions column creates an action linked to it; the note animates back to its previous position.
- "Create action" on a note creates an action in the Actions column linked to that note. Dropping another note onto an action adds a further link. Actions can also be created directly in the Actions column.
- Fields: text, **owner** (picked from Team or typed free-text), linked notes.
- Link display: `↳ from #14 "first ~40 characters…"`; clicking scrolls to and flashes the source. Deleted source shows `#14 (deleted)`.

### Timer
- Facilitator: start/pause, reset, +1 min, click the time to set a new duration (default 5:00).
- Server stores the end time; clients count down locally, so late joiners and refreshes are correct.
- At 0:00: short chime (per-user mute) and flashing 00:00. Nothing locks.

### Activity log
- Logged: note added, text edited (on finish), moved between columns, resized, deleted, restored, action created, Tidy/Undo, timer start/stop/reset, joined (first time only; leaving is shown by Team presence, decided by David 2026-12-03)/removed, board locked, new team link issued.
- Not logged: moves within a column.
- Entry: time, name + colour, what, note ref. Shown to everyone in a collapsible panel under Team. Delete entries carry **Restore** (author/facilitator).
- Deleted with the board.

### Export (facilitator)
- **CSV**: one row per item — `Type, #, Column, Text, Author, Owner, Linked notes, Created`. Activity log as a separate CSV. **Formula neutralisation** on every user-controlled cell: if the original value, or the value after leading whitespace/control characters, starts with `= + - @ \t \r`, prefix `'`. Tested against a malicious-strings fixture.
- **JSON**: the whole board (notes, actions, links, team, activity).
- **Copy for Confluence** (Cloud): rich HTML on the clipboard — title/date, attendees, one table per column, actions table with owner and source notes. Every user field escaped. If the clipboard write fails, a dialog shows the rendered HTML in a contenteditable region for manual select-and-copy (keeps rich content); if that fails too, it says plainly that plain text won't paste as a table. Verified by pasting into a real Confluence Cloud page.
- Exports exclude secrets, token hashes and deleted content; links to deleted notes keep only `#14 (deleted)`.

### Retention and deletion
- Boards persist in SQLite (survive restarts), with `PRAGMA secure_delete=ON` and routine WAL checkpoints.
- **Delete now**: facilitator, confirmed by typing the board name; the board is gone from the app immediately; connected sockets get "This board has been deleted" and are closed.
- **Expiry: 14 days after creation**, shown in the banner. Boards where no item (note or action, including deleted ones) was ever created are removed after 24 hours.
- Expiry is enforced on join, on every operation and at startup; an in-process cleanup timer runs every 15 minutes and closes sockets of removed boards. The existing retention code (based on `closed_at`) is rewritten.
- **Claims are limited to what is verified**: "removed from the app immediately / within 15 minutes of expiry while the server runs, or at next startup". No physical-erasure deadline is promised.
- **Backups**: board data is excluded from routine backups. The old production db is backed up once at cutover, kept 30 days, then destroyed; `docs/deployment.md` backup advice is updated to match.
- App logs never contain note text, names or secrets.

### Usage counting
- Server-side daily counters only: boards created, notes created, exports. No IPs, names or cookies.

### Abuse limits (config, adjustable)
- 30 participants per board, 300 notes, 500 chars per note, 60-char board name.
- Board creation rate limit ~10/hour per address, held in memory only. Express `trust proxy` set to the nginx hop only.
- Also bounded: 500 soft-deleted items (beyond that the oldest are purged permanently and the log says so; deletes are never refused), 2000 activity rows (oldest pruned), 100 distinct participants ever per board, 3 sockets per participant, 16 KB per ws message, 30 drag updates/second per socket (excess dropped). Coordinates and sizes must be finite and within board bounds (zod).
- **Cloudflare Turnstile** on board creation, reusing Scrum Poker's `lib/turnstile.js` with this app's hostname configured. The privacy page states that Cloudflare processes visitor addresses for bot checks; the app itself still stores none.
- All user text rendered as text (Konva text / `textContent`), never HTML. The Confluence HTML export escapes all user text.

### Polish requirements (slick over simple)
- **Pick up**: lift — slight scale-up, deeper shadow, 2–3° tilt; follows the pointer with small easing lag.
- **Drop**: settle animation; target column softly highlights when hovered with a note.
- **Remote drags**: interpolated between network updates; holder's colour ring.
- **Tidy / Undo**: notes fly to positions, staggered.
- **Resize**: text grows live.
- **Focus column / Fit**: animated zoom.
- **Delete / restore**: shrink-fade out, pop in.
- **Emoji**: via the OS picker (Win + . on Windows); nothing built.
- **Text editing**: the HTML overlay sits within 1px of the painted note at 50/100/200% zoom, with no visible reflow on commit.
- **Reduced motion**: honour `prefers-reduced-motion` (animations become instant).

## Security and consistency rules (agreed with ChatGPT, design-final debate)

**Credentials**
- Team link secret, facilitator secret and participant tokens are independent 256-bit random values, stored only as SHA-256 hashes; never in snapshots, exports or logs.
- Secrets travel in the URL **fragment** (`#…`) so they never reach server logs or `Referer`; the client exchanges them for a session on the ws handshake, then strips them with `history.replaceState`. Residual exposure to extensions and pre-replacement history is accepted.
- The facilitator link carries the facilitator secret and, while one is current and known to the copying browser, the team secret; after Lock it may carry the facilitator secret alone (`#f=…`), which still admits a facilitator. A facilitator's browser holds both in localStorage until the role ends or the board expires (accepted exposure); members' browsers hold only their participant token.
- Every ws operation is bound to the session's board and participant.
- HTTP export and delete use a short-lived HMAC-signed token issued over the authenticated ws: bound to board + participant, sent in a header, same-origin + `Origin` checked, 5-minute life for export, single-use for delete, revoked with the session.

**Facilitator authority**
- **Regenerate facilitator link** is one serialized operation: the requester receives the new secret in the same reply and their session is rebound; every other session created from the old secret ends.
- **Removing a facilitator always regenerates** the facilitator secret in the same operation, excludes the removed identity, and delivers the new link only to remaining facilitators, whose sessions stay valid.
- Removing anyone revokes their token hash and closes all their sockets.

**Consistency**
- Each board has a revision; the server serialises mutations.
- **Holds** are server-owned leases (~10s, renewed during drag), released on disconnect, never persisted (cleared on restart). Geometry updates without the current hold, or after it lapsed, are rejected.
- Acquiring a hold and invalidating Tidy-undo happen atomically. Tidy is refused while any hold exists ("N notes being moved"). Undo stays valid until the first geometry (hold, move, resize) or membership (create, delete, restore) change, which clears it in the same handler; text edits do not invalidate it (they bump the board revision, so the revision is not the test).
- **Edit leases**: 30s, renewed while typing, saved then released on blur, released on disconnect/expiry. Saves carry the note version; stale saves are rejected and the local draft stays in the editor with "This note changed; copy your text".
- Tests cover reconnects, duplicate tabs, stale messages, two facilitators racing Tidy/undo/remove, facilitator removal + rotation, expiry, HTTP token revocation, CSV fixtures.

## Accessibility

**Decided by David (2026-12-03): the board canvas is not accessible to keyboard-only or screen-reader users in this version, and the app says so.** The banner, toolbar, Team, Activity, splash, join and export UI are accessible HTML. An accessible list view is a candidate follow-up project.

## Konva spike — passed 2026-12-03 for desktop Chromium/Firefox; Safari, iPad touch and IME outstanding (Stage 3 acceptance gate)

Branch `spike/konva-feasibility` (throwaway, never merged). Measured headless: 60fps Chromium and 58–60fps Firefox with 300 notes + 10 simulated draggers at 1366 and 1920 widths; text overlay within 0.01px at 50/100/200%; standard note text 12.7px at 1366 fit-width. David tested in his own browsers and judged animation, note creation, drag and drop and typing "really good"; per-browser fps figures were not recorded. Safari/iPad deferred.

Build rules learned:
- **Resting notes use a cheap solid offset shadow; only the held note gets a blurred shadow.** Blurred shadows on 300 notes dropped Firefox to 13fps.
- Esc in the editor must not also trigger board-level Esc.

Original gate criteria, kept for the build's acceptance tests:

A throwaway spike must pass before the canvas approach is committed: latest Chrome, Edge, Firefox, Safari on a mid-range laptop at 1366×768 and 1920×1080, plus iPad Safari for touch; 300 items with 10 simulated remote draggers at ≥55fps during drag; text overlay within 1px at 50/100/200% zoom with IME input; touch resize; ≥12px text at standard Tidy size at Fit-width on 1366px.

## Where the weight is earned

The **untrusted-input boundary**: every WebSocket message from an anonymous client. Each is zod-validated, checked against the sender's token and role (author / facilitator / removed / locked), and rate-limited. This gets the deep testing; the canvas UI gets ordinary care plus Playwright flows.

## Left to the builder

Data schema and migration (drop company/auth tables), ws message protocol, colour palette, exact standard note size, Konva layer structure, interpolation method, file layout within the 400-line limit.
