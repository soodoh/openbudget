# OpenBudget

OpenBudget is a self-hostable personal and household budgeting application supporting both zero-based envelope budgeting and expected-income forecast budgeting over a shared ledger.

## Language

### Workspace & Modes

**Budget**:
The top-level financial workspace holding a currency, household members, accounts, categories, transactions, and a fixed **Budget Mode**.
_Avoid_: Plan, workspace, household

**Budget Mode**:
The immutable budgeting methodology selected when a **Budget** is created — either **Zero-Based Mode** or **Forecast Mode**.
_Avoid_: Budget type, budget style

**Zero-Based Mode**:
A **Budget Mode** that budgets only cash currently on hand across **Budget Accounts**, rolling positive **Category** balances forward and reserving funded credit card spending in **Credit Card Payment Categories**.
_Avoid_: Envelope mode, YNAB mode

**Forecast Mode**:
A **Budget Mode** that plans monthly spending against **Expected Income** using either a **Category Layout** or a **Flex Layout**, with opt-in per-category **Rollover** and plain credit card transfers.
_Avoid_: Monarch mode, cash-flow mode

**Fresh Start**:
An archival reset that preserves the existing **Budget** untouched and creates a new **Budget** seeded with current open accounts, opening balances (or current **Holdings** and cash settlement balance, for an **Investment Account** valued from them; **Loan Accounts** and credit cards keep their terms, and loans their **Paired Category** when both Budgets are in **Zero-Based Mode**), categories, payees, active **Scheduled Transactions**, **Saved Reports**, saved **Focused Views**, the initiating user's **Dashboard** preferences, import mappings, and (by default) members, optionally switching to the other **Budget Mode**. **Goals** that aren't archived, with their **Fund Allocations** on open accounts, carry over only from **Forecast Mode** to **Forecast Mode**. Accounts are copied unlinked unless the Owner opts to move the **Bank Connections** to the new **Budget**.
_Avoid_: Plan reset, hard reset, clone

**Focused View**:
A built-in or budget-scoped saved subset of **Categories** that filters the budget grid and scopes Inspector totals and Auto-Assign to visible rows. Saved Focused Views are shared by all members of the **Budget**.
_Avoid_: Saved filter, category view

**Hide Amounts**:
A per-user display preference that masks monetary figures uniformly and locks amount edits on supported surfaces without changing the member’s **Budget Role**.
_Avoid_: Blur mode, stealth mode

### Accounts & Categories

**Budget Account**:
A financial account whose transactions participate in the budget engine and spending/cash-flow reports (such as checking, savings, cash, or credit cards).
_Avoid_: On-budget account, cash-flow account

**Tracking Account**:
An off-budget financial account excluded from the budget engine that tracks manual or synced assets and liabilities (such as real estate, vehicles, valuables, or other assets and liabilities) for Net Worth and account-backed **Goals**.
_Avoid_: Off-budget account, net-worth account

**Category Group**:
A named container of **Categories** classified as either an income group or an expense group (plus the system Credit Card Payments group in **Zero-Based Mode**).
_Avoid_: Master category, group

**Category**:
A budget line item inside a **Category Group** used to classify transactions and hold monthly budget amounts.
_Avoid_: Envelope, subcategory, line item

**Credit Card Payment Category**:
A system-managed **Category** linked 1:1 to a credit card **Budget Account** in **Zero-Based Mode** that accumulates cash reserved to pay the card balance.
_Avoid_: Card envelope, CC category

### Zero-Based Planning

**Ready to Assign**:
The unassigned cash currently on hand across **Budget Accounts** in **Zero-Based Mode**, reduced by prior-month cash overspending and future-month assignments.
_Avoid_: To be budgeted, unassigned income, left to budget

**Assigned**:
The amount of cash from **Ready to Assign** allocated to (or moved out of) a **Category** in a given month in **Zero-Based Mode**.
_Avoid_: Budgeted, planned

**Activity**:
The net transaction total recorded against a **Category** during a given month in **Zero-Based Mode**.
_Avoid_: Actual, spent

**Available**:
The cash remaining in a **Category** in **Zero-Based Mode**, combining positive prior-month **Rollover**, current-month **Assigned**, and current-month **Activity**.
_Avoid_: Remaining, left, balance

