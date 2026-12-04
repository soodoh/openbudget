# Mode-Separated Goals and Targets with Shared Wealth Accounts

OpenBudget keeps **Targets** strictly inside **Zero-Based Mode** (category-bound funding rules) and account-backed **Goals** (**Save Up** and **Pay Down**) strictly inside **Forecast Mode** (feeding **Left to Budget**), while placing **Loan Accounts**, **Loan Planner**, and **Investment Accounts** in the shared off-budget account layer so each **Budget Mode** integrates with them natively without violating its planning invariants.

## Considered Options

- **Unified Goals and Targets across both Budget Modes**: Rejected because attaching account-backed **Save Up** **Goals** to **Budget Accounts** inside **Zero-Based Mode** breaks cash-on-hand envelope truthfulness — the same dollars in a checking or savings account would be claimed simultaneously by **Category** **Available** balances and account **Fund Allocations**, reintroducing the classic YNAB anti-pattern of budgeting by account location.
- **Allowing Save Up Goals on Tracking Accounts inside Zero-Based Mode**: Rejected to keep the mental model clean and avoid duplicating planning surfaces; off-budget loans already participate in **Zero-Based Mode** via the shared **Loan Planner** and optional 1:1 paired expense **Categories**.
- **Separate debt and investment schemas per mode**: Rejected because amortization math, **Holdings**, daily **Account Balance Snapshots**, and Net Worth timelines are methodology-agnostic and should carry cleanly across **Fresh Start** mode conversions.

## Consequences

- **Zero-Based Mode** bridges to **Loan Accounts** via an optional 1:1 paired expense **Category** and synced `Monthly Debt Payment` **Target** (distinct from **Credit Card Payment Categories**); transfers from **Budget Accounts** to **Loan Accounts** or **Investment Accounts** remain categorized cash outflows.
- **Forecast Mode** bridges to **Loan Accounts** and carrying-balance credit cards via **Pay Down** **Goals** (and to savings/investment accounts via **Save Up** **Goals** with many-to-many **Fund Allocations** and **Spend from Goal**). To prevent double-counting in **Left to Budget**, a liability payment is tracked either through a **Pay Down** **Goal** (non-expense transfer) or through an expense **Category**, never both simultaneously.
- **Loan Account** interest posting is **Sync Mode**-aware: manual and `Transactions + Balance` loans auto-post editable monthly interest (and optional flat escrow/fees), whereas `Balance Only` synced loans disable auto-interest by default so calculated estimates never fight the bank's authoritative balance.
- **Investment Accounts** support a clean per-account valuation switch between `Holdings` mode (`sum(quantity × price) + cash settlement`, with daily EOD price caching and zero-key FX conversion into the **Budget** currency) and `Balance Only` mode, while internal investment trades (`Buy`/`Sell`/`Dividend`) remain strictly isolated from budget spending in both modes.
- **Fresh Start** carries over open **Loan Accounts** (with APR/minimum/escrow metadata) and **Investment Accounts** (current **Holdings** + cash balance, without historical trade logs or historical snapshots); same-mode **Forecast Mode** **Fresh Start** carries over **Goals** and **Fund Allocations**, while cross-mode **Forecast Mode → Zero-Based Mode** leaves **Goals** in the archived **Budget**.
