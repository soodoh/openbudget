---
"web": minor
---

Restoring an OpenBudget JSON backup now brings back Transaction Rules, saved Focused Views and import mappings.

- Transaction Rules keep their cascade order and their on/off, stop and Needs Attention flags. Every Payee, Category, Tag and account a rule names points at the restored one, so the rules work straight after the restore. A Needs Review rule assigns Anyone, because the backup leaves out users.
- Saved Focused Views keep their order and filter to the restored Categories. Saved CSV/OFX import mappings come back as they were.
- The JSON backup has a new `formatVersion` that includes them (`transactionRules`, `focusedViews`, `focusedViewCategories`, `importMappings`). Older backups still restore, without them. An OpenBudget from before this change refuses the new file as coming from a newer version.
- A rule that names a Payee, Category, Tag or account deleted before the backup isn't restored, and the import preview warns about it. The preview also counts rules, Focused Views and import mappings.
