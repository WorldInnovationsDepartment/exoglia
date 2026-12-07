# plan-registry Specification

## Purpose

Defines the cascade of the plan in ordinary notes: the vision with values, circles, someday and five-year goals; one note per year with its GPS, personal goals, quarters and months; projects with their milestones. Defines how the tool finds, links, checks, lists and changes them, so that one hierarchy stands above the weekly note and reads the same on every machine.

## Requirements

### Requirement: Vision note
Exactly one note SHALL declare the plan root with the property `plan: root`; its default place is `Plan/Vision.md`. Its `circles` property SHALL list the circles in display order and its `values` property the values in order of precedence. Every plan command SHALL read circles and values from this note and from nowhere else. Checkbox lines under its headings `Someday` and `Five years` SHALL be the someday and five-year goals; each MAY carry `[circle:: …]` and `[due:: …]` fields.

#### Scenario: Vision declared
- **WHEN** `Plan/Vision.md` carries `plan: root`, seven circles and the values Curiosity, Craft, Health, Family and Calm
- **THEN** the plan lists the seven circles in that order and the five values in that order

#### Scenario: Five-year goal
- **WHEN** the `Five years` section holds `- [ ] Initech at $15M ARR [circle:: Job] [due:: 2031-07-31]`
- **THEN** the plan holds a five-year goal in Job due on 2031-07-31

#### Scenario: No root
- **WHEN** no note carries `plan: root`
- **THEN** plan commands list nothing, report that the vision is missing and name the command that creates it

#### Scenario: Two roots
- **WHEN** two notes carry `plan: root`
- **THEN** the check fails and names both notes

### Requirement: Year notes
A note with `plan: year` and a `year` property SHALL be the plan of that calendar year; its default place is `Plan/Years/<year>.md`. Under its heading `GPS` a line that starts with the bold label `Goal:` SHALL be the year's one goal, and each `###` heading SHALL be a priority. Under its heading `Personal` each `###` heading SHALL be a personal goal. Priorities and personal goals are the year goals. Two year notes for the same year SHALL be an error.

#### Scenario: GPS read from the year note
- **WHEN** `Plan/Years/2026.md` holds `**Goal:** …`, three `###` headings under `GPS` and two to five checkbox lines under each
- **THEN** the plan holds one year goal statement, three priorities and their strategies with their dates

#### Scenario: Two notes for one year
- **WHEN** two notes carry `plan: year` and `year: 2026`
- **THEN** the check fails and names both

### Requirement: Strategies
The checkbox lines under a year goal SHALL be its strategies, each with its date in a `due` field, reached when checked. A year goal MAY carry `[circle:: …]` and `[status:: achieved|dropped]` fields on its heading line.

#### Scenario: Strategy reached
- **WHEN** the strategy `- [x] S1 Methodology core v0.9 [due:: 2026-09-30] [completion:: 2026-09-28]` stands under a priority
- **THEN** that strategy is reached on 2026-09-28

#### Scenario: Strategy past due
- **WHEN** today is 2026-12-01 and `- [ ] S2 v1 toolkit package assembled [due:: 2026-11-30]` is unchecked
- **THEN** the strategy is overdue by 1 day

#### Scenario: Fourth priority
- **WHEN** the `GPS` section holds four `###` headings
- **THEN** the check warns that the GPS has more than three priorities and names them

#### Scenario: Sixth strategy
- **WHEN** a priority holds six strategy lines
- **THEN** the check warns that the priority has more than five strategies

### Requirement: Quarters and months inside the year note
In a year note, a `##` heading that starts with `Q1`, `Q2`, `Q3` or `Q4` SHALL be that calendar quarter of the note's year, and a `###` heading under it that starts with the English name of a month of that quarter SHALL be that month. A month heading that names a month outside its quarter SHALL be an error.

#### Scenario: Calendar quarters
- **WHEN** `2026.md` holds `## Q4 · Oct–Dec` with `### December` under it
- **THEN** the plan holds the quarter 2026-Q4 from 2026-10-01 to 2026-12-31 and the month 2026-12 inside it

#### Scenario: Month in the wrong quarter
- **WHEN** `### February` stands under `## Q4`
- **THEN** the check fails and names the heading

