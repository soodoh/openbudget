import { z } from "zod";
import type { AssignmentChange, TargetSpec } from "./budget";
import {
	type AccountType,
	AUTO_ASSIGN_STRATEGIES,
	type AutoAssignStrategy,
	type AvatarMode,
	type BudgetRole,
	type BuiltInCsvPreset,
	CATEGORY_TARGET_ROLLOVER_BEHAVIORS,
	type DashboardAccountFamily,
	type Day,
	INVITE_ROLES,
	type InviteRole,
	isValidDay,
	isValidDayOfMonth,
	isValidDayOfWeek,
	isValidMonth,
	type Minor,
	type Month,
	monthFromDay,
	SCHEDULE_FREQUENCIES,
	SCHEDULE_STATUSES,
	type ScheduleFrequency,
	type ScheduleStatus,
	TARGET_INTERVAL_UNITS,
	TARGET_TYPES,
} from "./common";
import type { TagReference } from "./ledger";
import type { ReportComparison } from "./report-comparison";
import type { ReportDateRange } from "./report-period";

export interface TargetDto extends TargetSpec {
	id: string;
	categoryId: string;
}

const categoryTargetInput = z.object({
	rolloverBehavior: z.enum(CATEGORY_TARGET_ROLLOVER_BEHAVIORS),
	amount: z.int().nonnegative(),
});
export const monthlyTargetInput = categoryTargetInput.extend({
	cadence: z.literal("monthly"),
	dayOfMonth: z.number().refine(isValidDayOfMonth).nullish(),
});
export type MonthlyTargetInput = z.infer<typeof monthlyTargetInput>;

const datedTargetInput = categoryTargetInput.extend({
	targetDate: z.string().refine(isValidDay),
	startMonth: z.string().refine(isValidMonth).optional(),
});

const yearlyTargetInput = datedTargetInput.extend({
	cadence: z.literal("yearly"),
});
const customTargetInput = datedTargetInput
	.extend({
		cadence: z.literal("custom"),
		intervalCount: z.int().positive().nullish(),
		intervalUnit: z.enum(TARGET_INTERVAL_UNITS).nullish(),
	})
	.refine(
		({ intervalCount, intervalUnit }) =>
			(intervalCount == null) === (intervalUnit == null),
		"Provide both the repeat count and repeat unit, or neither",
	);
export type DatedTargetInput = z.infer<
	typeof yearlyTargetInput | typeof customTargetInput
>;

export const weeklyTargetInput = categoryTargetInput.extend({
	cadence: z.literal("weekly"),
	dayOfWeek: z.number().refine(isValidDayOfWeek),
	// A month can contain up to five occurrences.
	amount: categoryTargetInput.shape.amount.max(
		Math.floor(Number.MAX_SAFE_INTEGER / 5),
	),
});
export type WeeklyTargetInput = z.infer<typeof weeklyTargetInput>;

const cardPayoffTargetInput = z.object({
	cadence: z.literal("custom"),
	rolloverBehavior: z.literal("cc_payoff_by_date"),
	targetDate: z.string().refine(isValidDay),
});
const legacyTargetInput = z
	.object({
		cadence: z.never().optional(),
		type: z.enum(TARGET_TYPES),
		amount: z.int().nonnegative(),
		targetDate: z.string().refine(isValidDay).nullish(),
		monthlyContribution: z.int().nonnegative().nullish(),
	})
	.transform(({ cadence: _, ...input }) => input);
export const upsertTargetInput = z.union([
	monthlyTargetInput,
	weeklyTargetInput,
	yearlyTargetInput,
	customTargetInput,
	cardPayoffTargetInput,
	legacyTargetInput,
]);
export type UpsertTargetInput = z.infer<typeof upsertTargetInput>;

/**
 * Whether saving this input checks the start month against the due month: a
 * Yearly or Custom Target, except a card payoff one.
 */