**Reference Monthly Income**:
An optional static monthly income benchmark in **Zero-Based Mode** compared against total monthly **Targets**; it never affects **Ready to Assign**.
_Avoid_: Expected Income

**Target**:
A funding rule on a **Category** in **Zero-Based Mode** specifying a cadence (weekly, monthly, yearly, or custom) and rollover behavior (set aside, refill up to, or balance) to guide monthly **Assigned** amounts.
_Avoid_: Goal, budget target

**Target Snooze**:
A month-scoped pause on a non-credit-card **Target** that suppresses underfunded alerts and Auto-Assign funding for that month without hiding real overspending.
_Avoid_: Skip target, mute target

**Targets Summary**:
An Inspector overview in **Zero-Based Mode** totaling current-month and next-month **Target** requirements alongside **Reference Monthly Income**.
_Avoid_: Cost to Be Me, plan template

**Recent Moves**:
A persistent, member-attributed audit log of **Assigned** changes, money moves between **Categories**, and Auto-Assign runs in **Zero-Based Mode**.
_Avoid_: Move log, assignment history

### Forecast Planning

**Expected Income**:
The sum of monthly **Planned** amounts across all income **Categories** for a given month in **Forecast Mode**.
_Avoid_: Ready to Assign, Reference Monthly Income

**Planned**:
The forecasted monthly budget target set for a **Category**, **Category Group**, or **Flex Budget** in **Forecast Mode**.
_Avoid_: Assigned, budgeted

**Actual**:
The net transaction total recorded against an income or expense **Category** during a given month in **Forecast Mode**, with inflows to expense **Categories** treated as refunds offsetting spending.
_Avoid_: Activity

**Remaining**:
The unspent (or overspent) balance of a **Category** or **Flex Bucket** for a given month in **Forecast Mode**, equal to any prior **Rollover** carry plus **Planned** minus **Actual**.
_Avoid_: Available

**Left to Budget**:
The unallocated monthly margin in **Forecast Mode**, equal to **Expected Income** minus total **Planned** expenses and **Goal** contributions.
_Avoid_: Ready to Assign, unassigned cash

**Forecast Layout**:
A reversible, non-destructive planning view inside **Forecast Mode** — either **Category Layout** or **Flex Layout**.
_Avoid_: Forecast mode, sub-mode

**Category Layout**:
A **Forecast Layout** that organizes and caps spending by **Category** or **Category Group**.
_Avoid_: Category mode

**Flex Layout**:
A **Forecast Layout** that regroups expense **Categories** into three **Flex Buckets** — Fixed, Non-Monthly, and Flex — capping discretionary spending with a single **Flex Budget**.
_Avoid_: Flex mode

**Flex Bucket**:
A classification on an expense **Category** — or on an expense **Category Group** using **Group-Level Budgeting** — in **Forecast Mode** (`Fixed`, `Non-Monthly`, or `Flex`) that organizes spending in **Flex Layout**.
_Avoid_: Spending tier, bucket group

**Flex Budget**:
The single lump-sum monthly **Planned** amount shared across all Flex-bucket **Categories** in **Flex Layout**.
_Avoid_: Discretionary cap, flex number

**Group-Level Budgeting**:
A per-group option on expense **Category Groups** in **Forecast Mode** (`By Group` instead of `By Category`) that sets a single **Planned** amount, **Flex Bucket**, and optional **Rollover** at the group level while rolling up child **Category** spending underneath.
_Avoid_: Group cap, rollup budget

**Budget Calendar**:
The time-horizon view in **Forecast Mode** — either a single-month grid or a 12-month Yearly grid displaying past **Actual** spending alongside editable current and future **Planned** amounts.
_Avoid_: Forecast table, multi-year planner

**Rollover**:
The month-to-month carry of a budget balance: mandatory and positive-only per **Category** in **Zero-Based Mode**, and opt-in and signed (with an optional starting balance) per **Category**, `By Group` **Category Group**, or **Flex Budget** in **Forecast Mode**.
_Avoid_: Carryover, carry-forward

**Goal**:
An account-backed savings (**Save Up**) or debt-reduction (**Pay Down**) plan in **Forecast Mode** with a target amount or liability balance, monthly **Planned** contribution, and progress status.
_Avoid_: Target, savings bucket

**Fund Allocation**:
The portion of an account's balance assigned to a **Save Up** **Goal** in **Forecast Mode**, supporting many-to-many funding across accounts and goals.
_Avoid_: Account link, goal split

