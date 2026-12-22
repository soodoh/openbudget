import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import {
	accountBalanceSnapshot,
	budget,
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
import type { TransactionMatchSnapshot } from "@/lib/contracts/bank-sync";
import {
	COLLABORATION_SETTING_KEYS,
	isValidMonth,
} from "@/lib/contracts/common";
import {
	BACKUP_FORMAT_VERSION,
	EXPORTS_DISABLED_MESSAGE,
} from "@/lib/contracts/export";
import { getMinorUnitExponent } from "@/lib/currency";
import { UserSettingsService } from "@/lib/services/user-settings-service";
import { scrubRuleUserReferences } from "@/lib/transaction-rule-references";
import { version as appVersion } from "../../../package.json";
import type { TargetType } from "../contracts/common";
import { toTargetSpec } from "../planning/target-definition";
import { ServiceError } from "./payee-service";
import { splitLineOrder } from "./split-lines";

type Db = BunSQLiteDatabase<typeof schema>;

export class ExportServiceError extends ServiceError {
	constructor(status: ServiceError["status"], message: string) {
		super(status, message);
		this.name = "ExportServiceError";
	}
}

type ExportedTarget = typeof target.$inferSelect & { type: TargetType | null };

/**
 * Delta Sync state (ADR-0008) belongs to this instance, not to the Budget's
 * data, so exports leave it out.
 */
type SyncState = "revision" | "minRetainedRevision" | "updatedRevision";
type WithoutSyncState<T> = Omit<T, SyncState>;

function withoutSyncState<T extends object>(row: T): WithoutSyncState<T> {
	const {
		revision: _revision,
		minRetainedRevision: _minRetained,
		updatedRevision: _updated,
		...data
	} = row as T & Partial<Record<SyncState, number>>;
	return data;
}

/**
 * Columns that tie a row to the source instance's users or Bank Connections.
 * A backup is portable, so they are removed from the rows that carry them.
 * Bank Sync history (external ids, match and pair snapshots) is kept: the app
 * still reads it after a restore. Add a column here to drop it; the types and
 * the removal both follow this list.
 */
const DROPPED_BUDGET_COLUMNS = [
	"createdBy",
	// Household collaboration settings: restored Budgets start from the defaults.
	...COLLABORATION_SETTING_KEYS,
] as const;
/** Member Attribution names a user of this instance, so a backup leaves it out. */
const DROPPED_ACCOUNT_COLUMNS = ["attributedUserId", "closedDate"] as const;
/** A backup has no Goals, so it can't hold links to them either. */
const GOAL_LINK_COLUMNS = ["goalId", "goalLinkKind"] as const;
const DROPPED_TRANSACTION_COLUMNS = [
	"reviewerId",
	"bankConnectionId",
	"attributedUserId",
	...GOAL_LINK_COLUMNS,
] as const;
const DROPPED_SPLIT_COLUMNS = [
	"attributedUserId",
	...GOAL_LINK_COLUMNS,
] as const;

type BackupBudget = WithoutSyncState<
	Omit<typeof budget.$inferSelect, (typeof DROPPED_BUDGET_COLUMNS)[number]>
>;
type BackupAccount = WithoutSyncState<
	Omit<
		typeof financialAccount.$inferSelect,
		(typeof DROPPED_ACCOUNT_COLUMNS)[number]
	>
>;
type BackupSplit = Omit<
	typeof transactionSplit.$inferSelect,
	(typeof DROPPED_SPLIT_COLUMNS)[number]
>;
/** The match snapshot without its Reviewer, a user of this instance. */
type BackupMatchSnapshot = {
	previous: Omit<TransactionMatchSnapshot["previous"], "reviewerId">;
	imported: TransactionMatchSnapshot["imported"];
};
type BackupTransaction = WithoutSyncState<
	Omit<
		typeof transaction.$inferSelect,
		(typeof DROPPED_TRANSACTION_COLUMNS)[number] | "matchedPreviousSnapshot"
	>
> & { matchedPreviousSnapshot: BackupMatchSnapshot | null };

/** The versioned, portable, metadata-only JSON backup. */
export interface BudgetBackup {
	formatVersion: typeof BACKUP_FORMAT_VERSION;
	exportedAt: string;
	appVersion: string;
	budget: BackupBudget;
	accounts: BackupAccount[];
	accountBalanceSnapshots: Array<typeof accountBalanceSnapshot.$inferSelect>;
	/** Investment Account **Holdings**: the positions behind a Holdings-mode balance. */
	investmentHoldings: Array<typeof investmentHolding.$inferSelect>;
	/** Off-budget **Investment Transactions**; `holdingId` is null once deleted. */
	investmentTransactions: Array<typeof investmentTransaction.$inferSelect>;
	/** The terms of every **Loan Account**, one row each. */
	loanAccountProfiles: Array<typeof loanAccountProfile.$inferSelect>;
	groups: Array<WithoutSyncState<typeof categoryGroup.$inferSelect>>;
	categories: Array<WithoutSyncState<typeof category.$inferSelect>>;
	targets: Array<WithoutSyncState<ExportedTarget>>;
	targetSnoozes: Array<typeof targetSnooze.$inferSelect>;
	payees: Array<WithoutSyncState<typeof payee.$inferSelect>>;
	tags: Array<WithoutSyncState<typeof tag.$inferSelect>>;
	transactions: BackupTransaction[];
	transactionTags: Array<typeof transactionTag.$inferSelect>;
	splits: BackupSplit[];
	transactionSplitTags: Array<typeof transactionSplitTag.$inferSelect>;
	scheduledTransactions: Array<
		WithoutSyncState<typeof scheduledTransaction.$inferSelect>
	>;
	/** Which occurrence dates each schedule already posted. */
	scheduledTransactionOccurrences: Array<
		typeof scheduledTransactionOccurrence.$inferSelect
	>;
	scheduledTransactionTags: Array<typeof scheduledTransactionTag.$inferSelect>;
	scheduledTransactionSplits: Array<
		typeof scheduledTransactionSplit.$inferSelect
	>;
	scheduledTransactionSplitTags: Array<
		typeof scheduledTransactionSplitTag.$inferSelect
	>;
	monthlyBudgets: Array<WithoutSyncState<typeof monthlyBudget.$inferSelect>>;
	/** Forecast Mode **Planned** entries (Categories, groups, Flex Budget). */
	forecastPlanEntries: Array<
		WithoutSyncState<typeof forecastPlanEntry.$inferSelect>
	>;
	forecastRolloverMoves: Array<typeof forecastRolloverMove.$inferSelect>;
	forecastRolloverResets: Array<typeof forecastRolloverReset.$inferSelect>;
	syncedTransactionTombstones: Array<
		typeof syncedTransactionTombstone.$inferSelect
	>;
	/** In cascade order (`priority`), without Reviewers (see `scrubRule`). */
	transactionRules: Array<typeof transactionRule.$inferSelect>;
	/** Saved Focused Views, in their `sortOrder`. */
	focusedViews: Array<typeof focusedView.$inferSelect>;
	focusedViewCategories: Array<typeof focusedViewCategory.$inferSelect>;
	/** Saved CSV/OFX column mappings; they name file columns, not rows. */
	importMappings: Array<typeof importMapping.$inferSelect>;
}

function withoutColumns<T extends object, K extends keyof T>(
	row: T,
	columns: readonly K[],
): Omit<T, K> {
	const copy = { ...row };
	for (const column of columns) {
		delete copy[column];
	}
	return copy;
}

function scrubBudget(row: typeof budget.$inferSelect): BackupBudget {
	return withoutSyncState(withoutColumns(row, DROPPED_BUDGET_COLUMNS));
}

function scrubTransaction(
	row: typeof transaction.$inferSelect,
): BackupTransaction {
	const { matchedPreviousSnapshot: match, ...rest } = withoutSyncState(
		withoutColumns(row, DROPPED_TRANSACTION_COLUMNS),
	);
	return {
		...rest,
		matchedPreviousSnapshot: match && {
			...match,
			previous: withoutColumns(match.previous, ["reviewerId"]),
		},
	};
}

/**
 * A rule's user references (Reviewer and Member Attribution) belong to the
 * source instance: Reviewers become Anyone, Member Attribution actions/lines
 * become Shared, widened multi-condition rules are turned off, rules whose
 * criteria matched only on Member Attribution (or were already emptied by
 * member removal) are omitted, and removed-member warnings are stripped.
 */
function scrubRules(
	rows: readonly (typeof transactionRule.$inferSelect)[],
): Array<typeof transactionRule.$inferSelect> {
	return rows.flatMap((row) => {
		const scrubbed = scrubRuleUserReferences(row);
		return scrubbed ? [scrubbed] : [];
	});
}

const FORMULA_TRIGGER_RE = /^[=+\-@\t\r\n]/;

export function neutralizeFormulaInjection(value: string): string {
	if (FORMULA_TRIGGER_RE.test(value)) {
		return `'${value}`;
	}
	return value;
}

/** What separates the cells of a row: CSV's comma or TSV's tab. */
export type CellDelimiter = "," | "\t";

/** Quotes a cell that would otherwise shift columns or rows. */
function quoteCell(value: string, delimiter: CellDelimiter): string {
	if (
		value.includes(delimiter) ||
		value.includes('"') ||
		value.includes("\n") ||
		value.includes("\r")
	) {
		return `"${value.replace(/"/g, '""')}"`;
	}
	return value;
}

/** A text cell that no spreadsheet evaluates or splits. */
export function formatTextCell(
	value: string | null | undefined,
	delimiter: CellDelimiter,
): string {
	if (value === null || value === undefined || value.length === 0) {
		return "";
	}
	return quoteCell(neutralizeFormulaInjection(value), delimiter);
}

export function formatCsvTextCell(value: string | null | undefined): string {
	return formatTextCell(value, ",");
}

export function formatCsvNumericCell(value: string): string {
	if (value.length === 0) return "";
	return quoteCell(value, ",");
}

export function formatMinorUnitsForCsv(
	amount: number,
	currencyCode: string,
): string {
	if (!Number.isSafeInteger(amount)) {
		// A broken invariant, not a client error. It is a plain Error because
		// ServiceError has no 500 status; /api/v1 answers it as internal_error.
		throw new Error(`Amount must be a safe integer in minor units: ${amount}`);
	}
	const exponent = getMinorUnitExponent(currencyCode);
	const negative = amount < 0;
	const digits = Math.abs(amount).toString();

	if (exponent === 0) {
		return negative ? `-${digits}` : digits;
	}

	const padded = digits.padStart(exponent + 1, "0");
	const whole = padded.slice(0, padded.length - exponent);
	const fraction = padded.slice(padded.length - exponent);
	return negative ? `-${whole}.${fraction}` : `${whole}.${fraction}`;
}

function chunkArray<T>(items: T[], size = 500): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		chunks.push(items.slice(i, i + size));
	}
	return chunks;
}

