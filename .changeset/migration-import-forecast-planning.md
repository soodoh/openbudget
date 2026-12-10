---
"web": minor
---

JSON backups now carry Forecast Mode planning state, and restoring one brings it back: Planned for Categories, `By Group` groups and the Flex Budget, plus Move Rollover and Reset Rollover history. A restored Forecast budget shows the same Remaining in every month, in both Flex Layout and Category Layout. Forecast backups made before this change still restore, without their Planned values, and the preview warns about it.
