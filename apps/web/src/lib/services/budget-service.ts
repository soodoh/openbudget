import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import {
	budget,
	budgetMember,
	category,
	categoryGroup,
	financialAccount,
	importMapping,
	investmentHolding,
	payee,
	scheduledTransaction,
	scheduledTransactionSplit,
	scheduledTransactionSplitTag,
	scheduledTransactionTag,
	tag,
	target,
	transaction,
	user,
} from "../../db/schema";
import {
	isBankSyncRunning,
	moveBankConnections,
} from "../bank-sync/fresh-start-move";
import {
	DEFAULT_FORECAST_INCOME_GROUP,
	getBudgetTemplate,
	STARTER_TAGS,
} from "../budget-templates";
import type {
	BudgetTemplateId,
	FreshStartInput,
	MemberAvatarDto,
	UpdateBudgetInput,
} from "../contracts/budget";
import { referenceMonthlyIncomeModeRefusal } from "../contracts/budget";
import {
	type BudgetMode,
	type BudgetRole,
	COLLABORATION_SETTING_KEYS,
	crossBoundaryTransferRequiresCategory,
	isValidBudgetMode,
	isValidMonth,
	isValidReferenceMonthlyIncome,
	isValidTimezone,
	type Month,
	REFERENCE_MONTHLY_INCOME_INVALID_MESSAGE,
} from "../contracts/common";
import { DEFAULT_AUTO_INTEREST_ENABLED } from "../contracts/loans";
import { isSupportedCurrency } from "../currency";
import { generateId } from "../id";
import { requireModeAllows } from "./budget-mode-guard";
import { cloneDashboardPreference } from "./dashboard-preferences-service";
import { catchUpDuePostings } from "./due-postings";
import { cloneFocusedViews } from "./focused-view-service";
import { forecastFreshStartHooks } from "./forecast-fresh-start";
import { readAccountCarryOvers } from "./fresh-start-accounts";
import { cloneGoals } from "./goal-fresh-start";
import { openLoanProfile } from "./loan-account-profile";
import { savePairedCategory } from "./loan-category-pairing";
import { requireWriteRole, ServiceError } from "./payee-service";
import { cloneSavedReports } from "./saved-report-service";
import { cloneTransactionRules } from "./transaction-rule-fresh-start";

type Db = BunSQLiteDatabase<typeof schema>;

export type FreshStartTransaction = Parameters<
	Parameters<Db["transaction"]>[0]
>[0];

export interface FreshStartHookContext {
	tx: FreshStartTransaction;
	sourceBudgetId: string;
	targetBudgetId: string;
	sourceMode: BudgetMode;
	targetMode: BudgetMode;
	startMonth: Month;
	accountIds: ReadonlyMap<string, string>;
	groupIds: ReadonlyMap<string, string>;
	categoryIds: ReadonlyMap<string, string>;
	payeeIds: ReadonlyMap<string, string>;
	tagIds: ReadonlyMap<string, string>;
	scheduledTransactionIds: ReadonlyMap<string, string>;
}

export interface FreshStartExpenseCategoryContext
	extends FreshStartHookContext {
	sourceCategoryId: string;
	targetCategoryId: string;
	targetGroupId: string;
	categoryName: string;
	groupName: string;
}

export interface FreshStartHooks {
	onForecastExpenseCategory?: (
		context: FreshStartExpenseCategoryContext,
	) => void;
	afterClone?: (context: FreshStartHookContext) => void;
}

export interface BudgetServiceOptions {
	freshStartHooks?: readonly FreshStartHooks[];
	/** The clock Fresh Start checks Bank Sync leases against. */
	now?: () => Date;
}

const CREDIT_CARD_PAYMENTS_GROUP = "Credit Card Payments";

export class BudgetServiceError extends ServiceError {
	declare readonly status: 400 | 403 | 404 | 409 | 422;

	constructor(message: string, status: 400 | 403 | 404 | 409 | 422) {
		super(status, message);
	}
}

/**
 * Inserts a new **Budget** with `userId` as its only Owner. Every path that
 * creates a Budget (create, Fresh Start, Migration Import) goes through here.
 */
