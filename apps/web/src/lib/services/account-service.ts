import { and, eq, gt, inArray, lte, max, sql } from "drizzle-orm";
import { z } from "zod";
import {
	bankAccountLink,
	category,
	categoryGroup,
	financialAccount,
	investmentHolding,
	investmentTransaction,
	loanAccountProfile,
	scheduledTransaction,
	scheduledTransactionSplit,
	transaction,
	transactionRule,
	transactionSplit,
} from "@/db/schema";
import { discardPendingTransactions } from "@/lib/bank-sync/pending-transactions";
import {
	ACCOUNT_TYPES,
	type AccountType,
	accountInvestmentSettingsRefusal,
	accountOnBudgetRefusal,
	type BudgetRole,
	type Day,
	DEFAULT_CASH_SETTLEMENT_BALANCE,
	DEFAULT_INVESTMENT_VALUATION_MODE,
	INVESTMENT_VALUATION_MODES,
	type InvestmentValuationMode,
	isInvestmentAccountType,
	isLoanAccountType,
	isOffBudgetOnlyAccountType,
	isTrackingAccountType,
	isValidDay,
	isValidMinor,
	type Minor,
	SYSTEM_PAYEE_NAMES,
} from "@/lib/contracts/common";
import { isHoldingsValuedAccount } from "@/lib/contracts/investments";
import type {
	AccountSummary,
	CreateAccountInput,
	ReconcileInput,
	ReconcilePreview,
	ReconcileResult,
	UpdateAccountInput,
} from "@/lib/contracts/ledger";
import {
	type LoanPairing,
	loanPairingModeRefusal,
	loanPairingSchema,
	pairedAccountRefusal,
} from "@/lib/contracts/loan-pairing";
import {
	type CardTerms,
	type CardTermsColumns,
	cardTermsFromColumns,
	cardTermsRefusal,
	cardTermsSchema,
	cardTermsToColumns,
	DEFAULT_AUTO_INTEREST_ENABLED,
	DEFAULT_LOAN_TERMS,
	type LoanTerms,
	type LoanTermsPatch,
	loanTermsPatchSchema,
	loanTermsRefusal,
	takesCardTerms,
} from "@/lib/contracts/loans";
import { generateId } from "@/lib/id";
import type { InvestmentValuationResolvers } from "@/lib/investments/resolvers";
import {
	computeHoldingsMarketValueByAccount,
	resolveInvestmentBalances,
} from "@/lib/investments/valuation";
import { budgetValuationDate } from "@/lib/market-data/budget-valuation-date";
import { createInvestmentValuationResolvers } from "@/lib/market-data/fx-cache";
import type { FxRateRefresher } from "@/lib/market-data/fx-rate-service";
import { createFxRateService } from "@/lib/market-data/fx-runtime";
import { ruleReferenceIds } from "@/lib/transaction-rule-references";
import { requireModeAllows } from "./budget-mode-guard";
import { CategoryService, requireCategoryInBudget } from "./category-service";
import { catchUpDuePostings } from "./due-postings";
import {
	changeLoanProfile,
	deleteLoanProfile,
	loanTermsColumns,
	openLoanProfile,
	readLoanProfile,
} from "./loan-account-profile";
import {
	pairLoan,
	savePairedCategory,
	syncPairedTarget,
} from "./loan-category-pairing";
import { requireAttributionMember } from "./member-attribution";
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
import { requireAccount } from "./require-account";
import { recordClosedAccountValuation } from "./write-account-balance-snapshot";

const accountFields = z.object({
	name: z.string().trim().min(1),
	type: z.enum(ACCOUNT_TYPES),
	onBudget: z.boolean().optional(),
	notes: z.string().nullable().optional(),
	/** Member Attribution: a member's user ID, or null for Shared. */
	attributedUserId: z.string().min(1).nullable().optional(),
	loanTerms: loanTermsPatchSchema.optional(),
	cardTerms: cardTermsSchema.nullable().optional(),
	pairing: loanPairingSchema.nullable().optional(),
});
const createInput = accountFields.extend({
	valuationMode: z.enum(INVESTMENT_VALUATION_MODES).optional(),
	cashSettlementBalance: z
		.number()
		.refine(isValidMinor, "Expected integer minor units")
		.optional(),
	openingBalance: z
		.number()
		.refine(isValidMinor, "Expected integer minor units")
		.default(0),
	openingDate: z
		.string()
		.refine(isValidDay, "Expected a valid YYYY-MM-DD date")
		.default(() => new Date().toISOString().slice(0, 10)),
});
const updateInput = accountFields.partial().extend({
	closed: z.boolean().optional(),
	autoInterestEnabled: z.boolean().optional(),
	sortOrder: z.number().int().optional(),
	/** Also re-attribute the account's existing transactions and inherited splits. */
	applyAttributionToExisting: z.boolean().optional(),
});
const reconcileInput = z.object({
	accountId: z.string().min(1),
	date: createInput.shape.openingDate.unwrap(),
	statementBalance: createInput.shape.openingBalance.unwrap(),
	createAdjustment: z.boolean().optional(),
});
const paymentGroup = "Credit Card Payments";

