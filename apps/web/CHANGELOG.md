# web

## 0.2.0

### Minor Changes

- fa1c82c: Add accounts, payees, transaction register, and reconciliation:
  - Add Checking, Savings, Cash, Credit Card (with automatic linked Credit Card Payment category), and Tracking accounts with live working, cleared, and uncleared balances.
  - Add a unified All Accounts and per-account transaction register with inline add/edit, payee autocomplete with auto-categorization, split transaction editor with exact total validation, reciprocal paired transfers, flags, two-way Approve/Unapprove, search/filtering, cursor pagination, and batched bulk actions.
  - Add as-of-date account reconciliation with optional balance adjustment and reconciled/closed-account write protection.
- fa1c82c: Upgrade the budget engine and grid UI with YNAB-style workflows:
  - Replace per-category queries with grouped SQL aggregation and month-by-month zero-based rollover (cash overspending resets and reduces next-month Ready to Assign once; credit card spending shifts funded availability to linked Credit Card Payment categories).
  - Add inline signed math expression editing for Assigned amounts (`+`, `-`, `*`, `/`, negative unassignments, and 0/2/3-decimal currency support) with optimistic updates and rollback.
  - Add clickable semantic Available pills, Move Money to/from Ready to Assign with live balances, a persistent desktop Inspector (and mobile Sheet) with multi-select, category notes, activity popover, Views/search filters, Expand/Collapse All, Hidden Categories drawer, Month Navigator Today/picker, Ready to Assign breakdown with stealing-from-the-future detection, and conflict-aware Undo/Redo.
- fa1c82c: Add manual CSV/OFX file imports and budget/ledger exports:
  - Add RFC 4180 CSV and SGML/XML OFX/QFX file import with saved column mapping presets, preview-bound confirmation, bounded ingestion limits, and retry-safe deduplication (handling OFX FITIDs and identical legitimate CSV rows).
  - Add formula-safe RFC 4180 CSV downloads for transactions and budget assignments plus full JSON budget snapshot export.
- fa1c82c: Add budget-scoped navigation, starter templates, Fresh Start, and member sharing:
  - Add a budget-scoped sidebar with budget switcher, Plan / Reflect / All Accounts / Settings links, grouped live account balances (Budget, Tracking, Closed), Add Account modal, and header breadcrumbs.
  - Add curated currency selection and starter category templates (`standard` / `blank`) on budget creation.
  - Add Budget Settings with rename/currency updates, owner-only Fresh Start (preserving the original budget), budget deletion confirmation, and registered-user household sharing with `owner` / `editor` / `viewer` role controls and last-owner protection.
- fa1c82c: Add Reflect financial reports:
  - Add Spending Breakdown, Income vs. Expense, and Net Worth report APIs and UI with shared date-range presets and bounded custom ranges.
  - Exclude transfers, opening balances, balance adjustments, and split parents from Spending and Income vs. Expense while including all accounts (on-budget and tracking) and adjustments in Net Worth.
- fa1c82c: Add category targets, Auto-Assign, and scheduled transactions:
  - Add category target CRUD (`monthly_funding`, `refill_up_to`, `balance`, `balance_by_date`, `debt_payoff`) with inline progress indicators in the budget grid and inspector.
  - Add deterministic 7-strategy Auto-Assign preview and atomic batch apply (`underfunded`, `assigned_last_month`, `spent_last_month`, `average_assigned`, `average_spent`, `reset_assigned`, `reset_available`) with stale-state conflict detection.
  - Add recurring scheduled transactions (`once`, `daily`, `weekly`, `biweekly`, `monthly`, `yearly`, `custom_days`) with month-end/leap-year clamping, register drawer controls (Enter Now / Skip / Edit / Delete), and upcoming-shortfall warnings in the budget grid.

## 0.1.0

### Minor Changes

- 1dc1850: Initial release of OpenBudget web application.
