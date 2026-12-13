import { and, eq, inArray, lte, max, sql } from "drizzle-orm";
import { z } from "zod";
import {
	category,
	categoryGroup,
	financialAccount,
	loanAccountProfile,
	scheduledTransaction,
	scheduledTransactionSplit,
	transaction,
} from "@/db/schema";
import { discardPendingTransactions } from "@/lib/bank-sync/pending-transactions";
import {
	ACCOUNT_TYPES,
	type AccountType,
	type BudgetRole,
	type Day,
	isLoanAccountType,
	isOffBudgetAccountType,
	isTrackingAccountType,
	isValidDay,
	isValidDayOfMonth,
	isValidMinor,
	type Minor,
	SYSTEM_PAYEE_NAMES,
} from "@/lib/contracts/common";
import type {
	AccountSummary,
	CreateAccountInput,
	ReconcileInput,
	ReconcilePreview,
	ReconcileResult,
	UpdateAccountInput,
} from "@/lib/contracts/ledger";
import {
	creditCardDebtMetadataProblem,
	isValidAprBasisPoints,
	loanProfileFieldsSchema,
} from "@/lib/contracts/loans";
import { generateId } from "@/lib/id";
import { upsertLoanAccountProfileInTx } from "./loan-service";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	normalizeOptionalText,
	PayeeService,
	requireBudget,
	requireWriteRole,
	ServiceError,
} from "./payee-service";

const accountFields = z.object({
	name: z.string().trim().min(1),
	type: z.enum(ACCOUNT_TYPES),
	onBudget: z.boolean().optional(),
	notes: z.string().nullable().optional(),
	aprBasisPoints: z
		.number()
		.refine(isValidAprBasisPoints, "Expected valid APR basis points")
		.nullable()
		.optional(),
	minimumPayment: z
		.number()
		.refine(
			(v): v is Minor => isValidMinor(v) && v >= 0,
			"Expected nonnegative integer minor units",
		)
		.nullable()
		.optional(),
	paymentDueDay: z
		.number()
		.refine(isValidDayOfMonth, "Expected due day 1-31")
		.nullable()
		.optional(),
});
const createInput = accountFields.extend({
	openingBalance: z
		.number()
		.refine(isValidMinor, "Expected integer minor units")
		.default(0),
	openingDate: z
		.string()
		.refine(isValidDay, "Expected a valid YYYY-MM-DD date")
		.default(() => new Date().toISOString().slice(0, 10)),
	loanProfile: loanProfileFieldsSchema.optional(),
});
const updateInput = accountFields.partial().extend({
	closed: z.boolean().optional(),
	sortOrder: z.number().int().optional(),
	loanProfile: loanProfileFieldsSchema.partial().optional(),
});
const reconcileInput = z.object({
	accountId: z.string().min(1),
	date: createInput.shape.openingDate.unwrap(),
	statementBalance: createInput.shape.openingBalance.unwrap(),
	createAdjustment: z.boolean().optional(),
});
const paymentGroup = "Credit Card Payments";

export function requireAccount(
	db: DbExecutor,
	budgetId: string,
	accountId: string,
) {
	const row = db
		.select()
		.from(financialAccount)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(financialAccount.id, accountId),
			),
		)
		.get();
	if (!row) throw new ServiceError(404, "Account not found");
	return row;
}

function accountSummaries(
	db: DbExecutor,
	budgetId: string,
	accountId?: string,
) {
	return db
		.select({
			id: financialAccount.id,
			budgetId: financialAccount.budgetId,
			name: financialAccount.name,
			type: sql<AccountType>`${financialAccount.type}`,
			onBudget: financialAccount.onBudget,
			closed: financialAccount.closed,
			notes: financialAccount.notes,
			sortOrder: financialAccount.sortOrder,
			workingBalance: sql<number>`coalesce(sum(${transaction.amount}), 0)`,
			clearedBalance: sql<number>`coalesce(sum(${transaction.amount}) filter (where ${transaction.cleared} = 1), 0)`,
			unclearedBalance: sql<number>`coalesce(sum(${transaction.amount}) filter (where ${transaction.cleared} = 0), 0)`,
			linkedCategoryId: category.id,
			aprBasisPoints: financialAccount.aprBasisPoints,
			minimumPayment: financialAccount.minimumPayment,
			paymentDueDay: financialAccount.paymentDueDay,
			pairedLoanCategoryId: loanAccountProfile.pairedCategoryId,
		})
		.from(financialAccount)
		.leftJoin(transaction, eq(transaction.accountId, financialAccount.id))
		.leftJoin(category, eq(category.linkedAccountId, financialAccount.id))
		.leftJoin(
			loanAccountProfile,
			eq(loanAccountProfile.accountId, financialAccount.id),
		)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				accountId === undefined
					? undefined
					: eq(financialAccount.id, accountId),
			),
		)
		.groupBy(
			financialAccount.id,
			category.id,
			loanAccountProfile.pairedCategoryId,
		)
		.orderBy(financialAccount.sortOrder, financialAccount.id);
}

