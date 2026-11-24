---
title: "November review"
type: dashboard
from: 2026-11-01
to: 2026-11-30
sport: sport.boxing
---

# November review

The note's `from` and `to` set the range of every panel; `sport` is bound as `:sport`.

```exo
type: table
title: Sessions
sql: |
  select date, value as minutes
  from events
  where metric = :sport and date between :from and :to
  order by date
```

```exo
type: bad-type
title: Broken
sql: select 1
```

```exo
type: table
title: Syntax error
sql: |
  select date, sum(value as minutes from events
```
