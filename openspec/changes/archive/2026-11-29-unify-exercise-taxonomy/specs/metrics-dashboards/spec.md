# Spec Delta

## MODIFIED Requirements

### Requirement: Default panels for metrics
Each metric note SHALL contain default panels suited to its value type, added when the metric is created. For a set metric that declares an entity, the default panels SHALL be: sets per week; the estimated one-repetition maximum per entity per week, taken as the greatest value of `kg × (1 + reps / 30)` over the sets of 1 to 12 repetitions that carry a weight, for the five entities with the most sets in the range; and the top repetitions per entity per week over the sets that carry no weight.

#### Scenario: New duration metric with a weekly goal
- **WHEN** a duration metric with `goal_week` is created
- **THEN** its note contains a weekly bar panel with the goal line and a values panel for the current week

#### Scenario: Heavy set and long set in one week
- **WHEN** a week holds the sets 5x90 and 20x50 of one exercise
- **THEN** the estimated one-repetition maximum of that week is 105, from the 5x90 set, and the 20-repetition set is not used

#### Scenario: Bodyweight exercise
- **WHEN** a week holds the sets 15, 10 and 10 of `dip` with no weight
- **THEN** `dip` shows 15 in the top repetitions panel and does not appear in the one-repetition maximum panel

#### Scenario: Exercise logged under two names
- **WHEN** an exercise has sets under a name that was merged into it
- **THEN** both panels show one series for it
