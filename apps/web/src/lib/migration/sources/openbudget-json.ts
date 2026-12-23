import { z } from "zod";
import {
	ACCOUNT_BALANCE_SNAPSHOT_SOURCES,
	ACCOUNT_TYPES,
	BANK_SYNC_PROVIDERS,
	BUDGET_MODES,
	BUDGETING_SCOPES,
	CATEGORY_GROUP_KINDS,
	ENTRY_KINDS,
	FLEX_BUCKETS,
	FORECAST_LAYOUTS,
	FORECAST_PLAN_ENTRY_KINDS,
	FORECAST_PLAN_TARGET_KINDS,
	HOLDING_PRICING_SOURCES,
	INVESTMENT_ASSET_CLASSES,
	INVESTMENT_TRANSACTION_KINDS,
	INVESTMENT_VALUATION_MODES,
	isTargetType,
	isValidDay,
	isValidMonth,
	LEGACY_DATED_TARGET_TYPES,
	LEGACY_TARGET_TYPE_DEFINITIONS,
	PAYEE_AUTO_CATEGORY_MODES,
	REVIEW_STATUSES,
	RULE_ROW_REFERENCE_LABELS,
	SCHEDULE_FREQUENCIES,
	SCHEDULE_STATUSES,
	SCHEDULED_OCCURRENCE_STATUSES,
	TAG_COLOR_LABELS,
	TAG_COLORS,
	TARGET_CADENCES,
	TARGET_INTERVAL_UNITS,
	TARGET_ROLLOVER_BEHAVIORS,
	type TagColor,
	TRANSACTION_MATCH_STATES,
} from "@/lib/contracts/common";
import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";
import {
	BUDGETING_SCOPE_NOT_CONFIGURED,
	FLEX_BUCKET_NOT_CONFIGURED,
	ROLLOVER_NOT_CONFIGURED,
} from "@/lib/contracts/forecast";
import {
	type CardTermsColumns,
	DEFAULT_AUTO_INTEREST_ENABLED,
} from "@/lib/contracts/loans";
import {
	type MigrationWarning,
	NEWER_BACKUP_MESSAGE,
} from "@/lib/contracts/migration";
import { canFundCardPayoff, IMPORT_FILE_TYPES } from "@/lib/contracts/planning";
import {
	hasUnresolvedRuleReferences,
	storedRuleActionsSchema,
	storedRuleConditionSchema,
} from "@/lib/contracts/transaction-rules";
import {
	isRowReference,
	type RuleReference,
	type RuleRowReferenceKind,
	reconcileDeadRuleReferences,
	scrubRuleUserReferences,
	withoutRemovedMemberWarnings,
} from "@/lib/transaction-rule-references";
import { groupBy } from "../group-by";
import type {
	NormalizedAccount,
	NormalizedBudgetImport,
	NormalizedPlanTarget,
	NormalizedRollover,
} from "../normalized-import";
import type {
	MigrationParseResult,
	MigrationSourceAdapter,
} from "../source-adapter";

/** Sections formatVersion 3 added: Forecast Mode planning state. */
const FORECAST_PLANNING_SECTIONS = [
	"forecastPlanEntries",
	"forecastRolloverMoves",
	"forecastRolloverResets",
] as const;

/**
 * Sections formatVersion 6 added: Transaction Rules, saved Focused Views and
 * import mappings.
 */
const RULES_AND_VIEWS_SECTIONS = [
	"transactionRules",
	"focusedViews",
	"focusedViewCategories",
	"importMappings",
] as const;

/** Sections formatVersion 8 added: Investment Account Holdings. */
const INVESTMENT_HOLDINGS_SECTIONS = ["investmentHoldings"] as const;

/** The first formatVersion that carries `INVESTMENT_HOLDINGS_SECTIONS`. */
const INVESTMENT_HOLDINGS_FORMAT_VERSION = 8;

/** Sections formatVersion 11 added: Investment Transactions. */
const INVESTMENT_TRANSACTIONS_SECTIONS = ["investmentTransactions"] as const;

/** The first formatVersion that carries `INVESTMENT_TRANSACTIONS_SECTIONS`. */
const INVESTMENT_TRANSACTIONS_FORMAT_VERSION = 11;

/** Sections formatVersion 12 added: Loan Account terms. */
const LOAN_PROFILES_SECTIONS = ["loanAccountProfiles"] as const;

/** The first formatVersion that carries `LOAN_PROFILES_SECTIONS`. */
const LOAN_PROFILES_FORMAT_VERSION = 12;

/**
 * Sections this build understands. A section missing here means the file came
 * from a newer OpenBudget, so the import is blocked rather than losing data.
 */
const RESTORED_SECTIONS = [
	"formatVersion",
	"exportedAt",
	"appVersion",
	"budget",
	"accounts",
	"accountBalanceSnapshots",
	...INVESTMENT_HOLDINGS_SECTIONS,
	...INVESTMENT_TRANSACTIONS_SECTIONS,
	...LOAN_PROFILES_SECTIONS,
	"groups",
	"categories",
	"payees",
	"tags",
	"transactions",
	"transactionTags",
	"splits",
	"transactionSplitTags",
	"monthlyBudgets",
	...FORECAST_PLANNING_SECTIONS,
	"targets",
	"targetSnoozes",
	"syncedTransactionTombstones",
	"scheduledTransactions",
	"scheduledTransactionOccurrences",
	"scheduledTransactionTags",
	"scheduledTransactionSplits",
	"scheduledTransactionSplitTags",
	...RULES_AND_VIEWS_SECTIONS,
] as const;

/** Sections formatVersion 4 added: Target Snoozes. */
const TARGET_SNOOZE_SECTIONS = ["targetSnoozes"] as const;

/**
 * Sections formatVersion 5 added: the Scheduled Transaction posting history and
 * Account Balance Snapshots.
 */
const SCHEDULE_HISTORY_SECTIONS = [
	"scheduledTransactionOccurrences",
	"accountBalanceSnapshots",
] as const;

/** The first formatVersion that carries `SCHEDULE_HISTORY_SECTIONS`. */
const SCHEDULE_HISTORY_FORMAT_VERSION = 5;

/** The first formatVersion that carries `RULES_AND_VIEWS_SECTIONS`. */
const RULES_AND_VIEWS_FORMAT_VERSION = 6;

/**
 * The first formatVersion that permits explicit unresolved blank Transaction
 * Rule reference slots (`[]` criterion ID lists and Auto-Split line
 * `categoryId: ""`) on disabled+warned rules.
 */
const UNRESOLVED_RULE_REFS_FORMAT_VERSION = 7;

const FORECAST_PLANNING_SECTION_LABELS: Record<
	(typeof FORECAST_PLANNING_SECTIONS)[number],
	string
> = {
	forecastPlanEntries: "Planned amounts",
	forecastRolloverMoves: "Move Rollovers",
	forecastRolloverResets: "Reset Rollovers",
};

const KNOWN_SECTIONS = new Set<string>(RESTORED_SECTIONS);

const month = z.string().refine(isValidMonth, "Expected YYYY-MM");
const optionalMonth = month.nullable();
const text = z.string().nullable().default(null);
const id = z.string().min(1);
const minor = z.number().int();

/**
 * The shapes of the JSON columns inside backup rows. Exported so
 * `backup-format-contract.test.ts` can walk them and pin them to the exporter's
 * types.
 */
export const backupRolloverPeriodSchema = z.object({
	startMonth: month,
	startBalance: minor,
	endMonth: month,
});
export const backupMatchSnapshotSchema = z.object({
	previous: z.object({
		cleared: z.boolean(),
		originalStatement: z.string().nullable(),
		reviewStatus: z.enum(REVIEW_STATUSES),
	}),
	imported: z.object({
		externalTransactionId: z.string(),
		date: z.string(),
		amount: minor,
		originalStatement: z.string().nullable(),
		payeeName: z.string().nullable(),
		memo: z.string().nullable(),
	}),
});
export const backupTransferPairSnapshotSchema = z.object({
	categoryId: id.nullable(),
});
/**
 * A Transaction Rule's `conditions` and `actions`: the stored rule schemas,
 * allowing explicit unresolved blank slots on disabled+warned rules.
 */
