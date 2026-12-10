---
"web": patch
---

Restoring an OpenBudget JSON backup now refuses a Move Rollover or Reset Rollover whose Category isn't an expense Category. The import preview reports the month and Category and can't be committed, matching what Rollover itself already refuses. Planned amounts on income Categories, and Moves and Resets on expense Categories, expense groups and the Flex Budget, restore as before.
