---
"web": minor
---

Restore an OpenBudget JSON backup into a new Budget with the new Import Budget wizard (`/budgets/import`, linked from the Budgets list).

- Upload a `formatVersion: 2` backup and check the preview before anything is written. It shows counts, each account's balance, the Budget Mode, and any warnings, and you can rename the Budget.
- The restore creates a new Budget that you alone own, in a single transaction. It brings back the Budget's settings, accounts (including Tracking Accounts, notes and closed accounts), Category Groups and Categories (including Credit Card Payment Categories, Flex Buckets, budgeting scope and Rollover), Payees, Tags, transactions (splits, transfers, split transfers, Original Statement, hidden rows, review status, tags), monthly Assigned and synced-transaction tombstones. No restored row keeps an id from the source instance.
- The restored Budget keeps the backup's Budget Mode. To switch modes, use Fresh Start.
- A backup made by a newer OpenBudget is refused with a clear message. Targets and Scheduled Transactions aren't restored yet; the preview warns when a backup has any.
- YNAB and Monarch Money are listed as coming soon.