export function checksStartMonth(
	input: UpsertTargetInput,
): input is DatedTargetInput {
	return (
		"cadence" in input &&
		(input.cadence === "yearly" ||
			(input.cadence === "custom" &&
				input.rolloverBehavior !== "cc_payoff_by_date"))
	);
}

/** Whether a Yearly or Custom Target would start after the month it is due. */
export function startsAfterDueMonth(startMonth: Month, targetDate: Day) {
	return startMonth > monthFromDay(targetDate);
}

/** A card payoff Target needs a Credit Card Payment Category on an on-budget card. */
export function canFundCardPayoff(account: {
	type: AccountType;
	onBudget: boolean;
}) {
	return account.onBudget && account.type === "credit_card";
}

/**
 * Only non-credit-card Categories can snooze a Target (`TargetService.setSnoozed`).
 * Note: `validateNormalizedImport` still allows OpenBudget JSON backups to restore
 * an app-created snooze on a Category that was relinked to a card afterwards.
 */
export function canSnoozeCategoryTarget(
	linkedAccountId: string | null,
): boolean {
	return linkedAccountId === null;
}

export type { AutoAssignStrategy } from "./common";

const budgetMonth = z.string().refine(isValidMonth);
export const targetSnoozeParams = z.object({ month: budgetMonth });

export const autoAssignPreviewInput = z.object({
	month: budgetMonth,
	strategy: z.enum(AUTO_ASSIGN_STRATEGIES),
	categoryIds: z.array(z.string()).optional(),
	// A Focused View narrows the rows without granting the manual selection funding override.
	limitToReadyToAssign: z.boolean().optional(),
});
export type AutoAssignPreviewInput = z.infer<typeof autoAssignPreviewInput>;

export const autoAssignApplyInput = z.object({
	month: budgetMonth,
	changes: z.array(
		z.object({ categoryId: z.string(), before: z.int(), after: z.int() }),
	),
	// Recheck the current Target and Available before committing the preview.
	strategy: z.literal("reduce_overfunding").optional(),
});
export type AutoAssignApplyInput = z.infer<typeof autoAssignApplyInput>;

export interface AutoAssignPreviewItem extends AssignmentChange {
	categoryName: string;
}

export interface AutoAssignPreview {
	month: Month;
	strategy: AutoAssignStrategy;
	items: AutoAssignPreviewItem[];
	totalChange: Minor;
	readyToAssignChange: Minor;
}

const scheduleDay = z
	.string()
	.refine(isValidDay, "Expected a valid YYYY-MM-DD date");

export const scheduledOccurrenceInput = z.object({
	occurrenceDate: scheduleDay,
});
export type ScheduledOccurrenceInput = z.infer<typeof scheduledOccurrenceInput>;

const scheduleTagIds = z.array(z.string().min(1));
const scheduledSplitInput = z.object({
	amount: z.int(),
	categoryId: z.string().min(1).nullable().optional(),
	payeeId: z.string().min(1).nullable().optional(),
	transferAccountId: z.string().min(1).nullable().optional(),
	memo: z.string().nullable().optional(),
	tagIds: scheduleTagIds.optional(),
});
export type ScheduledSplitDraft = z.infer<typeof scheduledSplitInput>;

export interface ScheduledSplitDto {
	id: string;
	categoryId: string | null;
	payeeId: string | null;
	transferAccountId: string | null;
	amount: Minor;
	memo: string | null;
	tags: TagReference[];
}

export interface ScheduledTransactionDto {
	id: string;
	accountId: string;
	accountName: string;
	transferAccountId: string | null;
	transferAccountName: string | null;
	frequency: ScheduleFrequency;
	intervalDays: number | null;
	nextDate: Day;
	endDate: Day | null;
	anchorDay: number;
	autoPost: boolean;
	status: ScheduleStatus;
	amount: Minor;
	payeeId: string | null;
	payeeName: string | null;
	categoryId: string | null;
	categoryName: string | null;
	memo: string | null;
	tags: TagReference[];
	splits: ScheduledSplitDto[];
}

