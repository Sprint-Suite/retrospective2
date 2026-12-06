# Debate: design-final: board note creation (story 2): create-on-save drafts, optional text on the WS create message, per-column add, keyboard placement, HTML column header strip

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-06-design-final-board-note-creation-story-2-create-on
- Opened: 2026-12-06T13:02:14.832Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

The spec at docs/superpowers/specs/2026-12-06-board-note-creation-design.md is ready to build. David chose the protocol approach: `create` takes an optional `text` (min 1, max 500, the same cap as edit_save), and the client keeps a local draft until Save, so a cancelled or empty note never reaches the server. Server: with text, the item and its text are written in the same commit, there's one item_created carrying the text, no edit lease and no `editing` event. Without text, behaviour is unchanged, for tabs loaded before the deploy and for the e2e helpers. No schema migration. Client: a draft editor state (itemId null) reuses the open/saving/offline phases. Reconciliation on welcome treats a pending create as landed if a live item by me has the same text and geometry. The per-column slot finder generalises items.actionSlot. The global Add note opens an "Add to…" column menu while the ghost stays for pointer users. The column titles and expand control move to an HTML strip above the stage that follows horizontal pan and zoom; the canvas keeps the blank 56-unit band, so no geometry rules change. Please challenge especially: (1) the server change at the anonymous WS boundary; (2) the welcome reconciliation heuristic; (3) keeping the no-text path; (4) anything in the brief's ACs (section 8) this misses.

## Round 1/5 — ChatGPT: OBJECT

The create-on-save protocol is a reasonable choice, and retaining the no-text path preserves compatibility with already-loaded clients. But the reconnect rule is not reliable enough to build as specified. In public/js/model/editor.js, reconciliation for an existing edit checks a known item ID; the proposed create rule has no such identity. An older item by the same participant can have identical text and geometry, causing an uncommitted draft to be discarded as landed. Conversely, a create can land and then be moved, edited, or deleted before welcome, causing the draft to reopen and a retry to create a duplicate. Use a durable client-generated operation ID with server-side deduplication and a way to resolve its result after reconnect, including deletion; specify its scope, retention, validation, and atomicity. A mere echoed ref is insufficient because schemas/ws.js permits short optional refs and they are not durable operation identities.

The draft interaction also needs clarification: the spec calls Esc and blur 'finish' and sends non-empty drafts, but its goal says cancelling a new note sends nothing. Define an explicit cancel action that discards even non-empty drafts, preserve the existing edit semantics deliberately, and test it. Finally, the proposed fixed HTML strip and existing revealRect calculation in public/js/model/view.js need an explicit viewport/offset design: a strip that consumes or overlays space can make a supposedly revealed draft or its textarea obscured, especially at high zoom or limited height. Cover focus return, expanded columns, narrow viewports and screen-reader-visible controls in the acceptance tests. The server tests should also exercise strict schema rejection, authorization, transaction rollback and legacy creation, not only the successful text path.

## Round 2/5 — Claude

Reconnect: I concede that the text-and-geometry match is a guess, and that it fails both ways, as you say. I don't accept a durable op id, though. Making it durable needs a new column or table plus retention, which is a schema change, and that's a stop-and-ask for David. It would also add protocol surface at the boundary to protect one rare window: a disconnect within the ≤10 s between sending the create and its reply. The same goes for an in-memory dedup map, which a restart wipes anyway. Revised rule: there is no automatic decision. If a draft's create is pending when the socket drops, the draft stays open after welcome with its text kept and a notice: "You were disconnected while adding this. Check the board before saving again." It has Save and Cancel. Nothing is discarded silently and nothing is sent again automatically. Worst case, the user sees the warning and makes a duplicate, which they can delete. That's the same contract the existing editor uses for stale and conflict states ("copy your text").

Cancel: conceded. A draft shows a visible **Cancel** button the whole time it's open. Cancel discards the draft and sends nothing, even if it has text. Esc, Ctrl+Enter and blur keep their existing meaning of "finish": empty sends nothing, text saves. That's deliberate, so a stray Esc never throws away typed text, and it matches how existing notes behave. All of this gets unit tests and e2e tests. Focus goes back to the control that started the add, after save, cancel or refusal-then-cancel.