function accountSummaries(
	db: DbExecutor,
	budgetId: string,
	accountId?: string,
	changedAfterRevision?: number,
) {
	return db
		.select({
			id: financialAccount.id,
			budgetId: financialAccount.budgetId,
			name: financialAccount.name,
			type: sql<AccountType>`${financialAccount.type}`,
			onBudget: financialAccount.onBudget,
			closed: financialAccount.closed,
			closedDate: financialAccount.closedDate,
			notes: financialAccount.notes,
			valuationMode: financialAccount.valuationMode,
			cashSettlementBalance: financialAccount.cashSettlementBalance,
			sortOrder: financialAccount.sortOrder,
			attributedUserId: financialAccount.attributedUserId,
			workingBalance: sql<number>`coalesce(sum(${transaction.amount}), 0)`,
			clearedBalance: sql<number>`coalesce(sum(${transaction.amount}) filter (where ${transaction.cleared} = 1), 0)`,
			unclearedBalance: sql<number>`coalesce(sum(${transaction.amount}) filter (where ${transaction.cleared} = 0), 0)`,
			linkedCategoryId: category.id,
			loanTerms: loanTermsColumns,
			autoInterestEnabled: loanAccountProfile.autoInterestEnabled,
			pairedCategoryId: loanAccountProfile.pairedCategoryId,
			cardAprBasisPoints: financialAccount.cardAprBasisPoints,
			cardMinimumPayment: financialAccount.cardMinimumPayment,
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
				changedAfterRevision === undefined
					? undefined
					: gt(financialAccount.updatedRevision, changedAfterRevision),
			),
		)
		.groupBy(financialAccount.id, category.id)
		.orderBy(financialAccount.sortOrder, financialAccount.id);
}

