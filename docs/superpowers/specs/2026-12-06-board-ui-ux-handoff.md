# Sprintretro UI/UX implementation brief

**For:** Claude Code  
**Date:** 6 December 2026  
**Deliverable:** Update the existing retrospective board interface to match the proposed desktop layout and the behaviour described below.

## 1. Task and design reference

Implement this redesign in the existing Sprintretro application. Inspect the current code, repository instructions and available components first, then make the changes and verify them in the running app. Use the current framework, styling conventions, icons and state management.

The main goal is to make adding a note immediately obvious, group related controls and give the board more visual order.

Use the [Sprintretro visual mock-up](2026-12-06-board-ui-ux-mockup.png) as the appearance reference. The written requirements below define behaviour; the mock-up illustrates layout and visual hierarchy.

Retain the existing teal identity, off-white background, yellow and coral notes, four-column board and Team sidebar. Board titles, dates, names, note content, counts and timer values must come from real application state. The sample data in the mock-up is illustrative.

This is a board interface update. Preserve existing collaboration, permissions, note editing, dragging, action links, timer synchronisation, export and persistence. Do not introduce a new retrospective process or replace the application architecture.

## 2. Desktop layout

Use the following arrangement, from top to bottom.

| Area | Left | Centre | Right |
| --- | --- | --- | --- |
| Global header | Sprintretro logo and name | Clear space | Existing connection status, such as Live |
| Board header | Board title, with automatic deletion date below | Clear space | Invite and board options menu |
| Board toolbar | Primary **+ Add note** button | Grouped timer controls | Secondary Tidy board / Undo tidy button |
| Board workspace | Four equal-width columns across the main area | Notes within their columns | Team sidebar beside the board |
| Board footer | Clear space | Clear space | Compact zoom controls within the board area |

The board toolbar and footer span the board area only. The Team sidebar sits to their right and begins below the board header. Keep the global header, board header and toolbar outside the scrolling and zooming note surface.

Use CSS Grid or Flexbox with flexible widths. Do not reproduce the mock-up using absolute positioning.

### Board header

- Keep the board title prominent, with the deletion date in smaller, muted text underneath.
- Retain Invite as a visible secondary button.
- Place Export and existing occasional board settings inside the three-dot board options menu. Preserve all existing export formats and permissions.
- Give the menu trigger the accessible name **Board options**.
- Keep destructive menu actions visually separated from routine actions and retain existing safeguards.

### Board toolbar

Keep three clearly separated groups: note creation on the left, the timer in the centre and board tidying on the right. Use space between these groups rather than making every control look like part of one continuous button row.

## 3. Controls and behaviour

### Primary note creation

Replace the current **Note** label with **+ Add note**. This is the strongest button on the page: filled deep teal, white text and a plus icon.

Keep the existing global note creation and placement behaviour wherever practical. The destination must be clear. If the existing flow requires dragging a new note into a column, provide a column-selection option within that flow so creating and placing a note can also be completed using a keyboard or a single tap/click sequence.

Do not silently place a global note into an arbitrary column. Preserve existing note colour selection and authorship behaviour.

### Create within a column

Add a persistent creation control to every column header:

| Column | Visible button label | Result |
| --- | --- | --- |
| Keep Doing | + Add note | Create a note in Keep Doing |
| Stop Doing | + Add note | Create a note in Stop Doing |
| Start Doing | + Add note | Create a note in Start Doing |
| Actions | + Add action | Create an item in Actions |

These are quiet text-and-icon buttons, not four more filled primary buttons. Keep them visible without hovering.

Use the existing creation/editor flow with the column already selected. Focus the note text field when the editor opens. Cancelling must not leave an unintended empty saved note. After saving, make the new item visible in its destination.

If Actions has a distinct existing action type, retain that type and its fields. If it uses ordinary notes, reuse that model. Do not invent a separate action data model for this redesign.

Use distinct accessible names, for example **Add note to Keep Doing**, so repeated visible labels are understandable to screen-reader users.

### Timer group

Put the timer controls inside one subtle tinted container. Present them in this order:

| Control | Presentation and behaviour |
| --- | --- |
| Remaining time | Clock icon and clear numerical time, such as 05:00 |
| Start / Pause | Visible text plus the corresponding icon; label reflects current state |
| Add time | Use **+1 min** if the existing action adds 60 seconds; otherwise label its actual unit accurately |
| Reset | Quiet reset icon, with an accessible name and tooltip |
| Bell | Preserve the existing action; inspect the implementation and label it according to what it actually does |

Do not reinterpret the bell as a mute toggle or notification settings without checking its current purpose. Retain the existing timer permissions, duration editing, reset semantics, shared state and any end-of-timer behaviour.

Show the timer to participants as appropriate, while retaining the existing restrictions on who can operate it. Starting or pausing the timer must not shift neighbouring controls.

### Tidy and Undo tidy

Move this control to the right of the board toolbar and style it as a secondary outlined button.

- Show **Tidy board** when the tidy operation is available.
- Show **Undo tidy** when the existing application state offers that undo operation, as illustrated in the mock-up.
- Reuse the current tidy and undo logic, including its scope and availability rules.
- Keep it in a stable position when its label changes.
- Tidy must preserve note text, colour, authorship and action relationships.

This button is specifically for the tidy operation. Do not turn it into a general undo command.

### Zoom and fit

Remove the zoom controls from beside Add note. Place a compact group at the right end of a slim board footer, immediately before the Team sidebar boundary.

Order: **Zoom out**, current percentage, **Zoom in**, **Fit to board**.

- Replace the long slider with this compact presentation.
- Reuse the existing zoom limits, increments and fit calculations.
- Display the actual zoom percentage and update it after Fit to board.
- Keep the controls outside the note surface so they do not obscure notes or drop targets.
- Keep the header, toolbar and Team sidebar at their normal interface size.
- Label the minus and plus icon buttons **Zoom out** and **Zoom in**.

### Column headers

Use a compact two-line arrangement: column title on the first line and the creation control underneath. Keep the existing expand control at the far right, separate from the add control, with an accessible name such as **Expand Keep Doing**.

Preserve expansion and return-to-board behaviour. The column creation controls must remain available when a column is expanded.

### Team and Activity sidebar

- Retain Team, online count, participants, role labels, Activity and Deleted notes.
- Add a clear collapse/expand control so users can reclaim board space.
- Put participant management actions, such as Remove, in a three-dot menu beside the relevant participant. Preserve existing permissions and confirmation behaviour.
- Keep Activity collapsible and scrollable without forcing the whole board to scroll.
- Ensure online/offline status remains understandable through text or another cue alongside colour.
- Preserve the existing Deleted notes access and restoration behaviour.

## 4. Visual specification

Use existing design tokens where available. The following values are starting points, not a replacement for the current design system.

| Element | Direction |
| --- | --- |
| Primary action | Filled deep teal with white text; reserve this emphasis for Add note |
| Secondary actions | Teal text, light background and subtle outline |
| Utility actions | Quiet icons or text buttons with clear hover and focus states |
| Timer container | Very light teal tint, subtle rounding and no heavy shadow |
| Page background | Existing off-white |
| Columns | Equal widths, subtle borders and lightly tinted headers |
| Team panel | White, rounded corners and restrained border/shadow |
| Spacing | Use an 8 px rhythm; about 8 px within groups and 24 px between unrelated groups |
| Main controls | Approximately 44 px high; icon buttons should have a comfortable 44 × 44 px target |
| Typography | Existing sans-serif; clear distinction between board title, column title, body and metadata |
| Notes | Preserve yellow and coral colours, readable dark text, subtle corners and restrained shadows |

Keep note colours consistent with their existing meaning. Do not reinterpret coral notes as errors or yellow notes as warnings. Avoid changing note sizes or the packing algorithm unless necessary to accommodate the new headers; retain current responsive and zoom behaviour.

Hover, active, disabled, focus and menu-open states must be visually clear. Icon tooltips should appear on keyboard focus as well as hover, without being the only accessible label.