export const backupRuleConditionsSchema = z.array(storedRuleConditionSchema);
export const backupRuleActionsSchema = storedRuleActionsSchema;

const rollover = {
	rolloverEnabled: z.boolean().default(ROLLOVER_NOT_CONFIGURED.rolloverEnabled),
	rolloverConfigured: z
		.boolean()
		.default(ROLLOVER_NOT_CONFIGURED.rolloverConfigured),
	rolloverStartMonth: optionalMonth.default(
		ROLLOVER_NOT_CONFIGURED.rolloverStartMonth,
	),
	rolloverStartBalance: z
		.number()
		.int()
		.default(ROLLOVER_NOT_CONFIGURED.rolloverStartBalance),
	rolloverDisabledFromMonth: optionalMonth.default(
		ROLLOVER_NOT_CONFIGURED.rolloverDisabledFromMonth,
	),
	rolloverEarlierPeriods: z.array(backupRolloverPeriodSchema).default(() => []),
};
const day = z.string().refine(isValidDay, "Expected YYYY-MM-DD");

/**
 * A plan target's columns (`planTargetColumns`). `targetKey` embeds the
 * source's ids, so the target is rebuilt from the kind and the owning id.
 */
const planTarget = {
	targetKind: z.enum(FORECAST_PLAN_TARGET_KINDS),
	categoryId: id.nullable().default(null),
	categoryGroupId: id.nullable().default(null),
};

const backupSchema = z.object({
	formatVersion: z.number().int(),
	appVersion: z.string().nullable().default(null),
	budget: z.object({
		name: z.string().min(1),
		currency: z.string().min(1),
		mode: z.enum(BUDGET_MODES),
		timezone: z.string().min(1),
		referenceMonthlyIncome: minor.nullable().default(null),
		forecastLayout: z.enum(FORECAST_LAYOUTS).default("flex"),
		flexLayoutInitialized: z.boolean().default(false),
		...rollover,
	}),
	accounts: z.array(
		z.object({
			id,
			name: z.string(),
			type: z.enum(ACCOUNT_TYPES),
			onBudget: z.boolean(),
			closed: z.boolean().default(false),
			notes: text,
			valuationMode: z.enum(INVESTMENT_VALUATION_MODES).default("holdings"),
			cashSettlementBalance: minor.default(0),
			// `validateNormalizedImport` requires both or neither.
			cardAprBasisPoints: z.number().nullable().default(null),
			cardMinimumPayment: minor.nullable().default(null),
			sortOrder: z.number().int().default(0),
		}),
	),
	groups: z.array(
		z.object({
			id,
			name: z.string(),
			kind: z.enum(CATEGORY_GROUP_KINDS).default("expense"),
			sortOrder: z.number().int().default(0),
			isHidden: z.boolean().default(false),
			budgetingScope: z
				.enum(BUDGETING_SCOPES)
				.default(BUDGETING_SCOPE_NOT_CONFIGURED),
			flexBucket: z.enum(FLEX_BUCKETS).default(FLEX_BUCKET_NOT_CONFIGURED),
			...rollover,
		}),
	),
	categories: z.array(
		z.object({
			id,
			groupId: id,
			name: z.string(),
			sortOrder: z.number().int().default(0),
			isHidden: z.boolean().default(false),
			notes: text,
			flexBucket: z.enum(FLEX_BUCKETS).default(FLEX_BUCKET_NOT_CONFIGURED),
			linkedAccountId: id.nullable().default(null),
			...rollover,
		}),
	),
	payees: z.array(
		z.object({
			id,
			name: z.string(),
			autoCategoryId: id.nullable().default(null),
			autoCategoryMode: z.enum(PAYEE_AUTO_CATEGORY_MODES).default("auto_learn"),
			isHidden: z.boolean().default(false),
		}),
	),
	tags: z.array(
		z.object({
			id,
			name: z.string(),
			color: z.enum(TAG_COLORS).default("slate"),
			isArchived: z.boolean().default(false),
			sortOrder: z.number().int().default(0),
		}),
	),
	transactions: z.array(
		z.object({
			id,
			accountId: id,
			date: z.string(),
			amount: minor,
			payeeId: id.nullable().default(null),
			categoryId: id.nullable().default(null),
			memo: text,
			originalStatement: text,
			cleared: z.boolean().default(false),
			reconciled: z.boolean().default(false),
			transferTransactionId: id.nullable().default(null),
			scheduledTransactionId: id.nullable().default(null),
			reviewStatus: z.enum(REVIEW_STATUSES).default("reviewed"),
			reviewNote: text,
			importId: text,
			externalTransactionId: text,
			entryKind: z.enum(ENTRY_KINDS).default("normal"),
			isHidden: z.boolean().default(false),
			matchState: z.enum(TRANSACTION_MATCH_STATES).default("none"),
			matchedPreviousSnapshot: backupMatchSnapshotSchema
				.nullable()
				.default(null),
			transferPairSnapshot: backupTransferPairSnapshotSchema
				.nullable()
				.default(null),
			transferPairUnlinked: z.boolean().default(false),
			createdAt: z.iso.datetime().nullable().default(null),
		}),
	),
	transactionTags: z.array(z.object({ transactionId: id, tagId: id })),
	splits: z.array(
		z.object({
			id,
			transactionId: id,
			categoryId: id.nullable().default(null),
			payeeId: id.nullable().default(null),
			transferTransactionId: id.nullable().default(null),
			amount: minor,
			memo: text,
		}),
	),
	transactionSplitTags: z.array(z.object({ splitId: id, tagId: id })),
	monthlyBudgets: z.array(
		z.object({ categoryId: id, month: z.string(), assigned: minor }),
	),
	forecastPlanEntries: z.array(
		z.object({
			...planTarget,
			entryKind: z.enum(FORECAST_PLAN_ENTRY_KINDS),
			month: z.string(),
			amount: minor,
		}),
	),
	forecastRolloverMoves: z.array(
		z.object({
			fromTargetKind: planTarget.targetKind,
			fromCategoryId: planTarget.categoryId,
			fromCategoryGroupId: planTarget.categoryGroupId,
			toTargetKind: planTarget.targetKind,
			toCategoryId: planTarget.categoryId,
			toCategoryGroupId: planTarget.categoryGroupId,
			month: z.string(),
			amount: minor,
		}),
	),
	forecastRolloverResets: z.array(
		z.object({ ...planTarget, month: z.string(), balance: minor }),
	),
	syncedTransactionTombstones: z
		.array(
			z.object({
				accountId: id,
				provider: z.enum(BANK_SYNC_PROVIDERS),
				externalTransactionId: z.string(),
			}),
		)
		.default([]),
	targets: z
		.array(
			z.object({
				categoryId: id,
				cadence: z.enum(TARGET_CADENCES),
				rolloverBehavior: z.enum(TARGET_ROLLOVER_BEHAVIORS),
				amount: minor,
				dayOfWeek: z.number().int().nullable().default(null),
				dayOfMonth: z.number().int().nullable().default(null),
				intervalCount: z.number().int().nullable().default(null),
				intervalUnit: z.enum(TARGET_INTERVAL_UNITS).nullable().default(null),
				targetDate: day.nullable().default(null),
				startMonth: optionalMonth.default(null),
				nextResetDate: day.nullable().default(null),
				legacyType: z.enum(LEGACY_DATED_TARGET_TYPES).nullable().default(null),
				monthlyContribution: minor.nullable().default(null),
			}),
		)
		.default([]),
	targetSnoozes: z.array(z.object({ categoryId: id, month })),
	accountBalanceSnapshots: z.array(
		z.object({
			accountId: id,
			date: z.string(),
			balance: minor,
			source: z.enum(ACCOUNT_BALANCE_SNAPSHOT_SOURCES).default("manual"),
			createdAt: z.iso.datetime().nullable().default(null),
		}),
	),
	investmentHoldings: z.array(
		z.object({
			id,
			accountId: id,
			symbol: text,
			name: z.string(),
			assetClass: z.enum(INVESTMENT_ASSET_CLASSES),
			quantity: z.string(),
			averageCostBasis: minor,
			quoteCurrency: z.string(),
			pricingSource: z.enum(HOLDING_PRICING_SOURCES),
			manualPrice: minor.nullable().default(null),
			externalHoldingId: text,
		}),
	),
	investmentTransactions: z.array(
		z.object({
			accountId: id,
			holdingId: id.nullable().default(null),
			date: z.string(),
			kind: z.enum(INVESTMENT_TRANSACTION_KINDS),
			quantity: z.string(),
			unitPrice: minor,
			totalAmount: minor,
			fees: minor,
			currency: z.string(),
			memo: text,
			createdAt: z.iso.datetime().nullable().default(null),
		}),
	),
	// `validateNormalizedImport` applies the limits `AccountService` does.
	loanAccountProfiles: z.array(
		z.object({
			accountId: id,
			aprBasisPoints: z.number(),
			minimumPayment: minor,
			monthlyEscrowFees: minor,
			paymentDueDay: z.number(),
			autoInterestEnabled: z.boolean(),
			interestStartsAfter: day.nullable(),
			lastInterestPostedMonth: optionalMonth,
			pairedCategoryId: id.nullable(),
		}),
	),
	scheduledTransactions: z
		.array(
			z.object({
				id,
				accountId: id,
				transferAccountId: id.nullable().default(null),
				frequency: z.enum(SCHEDULE_FREQUENCIES),
				intervalDays: z.number().int().nullable().default(null),
				nextDate: z.string(),
				endDate: z.string().nullable().default(null),
				anchorDay: z.number().int().nullable().default(null),
				autoPost: z.boolean().default(true),
				status: z.enum(SCHEDULE_STATUSES).default("active"),
				amount: minor,
				payeeId: id.nullable().default(null),
				categoryId: id.nullable().default(null),
				memo: text,
				createdAt: z.iso.datetime().nullable().default(null),
			}),
		)
		.default([]),
	scheduledTransactionOccurrences: z.array(
		z.object({
			scheduledTransactionId: id,
			occurrenceDate: z.string(),
			status: z.enum(SCHEDULED_OCCURRENCE_STATUSES).default("posted"),
			linkedTransactionId: id.nullable().default(null),
		}),
	),
	scheduledTransactionTags: z
		.array(z.object({ scheduledTransactionId: id, tagId: id }))
		.default([]),
	scheduledTransactionSplits: z
		.array(
			z.object({
				id,
				scheduledTransactionId: id,
				categoryId: id.nullable().default(null),
				payeeId: id.nullable().default(null),
				transferAccountId: id.nullable().default(null),
				amount: minor,
				memo: text,
			}),
		)
		.default([]),
	scheduledTransactionSplitTags: z
		.array(z.object({ splitId: id, tagId: id }))
		.default([]),
	transactionRules: z.array(
		z.object({
			id,
			name: z.string(),
			priority: z.number().int(),
			enabled: z.boolean().default(true),
			stopProcessing: z.boolean().default(false),
			conditions: backupRuleConditionsSchema,
			actions: backupRuleActionsSchema,
			hasWarning: z.boolean().default(false),
			warningMessage: text,
		}),
	),
	focusedViews: z.array(
		z.object({ id, name: z.string(), sortOrder: z.number().int().default(0) }),
	),
	focusedViewCategories: z.array(
		z.object({ focusedViewId: id, categoryId: id }),
	),
	importMappings: z.array(
		z.object({
			name: z.string(),
			fileType: z.enum(IMPORT_FILE_TYPES),
			columnMap: z.record(z.string(), z.string()),
		}),
	),
});
type Backup = z.infer<typeof backupSchema>;