### Requirement: Commitments and rocks
A line under a quarter heading that starts with the bold label `Focus:` SHALL be the quarter's focus. The checkbox lines of a quarter section outside its months SHALL be the quarter's commitments, and the checkbox lines of a month section SHALL be the month's rocks. A plan SHALL say when the current quarter or month has no section.

#### Scenario: Quarter commitments
- **WHEN** the Q4 section holds a `**Focus:**` line and two checkbox lines above `### October`
- **THEN** the plan holds the quarter's focus and two commitments

#### Scenario: Current period without a section
- **WHEN** today is 2026-12-01 and the year note has no `December` section
- **THEN** the plan says that the current month has no plan and the check warns

### Requirement: What a commitment serves
Every quarter commitment and monthly rock SHALL name the year goal it serves, with a link to the year goal's heading, with the goal's leading key such as `P1`, or with a `[serves:: …]` field. It MAY name a circle in a `[circle:: …]` field instead. A commitment or rock that names neither SHALL be listed as serving nothing.

#### Scenario: Rock linked to a priority
- **WHEN** the December section holds `- [ ] Professional: pilot v1 on one project → [[#P1 Ship AI delivery methodology v1|P1]]`
- **THEN** the rock serves the priority P1

#### Scenario: Rock that serves nothing
- **WHEN** a rock carries no link to a year goal and no circle
- **THEN** it is listed as serving nothing and the check warns about it

### Requirement: Project notes
A note with `plan: project` SHALL be a project. A project SHALL carry a `status` of `focus`, `active`, `maintain`, `someday`, `done` or `dropped`, and SHALL belong to a circle, named in `circle` or taken from the year goal named in `serves`. It MAY carry `owner`, `due`, `outcome`, `tracker`, `inbox` and `aliases`. A project in `focus` or `active` that serves no year goal SHALL be listed as serving nothing.

#### Scenario: Circle taken from the year goal
- **WHEN** a project has `serves: "[[2026#P3 Dissertation]]"` and no `circle`, and that priority carries `[circle:: Job]`
- **THEN** the project is in Job

#### Scenario: Year goal and circle disagree
- **WHEN** a project serves a year goal in Job and also has `circle: Business`
- **THEN** the project is listed with a problem that names both

#### Scenario: One project record among other project pages
- **WHEN** `Projects/Exoglia/` holds twelve notes with `type: project` and one of them has `plan: project`
- **THEN** the plan holds one project for that folder

### Requirement: Levels can be skipped
A project SHALL be valid without a year goal when it names a circle, and a year goal SHALL be valid without projects. The plan SHALL list such records in their circle. A project in `maintain`, `someday`, `done` or `dropped` without a year goal SHALL NOT be reported.

#### Scenario: Ongoing work without a year goal
- **WHEN** the project `Budget` has `circle: Finances`, `status: maintain` and no `serves`
- **THEN** it is listed under Finances with no problem

### Requirement: Milestones in the roadmap section
The checkbox lines under the heading `Roadmap` of a project note SHALL be that project's milestones. A milestone SHALL take its date from a `due` field on its line and SHALL be reached when its box is checked. The next milestone of a project SHALL be the unreached one with the earliest date.

#### Scenario: Next milestone
- **WHEN** the roadmap holds `- [x] Pre-defense [due:: 2026-11-10]`, `- [ ] Extended session [due:: 2026-12-25]` and `- [ ] Defense [due:: 2027-03-01]`
- **THEN** the next milestone is Extended session on 2026-12-25

#### Scenario: Milestone without a date
- **WHEN** a roadmap line has no `due` field
- **THEN** it is listed after the dated milestones and the check warns about it

### Requirement: Milestones are added and reached through the tool
`exo plan milestone add` SHALL append a milestone line with its `due` date to the `Roadmap` section of a project note, creating the section when the note lacks it. `exo plan milestone done` SHALL check one milestone and add its completion date. Both SHALL leave every other line of the note unchanged.

#### Scenario: Milestone added
- **WHEN** an agent runs `exo plan milestone add Studies "Defense" --due 2027-03-01`
- **THEN** the line `- [ ] Defense [due:: 2027-03-01]` is appended to the `Roadmap` section of the Studies note

