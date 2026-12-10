---
"web": minor
---

JSON backups now carry Forecast Mode planning state, and restoring one brings it back: Planned for Categories, `By Group` groups and the Flex Budget, plus Move Rollover and Reset Rollover history. A restored Forecast budget shows the same Remaining in every month, in both Flex Layout and Category Layout.

- Backups are now `formatVersion: 3`. Backups from OpenBudget 0.7 to 0.11 (`formatVersion: 2`) still restore. A Forecast budget restored from one has no Planned values, and the preview warns about it.
- OpenBudget 0.11 and earlier can't restore a `formatVersion: 3` backup and says it was made by a newer version.
- Restore now blocks a damaged backup whose planning rows break the rules the app enforces when you edit them: Forecast planning in a Zero-Based budget (or Assigned in a Forecast budget), a negative Planned, a Move Rollover of 0, or Planned, Move or Reset on a group that isn't an expense group.
