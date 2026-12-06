# Design: Exoglia plugin, the Map

The locked system for the Map tab. Every Hallmark run in this package reads this first, and every Map view shares it. Change it on purpose: the file is the rule.

Approved by the user on 2026-12-04, on the comps in `design/comps/` (OpenSpec change `add-life-map`, task 9.4). The brief and the sweep are in `design/brief.md` and `design/sweep.txt`.

## System

- Genre: modern-minimal, with the feel of Linear.
- Shape: app screen. One leaf with three views (Strategic, Operational, Delegated) and a node page. Strategic has three horizons: the year, the current quarter and the current month.
- Theme: Obsidian, by request. Every colour and font is the active theme's, through the tokens below. The Map ships no colour of its own.
- Axes: obsidian-neutral/system-sans/obsidian-accent. Posture: restrained.
- Signature: the mind map, from the vision through the circles and year goals to the projects and this week's tasks. A project that serves no year goal takes a long wire past the goals column.

## Tokens

The source is section 2 of `design/map.css`. In the plugin it moves unchanged onto `.exo-map` in `styles.css`, and nothing else names a colour, font, size or weight. Every value is a `var()` reference, so a theme or mode switch restyles the open view with no redraw.

| Token | Obsidian variable | Role |
| --- | --- | --- |
| `--exo-bg` | `--background-primary` | the leaf, and the fold bead on a wire |
| `--exo-bg-2` | `--background-secondary` | the panels, group heads, segmented track |
| `--exo-hover` | `--background-modifier-hover` | hover and selection tint |
| `--exo-rule` | `--background-modifier-border` | hairlines |
| `--exo-placeholder` | `--background-modifier-border` | skeleton bars |
| `--exo-wire` | `--background-modifier-border-hover` | mind-map wires |
| `--exo-wire-on` | `--text-muted` | wires along the selected branch |
| `--exo-field-edge` | `--text-muted` mixed 70% into `--background-primary` | input edges, at 3:1 |
| `--exo-text` | `--text-normal` | text |
| `--exo-text-muted` | `--text-muted` | meta, keys, counts, column heads |
| `--exo-accent` | `--interactive-accent` | Add task, the selection edge |
| `--exo-accent-ink` | `--text-on-accent` | text on the accent |
| `--exo-focus` | `--color-accent` | the focus ring |
| `--exo-started` | `--color-yellow` | the started glyph |
| `--exo-done` | `--color-green` | the done glyph, "moved" |
| `--exo-warn` | `--color-orange` | blind spots, stalled, "not moving" |
| `--exo-danger` | `--text-error` | overdue, errors |
| `--exo-font` | `--font-interface` | the one family |
| `--exo-size-meta` | `--font-ui-smaller` (12px) | meta lines; 13px on touch |
| `--exo-size-row` | `--font-ui-small` (13px) | rows and nodes; 15px on touch |
| `--exo-size-head` | `--font-ui-medium` (15px) | level heads |
| `--exo-size-title` | `--font-ui-large` (18px) | the view's title |
| `--exo-weight` | `--font-normal` (400) | text |
| `--exo-weight-strong` | `--font-semibold` (600) | titles, circles, the current crumb |
| `--exo-radius` | `--radius-s` (4px) | rows, nodes, controls |
| `--exo-radius-m` | `--radius-m` (6px) | the segmented track, disclosures, notices |

Fixed values, the same in every theme:
- Space: `--space-3xs` to `--space-2xl` are 2, 4, 8, 12, 16, 24, 40 and 64px.
- Sizes: a row is 32px, a control 32px, the bar 48px, the side panel 288px and a glyph 16px.
- On touch or below 40rem, rows are 44px and controls 40px.
- Motion: `--dur-micro` is 120ms, with `--ease-out`. `--z-sticky-nav` is 300.

The dashboards' `.exo-panel` keeps its own token block (`add-metrics-dashboards`, decision 10). Three shared names hold different values there: `--exo-accent` is `--color-accent`, `--exo-size-title` is `--font-ui-small`, and `--exo-radius` is `--radius-m`. The two scopes never nest.

## Controls

- **Primary:** Add task, the only filled button. It is `--exo-accent` with `--exo-accent-ink`, radius `--exo-radius` and 32px tall, like Obsidian's own primary buttons. Its contrast is the theme's: the Map never overrides the accent. The comps' stand-in darkens Obsidian's default accent to L 54% only so the static pages pass 4.5:1.
- **Quiet buttons and folds:** text or a glyph, with a hover tint.
- **Segmented control:** a 32px track with 28px segments, each with a 32px hit area (waiver 39b). Three use it: the view switch, Delegated's group-by and Strategic's horizon switch.
- **Folds:** every group (a person, a project, a week, Done) and every "N more" row is a native `details` and `summary`, so it works by click, Enter and Space, and with scripting off. Only the chevron shows its state. The mind map's branch folds are buttons, because folding relays out the tree.
- **Links out:** a ticket's row opens its tracker page (Linear or Jira) in a new tab. Plan nodes open their node page in the leaf.
- **Every control** has its eight states. Focus is a 2px `--exo-focus` ring that appears instantly.

## Glyphs

The shape is the state; colour only repeats it.
- Circles are tasks and tickets: dashed for backlog, half-filled for started, checked for done, slashed for cancelled.
- Rounded squares are projects: filled for focus, a bar for active, empty for maintain.
- Diamonds are goals: a horizon line marks a five-year goal. Diamonds are also milestones.
- A triangle is a blind spot.

## Layout

- **The bar:** one top bar holds the view switch (keys 1 to 3), the trail, the filter (`/`) and Add task (N). There is no footer.
- **The blind-spots panel:** 288px beside Strategic and Operational. Under 60rem it becomes a closed disclosure.
- **The mind map:** a tidy tree, top-aligned, with columns of 168, 232, 200 and 216px and 32px gaps. The vision is the root dot. A branch's fold sits on its outgoing wire.
  - Under a 760px container, the map becomes an indented outline.
  - Text is never clipped by CSS. A title gets two lines and a meta line one. Longer text is cut at a word with an ellipsis, measured with canvas `measureText`, and the full text is in the tooltip.
  - The plugin lays the map out to the leaf's width, giving the extra to Projects and This week, and opens scrolled to the selected node.
  - **Horizons:** the quarter and the month keep the circles and the year goals, and one column of 448px replaces Projects and This week. It holds the horizon's commitments or rocks under the goals they serve; one that serves no goal takes the long wire from its circle. A goal with nothing in the horizon has one dashed node, "Nothing planned in Q4". The lede gives the horizon's dates, counts and focus line.
  - **Loading:** the skeleton draws the last known layout, cached in the view state, so nothing moves when the data arrives. A first-ever load draws generic bars.
- **Lists:** rows of one height with hairline separators, in the Linear pattern. On a phone a ticket is two lines: the title, then key, state, signal and days in state.
- **Delegated:** a ticket is a row when it is started, overdue or due soon; a person's other tickets fold into one closed row. A person is one group across trackers.
- **Errors** stay in their region and keep the last good data under the notice.

## Motion

Still. Only the fold chevron turns, in 120ms. Under reduced motion nothing moves.

## Exports

- `design/map.css` section 2 goes to `styles.css` as the `.exo-map` token block; the stand-in Obsidian block (section 1) does not.
- No Tailwind, DTCG or shadcn export.