**Spend from Goal**:
An outflow linked to a **Save Up** **Goal** in **Forecast Mode** that reduces the goal's funded balance while excluding the purchase from monthly **Actual** budget spending.
_Avoid_: Goal expense, goal withdrawal

**Contribution**:
A transaction or split line linked to a **Goal** in **Forecast Mode** that adds its amount to the goal's funded balance without changing monthly **Actual**.
_Avoid_: Goal deposit, goal credit

**Double-Count Guard**:
The check in **Forecast Mode** that a liability's payments are planned in one place: it flags a liability tracked by an active **Pay Down** **Goal** while an expense **Category** that also pays it has a **Planned** amount this month, and resolves the conflict by keeping either one. Each linked liability is tracked as `Pay Down Goal`, `Expense Category` or `Unplanned`.
_Avoid_: Duplicate check, conflict warning

### Debt & Wealth

**Loan Account**:
An off-budget liability account (mortgage, auto, student, personal, medical, or other debt) storing principal balance, interest rate, minimum monthly payment, payment due day, and optional escrow/fees for amortization and payoff planning. With auto-interest on, each payment due date posts that month's interest plus escrow/fees as one editable transaction.
_Avoid_: Debt account, mortgage account

**Paired Category**:
The one expense **Category** a **Loan Account** can optionally be paired with in **Zero-Based Mode**, so the budget sets money aside for its payment. Its **Target**, the `Monthly Debt Payment`, stays a monthly set-aside one due on the loan's payment due day and of at least its minimum payment. Distinct from a **Credit Card Payment Category**, which can't be paired.
_Avoid_: Linked category, loan category, loan envelope

**Loan Planner**:
A debt amortization and payoff simulator spanning single **Loan Accounts** and multi-debt Avalanche or Snowball payoff strategies across loans and carrying-balance credit cards.
_Avoid_: Debt calculator, mortgage tool

**Carrying Balance**:
The part of a credit card **Budget Account**'s debt that the **Loan Planner** lists: what the card owes in **Forecast Mode**, or what it owes through the current month minus the **Available** cash in its **Credit Card Payment Category**, never below zero, in **Zero-Based Mode**.
_Avoid_: Revolving balance

**Investment Account**:
An off-budget wealth account (brokerage, retirement, HSA, 529, crypto, or other investment) valued either from its **Holdings** plus cash settlement balance or from a standalone balance.
_Avoid_: Brokerage account, portfolio account

**Holding**:
A security, cryptocurrency, or custom-priced asset position inside an **Investment Account** tracking share quantity, average cost basis, asset class, and market valuation. A synced Holding was reported by a **Bank Connection**, which keeps its quantity and average cost basis up to date and removes it once the position is closed; one a user added is never changed by a sync.
_Avoid_: Position, ticker, lot

**Investment Transaction**:
An optional off-budget record of a `buy`, `sell`, `split`, `dividend`, `interest`, `contribution`, or `withdrawal` on an **Investment Account** that updates its **Holding** quantity and average cost basis and its cash settlement balance, and never enters the budget ledger. Deleting one removes the record without reversing its effects.
_Avoid_: Trade, investment activity

**FX Rate**:
The daily exchange rate that converts a **Holding**'s quote currency into the **Budget**'s currency, fetched without an API key from Frankfurter (falling back to ExchangeRate-API) and cached per Frankfurter server, currency pair and day; an older cached rate used when no provider answers is a stale FX Rate.
_Avoid_: Conversion factor, exchange multiplier

**Market Data**:
The external feeds a **Budget** values **Holdings** with (**FX Rates**, and security prices from a **Market Data Provider**), configured per Budget by its Owner in `Settings > Market Data`.
_Avoid_: Price feed settings, quotes config

**Market Data Provider**:
A service that supplies daily security or cryptocurrency prices (Tiingo, Twelve Data, CoinGecko Demo) with the **Budget**'s own API key, for **Holdings** priced from the market; a manual price always wins over its prices.
_Avoid_: Price source, quote vendor

**Refresh Prices**:
Fetching the day's missing market prices and **FX Rates** for a **Budget** and recording each Holdings-valued **Investment Account**'s **Account Balance Snapshot**, once a day on schedule or by an Owner or Editor, with a cooldown.
_Avoid_: Price sync, update quotes

