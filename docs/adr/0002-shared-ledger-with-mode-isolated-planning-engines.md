# Shared Ledger with Mode-Isolated Planning Engines

OpenBudget shares a single domain core across both **Budget Modes** — **Budget** workspace and member RBAC, **Budget Accounts** and **Tracking Accounts**, transaction ledger (splits, paired transfers, reconciliation, tags, attachments), payees and transaction rules, scheduled transactions, core **Category Group** / **Category** hierarchy, and core reports — while strictly isolating planning math and mode-specific category mechanics behind the **Budget Mode** boundary.

## Considered Options

- **Unified hybrid engine (e.g., optional Credit Card Payment Categories or optional Ready to Assign inside Forecast Mode)**: Rejected because mixing cash-on-hand envelope invariants with expected-income forecasting creates contradictory math (such as card spending both reserving cash and counting against a monthly forecast, or negative rollovers violating cash truthfulness) and confuses both YNAB and Monarch users.
- **Separate schemas/workspaces per mode**: Rejected because accounts, ledger entries, payees, rules, tags, bank sync, imports/exports, and core reports are identical in both philosophies; duplicating them would double maintenance and break cross-mode **Fresh Start** and shared reporting.

## Consequences

- **Income & refunds share one reporting truth**: Positive inflows categorized to an expense **Category** always act as refunds offsetting that category's spending in both modes. True income is uncategorized **Budget Account** inflows (**Ready to Assign**) in **Zero-Based Mode**, and income-group (plus uncategorized) **Budget Account** inflows in **Forecast Mode**.
- **Mode-specific metadata is strictly gated**: **Credit Card Payment Categories** (`linkedAccountId`) and mandatory positive-only envelope **Rollover** exist only in **Zero-Based Mode**; income **Category Groups**, **Flex Buckets**, group-level budgets, and opt-in signed **Rollover** exist only in **Forecast Mode**.
- **Cash-truthfulness invariant is never broken**: If per-transaction hiding is supported, it excludes transactions from both budget and reports in **Forecast Mode**, but is restricted to reports-only in **Zero-Based Mode** so **Budget Account** balances always reconcile 1:1 with **Ready to Assign** plus **Category** **Available** totals.
- **Saved Focused Views belong to the shared core**: Names, order, and Category membership persist in both **Budget Modes**. The Zero-Based grid consumes that contract; Forecast layouts are wired separately in [#46](https://github.com/soodoh/openbudget/issues/46).
- **Downstream feature specs inherit a clean seam**: Every new feature explicitly declares whether it belongs to the shared core, **Zero-Based Mode** only, or **Forecast Mode** only.
