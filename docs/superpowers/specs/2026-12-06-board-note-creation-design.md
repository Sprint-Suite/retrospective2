# Board note creation (layout redesign, story 2)

**Status:** design, 2026-12-06. Brief: `2026-12-06-board-ui-ux-handoff.md` §3 "Primary note
creation", "Create within a column", "Column headers". Story 1 (`2026-12-06-board-layout-design.md`)
records the split.

## Intent

Adding a note should be obvious, should say where the note will land, and should work from the
keyboard. Cancelling a new note must leave nothing behind. Today a create makes an empty note on
the server before anyone types, so Esc or a click away leaves an empty note on the board for
everyone.

## Goals

1. Every column has a persistent header control: **+ Add note** (Keep, Stop, Start) and
   **+ Add action** (Actions), with accessible names such as "Add note to Keep Doing".
2. The expand control moves into the same header, named "Expand Keep Doing" etc.
3. The global **+ Add note** offers a column choice, so it can be finished from the keyboard or by
   two taps. Clicking the board with the ghost note still works.
4. A new note is a **local draft** until it is saved. Cancelling it, or saving it with no text,
   sends nothing.
5. After saving, the new item is visible: the view pans to it if needed.

## Non-goals

- Voting, templates or any new note type. Actions keep their model and fields (a `create` of
  kind `action`, exactly as the Note tool makes one in the Actions column today).
- Changing note sizes, colours, the tidy packing or the zoom maths.
- "X is writing…" presence for a draft that is not on the server yet (see Trade-offs).

## Approaches (WebSocket protocol, David chose 1)

1. **Create on save.** `create` gains an optional `text`; the client holds a local draft until
   Save. Cancel sends nothing. Chosen: no empty note ever exists, so nobody sees it flash, no
   number is spent, and Activity and Deleted notes stay clean. The server change is one optional
   field with the existing `edit_save` text rule.
2. A new `discard_new` route that hard-deletes an empty, never-saved note held by its author.
   Rejected: a new destructive route on the anonymous boundary, and others still see the flash.
3. The client sends the ordinary `delete`. Rejected: every cancel lands in Deleted notes
   (restorable as an empty note) and in Activity.

## Protocol change (the security boundary)

- `schemas/ws.js`: `create` gains `text: z.string().min(1).max(500).optional()`. The 500 cap is
  `edit_save`'s; `min(1)` means "no text" is only ever an absent field.
- `itemRoutes.create`: with `text`, the item is created and its text set **inside the same
  `commit`**, so it is one revision and one `item_created` carrying the text. No edit lease is
  given and no `editing` event is sent: nobody is editing it. Activity gets the one `created`
  entry. The `notes_created` counter and `board_full`, tidy-undo clearing and all existing checks
  are unchanged.
- Without `text`, `create` behaves exactly as today (lease and all). Kept because a tab loaded
  before the deploy still sends it, and the e2e helpers use it. The current client stops sending
  it.
- `items.createItem` takes an optional `text` and inserts it in the same INSERT; `version` starts at the DB default (1).
  Saving later works through `edit_save` with the item's version, as for any unedited note.
- No schema migration: `items.text` already exists.

Who may create is unchanged: any admitted participant, **including on a locked board** (lock gates
only the team-link hello, `lib/ws/hello.js`). Text is neither interpreted nor rendered as HTML
anywhere new.

## Client design

### Draft editor (`model/editor.js`)

A draft is an editor with `itemId: null` and `draft: { kind, geometry }`. It reuses the editor's
phases:

- `open`: typing as usual. `finish` (Ctrl+Enter, Esc, blur) with trimmed-empty text closes it and
  sends nothing. With text it sends `create { kind, x, y, w, h, text, ref }` and goes `saving`.
  Esc keeps "finish" deliberately, as for existing notes, so a stray Esc never loses text.
- **Cancel**: a draft always shows Save and Cancel buttons. Cancel discards the draft, even with
  text, and sends nothing.
- `item_created` with the pending ref closes the editor. `refused` with that ref reopens it with
  the draft kept and a notice (`board_full`: the existing "board is full" message; anything else:
  "The note could not be added; copy your text").