function appendRows<T>(target: T[], rows: T[]): void {
	for (const row of rows) {
		target.push(row);
	}
}

export class ExportService {
	private db: Db;
	private userSettings: UserSettingsService;

	constructor(db: Db) {
		this.db = db;
		this.userSettings = new UserSettingsService(db);
	}

	/** Refuses every export while the user has Hide Amounts on. */
	requireExportsEnabled(userId: string): void {
		if (this.userSettings.getHideAmounts(userId)) {
			throw new ExportServiceError(403, EXPORTS_DISABLED_MESSAGE);
		}
	}

	private getBudgetOrThrow(budgetId: string): typeof budget.$inferSelect {
		const row = this.db
			.select()
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();
		if (!row) {
			throw new ExportServiceError(404, "Budget not found");
		}
		return row;
	}

	exportTransactionsCsv(budgetId: string, userId: string): string {
		this.requireExportsEnabled(userId);
		const budgetRow = this.getBudgetOrThrow(budgetId);

		const accounts = this.db
			.select()
			.from(financialAccount)
			.where(eq(financialAccount.budgetId, budgetId))
			.all();
		const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
		const accountIds = accounts.map((a) => a.id);

		const header =
			"Date,Account,Payee,Category,Memo,Outflow,Inflow,Cleared,Reconciled,Tags,Original Statement";
		if (accountIds.length === 0) {
			return header;
		}

		const payees = this.db
			.select()
			.from(payee)
			.where(eq(payee.budgetId, budgetId))
			.all();
		const payeeMap = new Map(payees.map((p) => [p.id, p.name]));

		const categories = this.db
			.select({ id: category.id, name: category.name })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(eq(categoryGroup.budgetId, budgetId))
			.all();
		const categoryMap = new Map(categories.map((c) => [c.id, c.name]));

		const txRows = this.db
			.select({
				id: transaction.id,
				accountId: transaction.accountId,
				date: transaction.date,
				amount: transaction.amount,
				payeeId: transaction.payeeId,
				categoryId: transaction.categoryId,
				memo: transaction.memo,
				originalStatement: transaction.originalStatement,
				cleared: transaction.cleared,
				reconciled: transaction.reconciled,
				createdAt: transaction.createdAt,
			})
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(transaction.accountId, financialAccount.id),
			)
			.where(eq(financialAccount.budgetId, budgetId))
			.orderBy(
				asc(transaction.date),
				asc(transaction.createdAt),
				asc(transaction.id),
			)
			.all();

