import { and, asc, eq, inArray, min, sql } from "drizzle-orm";
import {
	bankAccountLink,
	budget,
	category,
	categoryGroup,
	financialAccount,
	loanAccountProfile,
	target,
	transaction,
} from "@/db/schema";
import {
	addMonths,
	type BudgetRole,
	clampDayToMonth,
	type Day,
	isLoanAccountType,
	isValidMonth,
	LOAN_ACCOUNT_TYPES,
	type LoanAccountType,
	type Minor,
	type Month,
	monthFromDay,
	type SyncMode,
} from "@/lib/contracts/common";
import {
	type CarryingCreditCardDto,
	type CreateLoanAccountInput,
	createLoanAccountInputSchema,
	creditCardDebtMetadataProblem,
	defaultAutoInterestEnabled,
	type LoanAccountDto,
	type LoanExpenseGroupDto,
	type LoanPlannerOverviewDto,
	type LoanProfileFieldsInput,
	loanProfileFieldsSchema,
	pairedLoanCategoryModeRefusal,
	pairedLoanTargetProblem,
	type UpdateCreditCardTermsInput,
	type UpdateLoanAccountInput,
	updateCreditCardTermsInputSchema,
	updateLoanAccountInputSchema,
} from "@/lib/contracts/loans";
import { generateId } from "@/lib/id";
import { computeMonthlyInterestMinor } from "@/lib/planning/loan-planner";
import { getTodayInTimezone } from "@/lib/planning/occurrences";
import { targetDefinitionFromInput } from "@/lib/planning/target-definition";
import { discardPendingTransactions } from "../bank-sync/pending-transactions";
import {
	insertAccount,
	postSystemBalanceEntry,
	requireAccount,
} from "./account-service";
import { requireModeAllows } from "./budget-mode-guard";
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

const MAX_CATCH_UP_MONTHS = 120;

function lookupAccountSyncMode(
	db: DbExecutor,
	accountId: string,
): SyncMode | "manual" {
	const link = db
		.select({ syncMode: bankAccountLink.syncMode })
		.from(bankAccountLink)
		.where(eq(bankAccountLink.accountId, accountId))
		.get();
	return link?.syncMode ?? "manual";
}

function accountWorkingBalance(db: DbExecutor, accountId: string): Minor {
	const row = db
		.select({
			total: sql<number>`coalesce(sum(${transaction.amount}), 0)`,
		})
		.from(transaction)
		.where(eq(transaction.accountId, accountId))
		.get();
	return row?.total ?? 0;
}

function createExpenseCategoryForLoan(
	tx: DbExecutor,
	budgetId: string,
	groupId: string,
	name: string,
): string {
	const group = tx
		.select({ id: categoryGroup.id, kind: categoryGroup.kind })
		.from(categoryGroup)
		.where(
			and(eq(categoryGroup.id, groupId), eq(categoryGroup.budgetId, budgetId)),
		)
		.get();
	if (!group) throw new ServiceError(404, "Category group not found");
	if (group.kind !== "expense") {
		throw new ServiceError(
			422,
			"Paired Loan Account categories must belong to an expense Category Group",
		);
	}
	const maxRow = tx
		.select({
			maxOrder: sql<number | null>`max(${category.sortOrder})`,
		})
		.from(category)
		.where(eq(category.groupId, groupId))
		.get();
	const id = generateId();
	tx.insert(category)
		.values({
			id,
			groupId,
			name: name.trim(),
			sortOrder: (maxRow?.maxOrder ?? -1) + 1,
		})
		.run();
	return id;
}

