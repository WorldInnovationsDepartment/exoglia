---
title: "Meal"
created: 2026-11-23
updated: 2026-11-23
type: metric
tags: [metric, food]
ai_page: true
metric: food.meal
value_type: energy
unit: kcal
agg: sum
aliases: [meal, food, comida]
entity: item
---

# Meal

Meals and snacks, one event per item eaten. The food is an entity named in the event's attributes.

- **Log:** "lunch: soup 350 kcal", "protein bar, 220 kcal, 20 g protein"
- **Stored as:** `value` in kilocalories; attributes `item`, `meal`, `quantity_g`, `protein_g`, `fat_g` and `carbs_g` when known.

---
**See also:** [[Metrics/AGENTS|Metrics]] · [[Projects/Exoglia/Concept|Exoglia]]