function validateAccountSummary(summary: AccountSummary): AccountSummary {
	const { workingBalance, clearedBalance, unclearedBalance } = summary;
	if (
		![workingBalance, clearedBalance, unclearedBalance].every(
			Number.isSafeInteger,
		)
	)
		throw new ServiceError(400, "Account balance exceeds safe integer range");
	return summary;
}

function getAccountSummary(
	db: DbExecutor,
	budgetId: string,
	accountId: string,
): AccountSummary {
	const summary = accountSummaries(db, budgetId, accountId).get();
	if (!summary) throw new ServiceError(404, "Account not found");
	return validateAccountSummary(summary);
}

function createPaymentCategory(
	db: DbExecutor,
	budgetId: string,
	accountId: string,
	name: string,
) {
	let group = db
		.select({ id: categoryGroup.id })
		.from(categoryGroup)
		.where(
			and(
				eq(categoryGroup.budgetId, budgetId),
				eq(categoryGroup.kind, "cc_payment"),
			),
		)
		.orderBy(categoryGroup.sortOrder, categoryGroup.id)
		.get();
	if (!group) {
		const last = db
			.select({ order: max(categoryGroup.sortOrder) })
			.from(categoryGroup)
			.where(eq(categoryGroup.budgetId, budgetId))
			.get();
		group = { id: generateId() };
		db.insert(categoryGroup)
			.values({
				...group,
				budgetId,
				name: paymentGroup,
				kind: "cc_payment",
				sortOrder: (last?.order ?? -1) + 1,
			})
			.run();
	}
	const last = db
		.select({ order: max(category.sortOrder) })
		.from(category)
		.where(eq(category.groupId, group.id))
		.get();
	db.insert(category)
		.values({
			id: generateId(),
			groupId: group.id,
			linkedAccountId: accountId,
			name,
			sortOrder: (last?.order ?? -1) + 1,
		})
		.run();
}

function requireOpenAccount(account: { closed: boolean }) {
	if (account.closed)
		throw new ServiceError(409, "Cannot post to a closed account");
}

export function requireOpenAccounts(
	db: DbExecutor,
	budgetId: string,
	accountIds: (string | null | undefined)[],
) {
	const ids = [...new Set(accountIds.filter((id) => id != null))];
	const accounts = db
		.select({
			id: financialAccount.id,
			type: financialAccount.type,
			onBudget: financialAccount.onBudget,
			closed: financialAccount.closed,
		})
		.from(financialAccount)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				inArray(financialAccount.id, ids),
			),
		)
		.all();
	for (const account of accounts) requireOpenAccount(account);
	if (accounts.length !== ids.length)
		throw new ServiceError(404, "Account not found");
	return Object.fromEntries(
		accounts.map((account) => [account.id, account] as const),
	);
}

function hasTransactions(db: DbExecutor, accountId: string): boolean {
	return Boolean(
		db
			.select({ id: transaction.id })
			.from(transaction)
			.where(eq(transaction.accountId, accountId))
			.get(),
	);
}

/**
 * Inserts an account at the end of the Budget's order inside the caller's
 * open DB transaction, with its Credit Card Payment category when a Zero-Based
 * Budget gets an on-budget credit card. Returns the new account id.
 */
