---
title: "Trackers"
type: planning
tags: [plan]
plan: trackers
stalled_days: 14
sources:
  - id: acme
    kind: linear
    workspace: acme
    team: ATL
  - id: globex
    kind: jira
    site: https://globex.atlassian.net
    project: GBX
    issue_type: Task
  - id: home
    kind: notion
    database: 0123456789abcdef0123456789abcdef
    me: Dana Reyes
    circle: Key relationships
    properties: { status: Status, assignees: Assign, due: Due, key: ID }
people:
  - name: Sam Rivera
    source: home
---
Method: [[Trackers and delegation]]

# Trackers

The trackers whose tickets the plan follows.