function validateAndSyncPairedCategory(
	tx: DbExecutor,
	{
		budgetId,
		accountId,
		pairedCategoryId,
		minimumPayment,
		paymentDueDay,
		requestedTargetAmount,
	}: {
		budgetId: string;
		accountId: string;
		pairedCategoryId: string;
		minimumPayment: Minor;
		paymentDueDay: number;
		requestedTargetAmount?: Minor;
	},
): void {
	requireModeAllows(tx, budgetId, pairedLoanCategoryModeRefusal, {
		createError: (message, status) => new ServiceError(status, message),
	});

	const catRow = tx
		.select({
			id: category.id,
			linkedAccountId: category.linkedAccountId,
			groupKind: categoryGroup.kind,
		})
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(
			and(
				eq(category.id, pairedCategoryId),
				eq(categoryGroup.budgetId, budgetId),
			),
		)
		.get();

	if (!catRow) throw new ServiceError(404, "Category not found");
	if (catRow.groupKind !== "expense" || catRow.linkedAccountId !== null) {
		throw new ServiceError(
			422,
			"Paired Loan Account categories must be regular expense Categories, not Credit Card Payment Categories",
		);
	}

	const existingPair = tx
		.select({ accountId: loanAccountProfile.accountId })
		.from(loanAccountProfile)
		.where(eq(loanAccountProfile.pairedCategoryId, pairedCategoryId))
		.get();
	if (existingPair && existingPair.accountId !== accountId) {
		throw new ServiceError(
			409,
			"This Category is already paired with another Loan Account",
		);
	}

	const existingTarget = tx
		.select({ amount: target.amount })
		.from(target)
		.where(eq(target.categoryId, pairedCategoryId))
		.get();

	const targetAmount =
		requestedTargetAmount !== undefined
			? requestedTargetAmount
			: Math.max(minimumPayment, existingTarget?.amount ?? minimumPayment);

	const targetProblem = pairedLoanTargetProblem(
		{ cadence: "monthly", amount: targetAmount },
		minimumPayment,
	);
	if (targetProblem) {
		throw new ServiceError(422, targetProblem);
	}

	const values = targetDefinitionFromInput({
		cadence: "monthly",
		rolloverBehavior: "set_aside",
		amount: targetAmount,
		dayOfMonth: paymentDueDay,
	});

	tx.insert(target)
		.values({ id: generateId(), categoryId: pairedCategoryId, ...values })
		.onConflictDoUpdate({
			target: target.categoryId,
			set: { ...values, updatedAt: new Date() },
		})
		.run();
}

export function upsertLoanAccountProfileInTx(
	tx: DbExecutor,
	budgetId: string,
	accountId: string,
	draft: Partial<LoanProfileFieldsInput> & {
		targetAmount?: Minor;
		createPairedCategory?: { groupId: string; name: string };
	},
): void {
	const existing = tx
		.select()
		.from(loanAccountProfile)
		.where(eq(loanAccountProfile.accountId, accountId))
		.get();

	const syncMode = lookupAccountSyncMode(tx, accountId);

	const merged = ledgerInput(loanProfileFieldsSchema, {
		aprBasisPoints: draft.aprBasisPoints ?? existing?.aprBasisPoints ?? 0,
		minimumPayment: draft.minimumPayment ?? existing?.minimumPayment ?? 0,
		monthlyEscrowFees:
			draft.monthlyEscrowFees ?? existing?.monthlyEscrowFees ?? 0,
		paymentDueDay: draft.paymentDueDay ?? existing?.paymentDueDay ?? 1,
		autoInterestEnabled:
			draft.autoInterestEnabled ??
			existing?.autoInterestEnabled ??
			defaultAutoInterestEnabled(syncMode),
		lastInterestPostedMonth:
			draft.lastInterestPostedMonth !== undefined
				? draft.lastInterestPostedMonth
				: (existing?.lastInterestPostedMonth ?? null),
		pairedCategoryId:
			draft.pairedCategoryId !== undefined
				? draft.pairedCategoryId
				: (existing?.pairedCategoryId ?? null),
	});

	let resolvedPairedCategoryId = merged.pairedCategoryId ?? null;
	if (draft.createPairedCategory) {
		requireModeAllows(tx, budgetId, pairedLoanCategoryModeRefusal, {
			createError: (message, status) => new ServiceError(status, message),
		});
		resolvedPairedCategoryId = createExpenseCategoryForLoan(
			tx,
			budgetId,
			draft.createPairedCategory.groupId,
			draft.createPairedCategory.name,
		);
	}

	if (resolvedPairedCategoryId !== null) {
		validateAndSyncPairedCategory(tx, {
			budgetId,
			accountId,
			pairedCategoryId: resolvedPairedCategoryId,
			minimumPayment: merged.minimumPayment,
			paymentDueDay: merged.paymentDueDay,
			requestedTargetAmount: draft.targetAmount,
		});
	}

	const autoInterestEnabled =
		merged.autoInterestEnabled ?? defaultAutoInterestEnabled(syncMode);

	const values = {
		accountId,
		aprBasisPoints: merged.aprBasisPoints,
		minimumPayment: merged.minimumPayment,
		monthlyEscrowFees: merged.monthlyEscrowFees,
		paymentDueDay: merged.paymentDueDay,
		autoInterestEnabled,
		lastInterestPostedMonth: merged.lastInterestPostedMonth ?? null,
		pairedCategoryId: resolvedPairedCategoryId,
		updatedAt: new Date(),
	};

	tx.insert(loanAccountProfile)
		.values(values)
		.onConflictDoUpdate({
			target: loanAccountProfile.accountId,
			set: values,
		})
		.run();
}