/**
 * The date rules every Scheduled Transaction obeys, whether it is saved through
 * the service or restored from a backup. Returns the problem, or null.
 */
export function scheduleDateProblem({
	frequency,
	intervalDays,
	endDate,
	nextDate,
}: {
	frequency: ScheduleFrequency;
	intervalDays: number | null;
	endDate: Day | string | null;
	nextDate: Day | string;
}): string | null {
	if (
		frequency === "custom_days" &&
		(intervalDays === null || intervalDays < 1)
	)
		return "Custom schedules require interval days";
	if (endDate !== null && endDate < nextDate)
		return "End date must be on or after the next occurrence";
	return null;
}

/**
 * The split rules every Scheduled Transaction obeys: a split schedule has no
 * parent category or top-level transfer, and its lines sum to its amount (the
 * sum is a BigInt so it can't lose precision). Returns the problem, or null.
 */
export function scheduleSplitProblem(
	schedule: { amount: number; hasCategory: boolean; hasTransfer: boolean },
	splitAmounts: readonly number[],
): string | null {
	if (splitAmounts.length === 0) return null;
	if (schedule.hasCategory)
		return "A split schedule cannot have a parent category";
	if (schedule.hasTransfer)
		return "A split schedule cannot have a top-level transfer";
	const total = splitAmounts.reduce((sum, amount) => sum + BigInt(amount), 0n);
	if (total !== BigInt(schedule.amount))
		return "Split amounts must sum to the scheduled amount";
	return null;
}

export const createScheduledInput = z.object({
	accountId: z.string(),
	transferAccountId: z.string().min(1).nullable().optional(),
	frequency: z.enum(SCHEDULE_FREQUENCIES),
	intervalDays: z.int().positive().nullable().optional(),
	nextDate: scheduleDay,
	endDate: scheduleDay.nullable().optional(),
	autoPost: z.boolean().optional(),
	status: z.enum(SCHEDULE_STATUSES).optional(),
	amount: z.int(),
	payeeId: z.string().nullable().optional(),
	categoryId: z.string().nullable().optional(),
	memo: z.string().nullable().optional(),
	tagIds: scheduleTagIds.optional(),
	splits: z.array(scheduledSplitInput).optional(),
});
export type CreateScheduledInput = z.infer<typeof createScheduledInput>;

export const updateScheduledInput = createScheduledInput
	.partial()
	.extend({ expectedNextDate: scheduleDay.optional() })
	.refine(
		({ nextDate, expectedNextDate }) =>
			(nextDate === undefined) === (expectedNextDate === undefined),
		"Provide both nextDate and expectedNextDate when changing the next occurrence",
	);
export type UpdateScheduledInput = z.infer<typeof updateScheduledInput>;

export const IMPORT_FILE_TYPES = ["csv", "ofx"] as const;
export type ImportFileType = (typeof IMPORT_FILE_TYPES)[number];

export function isImportFileType(value: unknown): value is ImportFileType {
	return IMPORT_FILE_TYPES.some((type) => type === value);
}

/**
 * Why a saved import mapping can't be kept, or null when it can. Shared by
 * `ImportService.createMapping` and Migration Import validation.
 */
export function importMappingProblem(mapping: {
	name: unknown;
	fileType: unknown;
	columnMap: unknown;
}): string | null {
	const { name, fileType, columnMap } = mapping;
	if (typeof name !== "string" || name.trim() === "")
		return "Mapping name is required";
	if (!isImportFileType(fileType)) return "fileType must be 'csv' or 'ofx'";
	if (!columnMap || typeof columnMap !== "object" || Array.isArray(columnMap))
		return "columnMap must be an object";
	const date = (columnMap as Record<string, unknown>).date;
	if (fileType === "csv" && (typeof date !== "string" || date.trim() === ""))
		return "columnMap.date is required for CSV mappings";
	return null;
}

export interface ImportColumnMap {
	date: string;
	amount?: string;
	inflow?: string;
	outflow?: string;
	payee?: string;
	originalStatement?: string;
	memo?: string;
	importId?: string;
}

