---
"web": minor
---

Older OpenBudget JSON exports that have no `formatVersion` now restore through the import wizard instead of being refused.

- A v0.2.0 export restores as a Zero-Based Mode Budget. Flag colors become Tags, unapproved transactions become `needs_review` (starting balances stay reviewed), and `tracking` accounts become typed, off-budget Tracking Accounts. The preview reads "Legacy backup (v0.2.0)".
- An export from v0.3.0 or later that predates `formatVersion` keeps its own Budget Mode, so a Forecast Mode budget restores as Forecast Mode. The preview labels it a legacy backup.
- Targets and Scheduled Transactions in these files restore the same way as in a current backup. Their posting history, Forecast planning and Target Snoozes weren't exported then, so the preview warns where that matters.