function buildLoanAccountDto(
	tx: DbExecutor,
	budgetId: string,
	accountId: string,
): LoanAccountDto {
	const account = requireAccount(tx, budgetId, accountId);
	if (!isLoanAccountType(account.type)) {
		throw new ServiceError(422, "Account is not a Loan Account");
	}
	const profileRow = tx
		.select()
		.from(loanAccountProfile)
		.where(eq(loanAccountProfile.accountId, accountId))
		.get();

	const syncMode = lookupAccountSyncMode(tx, accountId);
	const workingBalance = accountWorkingBalance(tx, accountId);
	const principalBalance = Math.max(0, -workingBalance);

	let pairedCategoryName: string | null = null;
	let pairedTargetAmount: Minor | null = null;
	if (profileRow?.pairedCategoryId) {
		const catInfo = tx
			.select({
				name: category.name,
				targetAmount: target.amount,
			})
			.from(category)
			.leftJoin(target, eq(target.categoryId, category.id))
			.where(eq(category.id, profileRow.pairedCategoryId))
			.get();
		pairedCategoryName = catInfo?.name ?? null;
		pairedTargetAmount = catInfo?.targetAmount ?? null;
	}

	const aprBasisPoints = profileRow?.aprBasisPoints ?? 0;
	return {
		accountId: account.id,
		name: account.name,
		type: account.type as LoanAccountType,
		closed: account.closed,
		notes: account.notes,
		workingBalance,
		principalBalance,
		syncMode,
		estimatedMonthlyInterestMinor: computeMonthlyInterestMinor(
			principalBalance,
			aprBasisPoints,
		),
		profile: {
			accountId: account.id,
			aprBasisPoints,
			minimumPayment: profileRow?.minimumPayment ?? 0,
			monthlyEscrowFees: profileRow?.monthlyEscrowFees ?? 0,
			paymentDueDay: profileRow?.paymentDueDay ?? 1,
			autoInterestEnabled:
				profileRow?.autoInterestEnabled ?? defaultAutoInterestEnabled(syncMode),
			lastInterestPostedMonth: profileRow?.lastInterestPostedMonth ?? null,
			pairedCategoryId: profileRow?.pairedCategoryId ?? null,
			pairedCategoryName,
			pairedTargetAmount,
		},
	};
}

function buildCreditCardDto(
	tx: DbExecutor,
	budgetId: string,
	accountId: string,
): CarryingCreditCardDto {
	const account = requireAccount(tx, budgetId, accountId);
	if (account.type !== "credit_card" || !account.onBudget) {
		throw new ServiceError(422, "Account is not a Credit Card Budget Account");
	}
	const workingBalance = accountWorkingBalance(tx, accountId);
	const principalBalance = Math.max(0, -workingBalance);
	const linkedCat = tx
		.select({ id: category.id })
		.from(category)
		.where(eq(category.linkedAccountId, accountId))
		.get();
	return {
		accountId: account.id,
		name: account.name,
		closed: account.closed,
		workingBalance,
		principalBalance,
		isCarryingBalance: workingBalance < 0,
		aprBasisPoints: account.aprBasisPoints ?? null,
		minimumPayment: account.minimumPayment ?? null,
		paymentDueDay: account.paymentDueDay ?? null,
		linkedCategoryId: linkedCat?.id ?? null,
		syncMode: lookupAccountSyncMode(tx, accountId),
	};
}

