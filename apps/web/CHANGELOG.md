# web

## 0.81.6

### Patch Changes

- 3aa62a8: Show an error and re-enable the button when an email sign-in or sign-up request cannot reach the server, instead of staying stuck loading.

## 0.81.5

### Patch Changes

- 1d7c6d3: Offer Google and GitHub sign-in only when the instance has them configured, and show an error when a social sign-in fails to start.

## 0.81.4

### Patch Changes

- 68f1c6f: Import a Monarch Money transaction once when one export has its `Id` and an older, overlapping export has no `Id` column.

## 0.81.3

### Patch Changes

- 4111d18: Fix the Migration Import preview's Paired transfers table breaking dates in the middle on phones.

## 0.81.2

### Patch Changes

- ca7b8bd: Fix the Migration Import preview's Unpaired transfers table running its column headers together and wrapping dates on phones.

## 0.81.1

### Patch Changes

- 58f14d5: A Monarch Money import now gives the same result whatever order its Transactions CSV files are uploaded in.

## 0.81.0

### Minor Changes

- 1e241bf: You can now adjust a Monarch Money import in its preview. Set each account's type, mark each Category Group as Income or Expense, and choose a Flex Bucket for each expense Category. You can also import into a Zero-Based Mode Budget instead of Forecast Mode. The preview then warns about what is left out, such as Planned amounts and income groups, and each credit card gets its own payment Category.

## 0.80.1

### Patch Changes

- d39f8d3: On landscape phones and other short windows, the Reports controls now scroll away with the page instead of covering the figure you tapped above its transactions.

## 0.80.0

### Minor Changes

- fd7c33c: The Public API has a Cash Flow report: `GET /api/v1/budgets/{budgetId}/reports/cash-flow` returns the same flows and totals as the in-app report, in integer minor units. It takes `preset` or `start_date` and `end_date`, `grouping`, and the report's `filters` as JSON.

## 0.79.0

### Minor Changes

- 283ae92: On phones, Cash Flow is now a top-to-bottom funnel instead of a sideways-scrolling Sankey diagram and Flow Breakdown table: the inflows and any Deficit, the pool they fill, spending as bars of their share of it, and Net Savings. Tapping any figure opens its transactions.

## 0.78.0

### Minor Changes

- 6328be4: Clicking any band or ribbon of the Cash Flow diagram opens its transactions in the drawer below, and the diagram shrinks to stay in view above them. Cash Flow can be saved as a Saved Report, with its grouping, dates, filters and Include Spend from Goal, and exported as CSV or TSV.

## 0.77.0

### Minor Changes

- 057fbce: Cash Flow can group spending by Group → Category, drawing each Category Group and then its Categories. Isolate Group narrows the diagram to one Category Group, with Reset Zoom to go back. A Flow Breakdown table beneath the diagram lists each flow's amount, share and transaction count, lights up with the diagram as you point at either, and opens a row's transactions.

## 0.76.1

### Patch Changes

- b3cca96: The Amortization Schedule in the Loan Planner now keeps the Ending Balance column in view on phones. The other columns scroll sideways beneath it.

## 0.76.0

### Minor Changes

- 728a204: Cash Flow can group spending by Flex Bucket in Forecast Mode, in a fourth column ahead of the Category Groups. Categories refunded more than they spent are listed beside the diagram and open their transactions. Include Spend from Goal is now beside the diagram too, with what it leaves out, and a line under the diagram counts the transfers, credit card payments, pending, hidden and Spend from Goal transactions that are not counted.

## 0.75.0

### Minor Changes

- d630899: The Strategy Arena now charts total debt by month for Minimums Only, Avalanche and Snowball, and a Time Machine month slider shows what each debt still owes under Avalanche and Snowball in any future month.

## 0.74.0

### Minor Changes

- 7411b19: In Forecast Mode, the Goals page now has the Loan Planner in its rail, below your Goals. Pay Down Goals open their linked loans and carried card balances there.

## 0.73.0

### Minor Changes

- 76faa97: In a Zero-Based Budget, a loan can now be paired with an expense Category, so the budget sets money aside for its payment. The Category's monthly Target follows the loan's minimum payment and due day. Pair a loan when you add or edit it, or from the Loan Planner. Budget Backups are now formatVersion 15.

## 0.72.0

### Minor Changes

- 47e1b9e: Reports has a new Cash Flow tab, in both Budget Modes. It shows income flowing through a cash pool to spending, by Category Group or Category, and to Net Savings or from a Deficit, with the balanced totals and the Savings Rate beside it. The Dashboard's Cash Flow band now links to it. Saving and exporting this report are not available yet.

## 0.71.0

### Minor Changes

- 91c0ed3: The Loan Planner has a new Strategy Arena that compares paying off your loans and carried card balances by Avalanche and by Snowball, with an extra monthly budget, per-debt choices and a mortgage toggle.

## 0.70.1

### Patch Changes

- 3e0dbb0: The divider between the sidebar button and the breadcrumb in the app header is now vertically centered.

## 0.70.0

### Minor Changes

- fb07680: Detected Recurring now finds more patterns:
  - A bill whose amount varies is still detected when a one-off charge from the same payee, such as a reconnection fee, falls between the bills. Detection leaves out at most one such charge for every six bills.
  - A scheduled transaction hides a detected pattern only when their frequencies match. A yearly $9.99 schedule no longer hides a monthly $9.99 charge.

## 0.69.2

### Patch Changes

- 60ce758: Reports, exports, investments and the Review Queue count now include Scheduled Transactions and loan interest that are due, even when nothing else has opened the Budget since. A Fresh Start keeps loan interest already due, and linking a loan to a Bank Connection posts what was due first.

## 0.69.1

### Patch Changes

- e6718f6: Recurring occurrences that already posted stay paid, in the month view and in a schedule's history, after you change the Scheduled Transaction's account or move the posted transaction to another account. They used to show as Missed or drop out, and could be skipped, linked or entered a second time.

  Only the main transaction of a posted transfer or split is now tied to its Scheduled Transaction, so in the public API `scheduled_transaction_id` is `null` on the other side of the transfer. Upgrading clears it from existing ones, and restoring an older backup does the same.

## 0.69.0

### Minor Changes

- 7fdf523: The Loan Planner now tests payoff ideas on one loan or card balance without changing any data: an extra amount every month, a one-time lump sum, or a target payoff month that finds the extra payment needed. Each shows the payoff date, time saved and interest saved, compares both balance curves on a chart, and updates the Amortization Schedule.

## 0.68.1

### Patch Changes

- 6d8efee: Links styled as outline buttons, such as the ones at the top of each Dashboard band, now show their border.
- 4500f62: The Register draws a paperclip only on rows that have Attachments. The row action now shows an "add attachment" icon, and Viewers no longer see it.

## 0.68.0

### Minor Changes