#### Scenario: Milestone reached
- **WHEN** an agent runs `exo plan milestone done Studies "Extended session"` on 2026-12-25
- **THEN** that line is checked and carries `[completion:: 2026-12-25]`

### Requirement: Periods are scaffolded through the tool
`exo plan period new` SHALL add an empty section for a year, a quarter or a month: a year note for `2027`, a quarter section for `2027-Q1`, a month section for `2027-01` inside its quarter, creating the quarter section when it is missing. Each new note or section SHALL start with its method line. The command SHALL never overwrite a section that exists and SHALL leave every other line unchanged. It SHALL NOT write commitments or rocks; the user writes those.

#### Scenario: Month scaffolded
- **WHEN** an agent runs `exo plan period new 2027-01` and `2027.md` has no `Q1` section
- **THEN** `## Q1 · Jan–Mar` and `### January` are appended, each followed by its method line, and nothing else changes

#### Scenario: Section already there
- **WHEN** `2026.md` already holds a `December` section
- **THEN** `exo plan period new 2026-12` writes nothing and names the section

### Requirement: Method links
Every plan note SHALL carry, as the first line of its body, a link to the method note of its level, in the form `Method: [[How to plan a week]]`. Quarter and month sections of a year note SHALL carry their method line right below their heading. The tool SHALL write this line into every note and section it creates. `exo plan check` SHALL warn about a plan note, a quarter or month section or the active weekly note whose method line is missing.

#### Scenario: Project note without a method line
- **WHEN** a project note's body does not start with a method line
- **THEN** the check warns and names the note and the method note it should link to

#### Scenario: Week created by the tool
- **WHEN** `exo week new` creates `2026-W50.md`
- **THEN** its body starts with `Method: [[How to plan a week]]`

### Requirement: Links between records
A reference from one record to another SHALL be a wikilink, a heading link into a year note, or the exact title or alias of the target, compared without regard to letter case. A reference that matches no record, or more than one, SHALL be reported as a problem and SHALL NOT be resolved by guessing.

#### Scenario: Alias
- **WHEN** a project carries `aliases: [Studies thesis, Diss]` and a weekly label reads `**Diss**`
- **THEN** the label resolves to that project

#### Scenario: Shared alias
- **WHEN** two projects both carry the alias `MCP`
- **THEN** the check fails and names both projects, and a label `**MCP**` resolves to neither

#### Scenario: Renamed priority heading
- **WHEN** a priority heading is renamed in Obsidian and Obsidian updates the heading links to it
- **THEN** its projects and rocks still serve it

### Requirement: Records with problems stay visible
A record whose properties are invalid SHALL still be listed, marked with each problem, the property and the note that causes it. `exo plan check` SHALL print every problem, SHALL exit with an error status when a record is unusable or ambiguous, and SHALL exit successfully when only warnings remain.

#### Scenario: Misspelt status
- **WHEN** a project has `status: actve`
- **THEN** it is listed with the problem "unknown status `actve`" and the allowed values, and the check exits with an error status

#### Scenario: Warnings only
- **WHEN** the only finding is a milestone without a date
- **THEN** the check prints it and exits successfully

### Requirement: Stricter rules for what is in focus
The check SHALL warn when more than three projects have the status `focus`, and when a project in `focus` serves no year goal. It SHALL NOT apply these rules to projects in any other status.

#### Scenario: Fourth project in focus
- **WHEN** four projects have the status `focus`
- **THEN** the check warns and names the four

#### Scenario: Maintained project without a year goal
- **WHEN** a project with the status `maintain` serves no year goal
- **THEN** the check does not warn about it

### Requirement: Review dates
Each project MAY carry a `reviewed` date. `exo plan review` SHALL list the projects due for review, oldest first: `focus` and `active` projects after 30 days, `maintain` projects after 90, `someday` projects after 180, and any of these that was never reviewed. Projects that are `done` or `dropped` SHALL never be due.

#### Scenario: Active project reviewed in October
- **WHEN** today is 2026-11-30 and an `active` project has `reviewed: 2026-10-20`
- **THEN** it is listed as due, 41 days after its review

#### Scenario: Someday project reviewed in September
- **WHEN** today is 2026-11-30 and a `someday` project has `reviewed: 2026-09-01`
- **THEN** it is not listed

