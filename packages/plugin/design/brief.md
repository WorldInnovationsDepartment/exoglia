# Map design brief

Hallmark run on the app-screen branch for the Map tab (OpenSpec change `add-life-map`, design decisions 17 and 18, tasks 9.1 to 9.5). Written 2026-12-04.

## Pre-flight

- **Font stack:** Obsidian's `--font-interface` through `--exo-font` (`styles.css`, L47).
- **Palette:** Obsidian CSS variables behind `--exo-*` tokens on `.exo-panel` (`styles.css`, L10 to L45). One accent, everything else neutral.
- **Motion:** none. There is no motion library.
- **Spacing:** no scale. The only radius is `--radius-m`.
- **Framework:** an Obsidian plugin with plain DOM, built by esbuild (`package.json`). There is no `DESIGN.md` yet.
- **The product:** the Map is not built, so nothing can be captured. The comps are the product drawn from real data (gate 84's guard: it does not run yet).

Hallmark **preserves** the Obsidian-variable token layer, the `--exo-` prefix, the single accent and the interface face.

Hallmark **introduces** the Map's role tokens, the glyph language, the four states for every region, and the gates.

## The four questions, inferred

The user answered "use your best judgement, I will not send references":

- **Material:** real plan data, read on 2026-12-04 from `exo plan --json`, `exo plan quarter|month --json`, `exo plan delegated --by person --json`, `exo plan show "AI powered SDLC" --json` and the open lines of `2026-W50.md`. No photographs, logos or quotes. No figure is invented.
- **Audience:** the user alone, on the Mac and the iPhone, inside Obsidian. He runs Business, Job and personal circles and delegates to about 30 people.
- **Use:** to see what is happening, strategically and tactically, and to decide the next move. The primary action is to add a task. The secondary actions are to tick a task and to pull a task into the week.
- **Tone:** utilitarian and technical, with "the smooth feel of Linear" as written in design.md 18.2.
- **Genre:** modern-minimal.
- **Theme:** Obsidian by request. Colours and fonts come from the theme (design.md 18.3), so no theme is dealt.

## Picks

**Hallmark · v2.0.0**

- **Screen:**
  - the Strategic view, a mind map (a tidy tree) from the vision through the circles and the year goals to the projects and this week's tasks, with a horizon switch for the quarter and the month;
  - the Operational view, with the quarter, month, week and today as Linear-style rows;
  - the Delegated view, with tickets grouped by person;
  - a node page, with properties in a side panel.
- **States:** full, empty, loading and error, for each of the four. The quarter and month horizons have the full state.
- **Theme:** Obsidian's own variables (by request). The comps carry a stand-in block with the default theme's values. The accent is darkened to L 54% so white text on it keeps 4.5:1.
- **Chrome:** one top bar inside the leaf. It holds the view switch (a segmented control, keys 1 to 3), the trail of the current node, a filter (key `/`) and the one filled button, Add task (key N). There is no footer. The blind-spots panel is a 288px column on the Strategic and Operational views, and a closed disclosure on a phone.
- **Signature:** the mind map.
  - Each level keeps its own column. Nodes are top-aligned to their first child, so the first screen always shows the top of every column.
  - A project that serves no year goal takes a long hairline wire straight past the goals column. That shape says "maintained, not steering" without a word, and today it shows that six of the eight Business projects serve neither P1 nor P2.
  - The selected node (P1) lights its branch: the wires along it turn from hairline grey to muted text.
  - The vision is the root dot at the left; the heading above the map carries its statement and values.
  - The columns are 168, 232, 200 and 216px with 32px gaps, which fill the 960px the region has at 1280. A branch's fold button sits on its outgoing wire, like a bead, never on the title.
- **Glyph language:**
  - the shape is the state, and colour only repeats it;
  - circles are tasks and tickets (dashed for backlog, half-filled for started, checked for done, slashed for cancelled);
  - rounded squares are projects (filled core for focus, a bar for active, empty for maintain);
  - diamonds are goals (with a horizon line for a five-year goal, dashed for "nothing planned") and milestones;
  - a triangle is a blind spot.
- **Material:**
  - Real: 7 circles; 6 year goals with their strategies; 7 five-year goals; 11 projects; 5 open week tasks; 2 Q4 commitments; 6 December rocks; 201 delegated tickets held by 33 people; 83 blind spots; the year statement and the values.
  - Pictures: none, because the product is drawn.
  - Absent: no avatars, no logos and no metrics.
- **Sweep:** Floor 0 FAIL, 0 WARN across 38 files. Reflex: 2 gates waived (39b, 49b). 1 WARN dismissed (F25). Finish review by a subagent: 8 findings, 6 resolved, 2 partial. Details in `sweep.txt`.

## Decisions taken in the comps

- **Nodes are borderless rows.**
  - Hover is a tint.
  - The selection is a tint plus a 2px accent edge.
  - Focus is a 2px accent ring, inset, with no animation.
  - Nodes are not boxes, so the map reads like Linear rather than like a diagramming tool.
- **What a node shows** (spec "What a node of the mind map shows"):
  - A goal shows `2 of 5 reached`, the year's deadline, and the next strategy with its date (in red with "overdue" when it is late).
  - A project shows its next milestone on a whole line, then the milestone's date with `N tickets` and `N inbox`. Counts that are zero are left out. The week's tasks are drawn in the next column, so the project does not count them. Inboxes and tickets stay counts, so Orion's 61 inbox lines are one node.
  - A circle shows how many goals and projects it has, or "Nothing planned". It has no dashed child, because the blind-spots panel already names it.
  - A five-year goal takes one title line under its horizon-line diamond.
- **Text in the map is never clipped by CSS.**
  - A title gets two lines and a meta line one. Longer text is cut at a word with an ellipsis, and the full text is in the tooltip and on the node page.
  - The comps cut at build time from measured character widths (`charw.json`). The plugin measures with canvas `measureText` as it lays out.
  - The reason: text clipped by CSS still occupies its full width, under its neighbour (gates 72 and 73), and node heights must be known to lay out the tree.
- **Dates drop the year within 300 days of today**, as in Linear, so "Apr 30" in December means next April.
- **The plugin does two things the comps cannot**, because a static page can't relayout or scroll itself:
  - It lays the map out to the leaf's width and gives the extra width to Projects and This week.
  - It opens the map scrolled to the selected node.
- **Horizons on the Strategic view** (asked for on 2026-12-04, after approval):
  - A switch beside the map's tools: Year, the current quarter (Q4) and the current month (December). The names follow the calendar.
  - The quarter and the month keep the circles and the year goals and replace the last two columns with that horizon's commitments or rocks. Each is drawn under the goal it serves; one that serves no goal takes the long wire from its circle, as a project does in the year.
  - A commitment or rock shows its line, its state glyph and "Done", "moved" or "not moving". A goal with nothing in the horizon gets one dashed node, "Nothing planned in Q4".
  - The lede names the horizon's dates and counts and its focus line, or says no focus is written.
  - "Fold to projects" belongs to the year only.
- **Folds are native disclosures** (asked for on 2026-12-04): every group (a person, a project, a week, Done) and every "N more" row is a `details` element, so it opens and closes by click, Enter or Space, with scripting off too. The mind map's branch folds are plugin behaviour, since they relayout the tree.
- **A ticket opens its tracker page** (Linear or Jira) in a new tab. The comps take the URL from `plan_tickets.url`.
- **Blind spots appear twice:** in the panel, and as a triangle on the node they concern (P2, the three personal goals, Blogging, Studies and Spiritual life). The 76 overdue or stalled tickets are one panel row that leads to the Delegated view.
- **Narrow leaf or phone:**
  - The tree becomes an indented outline. The switch is a container query at 760px, so a narrow leaf on the Mac gets it too.
  - Rows are 44px, the body text is 15px, and nothing scrolls sideways.
  - The view switch spans the width as one control.
- **Delegated view:**
  - A person is one group across trackers.
  - Groups are ordered by count.
  - A ticket is a row when it is in work or is overdue or due soon, whatever its state. Rows are ordered overdue, then due-soon, then stalled, then by days in state.
  - The rest of a person's tickets (to do or in backlog) fold into one row, closed until asked for.
  - People with nothing in work share one compact group at the end, "Nothing in work", one row each that opens on their tickets.
  - A column head names Project, State and In state once, above the groups. On a phone each ticket is two lines (the title, then key, state, signal and "98d in state").
  - A tracker title's leading emoji is dropped; the words stay as the tracker has them.
  - Tracker states typed in capitals ("IN OBSERVATION") are shown in sentence case.
  - Each source shows when it was last read in full, and is flagged after 24 hours.
- **Today also lists anything due today** (here, the Northwind milestone with NWD-2518), not only scheduled tasks. Approved by the user on 2026-12-04; the spec now says so.
- **Loading:**
  - A skeleton appears on first load only. The mind-map skeleton uses the last known layout, so nothing jumps when the data arrives. The layout is cached in the view state (approved by the user on 2026-12-04; in the spec).
- **Errors stay inside their region.** The comps show four cases:
  - the plan cannot be parsed, and the notice sits above the last map that could be read;
  - today's note is locked by iCloud;
  - the orion source is stale and one tracker-log line was skipped;
  - the project's note is gone.
  - The comps also show one row whose write failed because the line changed in the note.
- **Motion:** only the fold chevron turns, in 120ms, and nothing moves under reduced motion.

## Two findings from the data, not the design

1. **The week's open tasks are in W50 already.** The refresh carried W49's five open lines into `2026-W50.md` before W49 ended. `exo plan` therefore reports zero open tasks this week on every project. The comps show those five lines as this week's tasks.
2. **Only Spiritual life is reported as an empty circle.** Physical health and Finances also have no year goal and no project, but the blind spots count only Spiritual life, probably because those two circles have vision lines. The spec says "circles with no year goal and no project". The comps show what the tool returns.
3. **Delegated groups split one person across trackers.** `exo plan delegated --by person` groups by tracker identity. Three people who hold tickets in both orion and initech appear twice, so "held by 33 people" is really 30. The comps merge by name; the tool should too, or carry a person map.

## Token map (draft for 9.5; the locked version is `../DESIGN.md`)

| Map token | Obsidian variable | Role |
| --- | --- | --- |
| `--exo-bg` | `--background-primary` | the leaf |
| `--exo-bg-2` | `--background-secondary` | panels, group headers, segmented track |
| `--exo-hover` | `--background-modifier-hover` | hover and selection tint |
| `--exo-rule` | `--background-modifier-border` | hairlines, skeleton bars |
| `--exo-wire` | `--background-modifier-border-hover` | mind-map wires |
| `--exo-wire-on` | `--text-muted` | wires along the selected branch |
| `--exo-field-edge` | mix of `--text-muted` 70% and `--background-primary` | input edge, 3:1 |
| `--exo-text` | `--text-normal` | text |
| `--exo-text-muted` | `--text-muted` | meta, keys, counts |
| `--exo-accent` | `--interactive-accent` | Add task, selection edge |
| `--exo-accent-ink` | `--text-on-accent` | text on the accent |
| `--exo-focus` | `--color-accent` | focus ring |
| `--exo-started` | `--color-yellow` | started glyph |
| `--exo-done` | `--color-green` | done glyph, "moved" |
| `--exo-warn` | `--color-orange` | blind spot, stalled, "not moving" |
| `--exo-danger` | `--text-error` | overdue, errors |
| `--exo-font` | `--font-interface` | the one family |
| `--exo-size-meta`, `-row`, `-head`, `-title` | `--font-ui-smaller`, `-small`, `-medium`, `-large` | 12, 13, 15 and 18px. A phone steps up to 13 and 15px |
| `--exo-radius`, `-m` | `--radius-s`, `--radius-m` | 4 and 6px |

**Risk:** Obsidian's real default accent (L 68%) gives white text about 3.3:1. The Map can't change the theme. It can draw Add task with `--text-on-accent` and leave the contrast to the theme, or use the accent only as an outline. This is to decide in 9.5, after the comps are seen in Obsidian.

**Decided in 9.5 (2026-12-04):** Add task stays filled and follows the theme, as Obsidian's own primary buttons do. The Map never overrides the accent, and the darkened accent is only the comps' stand-in. To check in group 10, when the view first runs in Obsidian: the contrast of Add task under the default theme.

## Files

- `map.css` — the stamp, both token layers and every component. It is the source the plugin's `styles.css` takes its Map section from.
- `build-comps.ts` — writes `comps/*.html` from `data/*.json`. Run it with `bun packages/plugin/design/build-comps.ts`.
- `charw.json` — the system font's character widths, measured in Chrome, that the build uses to cut the map's text. It holds no personal data.
- `sweep.txt` — the last sweep's summary, the waivers and the finish review's findings with their outcome.
- `comps/index.html` — every comp, light and dark. It is git-ignored with `data/`, because both hold personal plan data.

## Sweep

- **Render tier:** run 2026-12-04 from a session started after the login. The last run, after the post-approval changes, ended with 0 FAIL and 0 WARN across 38 files, with 185 screenshots in `comps/.hallmark/shots/`.
- **Waivers:** 39b (28px segments inside a 32px control) and 49b (task and goal names wrap to two lines at most). F25 is dismissed: the blind spots are a disclosure on a phone.
- **Finish review:** a subagent in fresh context returned "fix" with 8 findings, scored in `sweep.txt`. Two stay partial, both plugin behaviour: the map's width follows the leaf, and the map opens on the selection.
- **To re-run:**

```sh
cd ~/my/projects/exoglia/packages/plugin/design \
  && npm i --no-save --no-audit --no-fund --prefix .hallmark/pptr puppeteer-core@24.10.2 \
  && HALLMARK_PUPPETEER=$PWD/.hallmark/pptr node ~/.agents/skills/hallmark/scripts/sloplint.mjs \
       map.css comps --genre modern-minimal --scope app --render
```