- 09074f7: Credit cards can now save an APR and minimum payment. Cards that carry a balance appear in the Loan Planner (in a Zero-Based Budget, only what isn't already set aside to pay them), and Pay Down Goals use a card's saved terms. Budget Backups are now formatVersion 14.

### Patch Changes

- 74e806d: A Fresh Start from Forecast Mode to Forecast Mode keeps the Goal filters in Saved Reports, pointing at the copied Goals.

## 0.67.4

### Patch Changes

- 5959cb3: Resuming a Scheduled Transaction now moves it past occurrences that were already posted, skipped or linked. If it has none left, such as one that reached its end date or a one-time schedule that was entered, Resume is refused until you change its end date or next date.

## 0.67.3

### Patch Changes

- 785ed1e: The Dashboard's Upcoming Recurring rows show the payee, account and Category in full at desktop width, with the status and Enter Now on a second line.

## 0.67.2

### Patch Changes

- f510d8e: Keep the Dashboard Cash Flow chart's month labels apart on a phone, with or without Hide Amounts.

## 0.67.1

### Patch Changes

- 31f351e: The Investment Account page no longer scrolls sideways on a phone: its tabs wrap to a second line.

## 0.67.0

### Minor Changes

- 3775f76: Forecast Mode reports can be filtered by Goal, and can include Spend from Goal purchases as spending. Saved Reports keep both settings, and the drill-down marks rows linked to a Goal.

## 0.66.1

### Patch Changes

- 578358f: Every public API `PATCH` request that changes nothing now answers `400 invalid_request`: an empty body, one with only unrecognised fields, or a transaction update with only `allow_reconciled_override`. This applies to accounts, payees, tags, transactions, targets and scheduled transactions, which used to answer as though the update had worked. Send at least one field to change.

## 0.66.0

### Minor Changes

- 5185731: The new Loan Planner page, in both Budget Modes, shows when each open Loan Account is paid off at its minimum payment, with total interest, an Amortization Schedule, this month's estimated interest and escrow, and a switch for posting interest automatically.

## 0.65.0

### Minor Changes

- a643bab: Loan Accounts can post their own interest. On each payment due date, a loan adds one editable transaction for that month's interest plus its escrow and fees, starting with the first due date after you add it, or after this upgrade for a loan you already have. It is on for manual loans and off for loans linked to a Bank Connection; change it in Edit Account.

## 0.64.1

### Patch Changes

- c510c9d: Label Investment Accounts as "Investment" and Loan Accounts as "Loan" in the transfer suggestions and the transfer account list, instead of "Tracking".

## 0.64.0

### Minor Changes

- 3b6c9ac: Add off-budget Loan Accounts for mortgages and auto, student, personal, medical and other debt. Each stores its APR, minimum monthly payment, escrow and fees, and payment due day. Pay Down Goals use those terms, and Fresh Start and Budget Backups carry them over.

## 0.63.3

### Patch Changes

- a8be935: Undo of a retroactive Transaction Rule apply no longer fails when a Category, Payee or Tag the transaction had was deleted or merged away. The transaction is restored without it.

## 0.63.2

### Patch Changes

- f36ae81: Give Pay Down Goals one payoff estimate when two liabilities have the same APR and balance, whatever order the accounts are in.

## 0.63.1

### Patch Changes

- e2390d6: Enter Now is no longer offered for a Scheduled Transaction that transfers between a Budget Account and a Tracking Account without a Category, such as after its Category was deleted. Recurring, the Dashboard and the register say the schedule needs one.

## 0.63.0

### Minor Changes

- 228e818: Add Goals Progress (Forecast Mode, shown once a Goal is active) and Investments Summary (shown once an Investment Account is open) bands to the Dashboard.

## 0.62.0

### Minor Changes

- c72a994: The Public API now reads, creates and updates Forecast Mode Goals at `/api/v1/budgets/{budgetId}/goals`, with Delta Sync. Creating, editing or deleting a Goal, including its Fund Allocations and linked debts, now moves the Budget Revision.

## 0.61.3

### Patch Changes

- a03be34: Saved Reports filtered by a Category now follow it when the Category is deleted and its transactions are reassigned to another one. Before, the filter was dropped and the report covered every Category. The expense Category linked to a Pay Down Goal's liability follows it too, so the Double-Count Guard keeps working.

## 0.61.2

### Patch Changes

- 20e6f22: A Pay Down Goal with no liability left that it can pay down, such as after its only card is closed, now plans nothing and no longer lowers Left to Budget.

## 0.61.1

### Patch Changes

- d90af95: Stop offering Enter Now on the Recurring page and the Dashboard for a Scheduled Transaction that posts to a closed account.

## 0.61.0

### Minor Changes

- e344dde: The public API can list, create and update category groups, categories, payees and tags (`/api/v1/budgets/:budgetId/category-groups`, `categories`, `payees`, `tags`), each with incremental sync through `since_revision`.
- a718cba: Monarch Money imports now accept an optional Balance History CSV. It brings in past account balances and adds a Starting Balance to each account, so its balance matches Monarch's. In the import preview you can also enter an account's current balance yourself, or clear it to import only the transactions.
- 173710f: Investment Accounts linked through Plaid now sync their Holdings: quantities, average cost, cash and the institution's prices. Holdings you added yourself and manual prices you set are kept. The account page shows the Bank Connection's status with a Sync Now button and marks synced Holdings.
- bafed63: Reports can be downloaded as CSV or TSV from the command bar, using the period, filters and grouping on screen. Hide Amounts locks the export.

## 0.60.0

### Minor Changes

- 467224b: Add Upcoming Recurring and Recent Transactions bands to the Dashboard, with Enter Now, Mark Reviewed and a Review Queue shortcut into All Accounts.

## 0.59.0

### Minor Changes

- 0981dd2: A Fresh Start from Forecast Mode to Forecast Mode now carries over your Goals that aren't archived, with their Fund Allocations and linked debts on open accounts, and keeps Transaction Rules linked to them. A Pay Down Goal left with no tracked debt arrives with no Monthly Planned. The preview says what happens to Goals when you switch Budget Modes.

## 0.58.0

### Minor Changes

- 97ef225: Monarch Money imports now accept an optional Budget CSV. It sets up your Category Groups and Categories, and brings in monthly Planned amounts, with the latest month carrying forward. The import preview also shows how many Planned entries and months will be imported.

## 0.57.0

### Minor Changes

- f4c4e8b: Forecast Mode budgets can now have Pay Down Goals. Link credit cards and other liability accounts to one monthly payment, and see the payoff date and estimated total interest. The Double-Count Guard flags a debt that an expense Category also plans, and one click keeps either the Goal or the Category.

## 0.56.0

### Minor Changes

- 60d4092: Add Net Worth Trend and Cash Flow / Spending Trend bands to the Dashboard.

## 0.55.0

### Minor Changes

- 4df369c: Fresh Start now carries open Investment Accounts over in their valuation mode: an account valued from Holdings keeps its Holdings and cash settlement balance with no opening balance, and a Balance Only account starts from its current balance. A new review step summarizes them first. Budget Backups now include Investment Transactions (backup format 11), and restoring one brings them back. Older backups still restore.

## 0.54.0

### Minor Changes

- 8794af5: Fresh Start now copies your Dashboard layout and default landing tab into the new budget. Converting to the other Budget Mode removes or adds Goals Progress and keeps your order and hidden widgets.

## 0.53.0

### Minor Changes

- aff3aa3: Fresh Start now copies Saved Reports into the new budget, with their order, date ranges and creators. Their filters point at the copied records, and filters on anything that doesn't carry over or that the new Budget Mode doesn't support are removed.

## 0.52.1

### Patch Changes

- 4eb9e31: Fix layout problems: the Reconcile dialog no longer overflows sideways on phones when the account has a synced bank balance, the Auto-Split tag picker no longer covers the remove-line button, the Transaction Rule editor shows its Close button again, and the transaction entry row wraps its header controls on phones instead of squashing them.

## 0.52.0

### Minor Changes

- ae5f142: Owners and Editors can save changes over a loaded Saved Report, and rename, reorder and delete Saved Reports. Merging Payees now points saved filters at the surviving Payee. A report that names a deleted account, Category, Category Group, Payee, Tag or member loads without it and says which kinds of filter were removed.

## 0.51.2

### Patch Changes

- e730acc: Keep the Register's Add Scheduled button inside its card on narrow screens.

## 0.51.1

### Patch Changes

- 67e7bcb: Load the compiled stylesheet and bundled font in production builds.

## 0.51.0

### Minor Changes

- 1c117ce: `/api/v1` can create transactions in batches of up to 500. Sending an `import_id` again for the same account is reported as a duplicate instead of creating a second transaction, and Transaction Rules run on items that have one.

## 0.50.0

### Minor Changes

- 9daa821: Save the current report under a name and load it again from a Saved Reports menu that every member of the Budget shares. A Saved Report keeps its report type, grouping, dates and filters, and shows when you have changed something since loading it. Viewers can load Saved Reports but not save them.

## 0.49.1

### Patch Changes

- d9f149f: Transactions created through the API with `apply_rules: true` now follow Member Attribution in Transaction Rules, as imports do: conditions match the member inherited from the account, Set Member Attribution is saved, and Auto-Split lines keep their own member or Shared.

## 0.49.0

### Minor Changes

- 6f68d6c: Report headline figures now show how they changed against the prior period, the same period last year or a trailing average of the three periods before. A range that has not ended compares only its elapsed days, and Spending Trends gains a Total Spending headline.

## 0.48.0

### Minor Changes

- 72facb4: Income vs. Expense has an Average column, which leaves out months that have not ended unless you include the current month. In Forecast Mode you can group income by Payee as well as by Category.

## 0.47.0

### Minor Changes

- 3abe539: Income vs. Expense is now a monthly table with a Total column: income by Payee (Zero-Based Mode) or income Category (Forecast Mode), and expenses by collapsible Category Group and Category, with refunds netted against spending. Click any amount to list the transactions behind it.

## 0.46.1

### Patch Changes

- 9df1f41: Split lines keep the order they were entered or posted in. Splits that already read back shuffled show in that order too.

## 0.46.0

### Minor Changes

- ceeb1e8: Let Transaction Rules link transactions to your Goals in Forecast Mode. Add **Link to Goal** to a rule, pick the Goal, and choose **Contribution** or **Spend from Goal**, and matching imports and Bank Sync transactions are linked as they arrive. The rule preview and Transaction X-Ray show the link before you save, applying a rule to past transactions links those too, and Undo puts the earlier links back.

## 0.45.0

### Minor Changes

- 2470a31: Accounts now record the day they closed. Net Worth counts a closed account up to that day and leaves it out afterwards, even if it closed with a balance left. Accounts that were already closed are dated by their last transaction or balance snapshot.
- 6e1a3af: Spending Breakdown lists Positive Inflow Categories, those refunded more than they spent, in their own section.
- fc443a2: Add a Spending Trends report: spending per month as stacked bars by Category Group, with each group's Categories one click away and a drill-down to the transactions behind any figure.

## 0.44.0

### Minor Changes

- 113b168: Link transactions to your Goals in Forecast Mode. Mark a purchase as **Spend from Goal** and it comes out of the Save Up Goal's Net Funded instead of that month's Actual, so a planned trip no longer blows your Travel budget, even when you pay by credit card. Mark a deposit as a **Contribution** and it counts toward the Goal. Link or unlink from the Register (one transaction, one split line, or a whole selection) or with one click from the Goal itself, where linked card purchases remind you to pay the card back from savings.
- a730f83: Net Worth now uses Account Balance Snapshots for every account, ends with a Today point that matches your account balances, and breaks assets and liabilities down by account family. Click a point to list that month's transactions.

## 0.43.0

### Minor Changes

- 9dd6373: Filter Forecast Mode reports by Flex Bucket (Include or Exclude Fixed, Non-Monthly and Flex). Categories in a By Group Category Group count in the group's bucket.

## 0.42.0

### Minor Changes

- e4bfbda: Click a figure in Spending Breakdown or Income vs. Expense to list the transactions behind it in a drawer under the report, with search and a jump to each one in its account register.

## 0.41.0

### Minor Changes

- 5beb6aa: Fund Save Up Goals from your accounts. Each Goal can claim a fixed amount or the full balance of any open checking, savings, cash or investment account, and one account can fund several Goals. Sliders mark the most a Goal can claim safely, and Net Funded, the projection curve and status update as you drag. The new Account Allocation Guard shows how each account is shared out, flags accounts that are over-allocated, and fixes them in one click with **Trim to fit**, which takes the overflow from the last Goals in your list first.
- 1a5b55f: Filter reports by Tag (Any or All, plus Exclude) and by Member Attribution (Shared or a member). Split lines match by their own Member Attribution, and Net Worth by each account's.

## 0.40.1

### Patch Changes

- b99536f: Refuse to change a Holding's quote currency unless its manual price and average cost basis are restated, so an amount is never read in the wrong currency. Holdings CSV import and direct Holding updates now follow the same rule.

## 0.40.0

### Minor Changes

- 82e8a65: Plan Save Up Goals in Forecast Mode. The new **Goals** workspace lets Owners and Editors create, edit, reorder, complete and archive Goals with a target amount, optional target date, Monthly Planned amount and optional expected annual growth. Each Goal shows a compounding projection curve and an Ahead, On track or At risk status. Active Goals count as Planned Goals and reduce Left to Budget in the Forecast month and the yearly Budget Calendar.
- 3faa998: Narrow every report with Include and Exclude filters on accounts, account families, Category Groups, Categories (or Uncategorized) and Payees (or No Payee), from a searchable Filters popover in the Reports command bar.

## 0.39.0

### Minor Changes

- 6ec5551: Pick report dates to the day from calendar presets, rolling windows, All Time or a custom range, in a command bar that every report shares and that stays in view while you scroll.

### Patch Changes

- 902b7fc: Fix how the two sides of a transfer follow each other. When the sides have different bank dates, editing one side no longer overwrites the other's date, a reconciled side stays untouched by edits to the other, and either side can be moved to another account. Turning a synced transfer back into a normal transaction, or dropping a split transfer line, no longer lets the deleted side come back on the next sync, and the remaining transaction isn't auto-paired again. A reconciled side that an API override moves to another account stops being reconciled.

## 0.38.0

### Minor Changes

- c5be3ea: Add off-budget Investment Transactions (buy, sell, split, dividend, interest, contribution, withdrawal) with exact weighted average cost basis and cash settlement updates, plus an atomic CSV Holdings importer with row-level preview, on the Investment Account detail page.

## 0.37.0

### Minor Changes

- 0c2fcd5: Price Holdings automatically from your own Tiingo, Twelve Data or CoinGecko Demo API key. Owners add, replace, turn off and remove keys in **Settings > Market Data**; keys are encrypted with `OPENBUDGET_ENCRYPTION_KEY_FILE` and never shown again or included in a Budget Backup. Prices refresh once a day, and Owners and Editors can use the new **Refresh Prices** button on Investments and each Investment Account. Manual prices are never overwritten. Each refresh records a daily Account Balance Snapshot for every Investment Account valued from Holdings, and the Net Worth report now uses those snapshots for each month instead of today's value.

## 0.36.0

### Minor Changes

- 0142665: Convert foreign-currency Holdings into the budget's currency with zero-key daily FX rates from Frankfurter (falling back to ExchangeRate-API), cached in `fx_rate_cache`. Foreign-currency Holdings show an FX badge with the applied rate, `OPENBUDGET_FRANKFURTER_BASE_URL` sets the instance's Frankfurter server, and a budget Owner can point a budget at its own server in the new **Settings > Market Data** page.

## 0.35.0

### Minor Changes

- df816f1: Household collaboration and the Review Queue. Owners can share a Budget with a single-use, 14-day invite link (no email needed) that works for existing and newly registered users, and any member can Leave Budget or an Owner can Transfer Ownership. Removing a member or demoting them to Viewer now clears their Reviewer assignments, and removal also resets their Member Attribution to Shared. Transaction Rules that named them fall back to Anyone or Shared with a warning. Accounts, transactions and split lines carry a Member Attribution (Shared by default, inherited from the account, overridable per split) with badges and filters on shared Budgets. New transactions are flagged for review per Budget settings (imported, scheduled, uncategorized, and an opt-in Reviewer from attribution). The new Review Queue page has Reviewer tabs, batch groupings, bulk Mark Reviewed and Reassign, mobile quick-review cards with Undo, and a navigation badge. Members can pick initials, an emoji or an uploaded image as their avatar. Fresh Start carries over members, roles and account attribution, with an opt-out. Budget Backups leave out Member Attribution and the new review preferences, so a restored Budget starts from the defaults.

## 0.34.0

### Minor Changes

- 89a97aa: Migrate YNAB Direct API category Targets (`MF`, `NEED`, `TB`, `TBD`, `DEBT`, including `cc_payoff_by_date`), month-scoped Target Snoozes, and Scheduled Transactions across all 13 frequencies (with splits, top-level and split transfers, and unified Flag-to-Tag mapping).

## 0.33.0

### Minor Changes

- a739c4c: Add the Variant C Focus Stream customizable Dashboard with a collapsible Widget Dock, pointer and keyboard @dnd-kit vertical reordering, visible-only server aggregation (`GET /api/budgets/$budgetId/dashboard`), Budget Snapshot (Zero-Based and Forecast Mode), Accounts Summary bands, and uniform Hide Amounts masking.

## 0.32.1

### Patch Changes

- 2408f63: Fix Skip, Link and Enter Now on a Recurring schedule disagreeing about dates a cadence edit left off the schedule on or after its next date: all three refuse such a date as not an occurrence (Skip and Link used to accept it, and a Link there dropped the live Link holding the transaction), and a stale posted date whose ledger row is still live reports it has already been posted.

## 0.32.0

### Minor Changes

- ba2f972: Add single-transaction CRUD to `/api/v1` (`GET/POST/PATCH/DELETE /budgets/:budgetId/transactions`) with splits, transfers, Review Queue defaults (`needs_review` unless `reviewed` is passed), opt-in `apply_rules`, account/date/category/review-status filters, Delta Sync, and a `409 transaction_reconciled` lock on reconciled rows unless `allow_reconciled_override` is passed.

## 0.31.0

### Minor Changes

- 39f0f95: Model explicit unresolved Transaction Rule references (`[]` criterion ID lists and Auto-Split line `categoryId: ""`) on disabled+warned rules and bump Budget Backup to `formatVersion` 7 so broken rules round-trip intact into Needs Attention instead of being dropped on restore.

## 0.30.0

### Minor Changes

- 0e4a83d: Add to Recurring and persistent Dismiss for Detected Recurring candidates: Owners and Editors can promote a candidate into a Scheduled Transaction with an editable frequency and `autoPost`, or dismiss its pattern fingerprint (stored in the new `recurring_detection_dismissal` table, idempotent per Budget) so it never resurfaces. Viewers see the tab without actions and the new `POST /recurring/detected/promote` and `/dismiss` endpoints reject their writes.

## 0.29.3

### Patch Changes

- e5831f9: Editing a Scheduled Transaction's frequency without changing its next date now reanchors to that date's day of the month when the old anchor day no longer fits the new cadence (for example, changing a 1st-and-15th twice-a-month schedule on the 15th to monthly), while preserving month-end clamping across month-based frequency edits.

## 0.29.2

### Patch Changes

- b3a3b03: Prevent deleting a Payee or an account that is still referenced by a Transaction Rule (`409`), include Transaction Rules in Payee reference counts and Settings > Payees usage breakdowns, and omit the Register link when a Payee's only uses are Transaction Rules.

## 0.29.1

### Patch Changes

- b3279d1: Repoint Transaction Rules on Category deletion with reassignment, and silently strip lossless dead references when deleting Categories, Category Groups, or Tags.

## 0.29.0

### Minor Changes

- b27e87c: Add Teller (in-memory mTLS with vault-encrypted PEM certificates) and BYO Plaid (`/link/token/create` with Update Mode, `/item/public_token/exchange`, cursor-based `/transactions/sync`, and `/investments/holdings/get`) Bank Sync adapters and Settings > Bank Sync setup/reconnect wizards.

## 0.28.5

### Patch Changes

- 5e19594: Batch scheduled-outflow projection lookups for Scheduled Transaction occurrences entered ahead of `nextDate` into a single occurrence query and a single ledger query per call, keeping live and re-dated posted occurrences excluded across Targets, Auto-Assign, and Forecast Quick-Fill until deleted or hidden.

## 0.28.4

### Patch Changes

- ffab0f0: Reject Enter Now (`postOccurrence`) with 409 when an occurrence is already resolved by automatic Transaction Match or Payee matching, sharing `RecurringService`'s global resolution logic so stale tabs cannot post duplicate transactions.

## 0.28.3

### Patch Changes

- 44aded2: Treat an Occurrence Link whose linked transaction is hidden as unresolved everywhere (`nextDate` advancement, Enter Now, auto-post catch-up, undo rewind, and scheduled-outflow projections), sharing one live-Link definition with the Recurring read model and resolving via the Link again if the transaction is later unhidden.

## 0.28.2

### Patch Changes

- 3c55c26: Flag Transaction Rules under Needs Attention when a Category, Category Group, Tag, Payee, or account they reference is deleted.

## 0.28.1

### Patch Changes

- 6cc6413: Keep `nextDate` unchanged when undoing a Recurring Skip or Occurrence Link before `nextDate` if an unresolved cadence occurrence (such as one jumped over by a manual `nextDate` edit or a Link whose transaction was deleted) lies in between, so auto-post catch-up and register advancement do not re-open skipped-over dates.

## 0.28.0

### Minor Changes

- 493646e: Refresh top-level workspace navigation to Dashboard, Budget, Recurring, Reports, All Accounts, and Settings (retiring Plan and Reflect, with `/reflect` redirecting to `/reports`), add per-user per-Budget Dashboard preferences, and redirect opening a Budget to the user's mode-aware landing tab (Budget in Zero-Based Mode, Dashboard in Forecast Mode, or their Settings override).

## 0.27.0

### Minor Changes

- 511d4c0: Auto-detect YNAB Register CSV exports in single-account Register Import, sharing one CSV column-detection and preset-recognition module between `ImportService` and the Register Import dialog, selecting split `Outflow` / `Inflow` mode with a detected-preset indicator, and parsing `$0.00` unused amount cells and formatted currency amounts across all supported currencies.

## 0.26.0

### Minor Changes

- 250b320: Restoring an OpenBudget JSON backup now brings back Transaction Rules, saved Focused Views and import mappings.
  - Transaction Rules keep their cascade order and their on/off, stop and Needs Attention flags. Every Payee, Category, Tag and account a rule names points at the restored one, so the rules work straight after the restore. A Needs Review rule assigns Anyone, because the backup leaves out users.
  - Saved Focused Views keep their order and filter to the restored Categories. Saved CSV/OFX import mappings come back as they were.
  - The JSON backup has a new `formatVersion` that includes them (`transactionRules`, `focusedViews`, `focusedViewCategories`, `importMappings`). Older backups still restore, without them. An OpenBudget from before this change refuses the new file as coming from a newer version.
  - A rule that names a Payee, Category, Tag or account deleted before the backup isn't restored, and the import preview warns about it. The preview also counts rules, Focused Views and import mappings.
- 63157de: Enter Now on any unresolved Recurring occurrence, past or future, not just the schedule's next one. It posts a reviewed transaction dated on that occurrence, which then shows Paid; entering an occurrence other than the next one leaves the schedule's next date alone. A second Enter Now on the same occurrence is rejected, Skipped, Linked, and already-resolved occurrences offer no Enter Now, and Viewers see no action.

## 0.25.0

### Minor Changes

- 48cfb70: Add an orphan sweep that keeps Attachment storage in line with the database after a crash or an interrupted delete.
  - Every 24 hours (waiting one interval after startup before the first run), it deletes every file still queued for deletion and every file with no Attachment that is older than 1 hour. A file it cannot delete is logged and retried on the next run.
  - `OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS` sets how often it runs (`0` turns it off), and `OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS` sets how old a file must be before it counts as an orphan.
- 7165d6f: Single-account Register CSV import now auto-detects Monarch Money Transactions CSV exports (`Date`, `Merchant`, `Category`, `Account`, `Original Statement`, `Notes`, `Amount`, `Tags`, plus optional `Owner`, `Hidden`, and `Id`), mapping `Merchant` to Payee, `Original Statement` to immutable Original Statement, `Notes` to memo, `Amount` to single signed amount, and `Id` (when present) to `importId`. The Register Import dialog also exposes an optional Original Statement column selector and shows a detected-preset indicator while keeping manual overrides and saved mapping presets unchanged.
- d38b314: Add an All Recurring tab to the Recurring page. It groups every Scheduled Transaction into Active, Paused and Ended, and each schedule expands to the occurrences it posted or had linked. Owners and Editors can add and edit schedules there with the register's schedule editor, and Pause, Resume or End a schedule from the tab or from one of its occurrences in the List or Calendar day agenda. Viewers get a read-only tab.

## 0.24.0

### Minor Changes

- 65ca2ed: The Recurring page has a Detected Recurring tab. It lists repeating transactions that no Scheduled Transaction covers yet, found locally in the ledger: each Payee's streams by amount and weekly, biweekly, monthly, quarterly or yearly cadence, with their history, a suggested frequency and a suggested auto-post setting (off when the amounts vary). Hide Amounts masks their amounts.

## 0.23.0

### Minor Changes

- 7c7caf2: Cap report month ranges at 60 months, counting both end months, on the server.
  - The in-app report endpoints (`/api/budgets/{budgetId}/reports/spending-breakdown`, `income-expense` and `net-worth`) answer `400` with an `error` message for a longer range.
  - The `/api/v1` report endpoints answer `400 invalid_request` with `query.end_month: range must cover at most 60 months, counting start_month and end_month`. The limit is stated in `/api/v1/openapi.json`.
  - Ranges of exactly 60 months still succeed. The Reflect page already enforced the same limit in the browser.

## 0.22.0

### Minor Changes

- 7a50bbc: Manage accounts over `/api/v1`: list, create and update them, and record account balance snapshots in integer minor units. The account list supports Delta Sync: `?since_revision=<n>` returns `{ data, deleted_ids, revision }`, and answers `410` with `cursor_expired` once pruning has removed the deletes the cursor needs. The new endpoints are in `/api/v1/openapi.json`.

## 0.21.4

### Patch Changes

- e1a6606: Restoring a backup now blocks a negative or non-integer Reference Monthly Income. The preview names the setting and can't be committed, as the Budget settings API already refuses the same value.

## 0.21.3

### Patch Changes

- 7f48d63: Restoring a backup now blocks Budget settings its Budget Mode can't hold. A Forecast backup can't have a Reference Monthly Income. A Zero-Based backup can't have a Category Layout or an initialized Flex Layout. The preview names the setting and can't be committed.

## 0.21.2

### Patch Changes

- a434738: Fresh Start warnings on Transaction Rules no longer show a raw row id when a rule referenced a Tag, Category, Payee or Account that was already deleted. They now read "a deleted Tag" (or Category, Payee, Account), and "Member Attribution to a deleted user" for a deleted member.

## 0.21.1

### Patch Changes

- d3eaed1: Restoring a JSON backup now blocks an Occurrence Link the app could never have made: two occurrences linking the same transaction, or a Link to a transaction posted from a Scheduled Transaction. The Link action refuses the same cases through one shared rule.

## 0.21.0

### Minor Changes

- adac215: Register rows with Attachments now show a paperclip badge (with the count when there is more than one) that opens the Attachments panel, and the toolbar has a Has Attachments filter that combines with the other filters. Counts load with the rows.

## 0.20.1

### Patch Changes

- 666be01: Fix the Attachments panel offering a broken **Preview** for HEIC photos. Only JPEG, PNG and WebP Attachments open in the lightbox; HEIC and PDF Attachments get **Open**, which loads the file in a new tab. When **Open** fails, the panel now shows the server's error message (for example "Attachment file not found") instead of only the status code.

## 0.20.0

### Minor Changes

- 1f1098d: Older OpenBudget JSON exports that have no `formatVersion` now restore through the import wizard instead of being refused.
  - A v0.2.0 export restores as a Zero-Based Mode Budget. Flag colors become Tags, unapproved transactions become `needs_review` (starting balances stay reviewed), and `tracking` accounts become typed, off-budget Tracking Accounts. The preview reads "Legacy backup (v0.2.0)".
  - An export from v0.3.0 or later that predates `formatVersion` keeps its own Budget Mode, so a Forecast Mode budget restores as Forecast Mode. The preview labels it a legacy backup.
  - Targets and Scheduled Transactions in these files restore the same way as in a current backup. Their posting history, Forecast planning and Target Snoozes weren't exported then, so the preview warns where that matters.
- 102da47: Undo a Skip or Link on a Recurring occurrence: a skipped occurrence offers Undo skip and a linked one offers Unlink, which return it to automatic resolution. Undoing one before the schedule's next date moves the next date back to it, so it can be posted, skipped or linked again (or auto-posted by catch-up). Advancing the next date now also steps over occurrences already posted. Viewers see no undo actions.

## 0.19.2

### Patch Changes

- ad48e29: Posting a Recurring occurrence that already has a live Link now fails with a 409 instead of silently replacing the Link, so one transaction can no longer pay two occurrences. Skipped occurrences stay visible on Paused and Ended schedules.

## 0.19.1

### Patch Changes

- 72ac534: Fix scheduled-outflow projections (Targets, Auto-Assign, and Forecast Quick Fill from scheduled transactions) still counting a future Recurring occurrence that was skipped or linked to an existing transaction. A linked occurrence is projected again if its transaction is deleted.

## 0.19.0

### Minor Changes

- cde8131: Add a Calendar / List switch to the Recurring page. The Recurring calendar is a monthly day grid with a status chip (same icons and colours as the List) on each due date, honouring the type filter pills and the summary strip, and masking amounts under Hide Amounts. On narrow screens it collapses to a month strip with a day agenda for the selected day.

### Patch Changes

- 9fbd771: Show "Ready to Assign" instead of "Uncategorized" for a scheduled split line with no Category in Zero-Based Mode, matching the Register split editor. Transfer lines and Forecast Mode keep "Uncategorized".

## 0.18.3

### Patch Changes

- 274a884: Restoring a backup now blocks mode-specific metadata its Budget Mode doesn't allow. A Forecast backup can't have a Category linked to a credit card. A Zero-Based backup can't have a Flex Bucket other than Flex, a `By Group` group, or any opt-in Rollover (on a group, a Category or the Flex Budget). The preview names each row and its metadata and can't be committed.

## 0.18.2

### Patch Changes

- ab29bac: Restore now blocks a damaged backup that has Planned on a Credit Card Payment Category, matching the rule Forecast planning applies when you set Planned.

## 0.18.1

### Patch Changes

- c10f697: Restoring an OpenBudget JSON backup now refuses a Move Rollover or Reset Rollover whose Category isn't an expense Category. The import preview reports the month and Category and can't be committed, matching what Rollover itself already refuses. Planned amounts on income Categories, and Moves and Resets on expense Categories, expense groups and the Flex Budget, restore as before.

## 0.18.0

### Minor Changes

- f03c626: Add an Attachments panel to the account register. A paperclip action on each transaction row opens a right-side panel that lists the transaction's Attachments with filename and size.
  - `Owner` and `Editor` can upload images and PDFs by drag-and-drop or the file picker (which offers the camera and photo library on mobile web), and delete an Attachment after confirming. A `Viewer` can still preview and download, but sees no upload zone or delete action.
  - Images open in a lightbox; PDFs open in a new tab or download. Errors from the API (unsupported type, too large, too many) show inline and add nothing to the list.

## 0.17.0

### Minor Changes

- f04be6d: Restoring an OpenBudget JSON backup now brings back Scheduled Transactions and Account Balance Snapshots.
  - Scheduled Transactions keep their splits, Tags, transfers, status, next date and autoPost. Their posting history (including skipped and linked occurrences) and each posted transaction's link to its schedule come back too, so after the restore a schedule keeps posting from where it left off and never posts an occurrence twice.
  - Account Balance Snapshots are restored for every account, with the date each was recorded.
  - The JSON backup has a new `formatVersion` and includes both (`scheduledTransactionOccurrences` and `accountBalanceSnapshots`). Older backups still restore; their Scheduled Transactions come back without a posting history, and the preview warns about it. An OpenBudget from before this change refuses the new file as coming from a newer version. The import preview counts both sections and no longer warns that Scheduled Transactions are skipped.
  - Restore refuses a Scheduled Transaction, or a split line of one, that transfers to its own account.

## 0.16.0

### Minor Changes

- bbd48d6: Skip any Recurring occurrence, past or future, or Link an existing same-Payee transaction to it. Skipped occurrences leave Missed and show as Skipped; a linked occurrence takes its status from the linked transaction ahead of automatic matching, and reverts to automatic matching if that transaction is deleted. Viewers see no actions.

### Patch Changes

- c2db6fb: Fix Forecast Mode registers labelling a transaction with no Category as "Ready to Assign": the Category cell, split lines, the transaction form's Category select, and the bulk Categorize menu now say "Uncategorized".

## 0.15.0

### Minor Changes

- 8563f3e: Add type filter pills (All, Bills / Expenses, Income, Transfers) and a monthly summary strip to the Recurring page, showing Upcoming, Paid and Missed counts and the net recurring total for the filtered occurrences. Hide Amounts masks the net total.
- 2d8fa5c: Restore Zero-Based planning extras from an OpenBudget JSON backup: Targets of every cadence (Monthly, Weekly, Yearly, Custom and card payoff) and Target Snoozes.
  - Backups are now `formatVersion: 4`: they add a `targetSnoozes` section so Snoozes survive the round trip. Restore still reads `formatVersion` 2 and 3 backups, which bring back their Targets but have no Snoozes. An OpenBudget from before this change refuses a version 4 backup with its "newer version" message.
  - After restoring a Zero-Based backup, Available, Ready to Assign, the Targets Summary and the Underfunded Auto-Assign preview match the source for every month.
  - The import preview counts Targets and Target Snoozes, and no longer warns that Targets are skipped. A backup is refused before anything is written when a Target is one the app wouldn't accept, a Snooze has no Target, or a Forecast Budget has Targets or Snoozes.
  - A card payoff Target whose Category no longer pays a credit card isn't restored. The preview warns about it.

## 0.14.0

### Minor Changes

- c451388: JSON backups now carry Forecast Mode planning state, and restoring one brings it back: Planned for Categories, `By Group` groups and the Flex Budget, plus Move Rollover and Reset Rollover history. A restored Forecast budget shows the same Remaining in every month, in both Flex Layout and Category Layout.
  - Backups are now `formatVersion: 3`. Backups from OpenBudget 0.7 to 0.13 (`formatVersion: 2`) still restore. A Forecast budget restored from one has no Planned values, and the preview warns about it.
  - OpenBudget 0.13 and earlier can't restore a `formatVersion: 3` backup and says it was made by a newer version.
  - Restore now blocks a damaged backup whose planning rows break these rules: Forecast planning in a Zero-Based budget (or Assigned in a Forecast budget), a negative Planned, a Move Rollover of 0, or Planned, Move or Reset on a group that isn't an expense group.

## 0.13.0

### Minor Changes

- ba20e5d: Add read-only reports to the Public API (`/api/v1`).
  - `GET /api/v1/budgets/{budgetId}/reports/spending`, `.../income-expense` and `.../net-worth` take `start_month` and `end_month` (`YYYY-MM`, both required) and return the same totals as the in-app reports for that range.
  - Each response carries the Budget's `currency` and `minor_unit_exponent`; every amount is an integer in minor units, never milliunits or floats.
  - A `read` token can call all three. A Budget outside the token's scope, or one the owner has left, answers `404`; a missing, malformed or reversed range answers `400`.
  - The endpoints are listed in `/api/v1/openapi.json`.

### Patch Changes

- f2175d0: Migration Import now blocks a backup whose Category Groups hold a kind its Budget Mode refuses (income in Zero-Based Mode, Credit Card Payment in Forecast Mode), using the same rule as the Category service.

## 0.12.0

### Minor Changes

- 935341e: Delete transaction Attachments, and remove their files from storage whenever an Attachment, a transaction or a Budget is deleted.
  - `Owner` and `Editor` can delete an Attachment with `DELETE /api/budgets/<budget ID>/attachments/<attachment ID>`. A `Viewer` gets `403`.
  - Every path that deletes transactions removes their Attachments' files once the database change is saved: deleting one or many transactions, unpairing a transfer, undoing a Transaction Rule apply, a Balance Only Bank Sync dropping its adjustment, and deleting a Budget.
  - If a file cannot be deleted right away, it stays queued in the database and is retried the next time the queue is drained. Each drain deletes at most 25 files; the rest wait for the next drain. A Fresh Start keeps the archived Budget's Attachments.

## 0.11.0

### Minor Changes

- 273713f: Add a top-level Recurring page that lists every Scheduled Transaction occurrence in the viewed month, each with a confirmation-gated status: Paid as expected, Paid (amount changed), Upcoming / Due (or Due / Awaiting confirmation), and Missed / Past due.

## 0.10.0

### Minor Changes

- a9fbb4a: Add Budget reads and generated docs to the Public API (`/api/v1`).
  - `GET /api/v1/budgets` lists the Budgets a Personal Access Token can reach, and `GET /api/v1/budgets/{budgetId}` returns one. Each Budget carries its `currency` and `minor_unit_exponent`; amounts on `/api/v1` are integers in minor units, never milliunits.
  - Every Budget request checks the token's scope and the owner's current Budget Role. A Budget outside the scope, or one the owner has left, answers `404` straight away, without revoking the token. Read-only tokens, and owners who are Viewers, can't call write endpoints.
  - `GET /api/v1/openapi.json` serves an OpenAPI 3.1 document generated from the endpoints' schemas, and `GET /api/v1/docs` serves an interactive explorer. The Personal Access Tokens page links to both.
  - Internal `/api/...` routes now refuse any request whose bearer value is a Personal Access Token (`ob_pat_…`), even alongside a session cookie. Personal Access Tokens work only on `/api/v1`, so they can't reach token management, Budget members, Budget deletion or Bank Connections. Other bearer values, such as one a reverse proxy adds, are ignored and the session cookie decides.
  - **Breaking for `/api/v1` clients built against 0.4 or 0.5:** every `/api/v1` error, including `401` and the rate limiter's `429`, now answers `{"error": {"code": "…", "message": "…"}}` instead of `{"error": "…"}`, and `GET /api/v1/user` answers `404` instead of `200 {"data": null}` when the profile is missing. Read `error.code` instead of a string `error`. Unexpected server errors answer `500` with code `internal_error` and keep the CORS and rate-limit headers.
  - The per-token rate limit and CORS allowlist apply to every `/api/v1` endpoint, and the OpenAPI document lists `429` on each operation.

## 0.9.0

### Minor Changes

- c0fbe91: Restore an OpenBudget JSON backup into a new Budget with the new Import Budget wizard (`/budgets/import`, linked from the Budgets list).
  - Upload a `formatVersion: 2` backup and check the preview before anything is written. It shows counts, each account's balance, the Budget Mode, and any warnings, and you can rename the Budget.
  - The restore creates a new Budget that you alone own, in a single transaction. It brings back the Budget's settings, accounts (including Tracking Accounts, notes and closed accounts), Category Groups and Categories (including Credit Card Payment Categories, Flex Buckets, budgeting scope and Rollover), Payees, Tags, transactions (splits, transfers, split transfers, Original Statement, hidden rows, review status, tags), monthly Assigned and synced-transaction tombstones. No restored row keeps an id from the source instance.
  - The restored Budget keeps the backup's Budget Mode. To switch modes, use Fresh Start.
  - A backup made by a newer OpenBudget is refused with a clear message. Targets and Scheduled Transactions aren't restored yet; the preview warns when a backup has any.
  - YNAB and Monarch Money are listed as coming soon.

## 0.8.0

### Minor Changes

- 549a90b: Store Attachments in an S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, Backblaze B2) instead of the data volume.
  - Set `OPENBUDGET_STORAGE_DRIVER=s3` with `OPENBUDGET_S3_BUCKET`, `OPENBUDGET_S3_REGION`, `OPENBUDGET_S3_ACCESS_KEY_ID` and `OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE`. `OPENBUDGET_S3_ENDPOINT` and `OPENBUDGET_S3_FORCE_PATH_STYLE` are optional. Startup names every missing setting.
  - The secret access key is read from a file like every other secret; `OPENBUDGET_S3_SECRET_ACCESS_KEY` and `S3_SECRET_ACCESS_KEY` are refused, even with `local` selected. With `s3`, `S3_SESSION_TOKEN` and `AWS_SESSION_TOKEN` are refused too.
  - Objects stay private and downloads still stream through the signed-in app. Back up the bucket together with `sqlite.db`.
  - `local` (the default) is unchanged.