**Account Balance Snapshot**:
A dated historical balance record for an account used to build accurate Net Worth timelines without fabricating ledger transactions.
_Avoid_: Balance history row, valuation entry

### Transactions & Automation

**Payee**:
A named counterparty on a transaction or scheduled transaction (such as a merchant, employer, or person) managed within a **Budget** and reusable across accounts.
_Avoid_: Merchant, vendor

**Original Statement**:
The immutable raw counterparty or description text received from a bank sync or file import, preserved separately from the cleaned **Payee** name.
_Avoid_: Raw payee, bank memo, import description

**Tag**:
A user-defined, colored label attached in any quantity to transactions, splits, or scheduled transactions for cross-category grouping, filtering, and reporting.
_Avoid_: Flag, label, hashtag

**Transaction Rule**:
An ordered, budget-scoped IF/THEN automation that matches ingested transactions by criteria (such as **Original Statement**, **Payee**, amount, or account) and applies actions including renaming, categorizing, tagging, splitting, hiding, converting to a transfer, or linking to a **Goal** in **Forecast Mode**.
_Avoid_: Payee renaming rule, auto-rule, filter

**Attachment**:
An image or PDF file (such as a receipt, invoice, or warranty) linked to a transaction as supporting documentation.
_Avoid_: Receipt, document, photo

**Scheduled Transaction**:
A planned future or repeating ledger template (bill, income, or transfer) with a cadence, lifecycle state (`Active`, `Paused`, or `Ended`), and optional automatic posting that powers both the account register and the Recurring calendar.
_Avoid_: Recurring bill, subscription, reminder

**Occurrence Link**:
A user's choice on the Recurring page that resolves one occurrence of a **Scheduled Transaction** to an existing ledger transaction for its **Payee**, ahead of automatic resolution; the linked transaction then resolves no other occurrence, and an occurrence with a live Link can't be posted. Unlike a **Transaction Match**, it never changes either transaction, and deleting or hiding the linked transaction reverts the occurrence to automatic resolution. The Recurring page's Unlink action removes it, distinct from unlinking a transfer pairing.
_Avoid_: Match, manual match, pairing

**Skipped Occurrence**:
An occurrence of a **Scheduled Transaction** the user chose not to pay: it never auto-posts, never counts as Missed, and stays visible as Skipped, even after its schedule is Paused or Ended. Posting it by hand replaces the Skip. The Recurring page's Undo skip action removes it, as Unlink removes an **Occurrence Link**; undoing either before the schedule's next date makes that occurrence the next one again, unless a cadence edit since has left it off the schedule or an unresolved occurrence lies in between.
_Avoid_: Dismissed, cancelled occurrence

**Detected Recurring**:
A candidate recurring pattern that local cadence detection finds in a **Budget**'s ledger and no **Scheduled Transaction** covers yet: at least 3 non-transfer transactions for one **Payee** on a consistent weekly, biweekly, monthly, quarterly or yearly cadence whose next transaction isn't overdue yet. A **Scheduled Transaction** covers a pattern when its **Payee** and amount match and its interval fits the pattern's cadence. Each **Payee** can have several, one per exact amount plus one for its varying amounts (with `autoPost` suggested off, and leaving out isolated off-cadence rows, at most one per 6 on the cadence), each identified by a pattern fingerprint of normalised **Payee** name, cadence and amount bucket. Owners and Editors can **Add to Recurring** (promote the candidate into a **Scheduled Transaction** with an editable frequency and `autoPost`, first due on the first date on that cadence after both its latest transaction and today, keeping the stream's day of month even where a short month clamps that date; choosing a frequency other than the detected one also dismisses the pattern) or **Dismiss** it (the fingerprint is stored per **Budget** and the pattern never resurfaces, even as it continues; a different amount is a new pattern).
_Avoid_: Suggestion, auto-detected bill, subscription

### Reporting & Overview

**Cash Flow Report**:
A **Budget Account** analytical view summarizing income sources, expense breakdown, net savings or deficit, and savings rate over a date range, including an interactive Sankey flow diagram.
_Avoid_: Income statement, P&L

**Saved Report**:
A **Budget**-scoped named report configuration storing report type, grouping, include/exclude filters, and a relative or fixed date range for shared reuse across household members.
_Avoid_: Report preset, custom report, bookmark