function pickRollover(row: NormalizedRollover): NormalizedRollover {
	return {
		rolloverEnabled: row.rolloverEnabled,
		rolloverConfigured: row.rolloverConfigured,
		rolloverStartMonth: row.rolloverStartMonth,
		rolloverStartBalance: row.rolloverStartBalance,
		rolloverDisabledFromMonth: row.rolloverDisabledFromMonth,
		rolloverEarlierPeriods: row.rolloverEarlierPeriods,
	};
}

/**
 * The target a row's plan-target columns name. A Category or group target
 * without its id keeps an empty ref, which validation reports as missing.
 */
function toPlanTarget(row: {
	targetKind: (typeof FORECAST_PLAN_TARGET_KINDS)[number];
	categoryId: string | null;
	categoryGroupId: string | null;
}): NormalizedPlanTarget {
	switch (row.targetKind) {
		case "category":
			return { kind: "category", categoryRef: row.categoryId ?? "" };
		case "category_group":
			return { kind: "category_group", groupRef: row.categoryGroupId ?? "" };
		case "flex_budget":
			return { kind: "flex_budget" };
	}
}

/** A row's card terms, keeping a lone one for validation to refuse. */
function toCardTerms({
	cardAprBasisPoints,
	cardMinimumPayment,
}: CardTermsColumns): NormalizedAccount["cardTerms"] {
	if (cardAprBasisPoints === null && cardMinimumPayment === null) return null;
	return {
		...(cardAprBasisPoints === null
			? {}
			: { aprBasisPoints: cardAprBasisPoints }),
		...(cardMinimumPayment === null
			? {}
			: { minimumPayment: cardMinimumPayment }),
	};
}