- Disconnect with no create pending: `offline` with the draft kept; on welcome it reopens.
- Disconnect **with a create pending**: the outcome is unknown and is not guessed. After welcome
  the draft stays open with its text and the notice "You were disconnected while adding this.
  Check the board before saving again." In this state blur and Esc never send; only the Save
  button or Ctrl+Enter does. The notice stays until Save or Cancel. A duplicate is possible if the
  first create had landed; the user is warned and can delete it. (A durable operation id would
  need a schema change; rejected for one rare ≤10 s window. Debate 2026-12-06-design-final.)
- The 10 s save timeout applies to a draft save as to a note save.
- `unsaved` is true for a draft with text, so the beforeunload guard and "finish your current note
  first" both cover drafts.

No lease, no `edit_start`/`edit_renew` for a draft.

### Focus and blur contract

- Blur finishes only when focus leaves the editor root (`relatedTarget` outside it); Tab to
  Cancel or Save never saves first.
- Save and Cancel `preventDefault` on `pointerdown` and `mousedown`, so a pointer or touch press
  keeps focus in the textarea; they act on `click` (mouse, touch, keyboard).
- After save, cancel, or a refusal followed by cancel, focus returns to the control that started
  the add (the column button, or the global + Add note).

### Draft on the canvas

The draft is painted as a note-shaped rectangle in the author's colour on the UI layer (like the
Note tool's ghost, but not rotated) at its geometry. The overlay textarea sits over its text box
with `overlayBox`, as for a real note, and focuses on open. When the `item_created` arrives the
real note replaces it.

### Where a new item goes

- **Per-column add:** the first free slot in that column, using the Actions slot grid
  generalised to any column (two across, 194 apart, rows 146 apart from y = 72, 13 in from the
  column edge, standard size). If the column is full of slots, below its lowest item. This is the
  client mirror of `items.actionSlot`; the server still validates geometry as it does today. The
  view pans to reveal the draft (`revealRect`) before the editor focuses.
- **Global + Add note:** the "Add to…" menu (the four columns, each doing the per-column add) opens
  only from the keyboard (Enter or Space); pointer users place with the ghost or use the column
  buttons. Enter or Space on an armed tool whose menu is closed opens the menu; otherwise
  pressing the button again disarms. Esc closes both.
- Kind follows the column (`kindAt`), as today.

### Column header strip

The column titles and the expand glyph move from the canvas into an HTML strip above the stage.
The strip is a layout sibling **above** the stage container, taking height, never overlaying it;
the stage, its `clientHeight`, `revealRect` and the editor overlay are all measured below it, so a
revealed draft cannot sit under the strip. It sits
inside the board workspace and outside the zooming surface, so the add controls stay visible
when scrolling down. Each header is positioned with `toScreen` on every view change (it tracks
horizontal pan and zoom; it does not scroll vertically). Two lines: title, then the quiet add
button; the expand button at the far right. At narrow column widths the title truncates with an
ellipsis and the add button shows its icon only; the accessible names do not change.

The canvas keeps the column bodies and the 56-unit header band height (left blank), so no note
geometry or `clampToBoard` rule changes. The `columns()` probe reads the HTML titles.

Members can add notes, so they see the add controls; offline or while another draft or note is
unsaved, the controls are disabled with the existing titles ("Reconnecting…", "Finish your current
note first").

## Trade-offs accepted

- Teammates no longer see a new note being written until it is saved.
- Two people can draft into the same free slot; the second note overlaps the first (as two
  Note-tool clicks can today). Tidy resolves it.

## Testing

- Server: `create` with text makes one item with that text and version 1, sends `item_created`
  with the text and no `editing`, holds no lease, logs one `created`; the schema rejects empty
  text, text over 500 and unknown fields; a `board_full` create writes no row, spends no number
  and sends no `item_created`; an admitted participant creates on a locked board; without text,
  today's behaviour (lease and `editing`) is unchanged. Removal is tested where it acts: the
  socket closes and the token cannot rejoin.
- Editor model: unit tests for every draft transition above.
- Slot finder: unit tests (empty column, partly full, full grid).
- e2e: per-column add in each column lands there and is visible; Esc on an empty draft, and
  Cancel on a typed **unsent** draft by mouse, keyboard (Tab+Enter) and touch, leave no item on
  the server and nothing in Deleted notes; focus returns to the starting control; the draft
  textarea is not under the strip at high zoom and limited height; keyboard-only path via "Add to…"; a second
  participant sees the note only after save; header strip follows pan and zoom and expand still
  works.

## Left to the builder

File layout, the header strip's CSS (to the brief's §4 tokens), and the exact menu markup (reuse
`panels/menu.js`).