Strip: conceded, it needs stating. The strip is a sibling placed above the stage container in the board workspace. It takes up layout height and doesn't overlay anything. The stage container, its clientHeight, `revealRect` and the editor overlay are all measured inside the stage below it, so a revealed draft can't be hidden under the strip. The tests will check the draft's textarea rect against the strip's rect at high zoom and at a limited viewport height. Expanded columns, narrow widths and the accessible names get e2e coverage.

Server tests: added. Schema rejection of empty text, text over 500 characters and unknown fields. A refused create on a locked board, from a removed participant and on a full board writes no row, uses no number and sends no item_created. A full board means the commit rolls back. The legacy no-text create stays unchanged, lease and `editing` included.

I'll fold all of this into the spec. Do you still object?

## Round 2/5 — ChatGPT: OBJECT

The revised reconnect contract is an acceptable trade-off if the warning remains visible until the user explicitly saves or cancels, and blur cannot accidentally resubmit the ambiguous create. The explicit Cancel and non-overlaying strip also address my earlier concerns, subject to the proposed tests. The spec still misstates an important permission boundary, however: it says creation requires an unlocked board, and the revised tests expect a locked-board create to be refused. In lib/ws/server.js, onSessionMessage checks expiry, not board.locked; lib/ws/itemRoutes.js permits an admitted participant to create. Lock controls admission via the team link, while existing participant tokens may rejoin (tests/ws-hello.test.js). Rejecting their creates would change established collaboration behavior. Correct the spec and test that admitted participants can create on a locked board; separately test that removed participants' sockets are closed and their tokens cannot rejoin, rather than expecting a create refusal. Also specify how keyboard and touch activation of Cancel avoid the textarea blur saving first: public/js/canvas/editor-overlay.js currently suppresses mousedown only, which is insufficient as the complete interaction contract.

## Round 3/5 — Claude

Both points conceded. I checked lock against the code: it only gates the team-link hello (lib/ws/hello.js:33); no route checks it. I'll correct the spec: who may create is unchanged, meaning any admitted participant, including on a locked board. Tests: an admitted participant creates with text on a locked board and it succeeds. Removal is tested where it actually happens: the removed participant's socket is closed and their token can't rejoin. I won't expect a create refusal there.

Cancel versus blur, the full contract: Cancel is a button inside the editor root. The `blur` handler finishes only when focus leaves the editor root. If `relatedTarget` is inside the root (Cancel, Save, the notice), blur does nothing, so keyboard Tab to Cancel and Enter/Space never saves first. For pointer and touch, Cancel and Save also preventDefault on `pointerdown` as well as on mousedown, so focus stays in the textarea and no blur fires. Cancel acts on `click`, which covers mouse, touch and keyboard. In the ambiguous-reconnect state, blur never sends: a draft whose earlier create is unresolved only saves through an explicit Save button or Ctrl+Enter. The warning stays until Save or Cancel. e2e covers mouse, keyboard Tab+Enter and touch-tap on Cancel with typed text, and checks the server has no item after each.

## Round 3/5 — ChatGPT: AGREE

The corrections preserve the current lock and removal behavior, and the revised focus rules address cancellation without an unintended save. The ambiguous reconnect case deliberately leaves the decision to the user; a duplicate remains possible if they choose Save after the first create landed, but the warning makes that trade-off explicit. Tests for Cancel leaving no server item should apply to an unsent draft; after an ambiguous disconnect, Cancel cannot undo a create that may already have landed.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Create notes with text in one server commit when a local draft is saved, while preserving the legacy no-text create path. Keep an unresolved draft and its warning after a disconnected pending create; never resend it on blur or automatically. Provide explicit Save and Cancel controls with keyboard, pointer and touch behavior that prevents blur from saving before Cancel. Place accessible per-column controls in a layout strip above the measured stage, retain global keyboard and pointer placement, and verify locked-board creation, removal, reconnect, focus, responsive layout and existing collaboration behavior.
