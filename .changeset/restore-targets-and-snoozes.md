---
"web": minor
---

Restore Zero-Based planning extras from an OpenBudget JSON backup: Targets of every cadence (Monthly, Weekly, Yearly, Custom and card payoff) and Target Snoozes.

- Backups are now `formatVersion: 4`: they add a `targetSnoozes` section so Snoozes survive the round trip. Restore still reads `formatVersion` 2 and 3 backups, which bring back their Targets but have no Snoozes. An OpenBudget from before this change refuses a version 4 backup with its "newer version" message.
- After restoring a Zero-Based backup, Available, Ready to Assign, the Targets Summary and the Underfunded Auto-Assign preview match the source for every month.
- The import preview counts Targets and Target Snoozes, and no longer warns that Targets are skipped. A backup is refused before anything is written when a Target is one the app wouldn't accept, a Snooze has no Target or sits on a Credit Card Payment Category, or a Forecast Budget has Targets or Snoozes.
- A card payoff Target whose Category no longer pays a credit card isn't restored. The preview warns about it.