function postLoanInterestRow(
	tx: DbExecutor,
	budgetId: string,
	{
		accountId,
		date,
		month,
		interestMinor,
		escrowMinor,
		reviewStatus,
	}: {
		accountId: string;
		date: Day;
		month: Month;
		interestMinor: Minor;
		escrowMinor: Minor;
		reviewStatus: "needs_review" | "reviewed";
	},
): string {
	const payeeName =
		escrowMinor > 0 ? "Loan Interest & Escrow" : "Loan Interest";
	const { id: payeeId } = new PayeeService(tx).findOrCreateByName(
		budgetId,
		payeeName,
	);
	const memo =
		escrowMinor > 0
			? `Monthly loan interest & escrow/fees (${month})`
			: `Monthly loan interest (${month})`;
	const id = generateId();
	tx.insert(transaction)
		.values({
			id,
			accountId,
			date,
			amount: -(interestMinor + escrowMinor),
			payeeId,
			categoryId: null,
			memo,
			entryKind: "normal",
			cleared: false,
			reconciled: false,
			reviewStatus,
		})
		.run();
	return id;
}

export class LoanService {
	constructor(private readonly db: LedgerDb) {}

	getOverview(budgetId: string, now = new Date()): LoanPlannerOverviewDto {
		const budgetRow = this.db
			.select({
				id: budget.id,
				mode: budget.mode,
				currency: budget.currency,
				timezone: budget.timezone,
			})
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();
		if (!budgetRow) {
			throw new ServiceError(404, "Budget not found");
		}
		const today = getTodayInTimezone(budgetRow.timezone, now);
		const currentMonth = monthFromDay(today);

		const loanRows = this.db
			.select({ id: financialAccount.id })
			.from(financialAccount)
			.where(
				and(
					eq(financialAccount.budgetId, budgetId),
					eq(financialAccount.closed, false),
					inArray(financialAccount.type, LOAN_ACCOUNT_TYPES),
				),
			)
			.orderBy(asc(financialAccount.sortOrder), asc(financialAccount.id))
			.all();

		const cardRows = this.db
			.select({ id: financialAccount.id })
			.from(financialAccount)
			.where(
				and(
					eq(financialAccount.budgetId, budgetId),
					eq(financialAccount.closed, false),
					eq(financialAccount.type, "credit_card"),
					eq(financialAccount.onBudget, true),
				),
			)
			.orderBy(asc(financialAccount.sortOrder), asc(financialAccount.id))
			.all();

		const expenseGroups: LoanExpenseGroupDto[] = [];
		if (budgetRow.mode === "zero_based") {
			const groupRows = this.db
				.select({
					id: categoryGroup.id,
					name: categoryGroup.name,
				})
				.from(categoryGroup)
				.where(
					and(
						eq(categoryGroup.budgetId, budgetId),
						eq(categoryGroup.kind, "expense"),
					),
				)
				.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.id))
				.all();

