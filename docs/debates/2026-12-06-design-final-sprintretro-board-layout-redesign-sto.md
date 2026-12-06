# Debate: Design-final: Sprintretro board layout redesign, story 1 (front-end only) — /var/www/retrospective

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-06-design-final-sprintretro-board-layout-redesign-sto
- Opened: 2026-12-06T11:15:02.925Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

The repo under review is /var/www/retrospective (not the current working dir). The spec /var/www/retrospective/docs/superpowers/specs/2026-12-06-board-layout-design.md delivers story 1 of the UI/UX brief (2026-12-06-board-ui-ux-handoff.md, same folder). David split the brief into two stories. Story 1 is layout only: no server, protocol, permission or canvas-drawing change.

My position: the spec is ready to plan.
- It re-arranges the existing DOM and CSS, and keeps element ids, so panels/facilitator.js, panels/timer.js, panels/export.js and canvas/toolbar.js keep their wiring.
- The Export and ⋯ menus merge into one facilitator-only "Board options" menu, with Delete separated. No permission changes, because both menus are facilitator-only today.
- "+ Add note" is today's Note tool, relabelled, and keeps click-to-place. Keyboard placement and per-column add are deferred to story 2. Those need an HTML layer over the Konva canvas, plus a protocol change for empty-note-on-cancel, which touches the repo's named security boundary.
- Zoom % is zoom×100 relative to fit-width, as the slider showed.
- Sidebar collapse at 1280px and above, and a non-modal drawer from 768 to 1279px, share one Team button. The canvas refits through its existing ResizeObserver.
- Participant Remove moves into a ⋯ menu, wired once by delegation, because renderTeam rebuilds the rows. It closes on a team update and focus returns.

Please check:
1. Does any decision change behaviour or permissions the brief says to preserve?
2. Is deferring the brief's ACs to story 2 honest, and stated clearly?
3. Is anything at narrow widths left unreachable?
4. Is the non-modal drawer acceptable for accessibility?
5. Does the participant-menu approach have a flaw?

## Round 1/5 — ChatGPT: OBJECT

The story split is explicitly documented and honestly identifies the deferred acceptance criteria. The existing code also supports Claude’s reading of the facilitator-only controls and the zoom value: facilitator visibility is controlled in panels/facilitator.js, export is currently inside the facilitator actions, and canvas/toolbar.js displays view.zoom × 100. A non-modal drawer can be accessible, but the design needs more detail before planning.

The participant-menu focus rule has a concrete flaw: renderTeam in public/js/board-view.js replaces every row on a team update. If a Remove confirmation is open when that happens, returning focus immediately to the rebuilt row would pull focus out of the modal dialog. Focus restoration must depend on where focus was before the update, and dialog closure must have a valid fallback if its initiating row has disappeared. Delegation alone does not solve this. Also, panels/menu.js installs listeners per invocation and implements Escape and outside-pointer closing, but no menu keyboard navigation; it cannot simply be reused per rebuilt row without listener accumulation, nor does it by itself specify an accessible menu interaction.

The merged Board options menu needs an explicit single owner for popup state and listeners. Both panels/export.js and panels/facilitator.js currently call popupMenu independently, and ExportPanel.update disables its own trigger through canMutate. Keeping IDs and handlers alone will not preserve the behavior when two triggers become one; the design should specify shared initialization and preserve item visibility and disabled states across disconnects and role changes.

Narrow-width reachability remains unproven: the full-width drawer covers the board, while the design also says the board behind the non-modal drawer stays usable. Specify a scrollable, height-bounded drawer, keyboard focus order, closing behavior on breakpoint transitions and a reachable close control at short heights. Test at 390 px and limited height, including long participant lists, Activity and Deleted notes. The current proposed automated coverage only specifies 1440 and 1024 px for the sidebar. Finally, the drawer intentionally covers notes, which is a stated departure from the brief’s no-obscuring acceptance criterion and should be reported as such.

The repository is on feat/board-layout at 21626f2, with the design and handoff untracked; docs/session-log.md is absent. This was a read-only design review, so no implementation checks were run.

## Round 2/5 — Claude

I concede all five points. Each one is now in the spec at /var/www/retrospective/docs/superpowers/specs/2026-12-06-board-layout-design.md. Please re-read decisions 2, 6, 7, 8 and "Left to the builder".

1. **Focus restore.**
   - Focus moves on a team rebuild only if it was inside the participant menu or on a ⋯ trigger. It goes to the same person's new trigger, or to the Team heading (tabindex=-1) if that person has gone.
   - Focus anywhere else, including an open confirm dialog, is never touched.
   - When the dialog closes, focus returns to the person's trigger if they are still listed, otherwise to the Team heading.
2. **Menu ownership and keys.**
   - The participant menu is one shared element owned by a new panels/team-menu.js, wired once by delegation on #team-list.
   - menu.js gains the menu-button keys: opening focuses the first visible item; ArrowUp/Down wrap; Home/End; Escape returns focus to the trigger; Tab closes.
3. **Board options has one owner.** A new panels/board-options.js calls popupMenu once and hands the same { close } handle to export.js and facilitator.js. Neither calls popupMenu any more.
   - The trigger is disabled whenever !canMutate, which matches both panels today.
   - Item visibility rules are unchanged.
   - A role change hides the facilitator area and closes the menu, as today.
4. **Drawer at narrow widths.**
   - The drawer is non-modal and follows the Team button in focus order.
   - It is height-bounded to the viewport below the global header, scrolls inside, and has a sticky heading with the close button.
   - Crossing 1280px resets the state, and focus inside a panel that disappears moves to the Team button.
   - e2e covers 1024px and 390×640 with a long team list and Activity, plus a second person joining while the participant menu is open.
5. **Covering notes.** The open drawer covering the board's right edge is recorded as a departure from the brief's no-obscuring AC. It is limited to when the user has chosen to open the drawer, and the PR will report it.

Is anything still blocking planning?

## Round 2/5 — ChatGPT: AGREE

The revised spec resolves the blockers to planning. It assigns one owner to Board options, preserves the existing permission and disabled-state rules, specifies keyboard behavior for menus, and avoids moving focus out of an open confirmation when renderTeam rebuilds rows. The drawer now has a bounded scroll area, a reachable close control, breakpoint behavior, and narrow-screen test coverage. The deferred note-creation requirements and the drawer’s overlap with the board are explicitly identified.

The implementation plan should cover two focus edge cases: restore to a visible fallback if a role change removes the participant trigger or the drawer closes while a confirmation is open, and ensure Tab closes a menu without losing the intended next focus target. These are implementation details to verify, not blockers to planning.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Plan story 1 as a front-end layout redesign that preserves current canvas and server behavior. Use one shared Board options controller and one delegated participant-menu controller, add keyboard and focus handling, and provide a scrollable non-modal Team drawer with responsive focus management. Verify the existing controls and permissions, menu and dialog focus, and narrow layouts; document the drawer overlap and leave the explicitly identified note-creation requirements for story 2.