		const splitTxIds = new Set<string>();
		const txTagsMap = new Map<string, string[]>();
		if (txRows.length > 0) {
			const splitRows = this.db
				.select({
					id: transactionSplit.id,
					transactionId: transactionSplit.transactionId,
				})
				.from(transactionSplit)
				.innerJoin(
					transaction,
					eq(transactionSplit.transactionId, transaction.id),
				)
				.innerJoin(
					financialAccount,
					eq(transaction.accountId, financialAccount.id),
				)
				.where(eq(financialAccount.budgetId, budgetId))
				.all();
			for (const s of splitRows) {
				splitTxIds.add(s.transactionId);
			}

			const budgetTags = this.db
				.select({
					id: tag.id,
					name: tag.name,
					sortOrder: tag.sortOrder,
				})
				.from(tag)
				.where(eq(tag.budgetId, budgetId))
				.orderBy(asc(tag.sortOrder), asc(sql`lower(${tag.name})`), asc(tag.id))
				.all();
			const tagOrder = new Map(budgetTags.map((t, index) => [t.id, index]));
			const tagNameById = new Map(budgetTags.map((t) => [t.id, t.name]));

			const txTagIdSets = new Map<string, Set<string>>();
			const addTagToTx = (txId: string, tagId: string) => {
				let set = txTagIdSets.get(txId);
				if (!set) {
					set = new Set<string>();
					txTagIdSets.set(txId, set);
				}
				set.add(tagId);
			};

			const txIds = txRows.map((t) => t.id);
			for (const chunk of chunkArray(txIds)) {
				const rows = this.db
					.select({
						transactionId: transactionTag.transactionId,
						tagId: transactionTag.tagId,
					})
					.from(transactionTag)
					.where(inArray(transactionTag.transactionId, chunk))
					.all();
				for (const row of rows) {
					addTagToTx(row.transactionId, row.tagId);
				}
			}

			const splitIdToTxId = new Map(
				splitRows.map((s) => [s.id, s.transactionId]),
			);
			const splitIds = splitRows.map((s) => s.id);
			for (const chunk of chunkArray(splitIds)) {
				const rows = this.db
					.select({
						splitId: transactionSplitTag.splitId,
						tagId: transactionSplitTag.tagId,
					})
					.from(transactionSplitTag)
					.where(inArray(transactionSplitTag.splitId, chunk))
					.all();
				for (const row of rows) {
					const parentTxId = splitIdToTxId.get(row.splitId);
					if (parentTxId) addTagToTx(parentTxId, row.tagId);
				}
			}

			for (const [txId, tagSet] of txTagIdSets) {
				const sortedNames = [...tagSet]
					.sort(
						(a, b) =>
							(tagOrder.get(a) ?? Number.MAX_SAFE_INTEGER) -
							(tagOrder.get(b) ?? Number.MAX_SAFE_INTEGER),
					)
					.map((id) => tagNameById.get(id))
					.filter((name): name is string => name !== undefined);
				txTagsMap.set(txId, sortedNames);
			}
		}

