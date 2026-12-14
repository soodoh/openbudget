---
"web": patch
---

Batch scheduled-outflow projection lookups for Scheduled Transaction occurrences entered ahead of `nextDate` into a single occurrence query and a single ledger query per call, keeping live and re-dated posted occurrences excluded across Targets, Auto-Assign, and Forecast Quick-Fill until deleted or hidden.