export interface ImportMappingDto {
	id: string;
	budgetId: string;
	name: string;
	fileType: ImportFileType;
	columnMap: ImportColumnMap;
}

export interface ImportRowPreview {
	rowNumber: number;
	date: Day | null;
	amount: Minor | null;
	payeeName: string | null;
	originalStatement: string | null;
	memo: string | null;
	importId: string | null;
	status: "ready" | "duplicate" | "invalid";
	error: string | null;
}

export interface ImportPreviewResponse {
	columns: string[];
	rows: ImportRowPreview[];
	detectedPreset?: BuiltInCsvPreset | null;
}

export interface ImportCommitInput {
	accountId: string;
	fileType: ImportFileType;
	contents: string;
	columnMap?: ImportColumnMap;
}

export interface ImportCommitResponse {
	importedCount: number;
	duplicateCount: number;
	invalidCount: number;
}

export interface SpendingBreakdownItem {
	categoryId: string | null;
	categoryName: string | null;
	amount: Minor;
}

/** An expense Category that was refunded more than it spent. */
export interface PositiveInflowCategory {
	categoryId: string;
	categoryName: string;
	groupName: string;
	/** Refunds less spending; always positive. */
	amount: Minor;
}

export interface SpendingBreakdownReport extends ReportDateRange {
	/** Set when the report is empty only because Spend from Goal is left out. */
	spendFromGoalHidden?: true;
	/** Only when the request asked for one. */
	comparison?: ReportComparison<"total">;
	total: Minor;
	items: SpendingBreakdownItem[];
	/** Largest first. None of them counts towards `items` or `total`. */
	positiveInflowCategories: PositiveInflowCategory[];
}

/** A Category Group's or a Category's net spending in each month of a report. */
export interface SpendingTrendsSeries {
	/** `null` is Uncategorized. */
	id: string | null;
	name: string | null;
	/**
	 * Its place among the Budget's expense groups, or among its group's
	 * Categories, so filters never change its color. `null` is Uncategorized.
	 */
	colorIndex: number | null;
	/** One amount per month, spending positive. A net refund is negative. */
	amounts: Minor[];
}

export interface SpendingTrendsGroup extends SpendingTrendsSeries {
	categories: SpendingTrendsSeries[];
}

export interface SpendingTrendsReport extends ReportDateRange {
	/** Set when the report is empty only because Spend from Goal is left out. */
	spendFromGoalHidden?: true;
	/** Only when the request asked for one. */
	comparison?: ReportComparison<"total">;
	months: Month[];
	/** In the Budget's order, Uncategorized last. */
	groups: SpendingTrendsGroup[];
}

/** Total Spending in Spending Trends: every group's months added up. */
export function spendingTrendsTotal({
	groups,
}: Pick<SpendingTrendsReport, "groups">): Minor {
	return groups
		.flatMap(({ amounts }) => amounts)
		.reduce((total, amount) => total + amount, 0);
}

export interface IncomeExpenseMonthRow {
	month: Month;
	income: Minor;
	expenses: Minor;
	net: Minor;
}

/** What one matrix row shows: an amount for each of the report's months, in order. */
export interface IncomeExpenseAmounts {
	amounts: Minor[];
	total: Minor;
}

/**
 * Income from one source: a Payee, or in Forecast Mode an income Category unless
 * grouped by Payee. A `null` ID is No Payee or Uncategorized Income.
 */
export interface IncomeExpenseIncomeRow extends IncomeExpenseAmounts {
	source: "payee" | "category";
	id: string | null;
	name: string | null;
}

/** Spending less refunds, so it is negative when refunds are larger. */
export interface IncomeExpenseCategoryRow extends IncomeExpenseAmounts {
	categoryId: string;
	categoryName: string;
}

export interface IncomeExpenseGroupRow extends IncomeExpenseAmounts {
	groupId: string;
	groupName: string;
	categories: IncomeExpenseCategoryRow[];
}