export function insertAccount(
	tx: DbExecutor,
	budgetId: string,
	values: {
		name: string;
		type: AccountType;
		onBudget: boolean;
		notes: string | null;
		aprBasisPoints?: number | null;
		minimumPayment?: Minor | null;
		paymentDueDay?: number | null;
	},
): string {
	const budgetRow = requireBudget(tx, budgetId);
	const id = generateId();
	const last = tx
		.select({ order: max(financialAccount.sortOrder) })
		.from(financialAccount)
		.where(eq(financialAccount.budgetId, budgetId))
		.get();
	tx.insert(financialAccount)
		.values({
			id,
			budgetId,
			...values,
			sortOrder: (last?.order ?? -1) + 1,
		})
		.run();
	if (
		budgetRow.mode === "zero_based" &&
		values.type === "credit_card" &&
		values.onBudget
	)
		createPaymentCategory(tx, budgetId, id, values.name);
	return id;
}

/**
 * Posts a Starting Balance (`opening`) or Reconciliation Balance Adjustment
 * (`adjustment`) system row inside the caller's open DB transaction. Bank
 * Sync passes `sync` to post a Balance Sync Adjustment instead: it carries
 * the synced-row identity that later syncs upsert it by.
 */
export function postSystemBalanceEntry(
	db: DbExecutor,
	budgetId: string,
	{
		sync,
		...entry
	}: {
		accountId: string;
		date: Day;
		amount: Minor;
		entryKind: "opening" | "adjustment";
		sync?: { bankConnectionId: string; externalTransactionId: string };
	},
) {
	const reconciled = entry.entryKind === "adjustment";
	const name = !reconciled
		? SYSTEM_PAYEE_NAMES.startingBalance
		: sync
			? SYSTEM_PAYEE_NAMES.balanceSyncAdjustment
			: SYSTEM_PAYEE_NAMES.reconciliationAdjustment;
	const { id: payeeId } = new PayeeService(db).findOrCreateByName(
		budgetId,
		name,
	);
	const id = generateId();
	db.insert(transaction)
		.values({
			...entry,
			...sync,
			id,
			payeeId,
			categoryId: null,
			cleared: true,
			reconciled,
			reviewStatus: "reviewed",
		})
		.run();
	return id;
}

function throughDate(accountId: string, date: Day) {
	return and(
		eq(transaction.accountId, accountId),
		eq(transaction.cleared, true),
		lte(transaction.date, date),
	);
}

function summarizeCleared(
	db: DbExecutor,
	{ accountId, date, statementBalance }: ReconcileInput,
): ReconcilePreview {
	const row = db
		.select({
			clearedBalance: sql<number>`coalesce(sum(${transaction.amount}), 0)`,
			unreconciledCount: sql<number>`count(*) filter (where ${transaction.reconciled} = 0)`,
		})
		.from(transaction)
		.where(throughDate(accountId, date))
		.get();
	const clearedBalance = row?.clearedBalance ?? 0;
	const difference = statementBalance - clearedBalance;
	if (!isValidMinor(clearedBalance) || !isValidMinor(difference))
		throw new ServiceError(
			400,
			"Reconciliation balance exceeds safe integer range",
		);
	return {
		accountId,
		statementBalance,
		clearedBalance,
		difference,
		unreconciledCount: row?.unreconciledCount ?? 0,
	};
}

export class AccountService {
	constructor(private readonly db: LedgerDb) {}

	list(budgetId: string): AccountSummary[] {
		return accountSummaries(this.db, budgetId)
			.all()
			.map(validateAccountSummary);
	}

	getById(budgetId: string, accountId: string): AccountSummary {
		return getAccountSummary(this.db, budgetId, accountId);
	}

	create(
		budgetId: string,
		draft: CreateAccountInput,
		actorRole: BudgetRole = "editor",
	): AccountSummary {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(createInput, draft);
		const { name, type, openingBalance, openingDate } = parsed;
		const isOffBudget = isOffBudgetAccountType(type);
		if (isOffBudget && parsed.onBudget === true) {
			throw new ServiceError(
				422,
				isLoanAccountType(type)
					? "Loan accounts must be off-budget"
					: "Tracking accounts must be off-budget",
			);
		}
		const onBudget = isOffBudget ? false : (parsed.onBudget ?? true);
		const ccProblem = creditCardDebtMetadataProblem({
			type,
			onBudget,
			aprBasisPoints: parsed.aprBasisPoints,
			minimumPayment: parsed.minimumPayment,
			paymentDueDay: parsed.paymentDueDay,
		});
		if (ccProblem) throw new ServiceError(422, ccProblem);
		if (parsed.loanProfile && !isLoanAccountType(type)) {
			throw new ServiceError(
				422,
				"Loan profile fields can only be set on Loan Accounts",
			);
		}
		const notes = normalizeOptionalText(parsed.notes) ?? null;
		return this.db.transaction((tx) => {
			const id = insertAccount(tx, budgetId, {
				name,
				type,
				onBudget,
				notes,
				aprBasisPoints: parsed.aprBasisPoints ?? null,
				minimumPayment: parsed.minimumPayment ?? null,
				paymentDueDay: parsed.paymentDueDay ?? null,
			});
			if (openingBalance !== 0) {
				postSystemBalanceEntry(tx, budgetId, {
					accountId: id,
					date: openingDate,
					amount: openingBalance,
					entryKind: "opening",
				});
			}
			if (isLoanAccountType(type)) {
				upsertLoanAccountProfileInTx(
					tx,
					budgetId,
					id,
					parsed.loanProfile ?? {},
				);
			}
			return getAccountSummary(tx, budgetId, id);
		});
	}

