<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/logo/svg/exoglia-wordmark-on-dark-animated.svg">
  <img src="design/logo/svg/exoglia-wordmark-on-light-animated.svg" alt="exoglia" width="444">
</picture>

**The mind decides. The exoglia keeps it there.**

Your metrics and your plan, kept in an Obsidian vault by one CLI, one plugin and your agents.

![Bun](https://img.shields.io/badge/runtime-Bun_1.3-E8E1D1?style=flat-square&labelColor=0E0F12)
![Obsidian](https://img.shields.io/badge/Obsidian-macOS_·_iPhone-E8E1D1?style=flat-square&labelColor=0E0F12)
![Storage](https://img.shields.io/badge/storage-plain_files_+_git-E8E1D1?style=flat-square&labelColor=0E0F12)
![Docs](https://img.shields.io/badge/docs-tested-FF9D33?style=flat-square&labelColor=0E0F12)

[Quick start](#quick-start) · [Docs](docs/README.md) · [Commands](docs/commands.md) · [Plan](docs/plan.md) · [Plugin](docs/plugin.md)

</div>

<br>

<table>
  <tr>
    <td width="50%"><img src="design/screens/map-strategic.png" alt="Exo-Map, Strategic view: circles, year goals, projects and this week's tasks as one mind map"></td>
    <td width="50%"><img src="design/screens/map-inbox.png" alt="Exo-Map, Inbox view: every project's inbox grouped by circle"></td>
  </tr>
</table>

## What it is

| | |
|---|---|
| **`exo`** | One CLI, the only write path. Log a workout, fix or undo it, query in SQL, plan the week, move tasks. |
| **Exo-Map** | An Obsidian plugin: live charts for every ` ```exo ` block and four views of the plan, on Mac and iPhone. |
| **Skills** | Agents log "boxing 90 min" or plan next week through `exo`, in Ukrainian or English. |

Everything is plain Markdown and JSON Lines in git. Records are appended, never edited, and you write the goals
yourself.

## Quick start

```sh
bun install
alias exo='bun packages/cli/src/main.ts'
EXO_NOW=2026-11-23T10:00:00Z exo --vault fixtures/vault status
```

```text
Week 2026-W48 (Nov 23-29)
sport.boxing       90 / 210 min   120 left
sport.basketball    0 /  90 min    90 left
```

To try the plugin, run `bun run release:plugin` and open `dist/exo-test-vault/` as a vault in Obsidian. To set up
a real vault, see [Install on a clone](docs/development.md#install-on-a-clone).

## Docs

[Development](docs/development.md) · [Plugin](docs/plugin.md) · [Data format](docs/format.md) ·
[Commands](docs/commands.md) · [Plan](docs/plan.md) · [Operations](docs/operations.md)

Every example in the docs is run as a test, so what you read is what the tool does.

<br>

<div align="center">
  <img src="design/logo/svg/exoglia-app-icon-on-dark.svg" alt="" width="48"><br>
  <sub><a href="design/logo/GUIDELINES.md">Brand</a> · built with Bun and TypeScript</sub>
</div>