### Requirement: Listing and showing records
`exo plan` SHALL print the plan as an outline from the vision through the current year's goals and strategies to the projects, and SHALL list year goals, the current quarter, the current month or projects alone on request, filtered by circle, status or owner. `exo plan show <record>` SHALL print one record with its properties, strategies or milestones, what it serves, what serves it, its open tasks and its problems. Every listing SHALL be available as text and as JSON.

#### Scenario: Projects in focus
- **WHEN** an agent runs `exo plan projects --status focus --json`
- **THEN** it gets the projects in focus, each with its circle, the year goal it serves, owner, next milestone and number of open tasks

#### Scenario: Priority shown with what serves it
- **WHEN** an agent runs `exo plan show P1`
- **THEN** it gets the priority with its strategies and dates, the quarter commitments and monthly rocks that serve it, and the projects that serve it

#### Scenario: Shown by alias
- **WHEN** an agent runs `exo plan show "Studies thesis"`
- **THEN** it gets the record of the project that carries that alias

### Requirement: Plan views for queries
The plan SHALL be available to read-only queries and to panels as the views `plan_circles`, `plan_goals`, `plan_strategies`, `plan_periods`, `plan_commitments`, `plan_projects` and `plan_milestones`, beside the existing views and under the same limits. `plan_goals` SHALL hold the someday, five-year and year goals with their horizon. The existing `goals` view SHALL keep its meaning, the targets of metrics.

#### Scenario: Projects per circle
- **WHEN** an agent runs `select circle, count(*) from plan_projects where status in ('focus', 'active') group by circle`
- **THEN** the tool returns one row per circle with its number of projects

#### Scenario: Metric targets unchanged
- **WHEN** an agent queries the `goals` view
- **THEN** it returns the weekly and monthly targets of metrics and no plan goal

### Requirement: Records change through named properties
`exo plan set <record> <property>=<value>` SHALL change one plan property of one project or of the vision after validating the value, SHALL set the note's `updated` date, and SHALL leave every other line of the note byte for byte as it was. A value that fails validation SHALL change nothing.

#### Scenario: Status change
- **WHEN** an agent runs `exo plan set "Sidequest LLM" status=someday`
- **THEN** only the `status` and `updated` lines of that note change

#### Scenario: Invalid date
- **WHEN** an agent runs `exo plan set Studies due=2027-02-30`
- **THEN** nothing changes and the error names the value

### Requirement: Creating and adopting records
`exo plan new` SHALL create a project note with the required frontmatter, its method line and an empty `Roadmap` section, and SHALL never overwrite an existing file. `exo plan adopt <note>` SHALL turn an existing note into the root, a year note or a project by adding plan properties to its frontmatter, creating the frontmatter when the note has none, without changing the note's body other than adding the method line.

#### Scenario: Existing project page adopted
- **WHEN** `Projects/Studies/Studies.md` has frontmatter without `plan` and is adopted as a project with `status: focus`
- **THEN** its frontmatter gains `plan: project` and `status: focus`, its body gains the method line at the top, and every other line is unchanged

#### Scenario: Path already taken
- **WHEN** `exo plan new project` is given a path at which a file exists
- **THEN** nothing is written and the error names the path

### Requirement: Where plan notes are searched
The tool SHALL find plan notes by their `plan` property anywhere in the vault except in `Templates/`, `Assets/`, `Archive/`, `data/`, `raw/`, `openspec/`, `Metrics/` and hidden folders. The folder a note lies in SHALL NOT change what kind of record it is.

#### Scenario: Project note moved
- **WHEN** a project note is moved from `Projects/Initech/` to `Projects/Initech/Pipeline/`
- **THEN** it is still the same project with the same tasks

#### Scenario: Template with a plan property
- **WHEN** a file in `Templates/` carries `plan: project`
- **THEN** it is not a record

### Requirement: Same plan in the tool and in the plugin
For the same files, the command-line tool on any machine and the plugin on any device SHALL build the same plan: the same records, links, counts and problems.

#### Scenario: Mac and iPhone
- **WHEN** the same vault state is read by `exo plan --json` on the Mac and by the plugin on the iPhone
- **THEN** both show the same projects under the same year goals with the same problems