## 0.7.0

### Minor Changes

- e20d335: The JSON export is now a versioned, portable, metadata-only backup.
  - The file starts with `formatVersion: 2`, `exportedAt` and `appVersion`, followed by the budget data.
  - User references (`createdBy`, `reviewerId`) and the transaction's `bankConnectionId` are removed. Bank Sync history (provider transaction ids, match and transfer-pair state) is kept, so a restored Budget still skips already-synced rows, recognizes Balance Sync Adjustments and can Unmatch or Unlink.
  - The Budget's synced-transaction tombstones are exported as `syncedTransactionTombstones`, so deleted synced rows don't come back after a restore.
  - Bank Connections, links, Pending Transactions, Delta Sync tombstones, memberships and Personal Access Tokens are never included.
  - JSON export is refused while Hide Amounts is on, the same as the CSV exports, and the JSON button is disabled with them.
  - The Export settings label the file "Backup (JSON)" and list what it leaves out: secrets, Bank Connections, memberships and binary Attachments.

## 0.6.0

### Minor Changes

- 90ae0ee: Add transaction Attachments to the API: upload, list and download image and PDF Attachments on a transaction.
  - Files are stored on the data volume under `attachments/<budget ID>/<attachment ID>`, next to `sqlite.db`; SQLite keeps only their metadata. Back up the whole volume.
  - Only JPEG, PNG, WebP, HEIC and PDF files are accepted, detected from their contents rather than their name or declared type.
  - `OPENBUDGET_ATTACHMENT_MAX_BYTES` (default 10 MiB) and `OPENBUDGET_ATTACHMENT_MAX_PER_TRANSACTION` (default 5) set the limits. `OPENBUDGET_STORAGE_DRIVER` accepts only `local` for now.
  - `Owner` and `Editor` can upload; every member can list and download.