**Dashboard**:
A customizable **Budget** overview composed of per-user reorderable and toggleable summary widgets that adapt to the workspace's **Budget Mode**.
_Avoid_: Home screen, spotlight, overview

### Bank Sync

**Bank Connection**:
A **Budget**-scoped authenticated link to an external bank-sync provider that polls balances, transactions and (Plaid only) **Holdings** for one or more financial accounts.
_Avoid_: Institution link, bridge, bank integration

**Pending Transaction**:
An unsettled authorization received from a **Bank Connection** that appears in the register without affecting account balances, budget calculations, or reports until it posts or is explicitly promoted into the ledger.
_Avoid_: Hold, uncleared transaction, authorization

**Sync Mode**:
A per-linked-account setting determining whether a **Bank Connection** imports individual transactions and balances (`Transactions + Balance`, mandatory for **Budget Accounts**) or updates only the account's current balance (`Balance Only`, default for **Tracking Accounts** and **Loan Accounts**). An **Investment Account** valued from its **Holdings** syncs those instead when the provider reports them, and imports no transactions.
_Avoid_: Import mode, sync type

**Transaction Match**:
An automatic or user-confirmed pairing between an incoming bank-synced transaction and an existing manual or auto-posted scheduled transaction (or between opposite-sign synced transactions forming a transfer) that preserves user categorization while adopting the bank's cleared status and **Original Statement**.
_Avoid_: Merge, dedup, link

### Collaboration & Review

**Budget Role**:
The access level granted to a member on a **Budget** — `Owner` (full administration), `Editor` (ledger and planning edits), or `Viewer` (read-only access).
_Avoid_: Permission level, household role

**Shareable Invite Link**:
A single-use, 14-day URL an `Owner` creates for an `Editor` or `Viewer` **Budget Role**. It needs no email: an existing or newly registered user redeems it after signing in, and the server keeps only its hash.
_Avoid_: Invitation email, invite code

**Member Avatar**:
How a member looks to the people they share a **Budget** with: their initials on a color chosen for them, an emoji, or an uploaded image.
_Avoid_: Profile picture

**Member Attribution**:
An optional ownership tag (`Shared` or a specific **Budget** member) on an account, transaction, or split line used to slice and filter accounts, register rows, and reports without restricting visibility.
_Avoid_: Account owner, transaction owner, shared view tag

**Review Queue**:
The unified workspace inbox of transactions marked `Needs Review` — covering bank-synced imports, **Transaction Matches**, auto-posted **Scheduled Transactions** and **Loan Account** interest, uncategorized entries, and partner-flagged items — awaiting explicit confirmation.
_Avoid_: Approval queue, unapproved list, inbox

**Reviewer**:
The optional **Budget** member (`Anyone`, or a specific `Owner` or `Editor`) assigned to inspect, categorize, and mark a `Needs Review` transaction as `Reviewed`.
_Avoid_: Assignee, approver

### Ecosystem & Migration

**Migration Import**:
A guided, atomic import from an external budgeting platform (YNAB or Monarch Money) or a **Budget Backup** that creates a new **Budget** rather than merging into an existing one.
_Avoid_: Bulk import, onboarding sync, restore merge

**Budget Backup**:
A versioned, metadata-only JSON file of one **Budget** (`formatVersion`, `exportedAt`, `appVersion` plus the budget data) that a **Migration Import** restores into a new **Budget**. It leaves out secrets, **Bank Connections**, memberships and binary **Attachments**, so it is not a backup of the instance's data volume. A **Migration Import** also reads the unversioned exports older builds wrote (OpenBudget 0.2 to 0.6) and labels them a "Legacy backup" in the preview.
_Avoid_: Snapshot, JSON snapshot, full budget snapshot

**Released backup format**:
Any **Budget Backup** `formatVersion` that has reached `main`. Releases are cut on every merge with a changeset, so there is no unreleased-but-merged format: a later change to the backup format adds the next `formatVersion` instead of editing one.

**Personal Access Token**:
A user-owned bearer credential scoped to one or more **Budgets** and a `read` or `read-write` capability, bounded by the user's live **Budget Role** and excluded from workspace administration.
_Avoid_: API key, developer token, OAuth token

**Budget Revision**:
A monotonic integer counter on a **Budget** incremented on every syncable ledger or planning change to power incremental delta synchronization.
_Avoid_: Server knowledge, sync version, sequence number
