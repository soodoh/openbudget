# Migration Import

A **Migration Import** turns one source file into a brand-new **Budget** that
only the importing user owns. It never merges into an existing Budget.

```
source payload ──adapter.load──▶ NormalizedBudgetImport ──validate──▶ preview
                                                          └────────▶ commitNormalizedImport (one SQLite transaction)
```

| File                                             | Role                                                                                                                                                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `normalized-import.ts`                           | The IR every source produces. Rows refer to each other by `ref`, never by database id.                                                                                                                                                                       |
| `source-adapter.ts`                              | The `MigrationSourceAdapter` seam: `load(input) → IR + warnings + optional preview metadata`, or blocking errors.                                                                                                                                            |
| `sources/`                                       | One adapter per source, registered in `sources/index.ts` (`openbudget-json.ts`, `ynab.ts`, `monarch-csv.ts`).                                                                                                                                                |
| `zip-archive.ts`                                 | Safe in-memory PKZIP reader (STORE/DEFLATE via `node:zlib`, CRC-32, zip-slip and decompressed-size guards).                                                                                                                                                  |
| `ynab-shared.ts` / `ynab-api.ts` / `ynab-zip.ts` | Shared YNAB mapping helpers (milliunits, accounts/loans, Flag → Tag registry), strict `https://api.ynab.com/v1`-pinned Direct API client (in-memory PAT only), and YNAB Export ZIP parser (`*Plan*.csv`/`*Budget*.csv` + `*Register*.csv`/`*Register*.tsv`). |
| `validate.ts`                                    | Source-independent checks on the IR, run before anything is written. See [What `validate.ts` checks](#what-validatets-checks).                                                                                                                               |
| `preview.ts`                                     | Parse & Stage preview: counts, per-account balance check, Budget Mode summary, warnings. Writes nothing.                                                                                                                                                     |
| `commit.ts`                                      | `commitNormalizedImport`: creates the Budget and every row in one transaction, then checks every account balance against the IR. Any error rolls everything back.                                                                                            |
| `migration-import-service.ts`                    | `stageMigrationImport` (adapter + validation) shared by the preview and the commit, plus the HTTP helper the routes use.                                                                                                                                     |

Routes: `POST /api/budgets/import/ynab/plans` (lists sanitized YNAB plans for an
in-memory PAT), `POST /api/budgets/import/preview` (writes nothing), and
`POST /api/budgets/import` (commit, `201` with the new Budget's id). Preview and
commit take a `z.union` payload keyed by `source` (with two mutually exclusive
`source: "ynab"` variants keyed by `ynabApi` or `ynabZip`):
`{ source: "openbudget_json", contents }`,
`{ source: "ynab", ynabApi: { accessToken, planId }, ynabOptions? }`,
`{ source: "ynab", ynabZip: { fileName?, zipBase64 }, ynabOptions? }`, or
`{ source: "monarch", bundle: { transactionsFiles, balanceHistoryFile?, budgetFile?, overrides? } }`;
commit also takes `name`. The wizard is at `/budgets/import`.

## What `validate.ts` checks

`validateNormalizedImport` reports at most 20 problems, then
`…and N more problems.` Everything below depends only on the IR, not on the
source.

- The currency (`isSupportedCurrency`) and timezone are valid.
- Refs are unique per entity kind and resolve. A `transferPairSnapshot`'s
  Category ref only has to resolve.
- Account off-budget and investment settings invariants: Tracking Accounts,
  Investment Accounts and Loan Accounts must have `onBudget = false` (`accountOnBudgetRefusal` in
  `lib/contracts/common.ts`), and `cashSettlementBalance` must be a valid
  integer Minor amount with non-default `valuationMode` (`balance_only`) or
  non-zero `cashSettlementBalance` refused on non-investment accounts
  (`accountInvestmentSettingsRefusal` in `lib/contracts/common.ts`, also used
  by `AccountService.create`).
- Loan terms: every Loan Account has them and no other account does
  (`loanTermsRefusal`), within the limits `AccountService` applies
  (`loanTermsSchema`), both in `lib/contracts/loans.ts`.
- Card terms: only a credit card Budget Account has them
  (`cardTermsRefusal`), with both the APR and the minimum payment, within the
  limits `AccountService` applies (`cardTermsSchema`), both in
  `lib/contracts/loans.ts`.
- Paired Categories: only in Zero-Based Mode, from an open loan to an expense
  Category no other loan has, whose Target the pairing allows
  (`loanPairingModeRefusal`, `pairedAccountRefusal`, `pairedCategoryRefusal` and
  `pairedTargetRefusal` in `lib/contracts/loan-pairing.ts`, which
  `AccountService` and `TargetService` also use).
- Category Group kinds are allowed by `budget.mode` (`categoryGroupKindRefusal`
  in `lib/contracts/common.ts`, the predicate the Category service also uses).
- Mode-specific metadata the Budget Mode doesn't allow is refused: a linked
  account on a Category in Forecast Mode (`linkedAccountModeRefusal`), and
  non-default Flex Bucket, By Group or Rollover settings on a group, Category
  or the Flex Budget in Zero-Based Mode (`flexBucketModeRefusal`,
  `budgetingScopeModeRefusal`, `rolloverModeRefusal` in
  `lib/contracts/forecast.ts`).
- Budget settings the Budget Mode can't hold are refused: a Reference Monthly
  Income in Forecast Mode (`referenceMonthlyIncomeModeRefusal` in
  `lib/contracts/budget.ts`, also used by `BudgetService.update`), and a Forecast
  Layout other than Flex or an initialized Flex Layout in Zero-Based Mode
  (`forecastLayoutModeRefusal`, `flexLayoutInitializedModeRefusal` in
  `lib/contracts/forecast.ts`).
- A Reference Monthly Income is `null` or a nonnegative Minor amount
  (`isValidReferenceMonthlyIncome` in `lib/contracts/common.ts`, also used by
  `BudgetService.update`). A bad value is reported even when the Budget Mode
  gate above also refuses the setting.
- At most one Credit Card Payment Category per card; Tag names are unique.
- Transfers point back at each other, including split transfer lines. Split
  lines add up to the transaction amount.
- `importId` and `externalTransactionId` are unique per account. Transaction
  dates are valid. Synced-transaction tombstones are unique.
- A section only one Budget Mode uses must be empty in an IR of the other mode
  (`modeAllows`, checked against the IR's `budget.mode` because no Budget row
  exists yet): Assigned, Targets and Target Snoozes for Zero-Based, Planned
  amounts and Move/Reset Rollovers for Forecast.
- The rows of those sections are then checked, mostly with the owning
  service's pure predicates:
  - Assigned: months (`isValidMonth`) and one per Category and month.
  - Planned: months, amounts (`setForecastPlannedInput`), targets and
    uniqueness.
  - Move Rollovers: months, amounts (`moveRolloverInput`), targets
    (`isForecastExpenseGroup`), and no move of a target to itself.
  - Reset Rollovers: months, targets, and one per target and month.
  - Targets: `isAcceptedTargetDefinition`, one per Category, and a Credit Card
    Payment Category for `cc_payoff_by_date`.
  - Snoozes: a Target exists, and one per Target and month.
- Scheduled Transactions: dates (`isValidDay`), the custom interval and date
  range (`scheduleDateProblem`), an anchor day of 1–31, splits
  (`scheduleSplitProblem`), refs, occurrences, no Occurrence Link to a
  transaction posted from a schedule or already Linked by another occurrence
  (`occurrenceLinkProblem`; the Link action ignores a stale Link, an import
  counts any other linked occurrence; they agree on app-made data because
  `overrideOccurrence` deletes every other Link on a transaction), and no transfer to their own account.
- Account Balance Snapshots: a valid date, and one per account and day.
- Investment Holdings: belong to an Investment Account, pass the Holding
  input rules, and a manually priced Holding has a manual price.
- Investment Transactions: belong to an Investment Account, any Holding they
  name is in that account, and `investmentTransactionRecordRefusal`
  (`lib/investments/transaction-engine.ts`): the recording rules
  (`createInvestmentTransactionInputSchema`), a total equal to the one the
  service would store (`recordedTotalAmount`, which it shares), and an ISO
  currency. A buy, sell or split may name no Holding, since deleting a Holding
  keeps its entries, and the currency may differ from the Holding's, which can
  change later.
- Transaction Rules: the stored schema (`storedTransactionRuleSchema`, which
  allows empty criterion ID arrays and Auto-Split line `categoryId: ""` only
  when `enabled === false && hasWarning === true`), Auto-Split line totals and
  matching `Amount =` condition (`autoSplitRuleIssues`), and every non-blank
  Payee, Category, Tag and account ref (`listRuleReferences` /
  `isRowReference`). The IR has no Goals, so a rule with a Goal ref is refused.
- Focused Views: the save schema (`saveFocusedViewInput`) and every Category
  ref.
- Import mappings: a name, a supported file type (`csv` or `ofx`), and a
  `date` column for CSV mappings (`importMappingProblem`).

## Adding a source (YNAB, Monarch)

1. Write `sources/<source>.ts` exporting a `MigrationSourceAdapter<TSource>`.
   Implement `load(input)` (sync or async) to parse/fetch the source payload and
   map it into `NormalizedBudgetImport`: pick a `ref` per row (the source's own
   ids are fine), fill every field, and set `sourceBalance` on an account when
   the source reports one, so the preview can check it. Return
   `{ ok: false, errors }` for payloads you can't read, and warnings (plus
   optional `previewMetadata`) for anything you drop, change, or annotate.
2. Register it in `sources/index.ts`, add its discriminated payload variant to
   `migrationPreviewInput` / `migrationCommitInput`, and set its entry in
   `MIGRATION_SOURCES` (`lib/contracts/migration.ts`) to `available`.
3. Test the adapter through `MigrationImportService` with a fixture payload.

A new validation rule is tested on the IR itself: add failing rows to
`__tests__/lib/migration-validate.test.ts`, building the input with
`makeNormalizedImport` from `__tests__/lib/normalized-import-builder.ts`
(`makeNormalizedImport({ mode: "forecast", categoryGroups: [...] })`). The
builder returns the full `NormalizedBudgetImport`, so adding a required field
to the budget, a new section, or a row type with a `make*` builder is a type
error there until it gets a default. Synced-transaction tombstones have no row
builder yet, so a new field on that row type isn't a type error; add a builder
when a test needs one. Keep an end-to-end case through
`MigrationImportService` only where the adapter's mapping is part of the
behavior.

Don't touch `commit.ts` to add a source. Only a new _kind of data_ (for
example Scheduled Transactions) needs a new IR field, a validation
rule and a commit step, and every source then gets it.

