---
title: "Gym set"
created: 2026-11-23
updated: 2026-11-23
type: metric
tags: [metric, gym]
ai_page: true
metric: gym.set
value_type: set
unit: sets
agg: count
aliases: [set, sets, serie, series]
entity: exercise
---

# Gym set

One event per set of a strength exercise. The exercise is an entity named in the event's attributes, so a new exercise never needs a new metric.

- **Log:** "dumbbell press 16x56, 8x68", "pull-ups 3 sets of 10"
- **Stored as:** no primary value; attributes `exercise`, `reps`, `kg` (absent means bodyweight) and `set_index`. The default aggregation counts sets.

---
**See also:** [[Metrics/AGENTS|Metrics]] · [[Projects/Exoglia/Concept|Exoglia]]
