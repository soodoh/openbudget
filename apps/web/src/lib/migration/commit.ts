import { eq, inArray, max, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import type * as schema from "@/db/schema";
import {
	accountBalanceSnapshot,
	category,
	categoryGroup,
	financialAccount,
	focusedView,
	focusedViewCategory,
	forecastPlanEntry,
	forecastRolloverMove,
	forecastRolloverReset,
	importMapping,
	investmentHolding,
	investmentTransaction,
	loanAccountProfile,
	monthlyBudget,
	payee,
	scheduledTransaction,
	scheduledTransactionOccurrence,
	scheduledTransactionSplit,
	scheduledTransactionSplitTag,
	scheduledTransactionTag,
	syncedTransactionTombstone,
	tag,
	target,
	targetSnooze,
	transaction,
	transactionRule,
	transactionSplit,
	transactionSplitTag,
	transactionTag,
} from "@/db/schema";
import {
	DEFAULT_CASH_SETTLEMENT_BALANCE,
	DEFAULT_INVESTMENT_VALUATION_MODE,
} from "@/lib/contracts/common";
import { createHoldingInputSchema } from "@/lib/contracts/investments";
import { DEFAULT_AUTO_INTEREST_ENABLED } from "@/lib/contracts/loans";
import type { MigrationCommitResult } from "@/lib/contracts/migration";
import { generateId } from "@/lib/id";
import { normalizeDecimalString } from "@/lib/investments/decimal";
import { budgetValuationDate } from "@/lib/market-data/budget-valuation-date";
import { insertBudget } from "@/lib/services/budget-service";
import { planTargetColumnValues } from "@/lib/services/forecast-plan-store";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	mapRuleReferences,
	scrubRuleUserReferences,
	withoutRemovedMemberWarningsForRule,
} from "@/lib/transaction-rule-references";
import {
	type NormalizedBudgetImport,
	type NormalizedPlanTarget,
	resolvePlanTarget,
} from "./normalized-import";
import { importedBalances, validateNormalizedImport } from "./validate";

type Db = BunSQLiteDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Rows per multi-row INSERT, well under SQLite's bound-variable limit. */
const INSERT_CHUNK = 200;

export class MigrationCommitError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MigrationCommitError";
	}
}

function insertAll<T extends SQLiteTable>(
	tx: Tx,
	table: T,
	rows: Array<T["$inferInsert"]>,
): void {
	for (let i = 0; i < rows.length; i += INSERT_CHUNK)
		tx.insert(table)
			.values(rows.slice(i, i + INSERT_CHUNK))
			.run();
}

/** Fresh ids for every ref, so no source id reaches the database. */
function freshIds(rows: Array<{ ref: string }>): Map<string, string> {
	return new Map(rows.map(({ ref }) => [ref, generateId()]));
}

function resolver(ids: ReadonlyMap<string, string>, kind: string) {
	return (ref: string): string => {
		const id = ids.get(ref);
		if (id === undefined)
			throw new MigrationCommitError(`Unresolved ${kind} reference ${ref}`);
		return id;
	};
}

function optional(resolve: (ref: string) => string) {
	return (ref: string | null): string | null =>
		ref === null ? null : resolve(ref);
}

/**
 * Dates each imported closed account by its last activity: the later of its
 * last ledger entry and last Account Balance Snapshot. With neither, it was
 * last updated by this import, so it takes today in the Budget's timezone.
 */
function dateClosedAccounts(
	tx: DbExecutor,
	budgetId: string,
	accountIds: string[],
): void {
	if (accountIds.length === 0) return;
	const today = budgetValuationDate(tx, budgetId, new Date());
	for (const id of accountIds) {
		const entry = tx
			.select({ day: max(transaction.date) })
			.from(transaction)
			.where(eq(transaction.accountId, id))
			.get();
		const snapshot = tx
			.select({ day: max(accountBalanceSnapshot.date) })
			.from(accountBalanceSnapshot)
			.where(eq(accountBalanceSnapshot.accountId, id))
			.get();
		const days = [entry?.day, snapshot?.day].filter((day) => day != null);
		tx.update(financialAccount)
			.set({ closedDate: days.sort().at(-1) ?? today })
			.where(eq(financialAccount.id, id))
			.run();
	}
}

/**
 * Writes a validated import into a brand-new **Budget** owned only by
 * `userId`, inside one SQLite transaction. Any error (an invalid IR, a
 * constraint, a balance that doesn't match) rolls the whole import back, so
 * no partial Budget is ever left behind. Source-independent: every adapter's
 * IR goes through here unchanged.
 */
