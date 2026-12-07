# Exoglia: rules for agents

## No personal data, ever

Exoglia is an open-source product. **Never commit personal data to this repository**: not in code,
tests, fixtures, docs, skills, OpenSpec artifacts or commit messages. This covers real names of
people (the user, family, colleagues, clients), companies, clients and projects, e-mail addresses,
account names, workspace and site URLs, ticket keys and IDs from real trackers, Notion and other
database IDs, personal values, goals, health or money details, and paths or notes from a real vault.

- Examples and fixtures use made-up names (Alex Morgan, Olena Koval, Initech, Orion, Northwind) and
  `.test` or `example.com` domains.
- When the user's own vault, a real ticket or a conversation gives you a detail, write the general
  rule, never the detail.
- Before every commit, read the diff and the message for personal data. When in doubt, leave it
  out and ask.

## Tests

- **Run the full suite (`bun test`) only for a big change**, once, when all its tasks are done and
  before release or archive. It takes about 13 minutes, mostly the metrics CLI tests, which have
  nothing to do with most changes.
  - Big: a change to `packages/core`, behaviour in more than one package or CLI area, the record
    format, locking or sync, or a dependency upgrade.
  - Small (docs, comments, test names, one command or one plugin view, a message's wording): run
    only the tests that cover what changed. Find them with `grep` for the changed strings and
    names, and always include `bun test packages/cli/test/readme.test.ts` when `README.md` or
    `docs/` changed. Say in the message which tests ran and why that is enough.
- While working, run only the test files the change touches, for example:
  - core plan model: `bun test packages/core/test/plan`
  - one CLI area: `bun test packages/cli/test/plan-commands.test.ts` (or `tracker`, `refresh`,
    `report`, `schedule`, `readme`, …)
  - a single test: `bun test <file> -t "<name pattern>"`
- `bun run typecheck` is fast; run it after every change.
- `bun run test:sync` only when `test/sync-sh/sync.sh` changed, and as part of the final full run.

## End-to-end (the plugin in real Obsidian)

- **A change under `packages/plugin/` is done only after `bun run e2e` passes on the final build.**
  Do not tell the user it works, or that it is installed, before that. Quote the result line
  (`e2e: N passed, 0 failed in Xs`) in the message; on a failure, say which journey and step, and
  point to `dist/e2e-report/summary.md`.
- It takes about 10 seconds and opens an Obsidian window (on a second display when one is
  connected). It uses its own copy of the test vault and its own Obsidian settings under
  `dist/e2e-run/`; it never touches the user's vaults or Obsidian.
- The headless tests (`bun test packages/plugin`) stay the place for data and edge cases; a new
  journey belongs in `packages/plugin/e2e/journeys.ts` when a bug could only be seen in the real app
  (layout, scrollbars, event timing, writes through Obsidian).