		const lines = [header];
		for (const tx of txRows) {
			const accountName = accountMap.get(tx.accountId) ?? "";
			const payeeName = tx.payeeId ? (payeeMap.get(tx.payeeId) ?? "") : "";
			const categoryName = tx.categoryId
				? (categoryMap.get(tx.categoryId) ?? "")
				: splitTxIds.has(tx.id)
					? "Split"
					: "";
			const outflow =
				tx.amount < 0
					? formatMinorUnitsForCsv(Math.abs(tx.amount), budgetRow.currency)
					: "";
			const inflow =
				tx.amount >= 0
					? formatMinorUnitsForCsv(tx.amount, budgetRow.currency)
					: "";
			const tagsCell = (txTagsMap.get(tx.id) ?? []).join(", ");

			const row = [
				formatCsvTextCell(tx.date),
				formatCsvTextCell(accountName),
				formatCsvTextCell(payeeName),
				formatCsvTextCell(categoryName),
				formatCsvTextCell(tx.memo),
				formatCsvNumericCell(outflow),
				formatCsvNumericCell(inflow),
				tx.cleared ? "true" : "false",
				tx.reconciled ? "true" : "false",
				formatCsvTextCell(tagsCell),
				formatCsvTextCell(tx.originalStatement),
			];
			lines.push(row.join(","));
		}