export function insertBudget(
	db: Pick<Db, "insert">,
	userId: string,
	input: Omit<
		typeof budget.$inferInsert,
		| "id"
		| "createdBy"
		| "revision"
		| "minRetainedRevision"
		| "createdAt"
		| "updatedAt"
	>,
) {
	const created = db
		.insert(budget)
		.values({ ...input, id: generateId(), createdBy: userId })
		.returning()
		.get();
	db.insert(budgetMember)
		.values({ id: generateId(), budgetId: created.id, userId, role: "owner" })
		.run();
	return created;
}

export class BudgetService {
	private readonly freshStartHooks: readonly FreshStartHooks[];
	private readonly now: () => Date;

	constructor(
		private db: Db,
		options?: BudgetServiceOptions,
	) {
		this.freshStartHooks = options?.freshStartHooks ?? [];
		this.now = options?.now ?? (() => new Date());
	}

	create(
		userId: string,
		input: {
			name: string;
			currency?: string;
			template?: BudgetTemplateId;
			mode?: BudgetMode;
			timezone?: string;
		},
	): typeof budget.$inferSelect {
		const currency = input.currency === undefined ? "USD" : input.currency;
		if (!isSupportedCurrency(currency))
			throw new BudgetServiceError("Unsupported currency", 400);
		const template = input.template === undefined ? "blank" : input.template;
		if (template !== "blank" && template !== "standard") {
			throw new BudgetServiceError("Unknown budget template", 400);
		}
		const mode = input.mode === undefined ? "zero_based" : input.mode;
		if (!isValidBudgetMode(mode)) {
			throw new BudgetServiceError("Invalid budget mode", 400);
		}
		const timezone = input.timezone === undefined ? "UTC" : input.timezone;
		if (!isValidTimezone(timezone)) {
			throw new BudgetServiceError("Invalid timezone", 400);
		}
		return this.db.transaction((tx) => {
			const created = insertBudget(tx, userId, {
				name: input.name,
				currency,
				mode,
				timezone,
			});
			getBudgetTemplate(mode, template).forEach((group, sortOrder) => {
				const groupId = generateId();
				tx.insert(categoryGroup)
					.values({
						id: groupId,
						budgetId: created.id,
						name: group.name,
						kind: group.kind,
						sortOrder,
					})
					.run();
				if (group.categories.length > 0) {
					tx.insert(category)
						.values(
							group.categories.map((name, sortOrder) => ({
								id: generateId(),
								groupId,
								name,
								sortOrder,
							})),
						)
						.run();
				}
			});
			if (STARTER_TAGS.length > 0) {
				tx.insert(tag)
					.values(
						STARTER_TAGS.map((starter, sortOrder) => ({
							id: generateId(),
							budgetId: created.id,
							name: starter.name,
							color: starter.color,
							isArchived: false,
							sortOrder,
						})),
					)
					.run();
			}
			return created;
		});
	}

	listForUser(userId: string): Array<
		Pick<
			typeof budget.$inferSelect,
			| "id"
			| "name"
			| "currency"
			| "mode"
			| "timezone"
			| "createdBy"
			| "createdAt"
			| "updatedAt"
			| (typeof COLLABORATION_SETTING_KEYS)[number]
		> & {
			role: string;
			members: MemberAvatarDto[];
		}
	> {
		const rows = this.db
			.select({
				id: budget.id,
				name: budget.name,
				currency: budget.currency,
				mode: budget.mode,
				timezone: budget.timezone,
				createdBy: budget.createdBy,
				createdAt: budget.createdAt,
				updatedAt: budget.updatedAt,
				showAttributionOnSolo: budget.showAttributionOnSolo,
				autoFlagImported: budget.autoFlagImported,
				autoFlagScheduled: budget.autoFlagScheduled,
				autoFlagUncategorized: budget.autoFlagUncategorized,
				autoAssignReviewerFromAttribution:
					budget.autoAssignReviewerFromAttribution,
				role: budgetMember.role,
			})
			.from(budget)
			.innerJoin(
				budgetMember,
				and(
					eq(budgetMember.budgetId, budget.id),
					eq(budgetMember.userId, userId),
				),
			)
			.all();
		if (rows.length === 0) return [];
		// Every member of each Budget, for the switcher's avatar stack.
		const membersByBudget = new Map<string, MemberAvatarDto[]>();
		for (const row of this.db
			.select({
				budgetId: budgetMember.budgetId,
				userId: user.id,
				name: user.name,
				avatarMode: user.avatarMode,
				avatarEmoji: user.avatarEmoji,
				hasAvatarImage: sql<boolean>`${user.avatarImageKey} is not null`,
			})
			.from(budgetMember)
			.innerJoin(user, eq(user.id, budgetMember.userId))
			.where(
				inArray(
					budgetMember.budgetId,
					rows.map((row) => row.id),
				),
			)
			.orderBy(asc(budgetMember.createdAt), asc(budgetMember.id))
			.all()) {
			const { budgetId, ...member } = row;
			const list = membersByBudget.get(budgetId) ?? [];
			list.push({ ...member, hasAvatarImage: Boolean(member.hasAvatarImage) });
			membersByBudget.set(budgetId, list);
		}
		return rows.map((row) => ({
			...row,
			members: membersByBudget.get(row.id) ?? [],
		}));
	}