	update(
		budgetId: string,
		accountId: string,
		draft: UpdateAccountInput,
		actorRole: BudgetRole = "editor",
	): AccountSummary {
		requireWriteRole(actorRole);
		const input = ledgerInput(updateInput, draft);
		const normalizedNotes = normalizeOptionalText(input.notes);
		return this.db.transaction(
			(tx) => {
				const current = requireAccount(tx, budgetId, accountId);
				const budgetRow = requireBudget(tx, budgetId);
				const nextType = input.type ?? current.type;
				const nextIsOffBudget = isOffBudgetAccountType(nextType);
				const nextOnBudget =
					input.onBudget !== undefined
						? input.onBudget
						: nextIsOffBudget
							? false
							: current.onBudget;
				if (nextIsOffBudget && nextOnBudget) {
					throw new ServiceError(
						422,
						isLoanAccountType(nextType)
							? "Loan accounts must be off-budget"
							: "Tracking accounts must be off-budget",
					);
				}
				if (input.loanProfile && !isLoanAccountType(nextType)) {
					throw new ServiceError(
						422,
						"Loan profile fields can only be set on Loan Accounts",
					);
				}
				const classificationChanged =
					nextType !== current.type || nextOnBudget !== current.onBudget;
				const isTrackingSubtypeSwitch =
					isTrackingAccountType(current.type) &&
					isTrackingAccountType(nextType) &&
					!current.onBudget &&
					!nextOnBudget;
				const isLoanSubtypeSwitch =
					isLoanAccountType(current.type) &&
					isLoanAccountType(nextType) &&
					!current.onBudget &&
					!nextOnBudget;
				const isSameFamilyOffBudgetSwitch =
					isTrackingSubtypeSwitch || isLoanSubtypeSwitch;
				if (
					classificationChanged &&
					!isSameFamilyOffBudgetSwitch &&
					hasTransactions(tx, accountId)
				)
					throw new ServiceError(
						409,
						"Cannot change account type or on-budget status with transaction history",
					);

				const isNextOnBudgetCard = nextType === "credit_card" && nextOnBudget;
				const nextApr = isNextOnBudgetCard
					? input.aprBasisPoints !== undefined
						? input.aprBasisPoints
						: current.aprBasisPoints
					: (input.aprBasisPoints ?? null);
				const nextMin = isNextOnBudgetCard
					? input.minimumPayment !== undefined
						? input.minimumPayment
						: current.minimumPayment
					: (input.minimumPayment ?? null);
				const nextDue = isNextOnBudgetCard
					? input.paymentDueDay !== undefined
						? input.paymentDueDay
						: current.paymentDueDay
					: (input.paymentDueDay ?? null);

				const ccProblem = creditCardDebtMetadataProblem({
					type: nextType,
					onBudget: nextOnBudget,
					aprBasisPoints: nextApr,
					minimumPayment: nextMin,
					paymentDueDay: nextDue,
				});
				if (ccProblem) throw new ServiceError(422, ccProblem);

				const { loanProfile, ...accountInput } = input;
				const updateValues: Partial<typeof financialAccount.$inferInsert> = {
					...accountInput,
					onBudget: nextOnBudget,
					aprBasisPoints: isNextOnBudgetCard ? nextApr : null,
					minimumPayment: isNextOnBudgetCard ? nextMin : null,
					paymentDueDay: isNextOnBudgetCard ? nextDue : null,
					updatedAt: new Date(),
				};
				if (normalizedNotes !== undefined) {
					updateValues.notes = normalizedNotes;
				}
				tx.update(financialAccount)
					.set(updateValues)
					.where(eq(financialAccount.id, accountId))
					.run();
				// A closed account no longer syncs, so its Pending Transactions go.
				if (input.closed && !current.closed) {
					discardPendingTransactions(tx, { accountId });
				}
				if (isLoanAccountType(nextType)) {
					if (loanProfile || !isLoanAccountType(current.type)) {
						upsertLoanAccountProfileInTx(
							tx,
							budgetId,
							accountId,
							loanProfile ?? {},
						);
					}
				} else if (isLoanAccountType(current.type)) {
					tx.delete(loanAccountProfile)
						.where(eq(loanAccountProfile.accountId, accountId))
						.run();
				}
				if (classificationChanged && !isSameFamilyOffBudgetSwitch) {
					const link = eq(category.linkedAccountId, accountId);
					if (
						budgetRow.mode === "zero_based" &&
						nextType === "credit_card" &&
						nextOnBudget
					) {
						const linked = tx
							.select({ id: category.id })
							.from(category)
							.where(link)
							.get();
						if (!linked)
							createPaymentCategory(
								tx,
								budgetId,
								accountId,
								input.name ?? current.name,
							);
					} else {
						tx.update(category)
							.set({ linkedAccountId: null })
							.where(link)
							.run();
					}
				}
				return getAccountSummary(tx, budgetId, accountId);
			},
			{ behavior: "immediate" },
		);
	}

