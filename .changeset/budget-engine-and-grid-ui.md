---
"web": minor
---

Upgrade the budget engine and grid UI with YNAB-style workflows:

- Replace per-category queries with grouped SQL aggregation and month-by-month zero-based rollover (cash overspending resets and reduces next-month Ready to Assign once; credit card spending shifts funded availability to linked Credit Card Payment categories).
- Add inline signed math expression editing for Assigned amounts (`+`, `-`, `*`, `/`, negative unassignments, and 0/2/3-decimal currency support) with optimistic updates and rollback.
- Add clickable semantic Available pills, Move Money to/from Ready to Assign with live balances, a persistent desktop Inspector (and mobile Sheet) with multi-select, category notes, activity popover, Views/search filters, Expand/Collapse All, Hidden Categories drawer, Month Navigator Today/picker, Ready to Assign breakdown with stealing-from-the-future detection, and conflict-aware Undo/Redo.