	getById(budgetId: string): typeof budget.$inferSelect | undefined {
		return this.db.select().from(budget).where(eq(budget.id, budgetId)).get();
	}

	update(
		budgetId: string,
		input: Omit<UpdateBudgetInput, "timezone"> & {
			timezone?: unknown;
			mode?: unknown;
		},
		actorRole: BudgetRole,
	): void {
		if (input.mode !== undefined) {
			throw new BudgetServiceError(
				"Budget mode cannot be changed after creation. Use Fresh Start to switch modes.",
				422,
			);
		}
		requireWriteRole(
			actorRole,
			"Forbidden",
			(msg) => new BudgetServiceError(msg, 403),
		);
		if (input.timezone !== undefined && actorRole !== "owner") {
			throw new BudgetServiceError(
				"Only budget owners can change the budget timezone",
				403,
			);
		}
		if (input.currency !== undefined && !isSupportedCurrency(input.currency)) {
			throw new BudgetServiceError("Unsupported currency", 400);
		}
		if (input.timezone !== undefined && !isValidTimezone(input.timezone)) {
			throw new BudgetServiceError("Invalid timezone", 400);
		}
		const changes: Partial<typeof budget.$inferInsert> = {};
		if (input.name !== undefined) changes.name = input.name;
		if (input.currency !== undefined) changes.currency = input.currency;
		if (input.timezone !== undefined) changes.timezone = input.timezone;
		for (const key of COLLABORATION_SETTING_KEYS) {
			const value = input[key];
			if (value === undefined) continue;
			if (typeof value !== "boolean")
				throw new BudgetServiceError(`${key} must be true or false`, 400);
			changes[key] = value;
		}
		const { referenceMonthlyIncome } = input;
		if (referenceMonthlyIncome !== undefined) {
			requireModeAllows(this.db, budgetId, referenceMonthlyIncomeModeRefusal, {
				createError: (message, status) =>
					new BudgetServiceError(message, status),
			});
			if (!isValidReferenceMonthlyIncome(referenceMonthlyIncome))
				throw new BudgetServiceError(
					REFERENCE_MONTHLY_INCOME_INVALID_MESSAGE,
					400,
				);
			changes.referenceMonthlyIncome = referenceMonthlyIncome;
		}
		if (Object.keys(changes).length === 0) return;
		this.db.update(budget).set(changes).where(eq(budget.id, budgetId)).run();
	}

	delete(budgetId: string): void {
		this.db.delete(budget).where(eq(budget.id, budgetId)).run();
	}