function normalize(backup: Backup): NormalizedBudgetImport {
	const sourceBalances = new Map<string, number>();
	for (const { accountId, amount } of backup.transactions)
		sourceBalances.set(
			accountId,
			(sourceBalances.get(accountId) ?? 0) + amount,
		);
	const tagsByTransaction = groupBy(
		backup.transactionTags,
		(r) => r.transactionId,
	);
	const tagsBySplit = groupBy(backup.transactionSplitTags, (r) => r.splitId);
	const splitsByTransaction = groupBy(backup.splits, (r) => r.transactionId);
	const tagsBySchedule = groupBy(
		backup.scheduledTransactionTags,
		(r) => r.scheduledTransactionId,
	);
	const tagsByScheduleSplit = groupBy(
		backup.scheduledTransactionSplitTags,
		(r) => r.splitId,
	);
	const splitsBySchedule = groupBy(
		backup.scheduledTransactionSplits,
		(r) => r.scheduledTransactionId,
	);
	const occurrencesBySchedule = groupBy(
		backup.scheduledTransactionOccurrences,
		(r) => r.scheduledTransactionId,
	);
	const categoriesByView = groupBy(
		backup.focusedViewCategories,
		(r) => r.focusedViewId,
	);
	const loans = new Map(
		backup.loanAccountProfiles.map(
			({
				accountId,
				autoInterestEnabled,
				interestStartsAfter,
				lastInterestPostedMonth,
				pairedCategoryId,
				...loanTerms
			}) => [
				accountId,
				{
					loanTerms,
					autoInterest: {
						enabled: autoInterestEnabled,
						startsAfter: interestStartsAfter,
						lastPostedMonth: lastInterestPostedMonth,
					},
					pairedCategoryRef: pairedCategoryId,
				},
			],
		),
	);
	const { budget } = backup;

	return {
		budget: {
			name: budget.name,
			currency: budget.currency,
			mode: budget.mode,
			timezone: budget.timezone,
			referenceMonthlyIncome: budget.referenceMonthlyIncome,
			forecastLayout: budget.forecastLayout,
			flexLayoutInitialized: budget.flexLayoutInitialized,
			flexBudgetRollover: pickRollover(budget),
		},
		accounts: backup.accounts.map((a) => ({
			ref: a.id,
			name: a.name,
			type: a.type,
			onBudget: a.onBudget,
			closed: a.closed,
			notes: a.notes,
			valuationMode: a.valuationMode,
			cashSettlementBalance: a.cashSettlementBalance,
			loanTerms: null,
			...loans.get(a.id),
			cardTerms: toCardTerms(a),
			sortOrder: a.sortOrder,
			sourceBalance: sourceBalances.get(a.id) ?? 0,
		})),
		categoryGroups: backup.groups.map((g) => ({
			ref: g.id,
			name: g.name,
			kind: g.kind,
			sortOrder: g.sortOrder,
			isHidden: g.isHidden,
			budgetingScope: g.budgetingScope,
			flexBucket: g.flexBucket,
			rollover: pickRollover(g),
		})),
		categories: backup.categories.map((c) => ({
			ref: c.id,
			groupRef: c.groupId,
			name: c.name,
			sortOrder: c.sortOrder,
			isHidden: c.isHidden,
			notes: c.notes,
			flexBucket: c.flexBucket,
			rollover: pickRollover(c),
			linkedAccountRef: c.linkedAccountId,
		})),
		payees: backup.payees.map((p) => ({
			ref: p.id,
			name: p.name,
			autoCategoryRef: p.autoCategoryId,
			autoCategoryMode: p.autoCategoryMode,
			isHidden: p.isHidden,
		})),
		tags: backup.tags.map((t) => ({
			ref: t.id,
			name: t.name,
			color: t.color,
			isArchived: t.isArchived,
			sortOrder: t.sortOrder,
		})),
		transactions: backup.transactions.map((t) => ({
			ref: t.id,
			accountRef: t.accountId,
			date: t.date,
			amount: t.amount,
			payeeRef: t.payeeId,
			categoryRef: t.categoryId,
			memo: t.memo,
			originalStatement: t.originalStatement,
			cleared: t.cleared,
			reconciled: t.reconciled,
			transferRef: t.transferTransactionId,
			reviewStatus: t.reviewStatus,
			reviewNote: t.reviewNote,
			isHidden: t.isHidden,
			entryKind: t.entryKind,
			importId: t.importId,
			externalTransactionId: t.externalTransactionId,
			matchState: t.matchState,
			matchedPreviousSnapshot: t.matchedPreviousSnapshot,
			transferPairSnapshot: t.transferPairSnapshot && {
				categoryRef: t.transferPairSnapshot.categoryId,
			},
			transferPairUnlinked: t.transferPairUnlinked,
			scheduleRef: t.scheduledTransactionId,
			createdAt: t.createdAt === null ? null : new Date(t.createdAt),
			tagRefs: (tagsByTransaction.get(t.id) ?? []).map(({ tagId }) => tagId),
			splits: (splitsByTransaction.get(t.id) ?? []).map((s) => ({
				ref: s.id,
				categoryRef: s.categoryId,
				payeeRef: s.payeeId,
				transferRef: s.transferTransactionId,
				amount: s.amount,
				memo: s.memo,
				tagRefs: (tagsBySplit.get(s.id) ?? []).map(({ tagId }) => tagId),
			})),
		})),
		scheduledTransactions: backup.scheduledTransactions.map((s) => ({
			ref: s.id,
			accountRef: s.accountId,
			transferAccountRef: s.transferAccountId,
			frequency: s.frequency,
			intervalDays: s.intervalDays,
			nextDate: s.nextDate,
			endDate: s.endDate,
			anchorDay: s.anchorDay,
			autoPost: s.autoPost,
			status: s.status,
			amount: s.amount,
			payeeRef: s.payeeId,
			categoryRef: s.categoryId,
			memo: s.memo,
			createdAt: s.createdAt === null ? null : new Date(s.createdAt),
			tagRefs: (tagsBySchedule.get(s.id) ?? []).map(({ tagId }) => tagId),
			splits: (splitsBySchedule.get(s.id) ?? []).map((line) => ({
				ref: line.id,
				categoryRef: line.categoryId,
				payeeRef: line.payeeId,
				transferAccountRef: line.transferAccountId,
				amount: line.amount,
				memo: line.memo,
				tagRefs: (tagsByScheduleSplit.get(line.id) ?? []).map(
					({ tagId }) => tagId,
				),
			})),
			occurrences: (occurrencesBySchedule.get(s.id) ?? []).map((o) => ({
				date: o.occurrenceDate,
				status: o.status,
				linkedTransactionRef: o.linkedTransactionId,
			})),
		})),
		balanceSnapshots: backup.accountBalanceSnapshots.map((snapshot) => ({
			accountRef: snapshot.accountId,
			date: snapshot.date,
			balance: snapshot.balance,
			source: snapshot.source,
			createdAt:
				snapshot.createdAt === null ? null : new Date(snapshot.createdAt),
		})),
		investmentHoldings: backup.investmentHoldings.map((holding) => ({
			ref: holding.id,
			accountRef: holding.accountId,
			symbol: holding.symbol,
			name: holding.name,
			assetClass: holding.assetClass,
			quantity: holding.quantity,
			averageCostBasis: holding.averageCostBasis,
			quoteCurrency: holding.quoteCurrency,
			pricingSource: holding.pricingSource,
			manualPrice: holding.manualPrice,
			externalHoldingId: holding.externalHoldingId,
		})),
		investmentTransactions: backup.investmentTransactions.map((entry) => ({
			accountRef: entry.accountId,
			holdingRef: entry.holdingId,
			date: entry.date,
			kind: entry.kind,
			quantity: entry.quantity,
			unitPrice: entry.unitPrice,
			totalAmount: entry.totalAmount,
			fees: entry.fees,
			currency: entry.currency,
			memo: entry.memo,
			createdAt: entry.createdAt === null ? null : new Date(entry.createdAt),
		})),
		assignments: backup.monthlyBudgets.map((m) => ({
			categoryRef: m.categoryId,
			month: m.month,
			assigned: m.assigned,
		})),
		plannedEntries: backup.forecastPlanEntries.map((p) => ({
			target: toPlanTarget(p),
			entryKind: p.entryKind,
			month: p.month,
			amount: p.amount,
		})),
		rolloverMoves: backup.forecastRolloverMoves.map((m) => ({
			from: toPlanTarget({
				targetKind: m.fromTargetKind,
				categoryId: m.fromCategoryId,
				categoryGroupId: m.fromCategoryGroupId,
			}),
			to: toPlanTarget({
				targetKind: m.toTargetKind,
				categoryId: m.toCategoryId,
				categoryGroupId: m.toCategoryGroupId,
			}),
			month: m.month,
			amount: m.amount,
		})),
		rolloverResets: backup.forecastRolloverResets.map((r) => ({
			target: toPlanTarget(r),
			month: r.month,
			balance: r.balance,
		})),
		targets: backup.targets.map(({ categoryId, ...definition }) => ({
			categoryRef: categoryId,
			...definition,
		})),
		targetSnoozes: backup.targetSnoozes.map(({ categoryId, month }) => ({
			categoryRef: categoryId,
			month,
		})),
		syncedTransactionTombstones: backup.syncedTransactionTombstones.map(
			(t) => ({
				accountRef: t.accountId,
				provider: t.provider,
				externalTransactionId: t.externalTransactionId,
			}),
		),
		// The backup's ids are the refs: rule references and view Categories
		// name the same rows the other sections do.
		transactionRules: [...backup.transactionRules]
			.sort((a, b) => a.priority - b.priority || compareIds(a, b))
			.map((rule) => ({
				name: rule.name,
				enabled: rule.enabled,
				stopProcessing: rule.stopProcessing,
				conditions: rule.conditions,
				actions: rule.actions,
				hasWarning: rule.hasWarning,
				warningMessage: rule.warningMessage,
			})),
		focusedViews: [...backup.focusedViews]
			.sort((a, b) => a.sortOrder - b.sortOrder || compareIds(a, b))
			.map((view) => ({
				name: view.name,
				categoryRefs: (categoriesByView.get(view.id) ?? []).map(
					({ categoryId }) => categoryId,
				),
			})),
		importMappings: backup.importMappings.map((mapping) => ({
			name: mapping.name,
			fileType: mapping.fileType,
			columnMap: mapping.columnMap,
		})),
	};
}

