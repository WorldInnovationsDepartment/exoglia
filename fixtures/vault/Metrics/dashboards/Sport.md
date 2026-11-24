---
title: "Sport"
type: dashboard
tags: [dashboard, sport]
---

# Sport

```exo
type: bar
title: Boxing and basketball per week
range: 6w
unit: min
sql: |
  select week,
    sum(case when metric = 'sport.boxing' then value else 0 end) as boxing,
    sum(case when metric = 'sport.basketball' then value else 0 end) as basketball
  from events
  where metric in ('sport.boxing', 'sport.basketball') and date between :from and :to
  group by week
  order by week
```

```exo
type: timeseries
title: Top kg per exercise
range: 12w
unit: kg
sql: |
  select week, attrs ->> '$.exercise' as series, max(attrs ->> '$.kg') as top_kg
  from events
  where metric = 'gym.set' and attrs ->> '$.kg' is not null and date between :from and :to
  group by week, series
  order by week, series
```

```exo
type: values
title: Boxing this week
goal: 210
unit: min
sql: |
  select coalesce(sum(value), 0) as minutes
  from events
  where metric = 'sport.boxing' and week = strftime('%G-W%V', :today)
```

```exo
type: heatmap
title: Training days
sql: |
  select date, count(*) as sessions
  from events
  where metric in ('sport.boxing', 'sport.basketball', 'gym.set') and date between :from and :to
  group by date
  order by date
```
