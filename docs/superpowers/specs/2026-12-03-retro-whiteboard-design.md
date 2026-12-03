# Retro Whiteboard — design

Date: 2026-12-03. Status: draft, builder-checked; pending ChatGPT design debate and David's approval.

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
- **Fixed logical board** (e.g. 1600 units wide; grows taller as notes are added), rendered on a Konva stage scaled to fit each viewport. Everyone sees the identical layout at different scales.
- **Zoom**: personal zoom − / + / Fit board, and a ⤢ **Focus column** button on each column header that animates the view to fill the screen with that column. Esc returns to Fit. Discussion happens on the facilitator's shared screen; no view syncing.
- **Desktop first; touch works**: tap tool then tap to place; drag/resize by finger via Konva's pointer handling. No phone-specific layout.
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
- **Moderation**: facilitator can **Remove** a participant (disconnects them, revokes their token; their notes stay) and **Lock board** (no new joins). A removed person can rejoin under a new name until the board is locked; Lock is the real barrier, and nothing stronger is attempted because it would require tracking.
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
- Logged: note added, text edited (on finish), moved between columns, resized, deleted, restored, action created, Tidy/Undo, timer start/stop/reset, joined/left/removed, board locked.
- Not logged: moves within a column.
- Entry: time, name + colour, what, note ref. Shown to everyone in a collapsible panel under Team. Delete entries carry **Restore** (author/facilitator).
- Deleted with the board.

### Export (facilitator)
- **CSV**: one row per item — `Type, #, Column, Text, Author, Owner, Linked notes, Created`. Activity log as a separate CSV.
- **JSON**: the whole board (notes, actions, links, team, activity).
- **Copy for Confluence** (Cloud): puts rich HTML on the clipboard — title/date, attendees, one table per column, actions table with owner and source notes. Must be verified by pasting into a real Confluence Cloud page.
- Deleted notes are excluded. No data in exports beyond what is on the board.

### Retention and deletion
- Boards persist in SQLite (survive restarts).
- **Delete now**: facilitator, confirmed by typing the board name; everything is removed immediately; connected users see "This board has been deleted".
- **Expiry: 14 days after creation**, shown in the banner ("Deleted automatically on 17 Dec"). Boards with no notes after 24 hours are deleted early. The daily retention script performs both.

### Usage counting
- Server-side daily counters only: boards created, notes created, exports. No IPs, names or cookies.

### Abuse limits (config, adjustable)
- 30 participants per board, 300 notes, 500 chars per note, 60-char board name.
- Board creation rate limit ~10/hour per address, held in memory only.
- **Cloudflare Turnstile** on board creation, reusing Scrum Poker's `lib/turnstile.js`. The privacy page states that Cloudflare processes visitor addresses for bot checks; the app itself still stores none.
- All user text rendered as text (Konva text / `textContent`), never HTML. The Confluence HTML export escapes all user text.

### Polish requirements (slick over simple)
- **Pick up**: lift — slight scale-up, deeper shadow, 2–3° tilt; follows the pointer with small easing lag.
- **Drop**: settle animation; target column softly highlights when hovered with a note.
- **Remote drags**: interpolated between network updates; holder's colour ring.
- **Tidy / Undo**: notes fly to positions, staggered.
- **Resize**: text grows live.
- **Focus column / Fit**: animated zoom.
- **Delete / restore**: shrink-fade out, pop in.
- **Text editing**: the HTML overlay must match the painted note exactly at every zoom so switching between editing and display is invisible.
- **Reduced motion**: honour `prefers-reduced-motion` (animations become instant).

## Where the weight is earned

The **untrusted-input boundary**: every WebSocket message from an anonymous client. Each is zod-validated, checked against the sender's token and role (author / facilitator / removed / locked), and rate-limited. This gets the deep testing; the canvas UI gets ordinary care plus Playwright flows.

## Left to the builder

Data schema and migration (drop company/auth tables), ws message protocol, colour palette, exact standard note size, Konva layer structure, interpolation method, file layout within the 400-line limit.