Don't write that validation rule from scratch. The service that owns the data
already has one, and a copy drifts from it:

- Validate imported rows with the same Zod schema or pure predicate the owning
  service uses, from `lib/contracts/*`. For Targets that is `upsertTargetInput`
  in `lib/contracts/planning.ts`.
- If the rule exists only inside a service method, first extract it into a pure
  predicate in `lib/contracts/*`. Then call it from both the service and
  `validate.ts`. Don't keep a second copy.
- Apply the **Budget Mode** gate the service applies (`requireZeroBasedMode` in
  `lib/services/budget-mode-guard.ts`; ADR-0002 and ADR-0005). Import
  validation has no Budget row to look up yet, so check mode-specific rows
  against the IR's `budget.mode` instead of calling the guard. For example, a
  Targets rule must reject Targets in a Forecast backup.

The OpenBudget JSON adapter keeps the backup's own **Budget Mode** (ADR-0001),
except a v0.2.0 export, which has none and restores as Zero-Based, and the
wizard offers no mode choice. A source that needs extra options (such as a
Budget Mode override or binary input for a YNAB export ZIP) widens its
discriminated `load(input)` payload and request variant; `commitNormalizedImport`
stays unchanged.

## YNAB Preview overrides

Both YNAB variants take optional `ynabOptions` (`ynabImportOptionsSchema`),
which the wizard sends on every preview and on the commit, so the commit
stages exactly what the preview showed:

- `lineOfCreditAsCreditCard`: refs of `lineOfCredit` accounts
  (`canOverrideAsCreditCard`) to import as on-budget `credit_card` Budget
  Accounts instead of the default off-budget `other_liability` Tracking
  Account. `ynab-api.ts` applies it while mapping accounts, so the card gets a
  linked Credit Card Payment Category in Zero-Based Mode and its transactions
  keep their Categories. A YNAB Export ZIP has no account types, so it has no
  overridable accounts.
- `targetMode` (`zero_based` by default) and `seedForecastPlanned`:
  `ynab-target-mode.ts` (`applyYnabTargetMode`) runs after either YNAB parser.
  Forecast Mode drops the `cc_payment` group and every Credit Card Payment
  Category (clearing Category refs to them, so card payments stay plain
  transfers), Targets, Target Snoozes and Assigned, and adds a
  `ynab_forecast_mode_omissions` warning. With seeding on, it first takes the
  latest month with non-zero Assigned on an expense Category and writes a
  `from` Planned entry for each expense Category Assigned a positive amount
  that month.

## Monarch Money CSV bundles

`sources/monarch-csv.ts` reads one or more Monarch Transactions CSV files
(`bundle.transactionsFiles`), an optional Budget CSV (`bundle.budgetFile`), an
optional Balance History CSV (`bundle.balanceHistoryFile`) and the Preview
overrides (`bundle.overrides`) into an IR without touching
`commitNormalizedImport`. The IR is in **Forecast Mode** unless an override
changes it. Account, Category Group and Category refs come from names, not
positions, so overrides keyed by them survive a change of files. The
Transactions files are read in reverse order of their text, so the order they
were uploaded in changes nothing. When two files disagree about one `Id`, the
file read first wins: with matching headers that is the one whose first row is
newest. Overlapping
split exports deduplicate via Monarch's `Id` (`monarch:<id>`) with a
deterministic SHA-256 content-hash fallback incorporating per-file occurrence
index so genuine same-day duplicate purchases survive. Older exports have no
`Id` column, so rows with and without an `Id` also match on the fallback's
content (account, date, amount, merchant, original statement, notes and
category). An `Id` matches every content that some file lists it with, so a
recategorized transaction still matches its older copy. In each file, an `Id`
absorbs at most one row without one, and none when the file lists that `Id`
itself. The row with the `Id` is kept, in any file order. A row whose content no
file lists with an `Id` doesn't match and imports. Non-zero `Transfer` and
`Credit Card Payment` rows pair reciprocally across distinct accounts within ±3
days, clearing `categoryRef` on same-boundary pairs; unpaired transfer rows and
`Owner` labels surface in `MigrationPreview` with non-blocking warnings.

