# exoglia docs

These pages are the normative reference for the on-disk format and the command-line contract. The behavioural
requirements live in the vault's OpenSpec changes `add-metrics-event-log` and `add-life-map`
(`openspec/changes/…/design.md` and `specs/*/spec.md`). When the two disagree, the OpenSpec specs win and these
pages get fixed.

Every `sh example` block here is run by `packages/cli/test/readme.test.ts` against the sample vaults, so the
commands and output shown are what the tool does. [Running the examples](development.md#running-the-examples) has
the conventions.

| Page | What's in it |
|---|---|
| [Development](development.md) | Repository layout, running the examples, installing on a clone, releasing |
| [Obsidian plugin](plugin.md) | Panels, charts, the Exo-Map, the plugin's tests and `bun run e2e` |
| [Data format](format.md) | Vault layout, event and registry records, metric notes, name resolution |
| [Commands](commands.md) | `log`, `confirm`, `undo`, `fix`, `alias`, `entity`, `query`, `status`, `check`, `hooks install`, `metrics`, `entities`, `import wetware`, `panel`, `panels fill` |
| [Plan](plan.md) | Plan notes, tasks and inboxes, `plan`, `task`, `week new`, plan views, trackers and delegated work, the hourly refresh, the Sunday report |
| [Operations](operations.md) | Locking and sync, when something goes wrong, the vault's sync script, the Wetware export, environment variables |

## How it fits together

```mermaid
flowchart LR
  you([You]) -->|"boxing 90 min"| agent[Agent + skills]
  you -->|terminal| exo
  agent --> exo[exo CLI]
  exo -->|append only| metrics[(Metrics/<br>events · registry)]
  exo -->|edits lines| plan[(Plan notes<br>vision → week)]
  metrics --> git[(git)]
  plan --> git
  metrics -.->|reads| plugin[Obsidian plugin]
  plan -.->|reads| plugin
  plugin --> panels[Panels]
  plugin --> map[Exo-Map]
```

`@exoglia/core` is pure TypeScript with no file system, git or Node. The CLI and the plugin both use it, so
`exo panel` and a panel in Obsidian, or `exo plan` and the Map, always show the same rows.

## Principles

1. **One write path.** Agents and scripts change `Metrics/` and the plan only through `exo`, and a pre-commit hook
   checks every staged metrics file.
2. **Append only.** Event lines are never edited or removed. A correction or a deletion is a new record, so the
   history explains itself.
3. **Plain files in git.** Markdown and JSON Lines in a vault you own. There is no server and no database to keep:
   SQLite (sql.js) is built in memory when needed.
4. **The mind writes the plan.** The tool scaffolds periods, carries open tasks and flags blind spots. Every level
   above the week is written by a person.
5. **Same answer everywhere.** The CLI, the plugin and the agents read through one core.
6. **The documentation runs.** The examples in these pages are tests.

## Brand

The logo kit is in [`design/logo/`](../design/logo/): wordmarks, animated versions, icons, web and Obsidian icons.
Read the [usage guidelines](../design/logo/GUIDELINES.md) before using it.