export function commitNormalizedImport(
	db: Db,
	userId: string,
	data: NormalizedBudgetImport,
	options: { name: string },
): MigrationCommitResult {
	const problems = validateNormalizedImport(data);
	if (problems.length > 0) throw new MigrationCommitError(problems[0]);

	return db.transaction(
		(tx) => {
			const { budget: settings } = data;
			const created = insertBudget(tx, userId, {
				name: options.name,
				currency: settings.currency,
				mode: settings.mode,
				timezone: settings.timezone,
				referenceMonthlyIncome: settings.referenceMonthlyIncome,
				forecastLayout: settings.forecastLayout,
				flexLayoutInitialized: settings.flexLayoutInitialized,
				...settings.flexBudgetRollover,
			});
			const budgetId = created.id;
			const today = budgetValuationDate(tx, budgetId, new Date());

			const accountIds = freshIds(data.accounts);
			const groupIds = freshIds(data.categoryGroups);
			const categoryIds = freshIds(data.categories);
			const holdingIds = freshIds(data.investmentHoldings);
			const payeeIds = freshIds(data.payees);
			const tagIds = freshIds(data.tags);
			const transactionIds = freshIds(data.transactions);
			const splitIds = freshIds(data.transactions.flatMap((t) => t.splits));
			const scheduleIds = freshIds(data.scheduledTransactions);
			const scheduleSplitIds = freshIds(
				data.scheduledTransactions.flatMap((s) => s.splits),
			);
			const accountId = resolver(accountIds, "account");
			const groupId = resolver(groupIds, "Category Group");
			const categoryId = resolver(categoryIds, "Category");
			const holdingId = resolver(holdingIds, "Holding");
			const payeeId = resolver(payeeIds, "Payee");
			const tagId = resolver(tagIds, "Tag");
			const transactionId = resolver(transactionIds, "transaction");
			const splitId = resolver(splitIds, "split line");
			const scheduleId = resolver(scheduleIds, "Scheduled Transaction");
			const scheduleSplitId = resolver(
				scheduleSplitIds,
				"Scheduled Transaction split line",
			);

			insertAll(
				tx,
				financialAccount,
				data.accounts.map((account) => ({
					id: accountId(account.ref),
					budgetId,
					name: account.name,
					type: account.type,
					onBudget: account.onBudget,
					closed: account.closed,
					notes: account.notes,
					valuationMode:
						account.valuationMode ?? DEFAULT_INVESTMENT_VALUATION_MODE,
					cashSettlementBalance:
						account.cashSettlementBalance ?? DEFAULT_CASH_SETTLEMENT_BALANCE,
					// Validation left both terms or neither.
					cardAprBasisPoints: account.cardTerms?.aprBasisPoints,
					cardMinimumPayment: account.cardTerms?.minimumPayment,
					sortOrder: account.sortOrder,
				})),
			);
			insertAll(
				tx,
				categoryGroup,
				data.categoryGroups.map((group) => ({
					id: groupId(group.ref),
					budgetId,
					name: group.name,
					kind: group.kind,
					sortOrder: group.sortOrder,
					isHidden: group.isHidden,
					budgetingScope: group.budgetingScope,
					flexBucket: group.flexBucket,
					...group.rollover,
				})),
			);
			insertAll(
				tx,
				category,
				data.categories.map((cat) => ({
					id: categoryId(cat.ref),
					groupId: groupId(cat.groupRef),
					name: cat.name,
					sortOrder: cat.sortOrder,
					isHidden: cat.isHidden,
					notes: cat.notes,
					flexBucket: cat.flexBucket,
					linkedAccountId: optional(accountId)(cat.linkedAccountRef),
					...cat.rollover,
				})),
			);
			// After Categories: a loan points at its Paired Category.
			insertAll(
				tx,
				loanAccountProfile,
				data.accounts.flatMap(
					({ ref, loanTerms, autoInterest, pairedCategoryRef = null }) =>
						loanTerms
							? [
									{
										accountId: accountId(ref),
										...loanTerms,
										autoInterestEnabled:
											autoInterest?.enabled ?? DEFAULT_AUTO_INTEREST_ENABLED,
										interestStartsAfter: autoInterest?.startsAfter ?? today,
										lastInterestPostedMonth: autoInterest?.lastPostedMonth,
										pairedCategoryId: optional(categoryId)(pairedCategoryRef),
									},
								]
							: [],
				),
			);
			insertAll(
				tx,
				payee,
				data.payees.map((p) => ({
					id: payeeId(p.ref),
					budgetId,
					name: p.name,
					autoCategoryId: optional(categoryId)(p.autoCategoryRef),
					autoCategoryMode: p.autoCategoryMode,
					isHidden: p.isHidden,
				})),
			);
			insertAll(
				tx,
				tag,
				data.tags.map((t) => ({
					id: tagId(t.ref),
					budgetId,
					name: t.name,
					color: t.color,
					isArchived: t.isArchived,
					sortOrder: t.sortOrder,
				})),
			);

			// Before transactions: a posted transaction points at its schedule.
			insertAll(
				tx,
				scheduledTransaction,
				data.scheduledTransactions.map((s) => ({
					id: scheduleId(s.ref),
					accountId: accountId(s.accountRef),
					transferAccountId: optional(accountId)(s.transferAccountRef),
					frequency: s.frequency,
					intervalDays: s.intervalDays,
					nextDate: s.nextDate,
					endDate: s.endDate,
					anchorDay: s.anchorDay,
					autoPost: s.autoPost,
					status: s.status,
					amount: s.amount,
					payeeId: optional(payeeId)(s.payeeRef),
					categoryId: optional(categoryId)(s.categoryRef),
					memo: s.memo,
					...(s.createdAt ? { createdAt: s.createdAt } : {}),
				})),
			);
			insertAll(
				tx,
				scheduledTransactionTag,
				data.scheduledTransactions.flatMap((s) =>
					[...new Set(s.tagRefs)].map((ref) => ({
						scheduledTransactionId: scheduleId(s.ref),
						tagId: tagId(ref),
					})),
				),
			);
			const scheduleLines = data.scheduledTransactions.flatMap((s) =>
				s.splits.map((line) => ({ parentRef: s.ref, line })),
			);
			insertAll(
				tx,
				scheduledTransactionSplit,
				scheduleLines.map(({ parentRef, line }) => ({
					id: scheduleSplitId(line.ref),
					scheduledTransactionId: scheduleId(parentRef),
					categoryId: optional(categoryId)(line.categoryRef),
					payeeId: optional(payeeId)(line.payeeRef),
					transferAccountId: optional(accountId)(line.transferAccountRef),
					amount: line.amount,
					memo: line.memo,
				})),
			);
			insertAll(
				tx,
				scheduledTransactionSplitTag,
				scheduleLines.flatMap(({ line }) =>
					[...new Set(line.tagRefs)].map((ref) => ({
						splitId: scheduleSplitId(line.ref),
						tagId: tagId(ref),
					})),
				),
			);
			insertAll(
				tx,
				investmentHolding,
				data.investmentHoldings.map((holding) => {
					// Write what validation accepted: trimmed, upper-cased and
					// normalized, as the Holding service stores it.
					const parsed = createHoldingInputSchema.parse(holding);
					return {
						id: holdingId(holding.ref),
						accountId: accountId(holding.accountRef),
						symbol: parsed.symbol ?? null,
						name: parsed.name,
						assetClass: parsed.assetClass,
						quantity: normalizeDecimalString(parsed.quantity),
						averageCostBasis: parsed.averageCostBasis,
						quoteCurrency: parsed.quoteCurrency ?? holding.quoteCurrency,
						pricingSource: holding.pricingSource,
						manualPrice: parsed.manualPrice ?? null,
						externalHoldingId: parsed.externalHoldingId ?? null,
					};
				}),
			);
			// After Holdings: an entry points at one. The Holdings and cash
			// settlement balances already include what these entries did.
			insertAll(
				tx,
				investmentTransaction,
				data.investmentTransactions.map((entry) => ({
					id: generateId(),
					accountId: accountId(entry.accountRef),
					holdingId: optional(holdingId)(entry.holdingRef),
					date: entry.date,
					kind: entry.kind,
					quantity: normalizeDecimalString(entry.quantity),
					unitPrice: entry.unitPrice,
					totalAmount: entry.totalAmount,
					fees: entry.fees,
					currency: entry.currency,
					memo: entry.memo,
					...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
				})),
			);
			insertAll(
				tx,
				accountBalanceSnapshot,
				data.balanceSnapshots.map((snapshot) => ({
					id: generateId(),
					accountId: accountId(snapshot.accountRef),
					date: snapshot.date,
					balance: snapshot.balance,
					source: snapshot.source,
					...(snapshot.createdAt ? { createdAt: snapshot.createdAt } : {}),
				})),
			);

			const ledgerRows = data.transactions.map(
				(t): typeof transaction.$inferInsert => ({
					id: transactionId(t.ref),
					accountId: accountId(t.accountRef),
					date: t.date,
					amount: t.amount,
					payeeId: optional(payeeId)(t.payeeRef),
					categoryId: optional(categoryId)(t.categoryRef),
					memo: t.memo,
					originalStatement: t.originalStatement,
					cleared: t.cleared,
					reconciled: t.reconciled,
					transferTransactionId: optional(transactionId)(t.transferRef),
					scheduledTransactionId: optional(scheduleId)(t.scheduleRef),
					reviewStatus: t.reviewStatus,
					reviewNote: t.reviewNote,
					importId: t.importId,
					externalTransactionId: t.externalTransactionId,
					entryKind: t.entryKind,
					isHidden: t.isHidden,
					matchState: t.matchState,
					matchedPreviousSnapshot: t.matchedPreviousSnapshot,
					transferPairSnapshot: t.transferPairSnapshot && {
						categoryId: optional(categoryId)(
							t.transferPairSnapshot.categoryRef,
						),
					},
					transferPairUnlinked: t.transferPairUnlinked,
					...(t.createdAt ? { createdAt: t.createdAt } : {}),
				}),
			);
			insertAll(tx, transaction, ledgerRows);
			// After transactions and snapshots, which date the closed accounts.
			dateClosedAccounts(
				tx,
				budgetId,
				data.accounts
					.filter(({ closed }) => closed)
					.map(({ ref }) => accountId(ref)),
			);
			// After transactions: a linked occurrence points at one.
			insertAll(
				tx,
				scheduledTransactionOccurrence,
				data.scheduledTransactions.flatMap((s) =>
					s.occurrences.map((occurrence) => ({
						scheduledTransactionId: scheduleId(s.ref),
						occurrenceDate: occurrence.date,
						status: occurrence.status,
						linkedTransactionId: optional(transactionId)(
							occurrence.linkedTransactionRef,
						),
					})),
				),
			);
			insertAll(
				tx,
				transactionTag,
				data.transactions.flatMap((t) =>
					[...new Set(t.tagRefs)].map((ref) => ({
						transactionId: transactionId(t.ref),
						tagId: tagId(ref),
					})),
				),
			);
			const splits = data.transactions.flatMap((t) =>
				t.splits.map((line) => ({ parentRef: t.ref, line })),
			);
			insertAll(
				tx,
				transactionSplit,
				splits.map(({ parentRef, line }) => ({
					id: splitId(line.ref),
					transactionId: transactionId(parentRef),
					categoryId: optional(categoryId)(line.categoryRef),
					payeeId: optional(payeeId)(line.payeeRef),
					transferTransactionId: optional(transactionId)(line.transferRef),
					amount: line.amount,
					memo: line.memo,
				})),
			);
			insertAll(
				tx,
				transactionSplitTag,
				splits.flatMap(({ line }) =>
					[...new Set(line.tagRefs)].map((ref) => ({
						splitId: splitId(line.ref),
						tagId: tagId(ref),
					})),
				),
			);

			insertAll(
				tx,
				monthlyBudget,
				data.assignments.map((a) => ({
					id: generateId(),
					categoryId: categoryId(a.categoryRef),
					month: a.month,
					assigned: a.assigned,
				})),
			);

			// A plan target's key embeds its Category or group id, so it is
			// rebuilt from the new ids rather than copied.
			const planTarget = (target: NormalizedPlanTarget) =>
				planTargetColumnValues(
					resolvePlanTarget(target, { category: categoryId, group: groupId }),
				);
			insertAll(
				tx,
				forecastPlanEntry,
				data.plannedEntries.map((entry) => ({
					id: generateId(),
					budgetId,
					...planTarget(entry.target),
					entryKind: entry.entryKind,
					month: entry.month,
					amount: entry.amount,
				})),
			);
			insertAll(
				tx,
				forecastRolloverMove,
				data.rolloverMoves.map((move) => {
					const from = planTarget(move.from);
					const to = planTarget(move.to);
					return {
						id: generateId(),
						budgetId,
						fromTargetKind: from.targetKind,
						fromTargetKey: from.targetKey,
						fromCategoryId: from.categoryId,
						fromCategoryGroupId: from.categoryGroupId,
						toTargetKind: to.targetKind,
						toTargetKey: to.targetKey,
						toCategoryId: to.categoryId,
						toCategoryGroupId: to.categoryGroupId,
						month: move.month,
						amount: move.amount,
					};
				}),
			);
			insertAll(
				tx,
				forecastRolloverReset,
				data.rolloverResets.map((reset) => ({
					id: generateId(),
					budgetId,
					...planTarget(reset.target),
					month: reset.month,
					balance: reset.balance,
				})),
			);
			insertAll(
				tx,
				target,
				data.targets.map(({ categoryRef, ...definition }) => ({
					id: generateId(),
					categoryId: categoryId(categoryRef),
					...definition,
				})),
			);
			insertAll(
				tx,
				targetSnooze,
				data.targetSnoozes.map((snooze) => ({
					id: generateId(),
					categoryId: categoryId(snooze.categoryRef),
					month: snooze.month,
				})),
			);
			insertAll(
				tx,
				syncedTransactionTombstone,
				data.syncedTransactionTombstones.map((t) => ({
					id: generateId(),
					accountId: accountId(t.accountRef),
					provider: t.provider,
					externalTransactionId: t.externalTransactionId,
				})),
			);

			// A rule names its Payees, Categories, Tags and Accounts by id inside
			// JSON, so each is mapped to the new row. User references (such as a
			// Reviewer) belong to the source, so they become Anyone and any
			// removed-member warning is stripped.
			const restoredIdByKind = {
				payee: payeeId,
				category: categoryId,
				tag: tagId,
				account: accountId,
				// A backup has no Goals, so its adapter already unlinked them.
				goal: () => null,
				reviewer: () => null,
				memberAttribution: () => null,
			};
			insertAll(
				tx,
				transactionRule,
				data.transactionRules
					.flatMap((rule) => {
						const scrubbed = scrubRuleUserReferences(rule);
						return scrubbed ? [scrubbed] : [];
					})
					.map((rule, priority) => {
						const mapped = mapRuleReferences(rule, ({ kind, id }) =>
							restoredIdByKind[kind](id),
						);
						return {
							id: generateId(),
							budgetId,
							name: rule.name,
							priority,
							enabled: rule.enabled,
							stopProcessing: rule.stopProcessing,
							...mapped,
							...withoutRemovedMemberWarningsForRule(rule, mapped),
						};
					}),
			);
			const views = data.focusedViews.map((view, sortOrder) => ({
				id: generateId(),
				sortOrder,
				view,
			}));
			insertAll(
				tx,
				focusedView,
				views.map(({ id, sortOrder, view }) => ({
					id,
					budgetId,
					name: view.name,
					sortOrder,
				})),
			);
			insertAll(
				tx,
				focusedViewCategory,
				views.flatMap(({ id, view }) =>
					[...new Set(view.categoryRefs)].map((ref) => ({
						focusedViewId: id,
						categoryId: categoryId(ref),
					})),
				),
			);
			insertAll(
				tx,
				importMapping,
				data.importMappings.map((mapping) => ({
					id: generateId(),
					budgetId,
					name: mapping.name,
					fileType: mapping.fileType,
					columnMap: mapping.columnMap,
				})),
			);

			requireMatchingBalances(tx, data, accountIds);
			return { id: budgetId, name: created.name, mode: created.mode };
		},
		{ behavior: "immediate" },
	);
}

/** The written ledger must hold exactly the balances the preview showed. */
function requireMatchingBalances(
	tx: Tx,
	data: NormalizedBudgetImport,
	accountIds: ReadonlyMap<string, string>,
): void {
	if (accountIds.size === 0) return;
	const written = new Map(
		tx
			.select({
				accountId: transaction.accountId,
				balance: sql<number>`coalesce(sum(${transaction.amount}), 0)`,
			})
			.from(transaction)
			.where(inArray(transaction.accountId, [...accountIds.values()]))
			.groupBy(transaction.accountId)
			.all()
			.map(({ accountId, balance }) => [accountId, balance]),
	);
	for (const [ref, { balance }] of importedBalances(data)) {
		const id = accountIds.get(ref);
		if (id === undefined || (written.get(id) ?? 0) !== balance)
			throw new MigrationCommitError(
				"An imported account balance doesn't match the preview",
			);
	}
}