/**
 * The matrix's income rows add up to `income`, and its groups and uncategorized
 * expenses to `expenses`, in each month and in `total`. Rows with nothing but
 * zeros are left out.
 */
export interface IncomeExpenseReport extends ReportDateRange {
	/** Set when the report is empty only because Spend from Goal is left out. */
	spendFromGoalHidden?: true;
	/** Only when the request asked for one. */
	comparison?: ReportComparison<"income" | "expenses" | "net">;
	rows: IncomeExpenseMonthRow[];
	/** How many of `rows`, from the first, are months that have ended. */
	completedMonths: number;
	total: Omit<IncomeExpenseMonthRow, "month">;
	incomeRows: IncomeExpenseIncomeRow[];
	/** Category Groups and their Categories, in the Budget's own order. */
	expenseGroups: IncomeExpenseGroupRow[];
	uncategorizedExpenses: IncomeExpenseAmounts | null;
}

export interface NetWorthFamily {
	family: DashboardAccountFamily;
	/** The sum of the family's positive balances. */
	assets: Minor;
	/** The sum of its negative balances, as a positive amount. */
	liabilities: Minor;
}

export interface NetWorthPoint {
	month: Month;
	/** Today's live balances, in place of the current month's end. */
	isToday: boolean;
	assets: Minor;
	liabilities: Minor;
	netWorth: Minor;
	/** The same totals by account family, for those with an account included. */
	families: NetWorthFamily[];
}

export interface NetWorthReport extends ReportDateRange {
	/** Only when the request asked for one. */
	comparison?: ReportComparison<"netWorth" | "assets" | "liabilities">;
	points: NetWorthPoint[];
}

export interface ForecastCategoryActual {
	categoryId: string;
	categoryName: string;
	groupKind: "income" | "expense";
	actual: Minor;
}

export interface ForecastMonthActuals {
	month: Month;
	categories: ForecastCategoryActual[];
	uncategorizedIncome: Minor;
	uncategorizedExpenses: Minor;
	totalIncomeActual: Minor;
	totalExpenseActual: Minor;
}

export interface ForecastActualsQueryResult {
	startMonth: Month;
	endMonth: Month;
	months: ForecastMonthActuals[];
}

export interface BudgetMemberDto {
	id: string;
	budgetId: string;
	userId: string;
	name: string;
	email: string;
	role: BudgetRole;
	avatarMode: AvatarMode;
	avatarEmoji: string | null;
	/** Whether an uploaded Member Avatar exists to serve. */
	hasAvatarImage: boolean;
}

export interface AddMemberInput {
	email: string;
	role: BudgetRole;
}

/** A pending Shareable Invite Link, as the server holds it. */
export interface BudgetInviteDto {
	id: string;
	budgetId: string;
	role: InviteRole;
	createdByUserId: string | null;
	createdAt: Date;
	expiresAt: Date;
}

/** A pending Shareable Invite Link as it arrives over JSON. */
export type BudgetInviteSummary = Omit<
	BudgetInviteDto,
	"createdAt" | "expiresAt"
> & { createdAt: string; expiresAt: string };

export const createInviteInput = z.object({
	role: z.enum(INVITE_ROLES, {
		error: "Invites grant the Editor or Viewer role",
	}),
});
export type CreateInviteInput = z.infer<typeof createInviteInput>;

export const redeemInviteInput = z.object({
	token: z.string().trim().min(1, "An invite token is required"),
});
export type RedeemInviteInput = z.infer<typeof redeemInviteInput>;

export const transferOwnershipInput = z.object({
	targetUserId: z
		.string()
		.trim()
		.min(1, "Choose a member to transfer ownership to"),
	/** Stay an Owner beside the new one instead of stepping down to Editor. */
	keepCoOwner: z.boolean().optional(),
});
export type TransferOwnershipInput = z.infer<typeof transferOwnershipInput>;

export interface UpdateMemberRoleInput {
	role: BudgetRole;
}