## 0.5.0

### Minor Changes

- 57b3ac9: Rate-limit and CORS-allowlist the Public API (`/api/v1`).
  - Each Personal Access Token gets its own sliding 60-second request budget: `OPENBUDGET_API_RATE_LIMIT_PER_MIN` (default `300`, `0` turns it off). A token over its limit gets `429 Too Many Requests` with `Retry-After`, and every response to a rate-limited token carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`.
  - `OPENBUDGET_API_CORS_ORIGINS` is a comma-separated allowlist of origins for browser-based companion apps. `/api/v1` answers preflight and adds `Access-Control-Allow-Origin` only for listed origins; the app's own session routes are unaffected.
  - Both settings are documented in the self-hosting guide.

## 0.4.0

### Minor Changes

- 2d23318: Add Personal Access Tokens and the first Public API endpoint, `GET /api/v1/user`.
  - Account Settings → Personal Access Tokens (open it from the user menu) creates `ob_pat_…` tokens with a name, `Read only` or `Read & Write` capability, a scope of all your Budgets or specific ones, and an expiry of 30 days, 90 days, 1 year or never. The secret is shown once, with a copy button. Only its SHA-256 digest and a short display prefix are stored.
  - The active tokens table shows each token's name, prefix, capability, scope, last use and expiry, with one-click Revoke that takes effect on the next API call.
  - `/api/v1` authenticates with `Authorization: Bearer ob_pat_…` and answers `401` for a missing, malformed, unknown, expired or revoked token. Creating, listing and revoking tokens requires a signed-in session and refuses bearer tokens.

## 0.3.0

### Minor Changes

- 2ef78b6: Harden self-hosting: secrets come only from files, configuration fails closed, the container runs as UID 1000 with its data at `/data`, and the image ships for linux/amd64 and linux/arm64.
  - Every secret is read from a read-only file named by an `OPENBUDGET_*_FILE` variable. A raw secret in the environment, under its new or its old name, refuses startup and names the file variable to use.
  - Startup collects every configuration problem and exits with `[openbudget] Startup aborted (fail-closed):` and the full list. **Behavior change:** an optional setting that is set but invalid no longer turns its feature off with a log line; it refuses startup. This covers an invalid Bank Sync encryption key (Bank Sync used to report itself disabled), invalid retired keys, a short cron secret, a sign-in provider with only its client ID or only its secret, `OPENBUDGET_SYNC_SCHEDULER_ENABLED` other than `true`/`false`, and an out-of-range `OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS`. Unset optional secrets still turn their feature off.
  - Google and GitHub sign-in register only when both their client ID and secret file are set.
  - The Better Auth secret and origin are passed to Better Auth explicitly.
  - New probes: `GET`/`HEAD /health/live` and `/health/ready` (503 until the database is open and migrated), both `cache-control: no-store`. The image has a `HEALTHCHECK` on `/health/ready`.
  - New reference deployment `deploy/compose.yaml` and guide `docs/self-hosting.md`.
  - `bun run dev` generates a gitignored Better Auth secret file on first run.

  ## Upgrading

  Back up the data volume first. The new image refuses to start until these steps are done, and never moves or re-owns data itself. Details: `docs/self-hosting.md#from-an-image-before-03`.
  1. Put each secret, with its current value, in a file readable by UID 1000 (`chown 1000:1000`, `chmod 0400`) and set the file variable. Keep the Bank Sync encryption key unchanged so saved bank credentials stay readable. Retired encryption keys move from a comma-separated variable to a file with one key per line.
  2. Mount the data volume at `/data` (it was `/app/apps/web/data`) and remove `DATABASE_URL`. Then give it to UID 1000 once: `docker run --rm -v <volume>:/data alpine chown -R 1000:1000 /data`.
  3. Rename the other variables. Old names still work, with a deprecation warning; old and new names set to different values refuse startup.

  | Old                                      | New                                                   | Secret |
  | ---------------------------------------- | ----------------------------------------------------- | ------ |
  | `BETTER_AUTH_SECRET`                     | `OPENBUDGET_BETTER_AUTH_SECRET_FILE`                  | yes    |
  | `GOOGLE_CLIENT_SECRET`                   | `OPENBUDGET_GOOGLE_CLIENT_SECRET_FILE`                | yes    |
  | `GITHUB_CLIENT_SECRET`                   | `OPENBUDGET_GITHUB_CLIENT_SECRET_FILE`                | yes    |
  | `OPENBUDGET_ENCRYPTION_KEY`              | `OPENBUDGET_ENCRYPTION_KEY_FILE`                      | yes    |
  | `OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS`    | `OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE`            | yes    |
  | `BANK_SYNC_CRON_SECRET`                  | `OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE`               | yes    |
  | `BETTER_AUTH_URL`                        | `OPENBUDGET_ORIGIN` (now required)                    | no     |
  | `DATABASE_URL`                           | `OPENBUDGET_DATA_DIR` (database is `<dir>/sqlite.db`) | no     |
  | `GOOGLE_CLIENT_ID`                       | `OPENBUDGET_GOOGLE_CLIENT_ID`                         | no     |
  | `GITHUB_CLIENT_ID`                       | `OPENBUDGET_GITHUB_CLIENT_ID`                         | no     |
  | `SYNC_SCHEDULER_ENABLED`                 | `OPENBUDGET_SYNC_SCHEDULER_ENABLED`                   | no     |
  | `SCHEDULED_TRANSACTION_TICK_INTERVAL_MS` | `OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS`   | no     |

  Image tags: every Release run publishes `edge`, `main`, and `sha-<7>`; a release `X.Y.Z` adds `X.Y.Z`, `X.Y`, `X`, and `latest`. Before this release, `latest` and the version tags were also re-pushed on runs without a version bump; now they move only on a release.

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
