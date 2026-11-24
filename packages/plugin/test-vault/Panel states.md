---
title: "Panel states"
from: 2026-11-01
to: 2026-11-30
---

# Panel states

A values panel with a goal (full):

```exo
type: values
title: Boxing in November
goal: 400
unit: min
sql: |
  select coalesce(sum(value), 0) as minutes, count(*) as sessions
  from events
  where metric = 'sport.boxing' and date between :from and :to
```

A table (full):

```exo
type: table
title: Latest events
sql: |
  select date, metric, value
  from events
  where date between :from and :to
  order by date desc, metric
  limit 20
```

Empty:

```exo
type: table
title: Nothing logged
sql: |
  select date, value from events where metric = 'no.such.metric' and date between :from and :to
```

Error, a delete statement (only read queries are allowed):

```exo
type: table
title: Delete
sql: delete from events
```

Error, a syntax error:

```exo
type: table
title: Syntax error
sql: select date, sum(value as minutes from events
```

Cut at the row limit (5,000 rows):

```exo
type: table
title: Six thousand rows
sql: |
  with recursive n(i) as (select 1 union all select i + 1 from n where i < 6000)
  select i from n
```

A drawn type (shows its rows as a table until a chart renderer is registered):

```exo
type: bar
title: Boxing per week
range: 12w
unit: min
sql: |
  select week, sum(value) as minutes
  from events
  where metric = 'sport.boxing' and date between :from and :to
  group by week order by week
```
