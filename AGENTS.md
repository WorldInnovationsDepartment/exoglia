# Exoglia: rules for agents

## Tests

- **Run the full suite (`bun test`) only when all tasks of the change are done**, once, before
  release or archive. It takes about 13 minutes, mostly the metrics CLI tests, which have nothing to
  do with most changes.
- While working, run only the test files the change touches, for example:
  - core plan model: `bun test packages/core/test/plan`
  - one CLI area: `bun test packages/cli/test/plan-commands.test.ts` (or `tracker`, `refresh`,
    `report`, `schedule`, `readme`, …)
  - a single test: `bun test <file> -t "<name pattern>"`
- `bun run typecheck` is fast; run it after every change.
- `bun run test:sync` only when `test/sync-sh/sync.sh` changed, and as part of the final full run.