		return lines.join("\r\n");
	}

	exportAssignmentsCsv(
		budgetId: string,
		userId: string,
		month?: string,
	): string {
		this.requireExportsEnabled(userId);
		const budgetRow = this.getBudgetOrThrow(budgetId);
		if (month !== undefined && !isValidMonth(month)) {
			throw new ExportServiceError(400, "Invalid month (expected YYYY-MM)");
		}

		const conditions = [eq(categoryGroup.budgetId, budgetId)];
		if (month !== undefined) {
			conditions.push(eq(monthlyBudget.month, month));
		}

		const rows = this.db
			.select({
				groupName: categoryGroup.name,
				categoryName: category.name,
				month: monthlyBudget.month,
				assigned: monthlyBudget.assigned,
			})
			.from(monthlyBudget)
			.innerJoin(category, eq(monthlyBudget.categoryId, category.id))
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(and(...conditions))
			.orderBy(
				asc(monthlyBudget.month),
				asc(categoryGroup.sortOrder),
				asc(category.sortOrder),
			)
			.all();

		const lines = ["Group,Category,Month,Assigned"];
		for (const row of rows) {
			lines.push(
				[
					formatCsvTextCell(row.groupName),
					formatCsvTextCell(row.categoryName),
					formatCsvTextCell(row.month),
					formatCsvNumericCell(
						formatMinorUnitsForCsv(row.assigned, budgetRow.currency),
					),
				].join(","),
			);
		}

		return lines.join("\r\n");
	}

	exportBackup(budgetId: string, userId: string): BudgetBackup {
		this.requireExportsEnabled(userId);
		const budgetRow = this.getBudgetOrThrow(budgetId);

		const accounts = this.db
			.select()
			.from(financialAccount)
			.where(eq(financialAccount.budgetId, budgetId))
			.orderBy(asc(financialAccount.sortOrder), asc(financialAccount.name))
			.all();

		const groups = this.db
			.select()
			.from(categoryGroup)
			.where(eq(categoryGroup.budgetId, budgetId))
			.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.name))
			.all();

		const groupIds = groups.map((g) => g.id);
		const categories: Array<typeof category.$inferSelect> = [];
		for (const chunk of chunkArray(groupIds)) {
			appendRows(
				categories,
				this.db
					.select()
					.from(category)
					.where(inArray(category.groupId, chunk))
					.orderBy(asc(category.sortOrder), asc(category.name))
					.all(),
			);
		}

		const categoryIds = categories.map((c) => c.id);
		const targets: ExportedTarget[] = [];
		const targetSnoozes: Array<typeof targetSnooze.$inferSelect> = [];
		const monthlyBudgets: Array<typeof monthlyBudget.$inferSelect> = [];
		for (const chunk of chunkArray(categoryIds)) {
			appendRows(
				targets,
				this.db
					.select()
					.from(target)
					.where(inArray(target.categoryId, chunk))
					.all()
					.map((row) => ({ ...row, type: toTargetSpec(row).type })),
			);
			appendRows(
				targetSnoozes,
				this.db
					.select()
					.from(targetSnooze)
					.where(inArray(targetSnooze.categoryId, chunk))
					.orderBy(asc(targetSnooze.month))
					.all(),
			);
			appendRows(
				monthlyBudgets,
				this.db
					.select()
					.from(monthlyBudget)
					.where(inArray(monthlyBudget.categoryId, chunk))
					.orderBy(asc(monthlyBudget.month))
					.all(),
			);
		}

		const payees = this.db
			.select()
			.from(payee)
			.where(eq(payee.budgetId, budgetId))
			.orderBy(asc(payee.name))
			.all();

		const tags = this.db
			.select()
			.from(tag)
			.where(eq(tag.budgetId, budgetId))
			.orderBy(asc(tag.sortOrder), asc(sql`lower(${tag.name})`), asc(tag.id))
			.all();

		const accountIds = accounts.map((a) => a.id);
		const transactions: Array<typeof transaction.$inferSelect> = [];
		const scheduledTransactions: Array<
			typeof scheduledTransaction.$inferSelect
		> = [];
		for (const chunk of chunkArray(accountIds)) {
			appendRows(
				transactions,
				this.db
					.select()
					.from(transaction)
					.where(inArray(transaction.accountId, chunk))
					.orderBy(asc(transaction.date), asc(transaction.id))
					.all(),
			);
			appendRows(
				scheduledTransactions,
				this.db
					.select()
					.from(scheduledTransaction)
					.where(inArray(scheduledTransaction.accountId, chunk))
					.orderBy(asc(scheduledTransaction.nextDate))
					.all(),
			);
		}

		const txIds = transactions.map((t) => t.id);
		const splits: Array<typeof transactionSplit.$inferSelect> = [];
		const transactionTags: Array<typeof transactionTag.$inferSelect> = [];
		for (const chunk of chunkArray(txIds)) {
			appendRows(
				splits,
				this.db
					.select()
					.from(transactionSplit)
					.where(inArray(transactionSplit.transactionId, chunk))
					.orderBy(splitLineOrder())
					.all(),
			);
			appendRows(
				transactionTags,
				this.db
					.select()
					.from(transactionTag)
					.where(inArray(transactionTag.transactionId, chunk))
					.all(),
			);
		}

		const splitIds = splits.map((s) => s.id);
		const transactionSplitTags: Array<typeof transactionSplitTag.$inferSelect> =
			[];
		for (const chunk of chunkArray(splitIds)) {
			appendRows(
				transactionSplitTags,
				this.db
					.select()
					.from(transactionSplitTag)
					.where(inArray(transactionSplitTag.splitId, chunk))
					.all(),
			);
		}

		const scheduleIds = scheduledTransactions.map((s) => s.id);
		const scheduledTransactionTags: Array<
			typeof scheduledTransactionTag.$inferSelect
		> = [];
		const scheduledTransactionSplits: Array<
			typeof scheduledTransactionSplit.$inferSelect
		> = [];
		for (const chunk of chunkArray(scheduleIds)) {
			appendRows(
				scheduledTransactionTags,
				this.db
					.select()
					.from(scheduledTransactionTag)
					.where(inArray(scheduledTransactionTag.scheduledTransactionId, chunk))
					.all(),
			);
			appendRows(
				scheduledTransactionSplits,
				this.db
					.select()
					.from(scheduledTransactionSplit)
					.where(
						inArray(scheduledTransactionSplit.scheduledTransactionId, chunk),
					)
					// Insertion order is the line order the schedule shows.
					.orderBy(sql`${scheduledTransactionSplit}.rowid`)
					.all(),
			);
		}

		const scheduledTransactionOccurrences: Array<
			typeof scheduledTransactionOccurrence.$inferSelect
		> = [];
		for (const chunk of chunkArray(scheduleIds)) {
			appendRows(
				scheduledTransactionOccurrences,
				this.db
					.select()
					.from(scheduledTransactionOccurrence)
					.where(
						inArray(
							scheduledTransactionOccurrence.scheduledTransactionId,
							chunk,
						),
					)
					.orderBy(
						asc(scheduledTransactionOccurrence.scheduledTransactionId),
						asc(scheduledTransactionOccurrence.occurrenceDate),
					)
					.all(),
			);
		}

		const accountBalanceSnapshots: Array<
			typeof accountBalanceSnapshot.$inferSelect
		> = [];
		for (const chunk of chunkArray(accountIds)) {
			appendRows(
				accountBalanceSnapshots,
				this.db
					.select()
					.from(accountBalanceSnapshot)
					.where(inArray(accountBalanceSnapshot.accountId, chunk))
					.orderBy(
						asc(accountBalanceSnapshot.accountId),
						asc(accountBalanceSnapshot.date),
					)
					.all(),
			);
		}

		const investmentHoldings: Array<typeof investmentHolding.$inferSelect> = [];
		for (const chunk of chunkArray(accountIds)) {
			appendRows(
				investmentHoldings,
				this.db
					.select()
					.from(investmentHolding)
					.where(inArray(investmentHolding.accountId, chunk))
					.orderBy(
						asc(investmentHolding.accountId),
						asc(investmentHolding.symbol),
						asc(investmentHolding.name),
						asc(investmentHolding.id),
					)
					.all(),
			);
		}

		const investmentTransactions: Array<
			typeof investmentTransaction.$inferSelect
		> = [];
		for (const chunk of chunkArray(accountIds)) {
			appendRows(
				investmentTransactions,
				this.db
					.select()
					.from(investmentTransaction)
					.where(inArray(investmentTransaction.accountId, chunk))
					.orderBy(
						asc(investmentTransaction.accountId),
						asc(investmentTransaction.date),
						asc(investmentTransaction.createdAt),
						asc(investmentTransaction.id),
					)
					.all(),
			);
		}

		const loanAccountProfiles: Array<typeof loanAccountProfile.$inferSelect> =
			[];
		for (const chunk of chunkArray(accountIds)) {
			appendRows(
				loanAccountProfiles,
				this.db
					.select()
					.from(loanAccountProfile)
					.where(inArray(loanAccountProfile.accountId, chunk))
					.orderBy(asc(loanAccountProfile.accountId))
					.all(),
			);
		}

		const scheduledTransactionSplitTags: Array<
			typeof scheduledTransactionSplitTag.$inferSelect
		> = [];
		for (const chunk of chunkArray(
			scheduledTransactionSplits.map(({ id }) => id),
		)) {
			appendRows(
				scheduledTransactionSplitTags,
				this.db
					.select()
					.from(scheduledTransactionSplitTag)
					.where(inArray(scheduledTransactionSplitTag.splitId, chunk))
					.all(),
			);
		}

		const syncedTransactionTombstones: Array<
			typeof syncedTransactionTombstone.$inferSelect
		> = [];
		for (const chunk of chunkArray(accountIds)) {
			appendRows(
				syncedTransactionTombstones,
				this.db
					.select()
					.from(syncedTransactionTombstone)
					.where(inArray(syncedTransactionTombstone.accountId, chunk))
					.orderBy(asc(syncedTransactionTombstone.id))
					.all(),
			);
		}

		const forecastPlanEntries = this.db
			.select()
			.from(forecastPlanEntry)
			.where(eq(forecastPlanEntry.budgetId, budgetId))
			.orderBy(
				asc(forecastPlanEntry.targetKey),
				asc(forecastPlanEntry.month),
				asc(forecastPlanEntry.entryKind),
			)
			.all();
		const forecastRolloverMoves = this.db
			.select()
			.from(forecastRolloverMove)
			.where(eq(forecastRolloverMove.budgetId, budgetId))
			.orderBy(
				asc(forecastRolloverMove.month),
				asc(forecastRolloverMove.createdAt),
				asc(forecastRolloverMove.id),
			)
			.all();
		const forecastRolloverResets = this.db
			.select()
			.from(forecastRolloverReset)
			.where(eq(forecastRolloverReset.budgetId, budgetId))
			.orderBy(
				asc(forecastRolloverReset.targetKey),
				asc(forecastRolloverReset.month),
			)
			.all();

		const transactionRules = this.db
			.select()
			.from(transactionRule)
			.where(eq(transactionRule.budgetId, budgetId))
			.orderBy(asc(transactionRule.priority), asc(transactionRule.id))
			.all();
		const focusedViews = this.db
			.select()
			.from(focusedView)
			.where(eq(focusedView.budgetId, budgetId))
			.orderBy(asc(focusedView.sortOrder), asc(focusedView.id))
			.all();
		const focusedViewCategories: Array<
			typeof focusedViewCategory.$inferSelect
		> = [];
		for (const chunk of chunkArray(focusedViews.map(({ id }) => id))) {
			appendRows(
				focusedViewCategories,
				this.db
					.select()
					.from(focusedViewCategory)
					.where(inArray(focusedViewCategory.focusedViewId, chunk))
					.orderBy(
						asc(focusedViewCategory.focusedViewId),
						asc(focusedViewCategory.categoryId),
					)
					.all(),
			);
		}
		const importMappings = this.db
			.select()
			.from(importMapping)
			.where(eq(importMapping.budgetId, budgetId))
			.orderBy(asc(importMapping.name), asc(importMapping.createdAt))
			.all();

		return {
			formatVersion: BACKUP_FORMAT_VERSION,
			exportedAt: new Date().toISOString(),
			appVersion,
			budget: scrubBudget(budgetRow),
			accounts: accounts.map((row) =>
				withoutSyncState(withoutColumns(row, DROPPED_ACCOUNT_COLUMNS)),
			),
			accountBalanceSnapshots,
			investmentHoldings,
			investmentTransactions,
			loanAccountProfiles,
			groups: groups.map(withoutSyncState),
			categories: categories.map(withoutSyncState),
			targets: targets.map(withoutSyncState),
			targetSnoozes,
			payees: payees.map(withoutSyncState),
			tags: tags.map(withoutSyncState),
			transactions: transactions.map(scrubTransaction),
			transactionTags,
			splits: splits.map((row) => withoutColumns(row, DROPPED_SPLIT_COLUMNS)),
			transactionSplitTags,
			scheduledTransactions: scheduledTransactions.map(withoutSyncState),
			scheduledTransactionOccurrences,
			scheduledTransactionTags,
			scheduledTransactionSplits,
			scheduledTransactionSplitTags,
			monthlyBudgets: monthlyBudgets.map(withoutSyncState),
			forecastPlanEntries: forecastPlanEntries.map(withoutSyncState),
			forecastRolloverMoves,
			forecastRolloverResets,
			syncedTransactionTombstones,
			transactionRules: scrubRules(transactionRules),
			focusedViews,
			focusedViewCategories,
			importMappings,
		};
	}
}