## 5. Responsive behaviour

Use content fit to refine breakpoints. These are implementation starting points:

| Viewport | Expected arrangement |
| --- | --- |
| 1280 px and wider | Full desktop layout, four columns and a Team sidebar approximately 280 px wide |
| 768–1279 px | Collapse Team into an accessible drawer or panel opened with a visible Team button; keep all four columns when readable |
| Below 768 px | Stack toolbar groups into separate rows as needed; keep Add note and the timer easy to reach; show readable columns in a horizontally scrollable board area if necessary |

Keep any horizontal scrolling inside the board workspace rather than across the entire page. Avoid shrinking note text or controls to force all content into the viewport.

Keep Invite, board options and access to Team available at narrower widths. Preserve all timer controls, allowing the timer group to wrap cleanly rather than clip. The Team drawer must close using its button and Escape, with focus returning to its trigger.

At all sizes, the footer must not cover notes. If viewport height is limited, allow the workspace to scroll while keeping essential controls reachable.

## 6. Accessibility

- Use native buttons and appropriate menu/dialog semantics.
- Every action must work with a keyboard and have a visible focus indicator.
- Maintain a logical focus order matching the visual arrangement.
- Return focus to the initiating control after closing a composer, menu or drawer where appropriate.
- Give status, note ownership and control states understandable labels rather than relying on colour alone.
- Use at least 4.5:1 contrast for normal text and 3:1 for large text and required UI boundaries/state indicators.
- Aim for 44 × 44 CSS px interactive targets. The WCAG 2.2 AA target-size minimum is 24 × 24 CSS px, subject to its defined exceptions; 44 px is the preferred design target here.
- Avoid announcing every timer tick through a live region. Preserve or provide concise announcements for meaningful changes such as start, pause and completion.

References: [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/) and [target-size guidance](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum/). The layout grouping follows the [proximity principle](https://www.nngroup.com/articles/gestalt-proximity/).

## 7. Implementation and verification

1. Inspect repository instructions and locate the board layout, note creation, timer, tidy, zoom, sidebar and permission logic.
2. Reuse existing components and handlers. Extract small shared controls only where this keeps behaviour consistent.
3. Implement the layout and updated labels, then wire the per-column creation and sidebar controls.
4. Check the running interface using realistic board data, including long titles, many notes and an empty column.
5. Run the project's relevant existing build, lint and tests. Add focused automated coverage where new behaviour warrants it, especially destination-aware creation and any changed permission handling.
6. Inspect desktop, intermediate and narrow layouts. If browser access is available, capture screenshots for review and compare them with the reference. Report any verification you could not perform.

Do not claim that a mock-up comparison or browser check passed unless you performed it. Report any necessary departure from the written requirements and its reason.

## 8. Acceptance criteria

- [ ] Add note is the only strongly filled primary action and remains easy to find.
- [ ] Every column has a persistent creation button; the new item lands in the correct column.
- [ ] Global note creation makes its destination clear and offers a keyboard-operable placement path.
- [ ] Actions retains its existing data model, fields and note relationships.
- [ ] Timer controls form one group and preserve their existing behaviour and permissions.
- [ ] Tidy board and Undo tidy use the correct application state and retain a stable position.
- [ ] Export remains available through Board options with existing formats and permissions.
- [ ] Zoom out, actual percentage, Zoom in and Fit to board appear together in the board footer.
- [ ] Expand-column, note editing, dragging and existing note interactions continue to work.
- [ ] Team, Activity, participant management and Deleted notes remain accessible.
- [ ] The board remains usable with the Team panel collapsed and at narrower viewport widths.
- [ ] Controls do not overlap or obscure notes, even with long labels or limited viewport height.
- [ ] Keyboard focus, accessible names, target sizes and contrast have been checked.
- [ ] Existing collaboration and persistence behaviour has been checked, including with two participants where practical.
- [ ] Relevant project checks pass, or outstanding failures and verification limits are documented.

When complete, provide a concise summary of what changed, the checks performed, screenshots if available and any remaining issues.
