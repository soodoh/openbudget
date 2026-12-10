# Migration Import

A **Migration Import** turns one source file into a brand-new **Budget** that
only the importing user owns. It never merges into an existing Budget.

```
source file ──adapter.parse──▶ NormalizedBudgetImport ──validate──▶ preview
                                                         └────────▶ commitNormalizedImport (one SQLite transaction)
```

| File                          | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `normalized-import.ts`        | The IR every source produces. Rows refer to each other by `ref`, never by database id.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `source-adapter.ts`           | The `MigrationSourceAdapter` seam: `parse(contents) → IR + warnings`, or blocking errors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `sources/`                    | One adapter per source, registered in `sources/index.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `validate.ts`                 | Source-independent checks: the currency (`isSupportedCurrency`) and timezone are valid; refs (including a `transferPairSnapshot`'s Category) are unique per entity kind and resolve; Category Group kinds are allowed by `budget.mode` (`categoryGroupKindRefusal` in `lib/contracts/common.ts`, the predicate the Category service also uses); at most one Credit Card Payment Category per card; Tag names are unique; transfers point back at each other, including split transfer lines; split lines add up to the transaction amount; `importId` and `externalTransactionId` are unique per account; transaction dates are valid; synced-transaction tombstones are unique. A section only one Budget Mode uses must be empty in a backup of the other mode (`modeAllows`, checked against the IR's `budget.mode` because no Budget row exists yet): Assigned, Targets and Target Snoozes for Zero-Based, Planned amounts and Move/Reset Rollovers for Forecast. Their rows are then checked with the owning service's pure predicates: Assigned and Planned months and uniqueness, Planned and Rollover amounts, Rollover targets (`setForecastPlannedInput`, `moveRolloverInput`, `isForecastExpenseGroup`), Targets (`isAcceptedTargetDefinition`, one per Category, a Credit Card Payment Category for `cc_payoff_by_date`) and Snoozes (one per Target and month). Scheduled Transactions (dates, anchor day, splits via `scheduleDateProblem` / `scheduleSplitProblem`, refs, occurrences) and Account Balance Snapshots (valid date, one per account and day) are checked too. Reports at most 20 problems, then `…and N more problems.` |
| `preview.ts`                  | Parse & Stage preview: counts, per-account balance check, Budget Mode summary, warnings. Writes nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `commit.ts`                   | `commitNormalizedImport`: creates the Budget and every row in one transaction, then checks every account balance against the IR. Any error rolls everything back.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `migration-import-service.ts` | `stageMigrationImport` (adapter + validation) shared by the preview and the commit, plus the HTTP helper the routes use.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Routes: `POST /api/budgets/import/preview` (writes nothing) and
`POST /api/budgets/import` (commit, `201` with the new Budget's id). Both take
`{ source, contents }`; the commit also takes `name`. The wizard is at
`/budgets/import`.

## Adding a source (YNAB, Monarch)

1. Write `sources/<source>.ts` exporting a `MigrationSourceAdapter`. Parse the
   file and map it into `NormalizedBudgetImport`: pick a `ref` per row (the
   source's own ids are fine), fill every field, and set `sourceBalance` on an
   account when the source reports one, so the preview can check it. Return
   `{ ok: false, errors }` for files you can't read, and warnings for anything
   you drop or change.
2. Register it in `sources/index.ts` and set its entry in `MIGRATION_SOURCES`
   (`lib/contracts/migration.ts`) to `available`.
3. Test the adapter through `MigrationImportService` with a fixture file.

A new validation rule is tested on the IR itself: add failing rows to
`__tests__/lib/migration-validate.test.ts`, building the input with
`makeNormalizedImport` from `__tests__/lib/normalized-import-builder.ts`
(`makeNormalizedImport({ mode: "forecast", categoryGroups: [...] })`). The
builder returns the full `NormalizedBudgetImport`, so adding a required IR
field is a type error there until the field gets a default. Keep an end-to-end
case through `MigrationImportService` only where the adapter's mapping is part
of the behavior.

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

The OpenBudget JSON adapter keeps the backup's own **Budget Mode** (ADR-0001)
and the wizard offers no mode choice. A source that needs one (a Budget Mode
override, or binary input such as a YNAB export ZIP, since `contents` is text
today) widens `parse` and the request with it; the commit stays unchanged.

## OpenBudget JSON backups

`sources/openbudget-json.ts` reads `formatVersion` 2 to 5 files written by
`ExportService.exportBackup`. A `formatVersion` above `BACKUP_FORMAT_VERSION`, or a top-level section
it doesn't know, blocks the import with the "newer version of OpenBudget"
message, so no section is silently dropped.

Some backup section names differ from the IR's: `groups` becomes
`categoryGroups`, `monthlyBudgets` becomes `assignments`, `splits` nest into
`transactions[].splits`, and `transactionTags` / `transactionSplitTags` become
the `tagRefs` of their transaction or split line. A row's `id` / `*Id` fields
become `ref` / `*Ref`. The mapping lives in `sources/openbudget-json.ts`, so
read it before guessing an IR key from a backup key (or the reverse).

`formatVersion` is the only compatibility signal; the adapter doesn't compare
`appVersion`. Inside a row, fields it doesn't know are ignored and an enum value
it doesn't know reports a damaged backup, so **any change to a section's fields
or to an enum's values bumps `BACKUP_FORMAT_VERSION`** (`lib/contracts/export.ts`).
A bump must keep earlier `formatVersion` files restorable: teach the adapter the
new field or value, and keep a branch for each older version.

| `formatVersion` | Written by                                     | Adds                                                                                                        |
| --------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 2               | OpenBudget 0.7–0.13                            | The versioned envelope and the core ledger                                                                  |
| 3               | OpenBudget 0.14+                               | Forecast planning: `forecastPlanEntries`, `forecastRolloverMoves`, `forecastRolloverResets`                 |
| 4               | The release that includes this change          | Target Snoozes: `targetSnoozes`                                                                             |
| 5               | The release that includes the schedule restore | Posting history and Account Balance Snapshots: `scheduledTransactionOccurrences`, `accountBalanceSnapshots` |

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

Restore applies the app's Target rules, not copies of them.
`isAcceptedTargetDefinition` (`lib/planning/target-definition.ts`) runs a
stored Target through `upsertTargetInput`, and `TargetService` shares the
`checksStartMonth`, `startsAfterDueMonth` and `canFundCardPayoff` predicates
(`lib/contracts/planning.ts`) with it. A backup with Targets or Target
Snoozes in a Forecast Budget is refused. A card payoff Target whose Category no
longer pays a credit card is the one case the app itself leaves behind, so
restore drops it and its Snoozes with a warning.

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
`scheduledTransactionId`. Occurrences restore after transactions, since a
linked one refers to a transaction. The posting history is what stops the lazy catch-up
(`ScheduledTransactionService.catchUp`) from posting an occurrence that already
posted. A file older than the posting history restores its schedules with an
empty one and the preview warns that nothing is recorded as posted. **Account
Balance Snapshots** (`accountBalanceSnapshots`) restore per account and day,
with their `createdAt`. A schedule section row
whose parent is missing blocks the import rather than being dropped.
