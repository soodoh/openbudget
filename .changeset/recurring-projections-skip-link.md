---
"web": patch
---

Fix scheduled-outflow projections (Targets, Auto-Assign, and Forecast Quick Fill from scheduled transactions) still counting a future Recurring occurrence that was skipped or linked to an existing transaction. A linked occurrence is projected again if its transaction is deleted.