/** Ties in a sort order break by id, as the app lists them. */
function compareIds(a: { id: string }, b: { id: string }): number {
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The oldest backup this build restores (OpenBudget 0.7). */
const OLDEST_FORMAT_VERSION = 2;

/**
 * Reads a formatVersion 2 file (OpenBudget 0.7 to 0.13) as version 3. Version
 * 2 had no Forecast planning sections, so they restore empty; the caller
 * rejects a version 2 file that has them. `upgradeFromVersion3` then carries it
 * on to the version this build writes.
 */
function upgradeFromVersion2(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return {
		...record,
		...Object.fromEntries(
			FORECAST_PLANNING_SECTIONS.map((section) => [section, []]),
		),
		formatVersion: 3,
	};
}

/**
 * Reads a formatVersion 3 file as version 4. Version 3 had no Target Snoozes
 * section, so it restores with none; the caller rejects a version 3 file that
 * has one. `upgradeFromVersion4` carries it on to the version this build
 * writes.
 */
function upgradeFromVersion3(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return { ...record, targetSnoozes: [], formatVersion: 4 };
}

/**
 * Reads a formatVersion 4 file as version 5. Version 4 had no Scheduled
 * Transaction posting history and no Account Balance Snapshots, so both restore
 * empty; the caller rejects an older file that has them. `upgradeFromVersion5`
 * carries it on to the version this build writes.
 */
function upgradeFromVersion4(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return {
		...record,
		scheduledTransactionOccurrences: [],
		accountBalanceSnapshots: [],
		formatVersion: 5,
	};
}

/**
 * Sections an unversioned export (before `formatVersion`, OpenBudget 0.2 to
 * 0.6) can have. v0.2.0 wrote the first group; v0.3.0 added the second when
 * Tags and split Tags arrived.
 */
const LEGACY_V02_SECTIONS = [
	"budget",
	"accounts",
	"groups",
	"categories",
	"targets",
	"payees",
	"transactions",
	"splits",
	"scheduledTransactions",
	"monthlyBudgets",
] as const;
const LEGACY_V03_SECTIONS = [
	...LEGACY_V02_SECTIONS,
	"tags",
	"transactionTags",
	"transactionSplitTags",
	"scheduledTransactionTags",
	"scheduledTransactionSplits",
	"scheduledTransactionSplitTags",
] as const;

const LEGACY_V02_LABEL = "Legacy backup (v0.2.0)";
const LEGACY_LABEL = "Legacy backup";
const NOT_A_BACKUP_MESSAGE = "This file isn't an OpenBudget backup.";

/** The six flag colors v0.2.0 transactions carried, in migration 0009's order. */
const LEGACY_FLAG_COLORS = [
	"red",
	"orange",
	"yellow",
	"green",
	"blue",
	"purple",
] as const satisfies readonly TagColor[];

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Maps the rows of a section, or returns it as it is when it isn't a list of
 * objects, so the schema reports the damage instead of the upgrade hiding it.
 */
function mapRows(
	rows: unknown,
	map: (row: Record<string, unknown>) => Record<string, unknown>,
): unknown {
	if (!Array.isArray(rows) || !rows.every(isRecord)) return rows;
	return rows.map(map);
}

function rowList(rows: unknown): Record<string, unknown>[] {
	return Array.isArray(rows) ? rows.filter(isRecord) : [];
}

/**
 * Migration 0015: a v0.2.0 Target has a `type` and gets the cadence, rollover
 * behavior and legacy type the unified Target stores.
 */
function upgradeLegacyTarget(row: Record<string, unknown>) {
	const { type, ...rest } = row;
	if (typeof type !== "string" || "cadence" in row) return row;
	// A type this build never had stays as the rollover behavior, so the schema
	// reports the damaged value.
	if (!isTargetType(type)) return { ...rest, rolloverBehavior: type };
	return { ...rest, ...LEGACY_TARGET_TYPE_DEFINITIONS[type] };
}

/** The flag color migration 0009 turns into a Tag, or null for any other. */
function legacyFlagColor(flagColor: unknown) {
	if (typeof flagColor !== "string") return null;
	const color = flagColor.trim().toLowerCase();
	return LEGACY_FLAG_COLORS.find((known) => known === color) ?? null;
}

/**
 * Reads a v0.2.0 export (no `formatVersion`, no `budget.mode`) as version 2,
 * applying what migrations 0002, 0006 to 0010 and 0015 did to a database:
 * - the Budget is Zero-Based Mode with the default timezone;
 * - a `tracking` account becomes `other_liability` when its transactions add up
 *   below zero, else `other_asset`, and is off budget;
 * - a Category Group named "Credit Card Payments", or holding a Category linked
 *   to an account, is a Credit Card Payment group;
 * - `flagColor` becomes a Tag per color, attached to the flagged transaction;
 * - an unapproved normal transaction `needs_review`, any other is `reviewed`;
 * - a Target gets the unified cadence and rollover behavior;
 * - a Scheduled Transaction's `anchorDay` is its next date's day.
 */
function upgradeFromVersion1(
	record: Record<string, unknown>,
): Record<string, unknown> {
	const balances = new Map<unknown, number>();
	for (const { accountId, amount } of rowList(record.transactions))
		if (typeof amount === "number")
			balances.set(accountId, (balances.get(accountId) ?? 0) + amount);
	const paymentGroups = new Set<unknown>(
		rowList(record.categories)
			.filter((c) => c.linkedAccountId != null)
			.map((c) => c.groupId),
	);

	const flagged: { transactionId: unknown; color: string }[] = [];
	const transactions = mapRows(record.transactions, (row) => {
		const { flagColor, approved, ...rest } = row;
		const color = legacyFlagColor(flagColor);
		if (color) flagged.push({ transactionId: row.id, color });
		return {
			...rest,
			reviewStatus:
				approved === false && (row.entryKind ?? "normal") === "normal"
					? "needs_review"
					: "reviewed",
		};
	});
	const colors = LEGACY_FLAG_COLORS.filter((color) =>
		flagged.some((f) => f.color === color),
	);
	const tagId = (color: string) => `legacy-flag-${color}`;

	return {
		...record,
		budget: isRecord(record.budget)
			? { timezone: "UTC", ...record.budget, mode: "zero_based" }
			: record.budget,
		accounts: mapRows(record.accounts, (row) => {
			if (row.type !== "tracking") return row;
			return {
				...row,
				type:
					(balances.get(row.id) ?? 0) < 0 ? "other_liability" : "other_asset",
				onBudget: false,
			};
		}),
		groups: mapRows(record.groups, (row) =>
			typeof row.name === "string" &&
			(row.name.toLowerCase() === "credit card payments" ||
				paymentGroups.has(row.id))
				? { ...row, kind: "cc_payment" }
				: row,
		),
		targets: mapRows(record.targets, upgradeLegacyTarget),
		scheduledTransactions: mapRows(record.scheduledTransactions, (row) =>
			typeof row.nextDate === "string" && !("anchorDay" in row)
				? { ...row, anchorDay: Number(row.nextDate.slice(8, 10)) }
				: row,
		),
		transactions,
		tags: colors.map((color, sortOrder) => ({
			id: tagId(color),
			name: TAG_COLOR_LABELS[color],
			color,
			isArchived: false,
			sortOrder,
		})),
		transactionTags: flagged.map(({ transactionId, color }) => ({
			transactionId,
			tagId: tagId(color),
		})),
		transactionSplitTags: [],
		scheduledTransactionTags: [],
		scheduledTransactionSplits: [],
		scheduledTransactionSplitTags: [],
		formatVersion: 2,
	};
}

type LegacyRead =
	| { ok: true; record: Record<string, unknown>; sourceFormat: string }
	| { ok: false; errors: string[] };

/**
 * Reads a file with no `formatVersion`. The shape decides how: a file without
 * `budget.mode` is v0.2.0, treated as `formatVersion` 1 and restored as a
 * Zero-Based Budget; one with it (v0.3.0 up to the versioned exporter) keeps
 * its own Budget Mode and already has Tags and `reviewStatus`, so it only gets
 * the missing envelope, as a version 2 file.
 */
function readLegacyBackup(record: Record<string, unknown>): LegacyRead {
	const { budget } = record;
	if (!isRecord(budget) || !Array.isArray(record.accounts))
		return { ok: false, errors: [NOT_A_BACKUP_MESSAGE] };
	const v02 = budget.mode === undefined;
	const sections: readonly string[] = v02
		? LEGACY_V02_SECTIONS
		: LEGACY_V03_SECTIONS;
	if (Object.keys(record).some((key) => !sections.includes(key)))
		return { ok: false, errors: [NOT_A_BACKUP_MESSAGE] };
	return v02
		? {
				ok: true,
				record: upgradeFromVersion1(record),
				sourceFormat: LEGACY_V02_LABEL,
			}
		: {
				ok: true,
				record: { ...record, formatVersion: 2 },
				sourceFormat: LEGACY_LABEL,
			};
}

/**
 * Reads a formatVersion 5 file as version 6. Version 5 had no Transaction
 * Rules, Focused Views or import mappings, so the Budget restores without
 * them; the caller rejects an older file that has them. `upgradeFromVersion6`
 * then carries it on to the version this build writes.
 */
function upgradeFromVersion5(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return {
		...record,
		...Object.fromEntries(RULES_AND_VIEWS_SECTIONS.map((s) => [s, []])),
		formatVersion: 6,
	};
}

/**
 * Reads a formatVersion 6 file as version 7. Version 6 had no explicit blank
 * unresolved rule reference slots (the caller rejects pre-existing blank slots
 * in files claiming `formatVersion < 7` as damaged), and missing legacy row
 * references are reconciled to disabled+warned unresolved rules below.
 */
function upgradeFromVersion6(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return { ...record, formatVersion: 7 };
}

/**
 * Reads a formatVersion 7 file as version 8. Version 7 had no investment
 * valuation fields on `accounts`, so they default to `holdings` and `0`.
 */
function upgradeFromVersion7(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return {
		...record,
		accounts: mapRows(record.accounts, (row) => ({
			valuationMode: "holdings",
			cashSettlementBalance: 0,
			...row,
		})),
		...Object.fromEntries(INVESTMENT_HOLDINGS_SECTIONS.map((s) => [s, []])),
		formatVersion: 8,
	};
}

/**
 * Reads a formatVersion 8 file as version 9. Version 9 adds optional per-split
 * `attributedUserId` on Auto-Split Transaction Rule lines; version 8 rules
 * omit it (inheriting the row's Member Attribution).
 */
function upgradeFromVersion8(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return { ...record, formatVersion: 9 };
}

/**
 * Reads a formatVersion 9 file as version 10. Version 10 adds the optional
 * `goalLinkKind` that goes with a Transaction Rule's `linkGoalId`; no version 9
 * rule could be saved with a Link to Goal action.
 */
function upgradeFromVersion9(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return { ...record, formatVersion: 10 };
}

/**
 * Reads a formatVersion 10 file as version 11. Version 10 had no Investment
 * Transactions, so the Budget restores without them; the caller rejects an
 * older file that has them. Its Holdings and cash settlement balances already
 * include their effects.
 */
function upgradeFromVersion10(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return {
		...record,
		...Object.fromEntries(INVESTMENT_TRANSACTIONS_SECTIONS.map((s) => [s, []])),
		formatVersion: 11,
	};
}

/**
 * Reads a formatVersion 11 file as version 12. Version 11 had no Loan Accounts,
 * so there are no terms to restore; the caller rejects an older file that has
 * them.
 */
function upgradeFromVersion11(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return {
		...record,
		...Object.fromEntries(LOAN_PROFILES_SECTIONS.map((s) => [s, []])),
		formatVersion: 12,
	};
}

/**
 * Reads a formatVersion 12 file as version 13. Version 12 loans had no
 * auto-interest, so they restore as manual loans do: on, starting from the day
 * of the restore.
 */
function upgradeFromVersion12(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return {
		...record,
		loanAccountProfiles: mapRows(record.loanAccountProfiles, (row) => ({
			...row,
			autoInterestEnabled: DEFAULT_AUTO_INTEREST_ENABLED,
			interestStartsAfter: null,
			lastInterestPostedMonth: null,
		})),
		formatVersion: 13,
	};
}

/**
 * Reads a formatVersion 13 file as version 14. Version 14 adds each credit
 * card's optional terms on `accounts`, which version 13 cards had none of.
 */
function upgradeFromVersion13(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return { ...record, formatVersion: 14 };
}

/**
 * Reads a formatVersion 14 file as version 15. Version 15 adds each loan's
 * Paired Category, which version 14 loans had none of.
 */
function upgradeFromVersion14(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return {
		...record,
		loanAccountProfiles: mapRows(record.loanAccountProfiles, (row) => ({
			...row,
			pairedCategoryId: null,
		})),
		formatVersion: 15,
	};
}

type KnownRowIds = Record<RuleRowReferenceKind, ReadonlySet<string>>;

function missingRowReferencesWarning(dead: readonly RuleReference[]): string {
	const kinds = [
		...new Set(dead.filter(isRowReference).map(({ kind }) => kind)),
	];
	const labels = kinds.map((kind) => RULE_ROW_REFERENCE_LABELS[kind]);
	if (labels.length === 0) {
		return "A referenced row wasn't in the backup.";
	}
	const list = new Intl.ListFormat("en", { type: "conjunction" }).format(
		labels,
	);
	return labels.length === 1
		? `A referenced ${list} wasn't in the backup.`
		: `Referenced ${list} weren't in the backup.`;
}

/**
 * Reconciles Transaction Rules that name a Payee, Category, Tag or account
 * missing from the backup (for example a row deleted before the backup or
 * omitted by Fresh Start), or a Goal, which backups never include:
 *
 * - Lossless dead references (`is` / `has_any` criteria with at least one
 *   surviving ID, `removeTagIds`, and optional Auto-Split line `payeeId` /
 *   `tagIds`) are silently pruned while keeping the rule's enabled and warning
 *   state intact.
 * - Non-lossless dead references (widening criteria `is_not` / `has_none` /
 *   `has_all`, emptied `is` / `has_any` criteria, `setPayeeId`, `setCategory`,
 *   `convertToTransfer`, `linkGoalId`, `addTagIds`, and Auto-Split line
 *   `categoryId`) are
 *   converted to disabled+warned unresolved rules with zero source IDs
 *   surviving, instead of dropping the rule.
 * - Rules that already hold invalid blank slots (enabled or unwarned) are left
 *   alone so `validateNormalizedImport` rejects them.
 */
function reconcileRulesWithMissingReferences(backup: Backup): {
	backup: Backup;
	warnings: MigrationWarning[];
} {
	const known: KnownRowIds = {
		payee: new Set(backup.payees.map(({ id }) => id)),
		category: new Set(backup.categories.map(({ id }) => id)),
		tag: new Set(backup.tags.map(({ id }) => id)),
		account: new Set(backup.accounts.map(({ id }) => id)),
		goal: new Set(),
	};
	const isDead = (reference: { kind: string; id: string }) => {
		if (
			reference.kind === "reviewer" ||
			reference.kind === "memberAttribution"
		) {
			return false;
		}
		return !known[reference.kind as RuleRowReferenceKind].has(reference.id);
	};

	// User references belong to the source instance: scrub them first, and drop
	// a rule that matched only on Member Attribution (nothing would be left).
	const droppedMemberOnly: Backup["transactionRules"] = [];
	const scrubbedRules: Backup["transactionRules"] = [];
	for (const rule of backup.transactionRules) {
		if (rule.conditions.length === 0) {
			scrubbedRules.push(rule);
			continue;
		}
		// A rule holding invalid blank slots is left alone so validation rejects it.
		if (
			hasUnresolvedRuleReferences(rule) &&
			!(!rule.enabled && rule.hasWarning)
		) {
			scrubbedRules.push(rule);
			continue;
		}
		const scrubbed = scrubRuleUserReferences(rule);
		if (scrubbed) scrubbedRules.push(scrubbed);
		else droppedMemberOnly.push(rule);
	}
	const memberWarnings: MigrationWarning[] = [];
	if (droppedMemberOnly.length > 0) {
		const names = new Intl.ListFormat("en", { type: "conjunction" }).format(
			droppedMemberOnly.map(({ name }) => `"${name}"`),
		);
		const one = droppedMemberOnly.length === 1;
		memberWarnings.push({
			code: "transaction_rules_dropped",
			message: `${one ? "A Transaction Rule wasn't" : `${droppedMemberOnly.length} Transaction Rules weren't`} restored: ${names} matched only on Member Attribution, which backups don't include. Create ${one ? "it" : "them"} again in the new Budget.`,
		});
	}

	const disabled: Backup["transactionRules"] = [];
	const reconciledRules = scrubbedRules.map((rawRule) => {
		if (
			hasUnresolvedRuleReferences(rawRule) &&
			!(!rawRule.enabled && rawRule.hasWarning)
		) {
			return rawRule;
		}
		const reconciled = reconcileDeadRuleReferences(rawRule, isDead);
		if (!reconciled.changed) return rawRule;
		if (reconciled.nonLosslessDead.length === 0) {
			return {
				...rawRule,
				conditions: reconciled.conditions,
				actions: reconciled.actions,
			};
		}
		const cleaned = withoutRemovedMemberWarnings(rawRule);
		const added = missingRowReferencesWarning(reconciled.nonLosslessDead);
		const nextRule = {
			...rawRule,
			enabled: false,
			hasWarning: true,
			warningMessage: cleaned.warningMessage
				? `${cleaned.warningMessage} ${added}`
				: added,
			conditions: reconciled.conditions,
			actions: reconciled.actions,
		};
		disabled.push(nextRule);
		return nextRule;
	});

	if (disabled.length === 0) {
		return {
			backup: { ...backup, transactionRules: reconciledRules },
			warnings: memberWarnings,
		};
	}

	const names = new Intl.ListFormat("en", { type: "conjunction" }).format(
		disabled.map(({ name }) => `"${name}"`),
	);
	const one = disabled.length === 1;
	return {
		backup: { ...backup, transactionRules: reconciledRules },
		warnings: [
			...memberWarnings,
			{
				code: "transaction_rules_disabled",
				message: `${one ? "A Transaction Rule was" : `${disabled.length} Transaction Rules were`} restored disabled in Needs Attention: ${names} named a Payee, Category, Tag, account or Goal missing from the backup. Review and fix ${one ? "it" : "them"} in Settings > Rules.`,
			},
		],
	};
}

/**
 * The app can leave a card payoff Target behind when its Category stops paying
 * a credit card (the account is deleted, or changes type with no
 * transactions). Its planning ignores such a Target, so restore drops it,
 * and its Snoozes, with a warning rather than refusing the backup.
 */
function dropStalePayoffTargets(backup: Backup): {
	backup: Backup;
	warnings: MigrationWarning[];
} {
	const accounts = new Map(backup.accounts.map((a) => [a.id, a]));
	const categories = new Map(backup.categories.map((c) => [c.id, c]));
	const stale = new Set<string>();
	for (const { categoryId, rolloverBehavior } of backup.targets) {
		if (rolloverBehavior !== "cc_payoff_by_date") continue;
		const linked = categories.get(categoryId)?.linkedAccountId;
		const card = linked ? accounts.get(linked) : undefined;
		if (categories.has(categoryId) && !(card && canFundCardPayoff(card)))
			stale.add(categoryId);
	}
	if (stale.size === 0) return { backup, warnings: [] };
	const names = [...stale].map((id) => `"${categories.get(id)?.name}"`);
	return {
		backup: {
			...backup,
			targets: backup.targets.filter((t) => !stale.has(t.categoryId)),
			targetSnoozes: backup.targetSnoozes.filter(
				(t) => !stale.has(t.categoryId),
			),
		},
		warnings: [
			{
				code: "stale_payoff_targets_dropped",
				message: `${stale.size === 1 ? "A card payoff Target wasn't" : `${stale.size} card payoff Targets weren't`} restored: ${new Intl.ListFormat("en", { type: "conjunction" }).format(names)} no longer ${stale.size === 1 ? "pays" : "pay"} a credit card.`,
			},
		],
	};
}

/**
 * Only the primary row of a Scheduled Transaction's posting names it. Backups
 * written before migration 0065 name it on the transfer counterparts too, so
 * this drops it from them by the rules that migration applies to restored rows.
 * A row with no transfer keeps it, since it may be a primary row.
 */
function dropCounterpartScheduleLinks(backup: Backup): Backup {
	const transactions = new Map(backup.transactions.map((t) => [t.id, t]));
	const schedules = new Map(backup.scheduledTransactions.map((s) => [s.id, s]));
	const splitCounterparts = new Set(
		backup.splits.map(({ transferTransactionId }) => transferTransactionId),
	);
	const isCounterpart = (leg: Backup["transactions"][number]): boolean => {
		if (splitCounterparts.has(leg.id)) return true;
		const schedule = schedules.get(leg.scheduledTransactionId ?? "");
		if (!schedule) return false;
		const other = transactions.get(leg.transferTransactionId ?? "");
		if (
			other?.transferTransactionId !== leg.id ||
			other.scheduledTransactionId !== schedule.id
		)
			return false;
		// Swapping the schedule's accounts keeps the sign, so it decides first.
		if (leg.amount !== 0 && schedule.amount !== 0)
			return Math.sign(leg.amount) !== Math.sign(schedule.amount);
		if (leg.accountId === schedule.accountId) return false;
		return other.accountId === schedule.accountId || leg.id > other.id;
	};
	return {
		...backup,
		transactions: backup.transactions.map((t) =>
			t.scheduledTransactionId !== null && isCounterpart(t)
				? { ...t, scheduledTransactionId: null }
				: t,
		),
	};
}

/** A Forecast budget restored without its planning shows other Remaining. */
function planningNotRestoredWarnings(backup: Backup): MigrationWarning[] {
	if (backup.budget.mode !== "forecast") return [];
	return [
		{
			code: "forecast_planning_not_restored",
			message:
				"This backup was made before OpenBudget saved Forecast planning, so Planned amounts, Move Rollovers and Reset Rollovers aren't restored. Set Planned again in the new Budget.",
		},
	];
}

/**
 * A file older than the posting history has no record of which Scheduled
 * Transaction occurrences already posted, so its schedules come back without
 * one.
 */
function missingPostingHistoryWarnings(
	backup: Backup,
	formatVersion: number,
): MigrationWarning[] {
	const count = backup.scheduledTransactions.length;
	if (count === 0 || formatVersion >= SCHEDULE_HISTORY_FORMAT_VERSION)
		return [];
	return [
		{
			code: "scheduledTransactionOccurrences_missing",
			message: `This backup predates the posting history, so ${count === 1 ? "its Scheduled Transaction is" : `its ${count} Scheduled Transactions are`} restored without a record of what already posted. If you move a next date back onto a date that already posted, it will post again.`,
		},
	];
}

/**
 * Rows of the schedule and Focused View sections whose parent is missing.
 * `normalize` nests rows under their parent, so an orphan would otherwise
 * vanish without a trace.
 */
function orphanedRows(backup: Backup): string[] {
	const schedules = new Set(backup.scheduledTransactions.map(({ id }) => id));
	const lines = new Set(backup.scheduledTransactionSplits.map(({ id }) => id));
	const problems: string[] = [];
	for (const { scheduledTransactionId } of [
		...backup.scheduledTransactionOccurrences,
		...backup.scheduledTransactionTags,
		...backup.scheduledTransactionSplits,
	])
		if (!schedules.has(scheduledTransactionId))
			problems.push(
				`A Scheduled Transaction row refers to a missing Scheduled Transaction (${scheduledTransactionId}).`,
			);
	for (const { splitId } of backup.scheduledTransactionSplitTags)
		if (!lines.has(splitId))
			problems.push(
				`A Scheduled Transaction split Tag refers to a missing split line (${splitId}).`,
			);
	const views = new Set(backup.focusedViews.map(({ id }) => id));
	for (const { focusedViewId } of backup.focusedViewCategories)
		if (!views.has(focusedViewId))
			problems.push(
				`A Focused View Category refers to a missing Focused View (${focusedViewId}).`,
			);
	const accounts = new Set(backup.accounts.map(({ id }) => id));
	const profiled = new Set<string>();
	for (const { accountId } of backup.loanAccountProfiles) {
		if (!accounts.has(accountId))
			problems.push(`Loan terms refer to a missing account (${accountId}).`);
		if (profiled.has(accountId))
			problems.push(`An account has two sets of loan terms (${accountId}).`);
		profiled.add(accountId);
	}
	return problems;
}

/** The first schema problem, phrased for the preview. */
function describeSchemaError(error: z.ZodError): string {
	const [issue] = error.issues;
	const path = issue?.path.join(".") || "file";
	return `This backup is damaged: ${path} is invalid (${issue?.message ?? "unknown problem"}).`;
}

export function parseOpenBudgetBackup(contents: string): MigrationParseResult {
	let raw: unknown;
	try {
		raw = JSON.parse(contents);
	} catch {
		return { ok: false, errors: ["This file isn't valid JSON."] };
	}
	if (!isRecord(raw)) return { ok: false, errors: [NOT_A_BACKUP_MESSAGE] };
	let record = raw;
	let sourceFormat: string | null = null;
	if (record.formatVersion === undefined) {
		const legacy = readLegacyBackup(record);
		if (!legacy.ok) return legacy;
		({ record, sourceFormat } = legacy);
	}
	const { formatVersion } = record;
	if (typeof formatVersion !== "number" || !Number.isInteger(formatVersion))
		return { ok: false, errors: ["This backup's formatVersion is invalid."] };
	if (formatVersion > BACKUP_FORMAT_VERSION)
		return { ok: false, errors: [NEWER_BACKUP_MESSAGE] };
	if (formatVersion < OLDEST_FORMAT_VERSION)
		return {
			ok: false,
			errors: [`Backup formatVersion ${formatVersion} isn't supported.`],
		};
	if (Object.keys(record).some((key) => !KNOWN_SECTIONS.has(key)))
		return { ok: false, errors: [NEWER_BACKUP_MESSAGE] };

	const fromVersion2 = formatVersion === 2;
	const unexpected = FORECAST_PLANNING_SECTIONS.filter((s) => s in record);
	if (fromVersion2 && unexpected.length > 0)
		return {
			ok: false,
			errors: [
				`This backup is damaged: formatVersion 2 backups can't have ${new Intl.ListFormat("en", { type: "conjunction" }).format(unexpected.map((s) => FORECAST_PLANNING_SECTION_LABELS[s]))}.`,
			],
		};
	if (formatVersion < 4 && TARGET_SNOOZE_SECTIONS.some((s) => s in record))
		return {
			ok: false,
			errors: [
				`This backup is damaged: formatVersion ${formatVersion} backups can't have Target Snoozes.`,
			],
		};
	if (
		formatVersion < SCHEDULE_HISTORY_FORMAT_VERSION &&
		SCHEDULE_HISTORY_SECTIONS.some((s) => s in record)
	)
		return {
			ok: false,
			errors: [
				`This backup is damaged: formatVersion ${formatVersion} backups can't have a Scheduled Transaction posting history or Account Balance Snapshots.`,
			],
		};
	if (
		formatVersion < RULES_AND_VIEWS_FORMAT_VERSION &&
		RULES_AND_VIEWS_SECTIONS.some((s) => s in record)
	)
		return {
			ok: false,
			errors: [
				`This backup is damaged: formatVersion ${formatVersion} backups can't have Transaction Rules, Focused Views or import mappings.`,
			],
		};
	if (
		formatVersion < INVESTMENT_HOLDINGS_FORMAT_VERSION &&
		INVESTMENT_HOLDINGS_SECTIONS.some((s) => s in record)
	)
		return {
			ok: false,
			errors: [
				`This backup is damaged: formatVersion ${formatVersion} backups can't have Investment Account Holdings.`,
			],
		};
	if (
		formatVersion < INVESTMENT_TRANSACTIONS_FORMAT_VERSION &&
		INVESTMENT_TRANSACTIONS_SECTIONS.some((s) => s in record)
	)
		return {
			ok: false,
			errors: [
				`This backup is damaged: formatVersion ${formatVersion} backups can't have Investment Transactions.`,
			],
		};
	if (
		formatVersion < LOAN_PROFILES_FORMAT_VERSION &&
		LOAN_PROFILES_SECTIONS.some((s) => s in record)
	)
		return {
			ok: false,
			errors: [
				`This backup is damaged: formatVersion ${formatVersion} backups can't have Loan Account terms.`,
			],
		};
	let upgraded = record;
	if (formatVersion <= 2) upgraded = upgradeFromVersion2(upgraded);
	if (formatVersion <= 3) upgraded = upgradeFromVersion3(upgraded);
	if (formatVersion <= 4) upgraded = upgradeFromVersion4(upgraded);
	if (formatVersion <= 5) upgraded = upgradeFromVersion5(upgraded);
	if (formatVersion <= 6) upgraded = upgradeFromVersion6(upgraded);
	if (formatVersion <= 7) upgraded = upgradeFromVersion7(upgraded);
	if (formatVersion <= 8) upgraded = upgradeFromVersion8(upgraded);
	if (formatVersion <= 9) upgraded = upgradeFromVersion9(upgraded);
	if (formatVersion <= 10) upgraded = upgradeFromVersion10(upgraded);
	if (formatVersion <= 11) upgraded = upgradeFromVersion11(upgraded);
	if (formatVersion <= 12) upgraded = upgradeFromVersion12(upgraded);
	if (formatVersion <= 13) upgraded = upgradeFromVersion13(upgraded);
	if (formatVersion <= 14) upgraded = upgradeFromVersion14(upgraded);
	const parsed = backupSchema.safeParse(upgraded);
	if (!parsed.success)
		return { ok: false, errors: [describeSchemaError(parsed.error)] };
	if (
		formatVersion < UNRESOLVED_RULE_REFS_FORMAT_VERSION &&
		parsed.data.transactionRules.some(hasUnresolvedRuleReferences)
	) {
		return {
			ok: false,
			errors: [
				`This backup is damaged: formatVersion ${formatVersion} backups can't have Transaction Rules with unresolved blank references.`,
			],
		};
	}
	const orphans = orphanedRows(parsed.data);
	if (orphans.length > 0) return { ok: false, errors: orphans };
	const { backup: withoutStaleTargets, warnings: payoffWarnings } =
		dropStalePayoffTargets(parsed.data);
	const { backup, warnings: ruleWarnings } =
		reconcileRulesWithMissingReferences(withoutStaleTargets);
	return {
		ok: true,
		data: normalize(dropCounterpartScheduleLinks(backup)),
		warnings: [
			...(formatVersion === 2 ? planningNotRestoredWarnings(backup) : []),
			...payoffWarnings,
			...missingPostingHistoryWarnings(backup, formatVersion),
			...ruleWarnings,
		],
		sourceFormat,
	};
}

/**
 * Restores an OpenBudget **Budget Backup**: `formatVersion` 2 to 15, written by
 * `ExportService.exportBackup`, or an older unversioned export (OpenBudget 0.2
 * to 0.6). The restored Budget keeps the backup's own **Budget Mode**
 * (ADR-0001), except a v0.2.0 export, which is Zero-Based. Switching goes
 * through Fresh Start.
 */
export const openBudgetJsonAdapter: MigrationSourceAdapter<"openbudget_json"> =
	{
		id: "openbudget_json",
		load: ({ contents }) => parseOpenBudgetBackup(contents),
	};