### Export columns

Monarch's help pages confirm the exports but don't publish their columns. These
Transactions headers come from open-source projects that read real exports:

| Header                                                                                                                  | Source                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags`                                                   | The original columns                                                                                                                                       |
| `Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner`                                             | A later addition                                                                                                                                           |
| `Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Id`                                 | Real exports inspected in September 2026 ([KofTwentyTwo/carl](https://github.com/KofTwentyTwo/carl/blob/main/docs/MONARCH-IMPORT.md))                      |
| `Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id` | A synthetic fixture, so weaker evidence ([dougcoburn/your-accounting](https://github.com/dougcoburn/your-accounting/blob/main/fixtures/monarch/README.md)) |

- A `Business Entity` column has also been reported. `Reviewed`, `Reviewed At`,
  `Reviewed By`, `Pending` and `Business Entity` are ignored.
- Dates are `YYYY-MM-DD`, and money out is negative, including on credit cards.
- `Id` can be an 18-digit number, too large for a JavaScript number, so it stays
  a string.
- `Reviewed` is blank, `Reviewed` or `Needs Review`.
- Account names often end in the last four digits, such as `Checking (...1234)`.
- Large histories are split across several files, which can overlap.

The Balance History CSV is `Date,Balance,Account`, one row per account per day,
with debts negative. Monarch
[added a Budget CSV download in October 2026](https://www.monarch.com/blog/october-product-update),
but no public source describes its columns, so **the Budget CSV layout is still
unconfirmed**.

The files in `src/__tests__/fixtures/monarch/` follow these shapes with invented
data. The production smoke check (`scripts/smoke-monarch-import.ts`) previews
and commits them over HTTP.

`sources/monarch-budget-csv.ts` parses the Budget CSV: one row per Category,
with `Category Group` (or `Group`), `Category`, and one **Planned** column per
month (`2026-01`, `2026-01-01`, `Jan 2026` or `January 2026`). This layout is
unconfirmed: no public source describes the columns of Monarch's own Budget CSV
(see [Export columns](#export-columns)). A file without a month column, such as
one with only `Planned` and `Actual`, is refused.

- The file defines the Category Groups and their order. A group is `income` when
  its name reads as income (`isRecognizedIncomeName`), otherwise `expense`. The
  user can change that in Preview.
- The `Transfers` group is skipped with a warning. Transactions in its
  Categories import as uncategorized.
- Transactions attach to Categories by name, ignoring case and extra spaces. A
  Category that only transactions use goes in the `Expenses` expense group with
  a warning.
- The latest month with an amount becomes a `from` Planned entry, so later
  months inherit it. Earlier months become `month` entries. Blank cells store
  nothing.
- Unreadable CSVs, headers or amounts, and negative amounts, block the import.
  Other columns, and rows without a Category, are skipped with a warning.

`sources/monarch-balance-history-csv.ts` parses the Balance History CSV into
**Account Balance Snapshots** with `source: "migration"`.

- The columns are `Date`, `Balance` and `Account`. `Account` can be missing when
  the Transactions CSVs have exactly one account. Other columns are ignored.
- Account names match those in the Transactions CSVs, ignoring case and extra
  spaces. An account that only this file lists is imported too.
- When an account has several rows for one day, the last one listed is kept,
  with a warning.
- Unreadable CSVs, missing columns, bad dates or amounts, and a file without
  balances block the import.

`sources/monarch-opening-balance.ts` (`anchorOpeningBalance`) works out each
account's `opening` entry (Payee `Starting Balance`), since Monarch exports often
start mid-history:

- By default, an account is anchored to its latest snapshot: the opening amount
  is the snapshot balance minus the transactions dated on or before its day.
  Later transactions add to it.
- `bundle.overrides.currentBalances[ref]` replaces that with a balance the user
  entered, which is the balance after every imported transaction. `null` turns
  anchoring off. Refs of unknown accounts are ignored.
- The entry is dated on the earliest transaction, or on the snapshot's day when
  that is earlier. A zero amount adds no entry.
- `sourceBalance` is the anchored balance, so the Preview's balance check covers
  it. It is `null` for an account that isn't anchored.

### Monarch Preview overrides

`monarchImportOverridesSchema` is strict, so a new override must be added there.
The wizard sends the same overrides on every preview and on the commit, and the
adapter applies them all, so the commit stages exactly what the preview showed.
Refs the bundle doesn't have are ignored.

- `accountTypes[ref]` sets an account's type, and `onBudget` follows from it.
  Without one, `sources/monarch-account-type.ts` makes an account whose name
  reads as a loan `other_liability`, one that reads as an investment the matching
  Investment Account type, and any other `checking`. Investment Accounts import
  as `balance_only`, because Monarch exports no Holdings, and Loan Accounts
  get `DEFAULT_LOAN_TERMS`, because it exports no loan terms either. Types
  apply before transfer pairing, which depends on `onBudget`.
- `groupKinds[ref]` makes a Category Group income or expense.
- `flexBuckets[ref]` sets an expense Category's Flex Bucket. As in the app,
  Non-Monthly turns Rollover on from the current month.
- `targetMode: "zero_based"` runs `convertMonarchToZeroBased`
  (`sources/monarch-target-mode.ts`) last, so it sees the other overrides. It
  drops Planned entries and income groups with a warning each (their
  transactions go to Ready to Assign), resets Forecast-only settings, and adds a
  Credit Card Payment Category for each `credit_card` account. A transfer
  between a Budget Account and an off-budget account whose Budget Account side
  has no Category is unpaired with a warning. Opening entries, snapshots, Payees,
  Tags and `isHidden` are kept.

## OpenBudget JSON backups

`sources/openbudget-json.ts` reads `formatVersion` 2 to 15 files written by
`ExportService.exportBackup`, and older unversioned exports (see
[Legacy unversioned exports](#legacy-unversioned-exports)). A `formatVersion` above `BACKUP_FORMAT_VERSION`, or a top-level section
it doesn't know, blocks the import with the "newer version of OpenBudget"
message, so no section is silently dropped.

Some backup section names differ from the IR's: `groups` becomes
`categoryGroups`, `monthlyBudgets` becomes `assignments`, `splits` nest into
`transactions[].splits`, and `transactionTags` / `transactionSplitTags` become
the `tagRefs` of their transaction or split line. For example,
`forecastPlanEntries` becomes `plannedEntries`, `forecastRolloverMoves` and
`forecastRolloverResets` become `rolloverMoves` and `rolloverResets`,
`accountBalanceSnapshots` becomes `balanceSnapshots`, and the
`scheduledTransaction*` sections nest into `scheduledTransactions[]`. Most
`id` / `*Id` fields become `ref` / `*Ref` (`groupId` → `groupRef`), but some
are renamed (`transferTransactionId` → `transferRef`,
`scheduledTransactionId` → `scheduleRef`, and a plan target's
`categoryGroupId` → `groupRef`), and `importId` and `externalTransactionId`
keep their names. A plan target's `targetKind` / `categoryId` /
`categoryGroupId` columns (and `from*` / `to*` on Move Rollovers) become a
nested `target` (or `from` / `to`) object. `sources/openbudget-json.ts` has the
full mapping, so read it before guessing an IR key from a backup key (or the
reverse).

For versioned files, `formatVersion` is the only compatibility signal; the
adapter doesn't compare `appVersion`. Unversioned files are read by shape (see
[Legacy unversioned exports](#legacy-unversioned-exports)). Inside a row, fields it doesn't know are ignored and an enum value
it doesn't know reports a damaged backup, so **any change to a section's fields
or to an enum's values bumps `BACKUP_FORMAT_VERSION`** (`lib/contracts/export.ts`).
A bump must keep earlier `formatVersion` files restorable: teach the adapter the
new field or value, and keep a branch for each older version.

Any `formatVersion` on `main` counts as released. Every merge to `main` with a
changeset is released immediately, and every push publishes an `edge` image, so
there is no merged-but-unreleased format to edit. Parallel PRs that each change
the backup format bump in merge order: whichever merges second rebases onto the
new version and adds the next one.

| `formatVersion` | Written by                                  | Adds                                                                                                                             |
| --------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 2               | OpenBudget 0.7–0.13                         | The versioned envelope and the core ledger                                                                                       |
| 3               | OpenBudget 0.14                             | Forecast planning: `forecastPlanEntries`, `forecastRolloverMoves`, `forecastRolloverResets`                                      |
| 4               | OpenBudget 0.15–0.16                        | Target Snoozes: `targetSnoozes`                                                                                                  |
| 5               | OpenBudget 0.17+                            | Posting history and Account Balance Snapshots: `scheduledTransactionOccurrences`, `accountBalanceSnapshots`                      |
| 6               | The release that includes the rules restore | `transactionRules`, `focusedViews`, `focusedViewCategories`, `importMappings`                                                    |
| 7               | The release that includes this change       | Explicit unresolved blank slots (`[]` criteria, Auto-Split `categoryId: ""`) on disabled+warned rules                            |
| 8               | The release that includes this change       | Off-budget Investment Account subtypes, per-account `valuationMode` and `cashSettlementBalance` fields, and `investmentHoldings` |
| 9               | The release that includes this change       | Member Attribution rule support: optional per-split `attributedUserId` on Auto-Split `transactionRules` (`lines[]`)              |
| 10              | The release that includes this change       | How a rule's Link to Goal action links rows: optional `goalLinkKind` in `transactionRules` actions                               |
| 11              | The release that includes this change       | Off-budget Investment Transactions: `investmentTransactions`                                                                     |
| 12              | The release that includes this change       | The six Loan Account types and their terms: `loanAccountProfiles`                                                                |
| 13              | The release that includes this change       | Loan Account auto-interest: `autoInterestEnabled`, `interestStartsAfter` and `lastInterestPostedMonth` in `loanAccountProfiles`  |
| 14              | The release that includes this change       | Credit card terms: `cardAprBasisPoints` and `cardMinimumPayment` in `accounts`                                                   |
| 15              | The release that includes this change       | A loan's Paired Category: `pairedCategoryId` in `loanAccountProfiles`                                                            |

Never name the release for a `formatVersion` that hasn't shipped yet. Write "the
release that includes this change" in the table, and a docs follow-up fills in
the number once it ships.

`upgradeFromVersion2` reads a version 2 file as version 3 with empty Forecast
planning sections. When that Budget is in Forecast Mode the preview warns, since
its Remaining won't match. A version 2 file that already has one of those
sections is reported as damaged, not silently emptied. A plan target's
`targetKey` embeds source ids, so the adapter rebuilds each target from its kind
and owning id, and the commit derives a new key from the new ids.

`upgradeFromVersion3` then reads a version 3 file as version 4 with no Target
Snoozes, so a restored Zero-Based Budget has Targets but none snoozed. A
version 2 or 3 file that already has a `targetSnoozes` section is reported as
damaged.

`upgradeFromVersion4` then reads a version 4 file as version 5 with no posting
history and no Account Balance Snapshots. A file older than version 5 that
already has either section is reported as damaged. Its schedules still restore,
but without a record of which occurrences already posted, so the preview warns
(`scheduledTransactionOccurrences_missing`). The check is on `formatVersion`,
not on which sections the file has.

`upgradeFromVersion5` then reads a version 5 file as version 6 with no
Transaction Rules, Focused Views or import mappings. A file older than version
6 that already has one of those sections is reported as damaged.

`upgradeFromVersion6` then reads a version 6 file as version 7. A file older
than version 7 that already has unresolved blank rule reference slots (`[]`
criterion ID lists or Auto-Split line `categoryId: ""`) is reported as damaged.

`upgradeFromVersion7` then reads a version 7 file as version 8, defaulting
missing `valuationMode` and `cashSettlementBalance` fields on `accounts` rows
to `"holdings"` and `0`, with no `investmentHoldings`. A file older than
version 8 that already has an `investmentHoldings` section is reported as
damaged. A Holding must belong to an Investment Account and pass the same
checks as one created in the app (`createHoldingInputSchema`, and a manual
price when it is manually priced); otherwise the preview refuses the file.

`upgradeFromVersion8` then reads a version 8 file as version 9. Version 9 adds
optional per-split `attributedUserId` on Auto-Split Transaction Rule lines;
version 8 rules omit it, so their lines inherit the row's Member Attribution.

`upgradeFromVersion9` then reads a version 9 file as version 10. Version 10 adds
the optional `goalLinkKind` that goes with a rule's `linkGoalId`. No version 9
rule could be saved with a Link to Goal action, so there is nothing to convert.
Backups leave Goals out, so a rule that links to one restores without the
action, disabled in Needs Attention.

`upgradeFromVersion10` then reads a version 10 file as version 11 with no
Investment Transactions. A file older than version 11 that already has the
section is reported as damaged. Holdings and cash settlement balances are
backed up as they stand, so restore never replays Investment Transactions: they
come back as records only, on the restored Holding they name, with their
`createdAt`, which orders the entries of one day.

`upgradeFromVersion11` then reads a version 11 file as version 12 with no loan
terms, since version 11 had no Loan Accounts. A file older than version 12 that
already has a `loanAccountProfiles` section is reported as damaged, as is a file
with two profiles for one account or one for a missing account. A Loan Account
without a profile is refused, not given zero terms.

`upgradeFromVersion12` then reads a version 12 file as version 13. Its loans had
no auto-interest, so each restores with the manual default (on) and no
`interestStartsAfter` or `lastInterestPostedMonth`. The commit starts a loan with
no start day from the first due date after the day of the restore. A version 13
loan keeps its start day and month, so the next catch-up posts whatever came due
since the backup, as it does for Scheduled Transactions.

`upgradeFromVersion13` then reads a version 13 file as version 14. Version 13
`accounts` had no card terms, so its credit cards restore without them.

`upgradeFromVersion14` then reads a version 14 file as version 15. Version 14
loans had no Paired Category, so each restores unpaired.

A backup never holds Market Data API keys, the Budget's Market Data settings, or
the price and FX rate caches.

Tests build an older backup with `backupAtVersion(backup, version)`
(`__tests__/lib/backup-format-contract.ts`), which keeps the envelope and only
the sections and row fields `BACKUP_FORMAT_CONTRACTS[version]` froze, not by
deleting newer sections or fields by hand. Newer fields are removed inside JSON
columns too, where the contract lists their paths. A damaged-file test adds that
one deliberate change: it deletes the section it means to drop, or copies back
the newer section it means to smuggle in. A new version then needs no edits to
the older-version fixtures.

Restore applies the app's Target rules, not copies of them.
`isAcceptedTargetDefinition` (`lib/planning/target-definition.ts`) runs a
stored Target through `upsertTargetInput`, and `TargetService` shares the
`checksStartMonth`, `startsAfterDueMonth` and `canFundCardPayoff` predicates
(`lib/contracts/planning.ts`) with it. A backup with Targets or Target
Snoozes in a Forecast Budget is refused. A card payoff Target whose Category no
longer pays a credit card is the one case the app itself leaves behind, so
restore drops it and its Snoozes with a warning.

Restore applies the planning service's Planned rule the same way: `canHoldForecastPlanned`
(`lib/contracts/forecast.ts`) is shared by `ForecastPlanningService` and
restore, so a Planned amount on a Credit Card Payment Category is refused.

`__tests__/lib/backup-format-contract.test.ts` enforces the rule. It exports a
backup with a row in every section and compares each section's fields and enum
values with the frozen contract for the current version in
`__tests__/lib/backup-format-contract.ts`. A second test hashes every version's
entry and compares it with the stored fingerprint.

The guard also covers the fields inside JSON columns (`rolloverEarlierPeriods`,
`matchedPreviousSnapshot`, `transferPairSnapshot`). Their nested paths and enum
values come from the adapter's exported Zod schemas, and a type check in the
contract test ties each schema to the type the exporter writes. So a change to
`TransactionMatchSnapshot`, `TransferPairSnapshot` or `RolloverPeriod` first
shows up as a type error in the contract test; update the adapter schema to
match, and the guard then fails until `BACKUP_FORMAT_VERSION` is bumped. A new
JSON column on an exported table fails the test until it is covered or listed
as an exception with a reason.

When the guard fails, bump `BACKUP_FORMAT_VERSION`, update the adapter, and add
the new version to the contract in three appends: define `FORMAT_<n>` by
spreading `FORMAT_<n-1>` and listing only what changed, add `<n>: FORMAT_<n>` to
`BACKUP_FORMAT_CONTRACTS`, and record its hash in `BACKUP_CONTRACT_FINGERPRINTS`
(the test prints the hash to copy). Never edit an existing `FORMAT_<n>` or
fingerprint: older files keep that shape, and the fingerprint test fails if an
earlier entry changes.

The backup stores no account balances, so for this source the preview's
balance check compares the backup's own rows with what will be written.

Scheduled Transactions come back whole: splits, tags, transfers, `status`,
`nextDate` and `autoPost`, plus the posting history
(`scheduledTransactionOccurrences`, including skipped and linked occurrences
and the transaction a linked one points at) and each posted transaction's
`scheduledTransactionId`. Only a posting's primary row names its schedule;
older backups also name it on the transfer counterparts, which
`dropCounterpartScheduleLinks` clears without a warning. Occurrences restore after transactions, since a
linked one refers to a transaction. The posting history is what stops the lazy catch-up
(`ScheduledTransactionService.catchUp`) from posting an occurrence that already
posted. A file older than the posting history restores its schedules with an
empty one and the preview warns that nothing is recorded as posted. **Account
Balance Snapshots** (`accountBalanceSnapshots`) restore per account and day,
with their `createdAt`. A schedule section row
whose parent is missing blocks the import rather than being dropped.

**Transaction Rules** come back in cascade order, with their enabled, stop
and Needs Attention flags. Their `conditions` and `actions` name Payees,
Categories, Tags and Accounts by id inside JSON, so the commit maps each one
through `mapRuleReferences` (`lib/transaction-rule-references.ts`) to the
restored row. A user reference (such as a Needs Review Reviewer or a Member Attribution in a
criterion, `setMemberAttribution`, or Auto-Split line `attributedUserId`)
belongs to the source instance: the export scrubs Reviewers to Anyone, Member
Attribution actions/lines to Shared, omits rules whose criteria matched only on
Member Attribution, switches off multi-condition rules that lost a Member
Attribution criterion so they cannot widen, and strips any removed-member
warning (including its widened-criteria suffix, clearing Needs Attention when
no other warning text remains, unless the rule still holds unresolved blank
slots); the adapter and the commit scrub any user references that remain in
the same way.
Validation applies the rules contract's stored checks
(`storedTransactionRuleSchema`, `autoSplitRuleIssues`), and the adapter reads both columns with the stored
schemas, which the contract test freezes like the other JSON columns.
Disabled+warned rules (`enabled === false && hasWarning === true`) with
explicit unresolved blank slots (`[]` criterion ID lists or Auto-Split line
`categoryId: ""`) round-trip intact into Needs Attention with zero source IDs;
enabled or unwarned rules containing blank slots fail validation. A transfer
rule whose target account has since closed still restores: the API checks the
account is open only when the rule is saved.
Deleting a Payee, Category, Tag or account leaves rules naming it, as does a
Fresh Start that couldn't carry one over, and the backup has no row to map
that id to. The same goes for every Goal a rule links to, since backups leave
Goals out. Before validation, restore reconciles missing row references using
the shared lossless-vs-non-lossless helper (`reconcileDeadRuleReferences`):
semantically lossless dead references (`is` / `has_any` criteria with at least
one surviving ID, `removeTagIds`, and optional Auto-Split line `payeeId` /
`tagIds`) are silently pruned so the rule keeps working with no source id
surviving, while non-lossless dead references (widening criteria `is_not`,
`has_none`, `has_all`, emptied `is` / `has_any` criteria, primary THEN actions
`setPayeeId`, `setCategory`, `convertToTransfer`, `linkGoalId`, `addTagIds`,
and Auto-Split line `categoryId`) are converted into disabled+warned unresolved rules with
zero source IDs surviving instead of being dropped, and the preview emits a
non-blocking `transaction_rules_disabled` warning listing them.

Saved **Focused Views** come back in their order, with their Categories
mapped to the restored ones. Import mappings name columns in the user's file,
not rows, so they come back as they are; restore checks them with
`importMappingProblem` (`lib/contracts/planning.ts`), as `ImportService` does.

### Legacy unversioned exports

A file with no `formatVersion` is an export from before the envelope (OpenBudget
0.2 to 0.6). `readLegacyBackup` lets the file's shape decide how it is read, and
the preview labels it with `MigrationPreview.sourceFormat`. A file without a
`budget` object and `accounts` list, or with a top-level section its shape
doesn't allow, is "not an OpenBudget backup". Without `budget.mode` the allowed
sections are the v0.2.0 ones; with it they also include Tags and the Scheduled
Transaction tag and split sections v0.3.0 added.

| Shape                                  | Read as                                                                                                  | Preview label            |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------ |
| No `budget.mode` (v0.2.0)              | `formatVersion` 1 in spirit: upgraded straight to the version 2 shape as a Zero-Based Budget (see below) | `Legacy backup (v0.2.0)` |
| `budget.mode` (v0.3.0 up to version 2) | Its own Budget Mode; only the envelope is filled in                                                      | `Legacy backup`          |

`upgradeFromVersion1` mirrors what the migrations did to a database, then hands
the file on as version 2: `flagColor` becomes a Tag per color attached to the
flagged transaction (0009), `approved` becomes `reviewStatus`, where only an
unapproved _normal_ transaction `needs_review` (0007), a `tracking` account
becomes `other_liability` when its transactions add up below zero and
`other_asset` otherwise, off budget (0006), a Target gets its cadence and
rollover behavior from `LEGACY_TARGET_TYPE_DEFINITIONS` in
`lib/contracts/common.ts`, the mapping `TargetService` uses for a `type` input
(0015), a Scheduled Transaction gets its `anchorDay` (0010),
and a group that is named "Credit Card Payments" or holds a linked Category is a
Credit Card Payment group (0002). The budget gets the default timezone.

A v0.3.0 to v0.6.0 file goes through the same version 2 upgrade chain, so a
Forecast budget warns that its planning isn't restored and any Scheduled
Transactions warn about the missing posting history. Row fields the file has but
the backup doesn't know (`budgetId`, `updatedAt`, a Target's `type`) are ignored;
`createdAt` is kept. Legacy files enter at version 2, so a later
`BACKUP_FORMAT_VERSION` bump needs no change here.