	delete(
		budgetId: string,
		accountId: string,
		actorRole: BudgetRole = "editor",
	): void {
		requireWriteRole(actorRole);
		this.db.transaction(
			(tx) => {
				requireAccount(tx, budgetId, accountId);
				if (hasTransactions(tx, accountId)) {
					throw new ServiceError(
						409,
						"Close accounts with transaction history instead of deleting",
					);
				}
				const scheduledTransfer = tx
					.select({ id: scheduledTransaction.id })
					.from(scheduledTransaction)
					.where(eq(scheduledTransaction.transferAccountId, accountId))
					.get();
				if (scheduledTransfer)
					throw new ServiceError(
						409,
						"Remove this account from scheduled transfers before deleting it",
					);
				const scheduledSplit = tx
					.select({ id: scheduledTransactionSplit.id })
					.from(scheduledTransactionSplit)
					.where(eq(scheduledTransactionSplit.transferAccountId, accountId))
					.get();
				if (scheduledSplit)
					throw new ServiceError(
						409,
						"Remove this account from scheduled split transfers before deleting it",
					);
				tx.delete(financialAccount)
					.where(eq(financialAccount.id, accountId))
					.run();
			},
			{ behavior: "immediate" },
		);
	}
	reconcilePreview(
		budgetId: string,
		accountId: string,
		asOfDate: Day,
		statementBalance: Minor,
	): ReconcilePreview {
		const input = ledgerInput(reconcileInput, {
			accountId,
			date: asOfDate,
			statementBalance,
		});
		requireAccount(this.db, budgetId, accountId);
		return summarizeCleared(this.db, input);
	}

	reconcile(budgetId: string, draft: ReconcileInput): ReconcileResult {
		const input = ledgerInput(reconcileInput, draft);
		return this.db.transaction(
			(db) => {
				const { accountId, date, statementBalance, createAdjustment } = input;
				const account = requireAccount(db, budgetId, accountId);
				const { difference, unreconciledCount } = summarizeCleared(db, input);
				let adjustmentTransactionId: string | null = null;
				if (difference !== 0) {
					if (!createAdjustment)
						throw new ServiceError(
							400,
							"Statement balance differs; enable createAdjustment to reconcile",
						);
					requireOpenAccount(account);
					adjustmentTransactionId = postSystemBalanceEntry(db, budgetId, {
						accountId,
						date,
						amount: difference,
						entryKind: "adjustment",
					});
				}
				db.update(transaction)
					.set({ reconciled: true })
					.where(
						and(
							throughDate(accountId, date),
							eq(transaction.reconciled, false),
						),
					)
					.run();
				return {
					reconciledCount: unreconciledCount,
					adjustmentTransactionId,
					clearedBalance: statementBalance,
				};
			},
			{ behavior: "immediate" },
		);
	}
}
