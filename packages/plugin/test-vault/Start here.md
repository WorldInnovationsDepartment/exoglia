---
title: "Exo dashboards test vault"
---

# Exo dashboards test vault

A throwaway vault for the plugin `exo-dashboards`, built by `bun run release:plugin`. Everything in
`Metrics/` is synthetic fixture data from the exoglia repository; nothing here is real.

1. [[No panels]]: a note without panels. Opening it must not start the SQL engine (Safari Web
   Inspector or the developer console: `app.plugins.plugins["exo-dashboards"].debug.engineInits()`
   stays 0 until a panel renders).
2. [[Metrics/dashboards/Sport|Sport]] and [[Metrics/dashboards/November|November]]: the fixture
   dashboards. `exo --vault fixtures/vault panel "Metrics/dashboards/Sport.md#1"` in the repository
   prints the same rows (with the same "today").
3. [[Panel states]]: one panel per state: full, empty, error (a delete statement, a syntax error),
   and a result cut at the row limit.

The fixture events end on 2026-11-23, so panels whose range ends today show fewer bars as time goes
on; the November dashboard sets its own dates.
