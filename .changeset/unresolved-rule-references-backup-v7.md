---
"web": minor
---

Model explicit unresolved Transaction Rule references (`[]` criterion ID lists and Auto-Split line `categoryId: ""`) on disabled+warned rules and bump Budget Backup to `formatVersion` 7 so broken rules round-trip intact into Needs Attention instead of being dropped on restore.
