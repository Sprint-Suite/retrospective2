# How-to section on the Sprintretro home page

Date: 2026-12-08. Status: approved by David. The copy is final.

## Shared decisions (all three free tools)

This is one of three sibling changes. Sprintplan, Sprintpoker and Sprintretro each carry their own copy of this document in their own repo. The design-final TagTeam debate covering all three is in the plan repo: `docs/debates/2026-12-08-design-final-unsigned-how-to-sections-on-the-plan.md`.

- **Intent:** promote the free tools and build the brand ahead of paid tools later. Each tool's home page promotes itself. Bylined guides from interviews with David are a separate, parked project.
- **Approach (chosen by David):** one unsigned how-to section on the existing home page. The alternatives were a separate guide page (deferred) and wording fixes only (too thin).
- **Non-goals:** no new pages or URLs, no byline, no restyle, titles and H1s unchanged, no new HowTo or FAQ schema.
- **Anti-goals:** never describe a feature the tool lacks, and never write it as David's first-hand experience.
- **Placement and markup:** after "How it works", before "What is…"/FAQ/"More free tools". Markup is `<section class="lp-about" aria-labelledby="howto-title">`, an `<h2 id="howto-title">`, a lead `<p>`, an `<ol class="lp-howto">` of `<li><strong>Lead.</strong> text</li>`, then the closing paragraph(s).
- **Measurement:** record a Search Console baseline (queries, impressions and clicks over 28 days) in the PR before deploy, and compare it after indexing. No ranking gain is promised.
- **Delivery:** one PR per repo. Run the repo's gate and the splash e2e tests, take headless screenshots at 1280 and 375 px wide, and run one TagTeam stage-review across the three PRs. David deploys, then Claude verifies the live page.

## Sprintretro: copy

A good Agile retrospective is short, feels safe and ends with actions someone owns. This structure fits a 45 to 60 minute retro for a two-week sprint:

1. **Set the stage.** Remind everyone the aim is to improve how the team works, not to judge anyone. Start by checking the actions from the last retro.
2. **Gather notes in silence.** For five to ten minutes everyone adds notes under keep doing, stop doing and start doing at the same time. Writing in silence gives quieter voices more room.
3. **Group the themes.** Move similar notes together, then pick the two or three themes that matter most to the team.
4. **Discuss causes, not symptoms.** Ask why each theme happened. Timebox each discussion so one topic doesn't take the whole meeting.
5. **Agree actions with owners.** Turn each theme into one specific action, small enough to finish next sprint, with a named owner.
6. **Follow up.** Open the next retro by reviewing these actions. An action nobody checks is only a wish.

Sprintretro gives you the keep/stop/start board, a timer for the silent writing and an actions column with owners. When you are done, the facilitator can export the notes and actions as CSV, or everything as JSON.

## Sprintretro: wording and metadata

| Site | Field | Now | Proposed |
|---|---|---|---|
| Retro | meta/OG description | "A free online retrospective whiteboard for Scrum teams. …" | "A free online retrospective whiteboard for Scrum and Agile teams. …" (rest unchanged) |

Also: a WebApplication JSON-LD block (name Sprintretro, url https://sprintretro.uk/, BusinessApplication, operatingSystem Any, price 0 GBP) whose description equals the meta description.

## Build task


**Files:**
- Modify: `public/index.html`: add the section after the `how-title` section and before `what-title`. In the meta and og descriptions, change `for Scrum teams.` to `for Scrum and Agile teams.`. Add a `<script type="application/ld+json">` WebApplication block matching Plan's: name `Sprintretro`, url `https://sprintretro.uk/`, `applicationCategory` `BusinessApplication`, `operatingSystem` `Any`, and offers price `0` GBP. Its description is the new meta description.
- Modify: `public/css/board.css`: add an `.landing .lp-howto` list rule next to the `.lp-about` rules.
- Test: `tests/e2e/splash.spec.js`

- [ ] **Step 1: Write the failing test** `test('the splash shows the retrospective how-to and valid WebApplication data')`. It asserts that the heading `How to run a sprint retrospective` is visible. It also asserts that the JSON-LD parses, has `@type` `WebApplication`, name `Sprintretro` and `offers.price` `"0"`, and that its description equals the meta description content.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/splash.spec.js`. Expected: the new test fails.
- [ ] **Step 3: Implement** the files above. Format with prettier.
- [ ] **Step 4: Run** `npm run verify` and the splash spec. Expected: all pass, including eslint, prettier, coverage and the jscpd duplication check under 3%.
- [ ] **Step 5: Screenshot** at 1280 and 375 px wide, and check Review Focus 1 and 3.
- [ ] **Step 6: Commit:** `feat(seo): retrospective how-to section, Agile wording, WebApplication data`.