			if (groupRows.length > 0) {
				const groupIds = groupRows.map((g) => g.id);
				const catRows = this.db
					.select({
						id: category.id,
						groupId: category.groupId,
						name: category.name,
						linkedAccountId: category.linkedAccountId,
						pairedLoanAccountId: loanAccountProfile.accountId,
					})
					.from(category)
					.leftJoin(
						loanAccountProfile,
						eq(loanAccountProfile.pairedCategoryId, category.id),
					)
					.where(inArray(category.groupId, groupIds))
					.orderBy(asc(category.sortOrder), asc(category.id))
					.all();

				const catsByGroup = new Map<
					string,
					LoanExpenseGroupDto["categories"]
				>();
				for (const cat of catRows) {
					if (cat.linkedAccountId !== null) continue;
					const list = catsByGroup.get(cat.groupId) ?? [];
					list.push({
						id: cat.id,
						name: cat.name,
						pairedLoanAccountId: cat.pairedLoanAccountId ?? null,
					});
					catsByGroup.set(cat.groupId, list);
				}

				for (const g of groupRows) {
					expenseGroups.push({
						id: g.id,
						name: g.name,
						categories: catsByGroup.get(g.id) ?? [],
					});
				}
			}
		}

		return {
			budgetId,
			budgetMode: budgetRow.mode,
			currency: budgetRow.currency,
			currentMonth,
			today,
			loans: loanRows.map(({ id }) =>
				buildLoanAccountDto(this.db, budgetId, id),
			),
			creditCards: cardRows.map(({ id }) =>
				buildCreditCardDto(this.db, budgetId, id),
			),
			expenseGroups,
		};
	}

	createLoanAccount(
		budgetId: string,
		draft: CreateLoanAccountInput,
		actorRole: BudgetRole,
	): LoanAccountDto {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(createLoanAccountInputSchema, draft);

		return this.db.transaction(
			(tx) => {
				const budgetRow = requireBudget(tx, budgetId);
				const openingDate =
					parsed.openingDate ?? getTodayInTimezone(budgetRow.timezone);
				const notes = normalizeOptionalText(parsed.notes) ?? null;

				const accountId = insertAccount(tx, budgetId, {
					name: parsed.name,
					type: parsed.type,
					onBudget: false,
					notes,
				});

				if (parsed.principalBalance > 0) {
					postSystemBalanceEntry(tx, budgetId, {
						accountId,
						date: openingDate,
						amount: -parsed.principalBalance,
						entryKind: "opening",
					});
				}

				upsertLoanAccountProfileInTx(tx, budgetId, accountId, {
					aprBasisPoints: parsed.aprBasisPoints,
					minimumPayment: parsed.minimumPayment,
					monthlyEscrowFees: parsed.monthlyEscrowFees,
					paymentDueDay: parsed.paymentDueDay,
					autoInterestEnabled: parsed.autoInterestEnabled,
					lastInterestPostedMonth: parsed.lastInterestPostedMonth,
					pairedCategoryId: parsed.pairedCategoryId,
					targetAmount: parsed.targetAmount,
					createPairedCategory: parsed.createPairedCategory,
				});

				return buildLoanAccountDto(tx, budgetId, accountId);
			},
			{ behavior: "immediate" },
		);
	}

	updateLoanAccount(
		budgetId: string,
		accountId: string,
		draft: UpdateLoanAccountInput,
		actorRole: BudgetRole,
	): LoanAccountDto {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(updateLoanAccountInputSchema, draft);
		const normalizedNotes = normalizeOptionalText(parsed.notes);

		return this.db.transaction(
			(tx) => {
				const current = requireAccount(tx, budgetId, accountId);
				if (!isLoanAccountType(current.type)) {
					throw new ServiceError(422, "Account is not a Loan Account");
				}

				const accountPatch: Partial<typeof financialAccount.$inferInsert> = {};
				if (parsed.name !== undefined) accountPatch.name = parsed.name;
				if (parsed.type !== undefined) accountPatch.type = parsed.type;
				if (normalizedNotes !== undefined) accountPatch.notes = normalizedNotes;
				if (parsed.closed !== undefined) accountPatch.closed = parsed.closed;

				if (Object.keys(accountPatch).length > 0) {
					tx.update(financialAccount)
						.set({ ...accountPatch, updatedAt: new Date() })
						.where(eq(financialAccount.id, accountId))
						.run();
					if (parsed.closed && !current.closed) {
						discardPendingTransactions(tx, { accountId });
					}
				}

				upsertLoanAccountProfileInTx(tx, budgetId, accountId, {
					aprBasisPoints: parsed.aprBasisPoints,
					minimumPayment: parsed.minimumPayment,
					monthlyEscrowFees: parsed.monthlyEscrowFees,
					paymentDueDay: parsed.paymentDueDay,
					autoInterestEnabled: parsed.autoInterestEnabled,
					lastInterestPostedMonth: parsed.lastInterestPostedMonth,
					pairedCategoryId: parsed.pairedCategoryId,
					targetAmount: parsed.targetAmount,
					createPairedCategory: parsed.createPairedCategory,
				});

				return buildLoanAccountDto(tx, budgetId, accountId);
			},
			{ behavior: "immediate" },
		);
	}

	updateCreditCardTerms(
		budgetId: string,
		accountId: string,
		draft: UpdateCreditCardTermsInput,
		actorRole: BudgetRole,
	): CarryingCreditCardDto {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(updateCreditCardTermsInputSchema, draft);

		return this.db.transaction(
			(tx) => {
				const current = requireAccount(tx, budgetId, accountId);
				const nextApr =
					parsed.aprBasisPoints !== undefined
						? parsed.aprBasisPoints
						: current.aprBasisPoints;
				const nextMin =
					parsed.minimumPayment !== undefined
						? parsed.minimumPayment
						: current.minimumPayment;
				const nextDue =
					parsed.paymentDueDay !== undefined
						? parsed.paymentDueDay
						: current.paymentDueDay;

				const problem = creditCardDebtMetadataProblem({
					type: current.type,
					onBudget: current.onBudget,
					aprBasisPoints: nextApr,
					minimumPayment: nextMin,
					paymentDueDay: nextDue,
				});
				if (problem) throw new ServiceError(422, problem);

				tx.update(financialAccount)
					.set({
						aprBasisPoints: nextApr,
						minimumPayment: nextMin,
						paymentDueDay: nextDue,
						updatedAt: new Date(),
					})
					.where(eq(financialAccount.id, accountId))
					.run();

				return buildCreditCardDto(tx, budgetId, accountId);
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Auto-posts editable monthly interest (and flat escrow/fees) transactions
	 * on due billing cycles for open Loan Accounts where `autoInterestEnabled`
	 * is true. Returns the number of posted billing-cycle transactions.
	 */
	catchUpMonthlyInterest(budgetId: string, now = new Date()): number {
		let postedCount = 0;
		this.db.transaction(
			(tx) => {
				const budgetRow = requireBudget(tx, budgetId);
				const today = getTodayInTimezone(budgetRow.timezone, now);
				const currentMonth = monthFromDay(today);

				const eligible = tx
					.select({
						account: financialAccount,
						profile: loanAccountProfile,
					})
					.from(loanAccountProfile)
					.innerJoin(
						financialAccount,
						eq(financialAccount.id, loanAccountProfile.accountId),
					)
					.where(
						and(
							eq(financialAccount.budgetId, budgetId),
							eq(financialAccount.closed, false),
							eq(loanAccountProfile.autoInterestEnabled, true),
						),
					)
					.all();

				for (const { account, profile } of eligible) {
					if (!isLoanAccountType(account.type)) continue;

					let accountStartDay: Day | null = null;
					let cursorMonth: Month;
					if (
						profile.lastInterestPostedMonth &&
						isValidMonth(profile.lastInterestPostedMonth)
					) {
						cursorMonth = addMonths(profile.lastInterestPostedMonth, 1);
					} else {
						const earliestTx = tx
							.select({ earliest: min(transaction.date) })
							.from(transaction)
							.where(eq(transaction.accountId, account.id))
							.get();
						accountStartDay =
							earliestTx?.earliest ??
							getTodayInTimezone(budgetRow.timezone, account.createdAt);
						cursorMonth = monthFromDay(accountStartDay);
					}

					let lastPosted = profile.lastInterestPostedMonth;
					let steps = 0;

					while (cursorMonth <= currentMonth && steps < MAX_CATCH_UP_MONTHS) {
						steps += 1;
						const dueDate = clampDayToMonth(cursorMonth, profile.paymentDueDay);
						if (dueDate > today) break;

						if (accountStartDay !== null && dueDate < accountStartDay) {
							cursorMonth = addMonths(cursorMonth, 1);
							continue;
						}

						const workingBalance = accountWorkingBalance(tx, account.id);
						const principalMinor = Math.max(0, -workingBalance);
						if (principalMinor > 0) {
							const interestMinor = computeMonthlyInterestMinor(
								principalMinor,
								profile.aprBasisPoints,
							);
							const escrowMinor = Math.max(0, profile.monthlyEscrowFees);
							if (interestMinor + escrowMinor > 0) {
								postLoanInterestRow(tx, budgetId, {
									accountId: account.id,
									date: dueDate,
									month: cursorMonth,
									interestMinor,
									escrowMinor,
									reviewStatus: "needs_review",
								});
								postedCount += 1;
							}
						}
						lastPosted = cursorMonth;
						cursorMonth = addMonths(cursorMonth, 1);
					}

					if (lastPosted !== profile.lastInterestPostedMonth) {
						tx.update(loanAccountProfile)
							.set({
								lastInterestPostedMonth: lastPosted,
								updatedAt: new Date(),
							})
							.where(eq(loanAccountProfile.accountId, account.id))
							.run();
					}
				}
			},
			{ behavior: "immediate" },
		);
		return postedCount;
	}
}
