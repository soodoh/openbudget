---
"web": patch
---

Fix how the two sides of a transfer follow each other. When the sides have different bank dates, editing one side no longer overwrites the other's date, a reconciled side stays untouched by edits to the other, and either side can be moved to another account. Turning a synced transfer back into a normal transaction, or dropping a split transfer line, no longer lets the deleted side come back on the next sync, and the remaining transaction isn't auto-paired again. A reconciled side that an API override moves to another account stops being reconciled.
