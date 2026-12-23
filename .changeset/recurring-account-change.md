---
"web": patch
---

Recurring occurrences that already posted stay paid, in the month view and in a schedule's history, after you change the Scheduled Transaction's account or move the posted transaction to another account. They used to show as Missed or drop out, and could be skipped, linked or entered a second time.

Only the main transaction of a posted transfer or split is now tied to its Scheduled Transaction, so in the public API `scheduled_transaction_id` is `null` on the other side of the transfer. Upgrading clears it from existing ones, and restoring an older backup does the same.