	freshStart(
		userId: string,
		sourceBudgetId: string,
		{
			name,
			month,
			mode,
			flexBuckets,
			rolloverStartingBalances,
			moveBankConnections: moveConnections = false,
			resetMemberAttribution = false,
		}: FreshStartInput,
		hooks?: FreshStartHooks,
	): typeof budget.$inferSelect {
		if (!isValidMonth(month))
			throw new BudgetServiceError("Invalid start month", 400);
		if (mode !== undefined && !isValidBudgetMode(mode))
			throw new BudgetServiceError("Invalid budget mode", 400);
		const startDate = `${month}-01`;
		return this.db.transaction(
			(tx) => {
				const source = tx
					.select({
						currency: budget.currency,
						mode: budget.mode,
						timezone: budget.timezone,
						referenceMonthlyIncome: budget.referenceMonthlyIncome,
						showAttributionOnSolo: budget.showAttributionOnSolo,
						autoFlagImported: budget.autoFlagImported,
						autoFlagScheduled: budget.autoFlagScheduled,
						autoFlagUncategorized: budget.autoFlagUncategorized,
						autoAssignReviewerFromAttribution:
							budget.autoAssignReviewerFromAttribution,
					})
					.from(budget)
					.innerJoin(
						budgetMember,
						and(
							eq(budget.id, budgetMember.budgetId),
							eq(budgetMember.userId, userId),
							eq(budgetMember.role, "owner"),
						),
					)
					.where(eq(budget.id, sourceBudgetId))
					.get();
				if (!source) throw new BudgetServiceError("Forbidden", 403);
				if (
					moveConnections &&
					isBankSyncRunning(tx, sourceBudgetId, this.now())
				) {
					throw new BudgetServiceError(
						"A Bank Connection is syncing. Try Fresh Start again in a few minutes.",
						409,
					);
				}

				// The copy starts from the source's balances, and its interest after
				// today, so what the source already owes must post first.
				const ledger = catchUpDuePostings(tx, sourceBudgetId, this.now());

				const sourceMode = source.mode;
				const targetMode: BudgetMode = mode ?? sourceMode;
				const created = insertBudget(tx, userId, {
					name,
					currency: source.currency,
					mode: targetMode,
					timezone: source.timezone,
					referenceMonthlyIncome:
						sourceMode === "zero_based" && targetMode === "zero_based"
							? source.referenceMonthlyIncome
							: null,
					showAttributionOnSolo: source.showAttributionOnSolo,
					autoFlagImported: source.autoFlagImported,
					autoFlagScheduled: source.autoFlagScheduled,
					autoFlagUncategorized: source.autoFlagUncategorized,
					autoAssignReviewerFromAttribution:
						source.autoAssignReviewerFromAttribution,
				});
				// Members and their roles carry over; the acting Owner already is one.
				const carriedMembers = new Map<string, BudgetRole>();
				for (const member of tx
					.select()
					.from(budgetMember)
					.where(eq(budgetMember.budgetId, sourceBudgetId))
					.orderBy(asc(budgetMember.createdAt), asc(budgetMember.id))
					.all()) {
					carriedMembers.set(member.userId, member.role as BudgetRole);
					if (member.userId === userId) continue;
					tx.insert(budgetMember)
						.values({
							id: generateId(),
							budgetId: created.id,
							userId: member.userId,
							role: member.role,
						})
						.run();
				}
				const accountIds = new Map<string, string>();
				const clonedOpenCreditCards: Array<{
					targetAccountId: string;
					name: string;
				}> = [];
				const accounts = readAccountCarryOvers(tx, ledger);
				for (const { account, holdings, loan, openingBalance } of accounts) {
					const id = generateId();
					accountIds.set(account.id, id);
					if (account.type === "credit_card" && account.onBudget) {
						clonedOpenCreditCards.push({
							targetAccountId: id,
							name: account.name,
						});
					}
					const attributedUserId = resetMemberAttribution
						? null
						: account.attributedUserId;
					tx.insert(financialAccount)
						.values({
							id,
							budgetId: created.id,
							name: account.name,
							type: account.type,
							onBudget: account.onBudget,
							notes: account.notes,
							valuationMode: account.valuationMode,
							cashSettlementBalance: account.cashSettlementBalance,
							cardAprBasisPoints: account.cardAprBasisPoints,
							cardMinimumPayment: account.cardMinimumPayment,
							sortOrder: account.sortOrder,
							attributedUserId,
						})
						.run();
					if (loan) {
						openLoanProfile(tx, id, {
							terms: loan.terms,
							// A copy that leaves its Bank Connection behind is a manual loan.
							autoInterestEnabled:
								loan.linked && !moveConnections
									? DEFAULT_AUTO_INTEREST_ENABLED
									: loan.autoInterestEnabled,
							today: ledger.today,
						});
					}
					if (holdings.length > 0) {
						tx.insert(investmentHolding)
							.values(
								holdings.map((holding) => ({
									id: generateId(),
									accountId: id,
									symbol: holding.symbol,
									name: holding.name,
									assetClass: holding.assetClass,
									quantity: holding.quantity,
									averageCostBasis: holding.averageCostBasis,
									quoteCurrency: holding.quoteCurrency,
									pricingSource: holding.pricingSource,
									manualPrice: holding.manualPrice,
									// Names the position at the bank, which only the Budget
									// holding the Bank Connection syncs.
									externalHoldingId: moveConnections
										? holding.externalHoldingId
										: null,
								})),
							)
							.run();
					}
					if (openingBalance !== 0) {
						tx.insert(transaction)
							.values({
								id: generateId(),
								accountId: id,
								amount: openingBalance,
								date: startDate,
								entryKind: "opening",
								attributedUserId,
								cleared: true,
								reviewStatus: "reviewed",
							})
							.run();
					}
				}

				const groupIds = new Map<string, string>();
				const sourceGroupsById = new Map<
					string,
					typeof categoryGroup.$inferSelect
				>();
				const groups = tx
					.select()
					.from(categoryGroup)
					.where(eq(categoryGroup.budgetId, sourceBudgetId))
					.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.id))
					.all();

				const categories = tx
					.select({ category, target })
					.from(category)
					.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
					.leftJoin(target, eq(target.categoryId, category.id))
					.where(eq(categoryGroup.budgetId, sourceBudgetId))
					.orderBy(asc(category.sortOrder), asc(category.id))
					.all();

				const survivingCcPaymentGroupIds = new Set<string>();
				if (targetMode === "zero_based") {
					for (const { category: cat } of categories) {
						if (
							cat.linkedAccountId !== null &&
							!accountIds.has(cat.linkedAccountId)
						) {
							continue;
						}
						survivingCcPaymentGroupIds.add(cat.groupId);
					}
				}

				const keptGroups = groups.filter((group) => {
					if (targetMode === "forecast") {
						return group.kind !== "cc_payment";
					}
					if (group.kind === "income") {
						return false;
					}
					if (group.kind === "cc_payment") {
						return survivingCcPaymentGroupIds.has(group.id);
					}
					return true;
				});

				const seedDefaultIncomeGroup =
					source.mode === "zero_based" && targetMode === "forecast";
				let sortOrderOffset = 0;
				if (seedDefaultIncomeGroup) {
					const incomeGroupId = generateId();
					tx.insert(categoryGroup)
						.values({
							id: incomeGroupId,
							budgetId: created.id,
							name: DEFAULT_FORECAST_INCOME_GROUP.name,
							kind: DEFAULT_FORECAST_INCOME_GROUP.kind,
							sortOrder: 0,
						})
						.run();
					tx.insert(category)
						.values(
							DEFAULT_FORECAST_INCOME_GROUP.categories.map(
								(catName, sortOrder) => ({
									id: generateId(),
									groupId: incomeGroupId,
									name: catName,
									sortOrder,
								}),
							),
						)
						.run();
					if (keptGroups.length > 0) {
						const minSortOrder = Math.min(
							...keptGroups.map((g) => g.sortOrder),
						);
						if (minSortOrder <= 0) {
							sortOrderOffset = 1 - minSortOrder;
						}
					}
				}

				for (const group of keptGroups) {
					const id = generateId();
					groupIds.set(group.id, id);
					sourceGroupsById.set(group.id, group);
					tx.insert(categoryGroup)
						.values({
							id,
							budgetId: created.id,
							name: group.name,
							kind: group.kind,
							sortOrder: group.sortOrder + sortOrderOffset,
							isHidden: group.isHidden,
						})
						.run();
				}

				const categoryIds = new Map<string, string>();
				const clonedForecastExpenseCategories: Array<{
					sourceCategoryId: string;
					targetCategoryId: string;
					targetGroupId: string;
					categoryName: string;
					groupName: string;
				}> = [];
				for (const { category: cat, target: sourceTarget } of categories) {
					const groupId = groupIds.get(cat.groupId);
					const sourceGroup = sourceGroupsById.get(cat.groupId);
					if (!groupId || !sourceGroup) continue;
					if (
						cat.linkedAccountId !== null &&
						(targetMode === "forecast" || !accountIds.has(cat.linkedAccountId))
					) {
						continue;
					}
					const id = generateId();
					categoryIds.set(cat.id, id);
					tx.insert(category)
						.values({
							id,
							groupId,
							name: cat.name,
							sortOrder: cat.sortOrder,
							isHidden: cat.isHidden,
							notes: cat.notes,
							linkedAccountId:
								targetMode === "zero_based" && cat.linkedAccountId !== null
									? (accountIds.get(cat.linkedAccountId) ?? null)
									: null,
						})
						.run();
					if (
						sourceMode === "zero_based" &&
						targetMode === "zero_based" &&
						sourceTarget
					) {
						tx.insert(target)
							.values({
								...sourceTarget,
								id: generateId(),
								categoryId: id,
								createdAt: undefined,
								updatedAt: undefined,
							})
							.run();
					}
					if (targetMode === "forecast" && sourceGroup.kind === "expense") {
						clonedForecastExpenseCategories.push({
							sourceCategoryId: cat.id,
							targetCategoryId: id,
							targetGroupId: groupId,
							categoryName: cat.name,
							groupName: sourceGroup.name,
						});
					}
				}

				// Only Zero-Based Mode pairs loans. The copied Targets already follow
				// the loans' terms.
				if (sourceMode === "zero_based" && targetMode === "zero_based") {
					for (const { account, loan } of accounts) {
						const accountId = accountIds.get(account.id);
						const pairedCategoryId =
							loan?.pairedCategoryId && categoryIds.get(loan.pairedCategoryId);
						if (accountId && pairedCategoryId)
							savePairedCategory(tx, accountId, pairedCategoryId);
					}
				}

				if (
					source.mode === "forecast" &&
					targetMode === "zero_based" &&
					clonedOpenCreditCards.length > 0
				) {
					const maxGroupSortOrder =
						keptGroups.length > 0
							? Math.max(
									...keptGroups.map((g) => g.sortOrder + sortOrderOffset),
								)
							: -1;
					const ccGroupId = generateId();
					tx.insert(categoryGroup)
						.values({
							id: ccGroupId,
							budgetId: created.id,
							name: CREDIT_CARD_PAYMENTS_GROUP,
							kind: "cc_payment",
							sortOrder: maxGroupSortOrder + 1,
						})
						.run();
					tx.insert(category)
						.values(
							clonedOpenCreditCards.map((card, sortOrder) => ({
								id: generateId(),
								groupId: ccGroupId,
								name: card.name,
								linkedAccountId: card.targetAccountId,
								sortOrder,
							})),
						)
						.run();
				}

				const payeeIds = new Map<string, string>();
				const payees = tx
					.select()
					.from(payee)
					.where(eq(payee.budgetId, sourceBudgetId))
					.all();
				for (const sourcePayee of payees) {
					const id = generateId();
					payeeIds.set(sourcePayee.id, id);
					tx.insert(payee)
						.values({
							id,
							budgetId: created.id,
							name: sourcePayee.name,
							autoCategoryId: sourcePayee.autoCategoryId
								? (categoryIds.get(sourcePayee.autoCategoryId) ?? null)
								: null,
							autoCategoryMode: sourcePayee.autoCategoryMode,
							isHidden: sourcePayee.isHidden,
						})
						.run();
				}

				const tagIds = new Map<string, string>();
				const sourceTags = tx
					.select()
					.from(tag)
					.where(eq(tag.budgetId, sourceBudgetId))
					.orderBy(asc(tag.sortOrder), asc(tag.id))
					.all();
				for (const sourceTag of sourceTags) {
					const id = generateId();
					tagIds.set(sourceTag.id, id);
					tx.insert(tag)
						.values({
							id,
							budgetId: created.id,
							name: sourceTag.name,
							color: sourceTag.color,
							isArchived: sourceTag.isArchived,
							sortOrder: sourceTag.sortOrder,
						})
						.run();
				}

				const onBudgetBySourceAccountId = new Map(
					accounts.map(({ account }) => [account.id, account.onBudget]),
				);
				const scheduledTransactionIds = new Map<string, string>();
				const schedules = tx
					.select({ schedule: scheduledTransaction })
					.from(scheduledTransaction)
					.innerJoin(
						financialAccount,
						eq(scheduledTransaction.accountId, financialAccount.id),
					)
					.where(
						and(
							eq(financialAccount.budgetId, sourceBudgetId),
							eq(scheduledTransaction.status, "active"),
						),
					)
					.all();
				const sourceSplitsBySchedule = new Map<
					string,
					(typeof scheduledTransactionSplit.$inferSelect)[]
				>();
				const sourceScheduleIds = schedules.map(({ schedule }) => schedule.id);
				if (sourceScheduleIds.length > 0) {
					const sourceSplits = tx
						.select()
						.from(scheduledTransactionSplit)
						.where(
							inArray(
								scheduledTransactionSplit.scheduledTransactionId,
								sourceScheduleIds,
							),
						)
						.orderBy(sql`${scheduledTransactionSplit}.rowid`)
						.all();
					for (const split of sourceSplits) {
						const splits = sourceSplitsBySchedule.get(
							split.scheduledTransactionId,
						);
						if (splits) splits.push(split);
						else
							sourceSplitsBySchedule.set(split.scheduledTransactionId, [split]);
					}
				}
				const scheduledSplitIds = new Map<string, string>();
				function needsCategoryAfterConversion(
					sourceAccountId: string,
					destinationAccountId: string | null,
					categoryId: string | null,
				) {
					return (
						destinationAccountId !== null &&
						categoryId === null &&
						sourceMode !== targetMode &&
						crossBoundaryTransferRequiresCategory(targetMode) &&
						onBudgetBySourceAccountId.get(sourceAccountId) !==
							onBudgetBySourceAccountId.get(destinationAccountId)
					);
				}
				for (const { schedule } of schedules) {
					const targetAccountId = accountIds.get(schedule.accountId);
					if (!targetAccountId) continue;
					const targetTransferAccountId = schedule.transferAccountId
						? (accountIds.get(schedule.transferAccountId) ?? null)
						: null;
					if (schedule.transferAccountId && !targetTransferAccountId) continue;
					const sourceSplits = sourceSplitsBySchedule.get(schedule.id) ?? [];
					if (
						sourceSplits.some(
							({ transferAccountId }) =>
								transferAccountId !== null &&
								!accountIds.has(transferAccountId),
						)
					)
						continue;
					if (
						schedule.endDate !== null &&
						(schedule.endDate < schedule.nextDate ||
							schedule.endDate < startDate)
					) {
						continue;
					}
					const targetCategoryId = schedule.categoryId
						? (categoryIds.get(schedule.categoryId) ?? null)
						: null;
					const targetSplits = sourceSplits.map((split) => ({
						id: generateId(),
						categoryId: split.categoryId
							? (categoryIds.get(split.categoryId) ?? null)
							: null,
						payeeId: split.payeeId
							? (payeeIds.get(split.payeeId) ?? null)
							: null,
						transferAccountId: split.transferAccountId
							? (accountIds.get(split.transferAccountId) ?? null)
							: null,
						amount: split.amount,
						memo: split.memo,
					}));
					const pauseForCategory =
						needsCategoryAfterConversion(
							schedule.accountId,
							schedule.transferAccountId,
							targetCategoryId,
						) ||
						sourceSplits.some((split, index) =>
							needsCategoryAfterConversion(
								schedule.accountId,
								split.transferAccountId,
								targetSplits[index].categoryId,
							),
						);
					const targetScheduleId = generateId();
					scheduledTransactionIds.set(schedule.id, targetScheduleId);
					tx.insert(scheduledTransaction)
						.values({
							id: targetScheduleId,
							accountId: targetAccountId,
							transferAccountId: targetTransferAccountId,
							frequency: schedule.frequency,
							intervalDays: schedule.intervalDays,
							nextDate: schedule.nextDate,
							endDate: schedule.endDate,
							anchorDay: schedule.anchorDay,
							autoPost: schedule.autoPost,
							status: pauseForCategory ? "paused" : "active",
							amount: schedule.amount,
							payeeId: schedule.payeeId
								? (payeeIds.get(schedule.payeeId) ?? null)
								: null,
							categoryId: targetCategoryId,
							memo: schedule.memo,
						})
						.run();
					for (const [index, split] of targetSplits.entries()) {
						scheduledSplitIds.set(sourceSplits[index].id, split.id);
						tx.insert(scheduledTransactionSplit)
							.values({ ...split, scheduledTransactionId: targetScheduleId })
							.run();
					}
				}

				const clonedSourceScheduleIds = [...scheduledTransactionIds.keys()];
				if (clonedSourceScheduleIds.length > 0 && tagIds.size > 0) {
					const sourceScheduleTags = tx
						.select()
						.from(scheduledTransactionTag)
						.where(
							inArray(
								scheduledTransactionTag.scheduledTransactionId,
								clonedSourceScheduleIds,
							),
						)
						.all();
					const targetScheduleTags = sourceScheduleTags
						.map((row) => {
							const targetScheduleId = scheduledTransactionIds.get(
								row.scheduledTransactionId,
							);
							const targetTagId = tagIds.get(row.tagId);
							if (!targetScheduleId || !targetTagId) return null;
							return {
								scheduledTransactionId: targetScheduleId,
								tagId: targetTagId,
							};
						})
						.filter(
							(
								item,
							): item is { scheduledTransactionId: string; tagId: string } =>
								item !== null,
						);
					if (targetScheduleTags.length > 0) {
						tx.insert(scheduledTransactionTag).values(targetScheduleTags).run();
					}
				}

				if (scheduledSplitIds.size > 0 && tagIds.size > 0) {
					const targetSplitTags = tx
						.select()
						.from(scheduledTransactionSplitTag)
						.where(
							inArray(scheduledTransactionSplitTag.splitId, [
								...scheduledSplitIds.keys(),
							]),
						)
						.all()
						.flatMap((row) => {
							const splitId = scheduledSplitIds.get(row.splitId);
							const tagId = tagIds.get(row.tagId);
							return splitId && tagId ? [{ splitId, tagId }] : [];
						});
					if (targetSplitTags.length > 0)
						tx.insert(scheduledTransactionSplitTag)
							.values(targetSplitTags)
							.run();
				}

				const mappings = tx
					.select()
					.from(importMapping)
					.where(eq(importMapping.budgetId, sourceBudgetId))
					.all();
				for (const mapping of mappings) {
					tx.insert(importMapping)
						.values({
							id: generateId(),
							budgetId: created.id,
							name: mapping.name,
							fileType: mapping.fileType,
							columnMap: { ...mapping.columnMap },
						})
						.run();
				}

				cloneDashboardPreference(tx, {
					userId,
					sourceBudgetId,
					targetBudgetId: created.id,
					targetMode,
				});
				cloneFocusedViews(tx, sourceBudgetId, created.id, categoryIds);
				if (moveConnections) {
					moveBankConnections(tx, {
						sourceBudgetId,
						targetBudgetId: created.id,
						accountIds,
						startDate,
					});
				}
				// Only Forecast Mode has Goals, and they go before the reports and rules
				// that name them. Forecast → Zero-Based leaves them in the source (ADR-0005).
				const goalIds =
					sourceMode === "forecast" && targetMode === "forecast"
						? cloneGoals(tx, {
								sourceBudgetId,
								targetBudgetId: created.id,
								accounts: accounts.map(({ account }) => account),
								accountIds,
								categoryIds,
							})
						: new Map<string, string>();
				cloneSavedReports(tx, {
					sourceBudgetId,
					targetBudgetId: created.id,
					targetMode,
					carriedMembers,
					keepMemberAttribution: !resetMemberAttribution,
					accountIds,
					groupIds,
					categoryIds,
					payeeIds,
					tagIds,
					goalIds,
				});
				cloneTransactionRules(tx, {
					sourceBudgetId,
					targetBudgetId: created.id,
					ownerId: userId,
					carriedMembers,
					keepMemberAttribution: !resetMemberAttribution,
					accountIds,
					categoryIds,
					payeeIds,
					tagIds,
					goalIds,
				});

				const allHooks = [
					forecastFreshStartHooks({ flexBuckets, rolloverStartingBalances }),
					...this.freshStartHooks,
					...(hooks ? [hooks] : []),
				];
				if (allHooks.length > 0) {
					const hookContext: FreshStartHookContext = {
						tx,
						sourceBudgetId,
						targetBudgetId: created.id,
						sourceMode: source.mode,
						targetMode,
						startMonth: month,
						accountIds,
						groupIds,
						categoryIds,
						payeeIds,
						tagIds,
						scheduledTransactionIds,
					};
					for (const hook of allHooks) {
						if (targetMode === "forecast" && hook.onForecastExpenseCategory) {
							for (const item of clonedForecastExpenseCategories) {
								hook.onForecastExpenseCategory({ ...hookContext, ...item });
							}
						}
						hook.afterClone?.(hookContext);
					}
				}

				return created;
			},
			{ behavior: "immediate" },
		);
	}
}