function toAccountSummary({
	cardAprBasisPoints,
	cardMinimumPayment,
	...row
}: Omit<AccountSummary, "cardTerms"> & CardTermsColumns): AccountSummary {
	return {
		...row,
		cardTerms: cardTermsFromColumns({
			cardAprBasisPoints,
			cardMinimumPayment,
		}),
	};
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

function applyInvestmentValuations(
	db: DbExecutor,
	budgetId: string,
	summaries: AccountSummary[],
	resolvers: InvestmentValuationResolvers,
): AccountSummary[] {
	const holdingsAccounts = summaries.filter((summary) =>
		isHoldingsValuedAccount(summary),
	);
	if (holdingsAccounts.length === 0) return summaries;
	const budgetRow = requireBudget(db, budgetId);
	const marketValueByAccount = computeHoldingsMarketValueByAccount(
		db,
		budgetId,
		budgetRow.currency,
		holdingsAccounts.map((summary) => summary.id),
		resolvers,
	);
	return summaries.map((summary) => {
		if (!isHoldingsValuedAccount(summary)) {
			return summary;
		}
		const balances = resolveInvestmentBalances({
			valuationMode: summary.valuationMode,
			holdingsMarketValue: marketValueByAccount.get(summary.id) ?? 0,
			cashSettlementBalance: summary.cashSettlementBalance,
			ledger: {
				working: summary.workingBalance,
				cleared: summary.clearedBalance,
				uncleared: summary.unclearedBalance,
			},
		});
		return {
			...summary,
			workingBalance: balances.working,
			clearedBalance: balances.cleared,
			unclearedBalance: balances.uncleared,
		};
	});
}

function getAccountSummary(
	db: DbExecutor,
	budgetId: string,
	accountId: string,
	resolvers: InvestmentValuationResolvers,
): AccountSummary {
	const row = accountSummaries(db, budgetId, accountId).get();
	if (!row) throw new ServiceError(404, "Account not found");
	const [valued] = applyInvestmentValuations(
		db,
		budgetId,
		[toAccountSummary(row)],
		resolvers,
	);
	return validateAccountSummary(valued);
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
			attributedUserId: financialAccount.attributedUserId,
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

/** Whether a **Bank Connection** syncs the account. */
function isLinked(db: DbExecutor, accountId: string): boolean {
	return Boolean(
		db
			.select({ id: bankAccountLink.id })
			.from(bankAccountLink)
			.where(eq(bankAccountLink.accountId, accountId))
			.get(),
	);
}

function hasHoldings(db: DbExecutor, accountId: string): boolean {
	return Boolean(
		db
			.select({ id: investmentHolding.id })
			.from(investmentHolding)
			.where(eq(investmentHolding.accountId, accountId))
			.get(),
	);
}

function hasInvestmentTransactions(db: DbExecutor, accountId: string): boolean {
	return Boolean(
		db
			.select({ id: investmentTransaction.id })
			.from(investmentTransaction)
			.where(eq(investmentTransaction.accountId, accountId))
			.get(),
	);
}

/**
 * Retroactive Member Attribution: every transaction in the account takes the
 * new attribution, and so does each split line that still carried its parent's
 * (a line the user overrode keeps its own).
 */
function reattributeExisting(
	tx: DbExecutor,
	accountId: string,
	attributedUserId: string | null,
) {
	tx.update(transactionSplit)
		.set({ attributedUserId })
		.where(
			and(
				inArray(
					transactionSplit.transactionId,
					tx
						.select({ id: transaction.id })
						.from(transaction)
						.where(eq(transaction.accountId, accountId)),
				),
				sql`${transactionSplit.attributedUserId} is (select ${transaction.attributedUserId} from ${transaction} where ${transaction.id} = ${transactionSplit.transactionId})`,
			),
		)
		.run();
	tx.update(transaction)
		.set({ attributedUserId })
		.where(eq(transaction.accountId, accountId))
		.run();
}

/**
 * The terms an account of `type` has once `patch` is applied over `current`:
 * null unless it is a **Loan Account**. 422s when it can't have them.
 */
function resolveLoanTerms(
	type: AccountType,
	patch: LoanTermsPatch | undefined,
	current: LoanTerms | null = null,
): LoanTerms | null {
	const terms =
		isLoanAccountType(type) || patch !== undefined
			? { ...DEFAULT_LOAN_TERMS, ...current, ...patch }
			: null;
	const refusal = loanTermsRefusal(type, terms);
	if (refusal) throw new ServiceError(422, refusal);
	return terms;
}

/** 422s when an account can't have the card `terms`. */
function requireCardTermsAllowed(
	type: AccountType,
	onBudget: boolean,
	terms: CardTerms | null,
): void {
	const refusal = cardTermsRefusal(type, onBudget, terms);
	if (refusal) throw new ServiceError(422, refusal);
}

/**
 * Pairs an account, whose terms are saved, with an existing Category or one it
 * creates. 422s in Forecast Mode, or when the account isn't an open loan.
 */
function applyLoanPairing(
	tx: DbExecutor,
	budgetId: string,
	account: { id: string; type: AccountType; closed: boolean },
	pairing: LoanPairing,
): void {
	requireModeAllows(tx, budgetId, loanPairingModeRefusal, {
		createError: (message, status) => new ServiceError(status, message),
	});
	const refusal = pairedAccountRefusal(account.type, account.closed);
	if (refusal) throw new ServiceError(422, refusal);
	const { id: categoryId } =
		"newCategory" in pairing
			? new CategoryService(tx).createCategory(
					budgetId,
					pairing.newCategory.groupId,
					{ name: pairing.newCategory.name },
				)
			: requireCategoryInBudget(tx, budgetId, pairing.categoryId);
	pairLoan(tx, account.id, categoryId, pairing.targetAmount);
}

/**
 * Inserts an account at the end of the Budget's order inside the caller's
 * open DB transaction, with its Credit Card Payment category when a Zero-Based
 * Budget gets an on-budget credit card, and its profile, with auto-interest on
 * after `today`, when it is a **Loan Account**. Returns the new account id.
 */
export function insertAccount(
	tx: DbExecutor,
	budgetId: string,
	{
		loanTerms,
		cardTerms = null,
		today,
		...values
	}: {
		name: string;
		type: AccountType;
		onBudget: boolean;
		notes: string | null;
		attributedUserId?: string | null;
		valuationMode?: InvestmentValuationMode;
		cashSettlementBalance?: Minor;
		loanTerms?: LoanTermsPatch;
		cardTerms?: CardTerms | null;
		/** The day the account is added, in the Budget's timezone. */
		today: Day;
	},
): string {
	const budgetRow = requireBudget(tx, budgetId);
	const terms = resolveLoanTerms(values.type, loanTerms);
	requireCardTermsAllowed(values.type, values.onBudget, cardTerms);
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
			...cardTermsToColumns(cardTerms),
			sortOrder: (last?.order ?? -1) + 1,
		})
		.run();
	if (terms)
		openLoanProfile(tx, id, {
			terms,
			autoInterestEnabled: DEFAULT_AUTO_INTEREST_ENABLED,
			today,
		});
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
	const { attributedUserId } = requireAccount(db, budgetId, entry.accountId);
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
			attributedUserId,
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

/**
 * Reconciliation compares a statement with the ledger's cleared entries. A
 * Holdings-mode Investment Account's balance is a live valuation, not its
 * ledger, so there is nothing for a statement to reconcile against.
 */
function requireReconcilable(account: {
	type: string;
	valuationMode: InvestmentValuationMode;
}): void {
	if (isHoldingsValuedAccount(account)) {
		throw new ServiceError(
			422,
			"Reconciliation isn't available for Investment Accounts valued from Holdings. Switch to Balance Only to reconcile the ledger.",
		);
	}
}

/**
 * Accounts and their balances. `list` and `getById` value Holdings-mode
 * Investment Accounts from cached FX rates, so they can run inside a
 * transaction; `loadAll` and `load` are the reads for an API response: they
 * cache today's FX rates for the budget's foreign-currency Holdings first.
 */
export class AccountService {
	constructor(
		private readonly db: LedgerDb,
		private readonly resolvers: InvestmentValuationResolvers = createInvestmentValuationResolvers(
			db,
		),
		private readonly fxRates: FxRateRefresher = createFxRateService(db),
		private readonly now: () => Date = () => new Date(),
	) {}

	/** `list`, after caching today's FX rates for the budget. */
	async loadAll(
		budgetId: string,
		changedAfterRevision?: number,
	): Promise<AccountSummary[]> {
		await this.fxRates.refreshBudgetRates(budgetId);
		return this.list(budgetId, changedAfterRevision);
	}

	/** `getById`, after caching today's FX rates for the budget. */
	async load(budgetId: string, accountId: string): Promise<AccountSummary> {
		await this.fxRates.refreshBudgetRates(budgetId);
		return this.getById(budgetId, accountId);
	}

	/**
	 * The Budget's accounts. With `changedAfterRevision`, only those whose
	 * row changed after that **Budget Revision** (Delta Sync). A transaction
	 * moving an account's balance doesn't count as a change to the account row.
	 */
	list(budgetId: string, changedAfterRevision?: number): AccountSummary[] {
		const rows = accountSummaries(
			this.db,
			budgetId,
			undefined,
			changedAfterRevision,
		).all();
		return applyInvestmentValuations(
			this.db,
			budgetId,
			rows.map(toAccountSummary),
			this.resolvers,
		).map(validateAccountSummary);
	}

	getById(budgetId: string, accountId: string): AccountSummary {
		return getAccountSummary(this.db, budgetId, accountId, this.resolvers);
	}

	create(
		budgetId: string,
		draft: CreateAccountInput,
		actorRole: BudgetRole = "editor",
	): AccountSummary {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(createInput, draft);
		const {
			name,
			type,
			openingBalance,
			openingDate,
			valuationMode,
			cashSettlementBalance,
		} = parsed;
		const onBudget = isOffBudgetOnlyAccountType(type)
			? (parsed.onBudget ?? false)
			: (parsed.onBudget ?? true);
		const onBudgetRefusal = accountOnBudgetRefusal(type, onBudget);
		if (onBudgetRefusal) {
			throw new ServiceError(422, onBudgetRefusal);
		}
		const investmentSettingsRefusal = accountInvestmentSettingsRefusal(type, {
			valuationMode,
			cashSettlementBalance,
		});
		if (investmentSettingsRefusal) {
			throw new ServiceError(422, investmentSettingsRefusal);
		}
		const notes = normalizeOptionalText(parsed.notes) ?? null;
		return this.db.transaction((tx) => {
			requireAttributionMember(tx, budgetId, parsed.attributedUserId);
			const id = insertAccount(tx, budgetId, {
				name,
				type,
				onBudget,
				notes,
				attributedUserId: parsed.attributedUserId ?? null,
				...(valuationMode !== undefined ? { valuationMode } : {}),
				...(cashSettlementBalance !== undefined
					? { cashSettlementBalance }
					: {}),
				loanTerms: parsed.loanTerms,
				cardTerms: parsed.cardTerms,
				today: budgetValuationDate(tx, budgetId, this.now()),
			});
			if (parsed.pairing)
				applyLoanPairing(
					tx,
					budgetId,
					{ id, type, closed: false },
					parsed.pairing,
				);
			if (openingBalance !== 0) {
				postSystemBalanceEntry(tx, budgetId, {
					accountId: id,
					date: openingDate,
					amount: openingBalance,
					entryKind: "opening",
				});
			}
			return getAccountSummary(tx, budgetId, id, this.resolvers);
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
				const today = budgetValuationDate(tx, budgetId, this.now());
				const loanProfile = readLoanProfile(tx, accountId);
				// What came due before this edit posts on the loan as it was.
				const ledger = loanProfile
					? catchUpDuePostings(tx, budgetId, this.now())
					: null;
				const nextType = input.type ?? current.type;
				const nextIsTracking = isTrackingAccountType(nextType);
				const nextIsInvestment = isInvestmentAccountType(nextType);
				const nextIsOffBudgetOnly = isOffBudgetOnlyAccountType(nextType);
				const nextOnBudget =
					input.onBudget !== undefined
						? input.onBudget
						: nextIsOffBudgetOnly
							? false
							: current.onBudget;
				const onBudgetRefusal = accountOnBudgetRefusal(nextType, nextOnBudget);
				if (onBudgetRefusal) {
					throw new ServiceError(422, onBudgetRefusal);
				}
				const classificationChanged =
					nextType !== current.type || nextOnBudget !== current.onBudget;
				const isTrackingSubtypeSwitch =
					isTrackingAccountType(current.type) &&
					nextIsTracking &&
					!current.onBudget &&
					!nextOnBudget;
				const isInvestmentSubtypeSwitch =
					isInvestmentAccountType(current.type) &&
					nextIsInvestment &&
					!current.onBudget &&
					!nextOnBudget;
				const isLoanSubtypeSwitch =
					isLoanAccountType(current.type) &&
					isLoanAccountType(nextType) &&
					!current.onBudget &&
					!nextOnBudget;
				const isSameOffBudgetFamilySwitch =
					isTrackingSubtypeSwitch ||
					isInvestmentSubtypeSwitch ||
					isLoanSubtypeSwitch;
				const leavingInvestment =
					isInvestmentAccountType(current.type) && !nextIsInvestment;
				if (classificationChanged && !isSameOffBudgetFamilySwitch) {
					if (hasTransactions(tx, accountId)) {
						throw new ServiceError(
							409,
							"Cannot change account type or on-budget status with transaction history",
						);
					}
					if (hasHoldings(tx, accountId)) {
						throw new ServiceError(
							409,
							"Cannot change account type or on-budget status while holdings exist",
						);
					}
					if (hasInvestmentTransactions(tx, accountId)) {
						throw new ServiceError(
							409,
							"Cannot change account type or on-budget status with investment transactions",
						);
					}
					if (
						leavingInvestment &&
						current.cashSettlementBalance !== DEFAULT_CASH_SETTLEMENT_BALANCE
					) {
						throw new ServiceError(
							409,
							"Clear the cash settlement balance before changing account type",
						);
					}
				}
				const nextValuationMode = leavingInvestment
					? DEFAULT_INVESTMENT_VALUATION_MODE
					: current.valuationMode;
				const nextCashSettlementBalance = leavingInvestment
					? DEFAULT_CASH_SETTLEMENT_BALANCE
					: current.cashSettlementBalance;
				const investmentSettingsRefusal = accountInvestmentSettingsRefusal(
					nextType,
					{
						valuationMode: nextValuationMode,
						cashSettlementBalance: nextCashSettlementBalance,
					},
				);
				if (investmentSettingsRefusal) {
					throw new ServiceError(422, investmentSettingsRefusal);
				}
				const {
					applyAttributionToExisting,
					loanTerms,
					autoInterestEnabled,
					cardTerms,
					pairing,
					...accountInput
				} = input;
				requireCardTermsAllowed(nextType, nextOnBudget, cardTerms ?? null);
				const nextLoanTerms = resolveLoanTerms(
					nextType,
					loanTerms,
					loanProfile?.terms,
				);
				if (autoInterestEnabled !== undefined && !nextLoanTerms) {
					throw new ServiceError(
						422,
						"Auto-interest applies only to Loan Accounts",
					);
				}
				requireAttributionMember(tx, budgetId, input.attributedUserId);
				if (
					applyAttributionToExisting &&
					input.attributedUserId !== undefined &&
					input.attributedUserId !== current.attributedUserId
				) {
					reattributeExisting(tx, accountId, input.attributedUserId);
				}
				const updateValues: Partial<typeof financialAccount.$inferInsert> = {
					...accountInput,
					onBudget: nextOnBudget,
					// An account that stops being a card drops its terms.
					...(!takesCardTerms(nextType, nextOnBudget)
						? cardTermsToColumns(null)
						: cardTerms !== undefined
							? cardTermsToColumns(cardTerms)
							: {}),
					// Editing an account that is already closed keeps its date.
					...(input.closed === undefined || input.closed === current.closed
						? {}
						: {
								closedDate: input.closed ? today : null,
							}),
					...(leavingInvestment
						? {
								valuationMode: nextValuationMode,
								cashSettlementBalance: nextCashSettlementBalance,
							}
						: {}),
					updatedAt: new Date(),
				};
				if (normalizedNotes !== undefined) {
					updateValues.notes = normalizedNotes;
				}
				tx.update(financialAccount)
					.set(updateValues)
					.where(eq(financialAccount.id, accountId))
					.run();
				if (nextLoanTerms) {
					const profile = {
						terms: nextLoanTerms,
						autoInterestEnabled:
							autoInterestEnabled ??
							loanProfile?.autoInterestEnabled ??
							(DEFAULT_AUTO_INTEREST_ENABLED && !isLinked(tx, accountId)),
					};
					if (ledger) changeLoanProfile(tx, ledger, accountId, profile);
					else openLoanProfile(tx, accountId, { ...profile, today });
				} else if (loanProfile) {
					deleteLoanProfile(tx, accountId);
				}
				const nextClosed = input.closed ?? current.closed;
				if (pairing) {
					applyLoanPairing(
						tx,
						budgetId,
						{ id: accountId, type: nextType, closed: nextClosed },
						pairing,
					);
				} else if (pairing === null || nextClosed) {
					savePairedCategory(tx, accountId, null);
				} else {
					syncPairedTarget(tx, accountId);
				}
				// A closed account no longer syncs, so its Pending Transactions go.
				if (input.closed && !current.closed) {
					discardPendingTransactions(tx, { accountId });
				}
				if (classificationChanged && !isSameOffBudgetFamilySwitch) {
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
				const updated = getAccountSummary(
					tx,
					budgetId,
					accountId,
					this.resolvers,
				);
				if (input.closed && !current.closed) {
					recordClosedAccountValuation(tx, budgetId, updated, this.now());
				}
				return updated;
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
				if (hasHoldings(tx, accountId)) {
					throw new ServiceError(
						409,
						"Close accounts with holdings instead of deleting",
					);
				}
				if (hasInvestmentTransactions(tx, accountId)) {
					throw new ServiceError(
						409,
						"Close accounts with investment transactions instead of deleting",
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
				const referencedByRule = tx
					.select({
						conditions: transactionRule.conditions,
						actions: transactionRule.actions,
					})
					.from(transactionRule)
					.where(eq(transactionRule.budgetId, budgetId))
					.all()
					.some((rule) =>
						ruleReferenceIds(rule, "account").includes(accountId),
					);
				if (referencedByRule)
					throw new ServiceError(
						409,
						"Remove this account from Transaction Rules before deleting it",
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
		requireReconcilable(requireAccount(this.db, budgetId, accountId));
		return summarizeCleared(this.db, input);
	}

	reconcile(budgetId: string, draft: ReconcileInput): ReconcileResult {
		const input = ledgerInput(reconcileInput, draft);
		return this.db.transaction(
			(db) => {
				const { accountId, date, statementBalance, createAdjustment } = input;
				const account = requireAccount(db, budgetId, accountId);
				requireReconcilable(account);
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
