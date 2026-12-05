import { z } from "zod";
import type { AssignmentChange, TargetSpec } from "./budget";
import {
	type BudgetRole,
	type Day,
	isValidDay,
	isValidDayOfMonth,
	isValidMonth,
	type Minor,
	MONTHLY_TARGET_ROLLOVER_BEHAVIORS,
	type Month,
	SCHEDULE_FREQUENCIES,
	SCHEDULE_STATUSES,
	type ScheduleFrequency,
	type ScheduleStatus,
	TARGET_INTERVAL_UNITS,
	TARGET_TYPES,
} from "./common";
import type { TagReference } from "./ledger";

export interface TargetDto extends TargetSpec {
	id: string;
	categoryId: string;
}

export const monthlyTargetInput = z.object({
	cadence: z.literal("monthly"),
	rolloverBehavior: z.enum(MONTHLY_TARGET_ROLLOVER_BEHAVIORS),
	amount: z.int().nonnegative(),
	dayOfMonth: z.number().refine(isValidDayOfMonth).nullish(),
});
export type MonthlyTargetInput = z.infer<typeof monthlyTargetInput>;

const datedTargetInput = monthlyTargetInput
	.omit({ cadence: true, dayOfMonth: true })
	.extend({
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

const legacyTargetInput = z.object({
	type: z.enum(TARGET_TYPES),
	amount: z.int().nonnegative(),
	targetDate: z.string().refine(isValidDay).nullish(),
	monthlyContribution: z.int().nonnegative().nullish(),
});
export const upsertTargetInput = z.union([
	monthlyTargetInput,
	yearlyTargetInput,
	customTargetInput,
	legacyTargetInput,
]);
export type UpsertTargetInput = z.infer<typeof upsertTargetInput>;

export type AutoAssignStrategy =
	| "underfunded"
	| "assigned_last_month"
	| "spent_last_month"
	| "average_assigned"
	| "average_spent"
	| "reset_assigned"
	| "reset_available";

export interface AutoAssignPreviewItem extends AssignmentChange {
	categoryName: string;
}

export interface AutoAssignPreview {
	month: Month;
	strategy: AutoAssignStrategy;
	items: AutoAssignPreviewItem[];
	totalChange: Minor;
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

export type ImportFileType = "csv" | "ofx";

export interface ImportColumnMap {
	date: string;
	amount?: string;
	inflow?: string;
	outflow?: string;
	payee?: string;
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

export interface SpendingBreakdownReport {
	startMonth: Month;
	endMonth: Month;
	total: Minor;
	items: SpendingBreakdownItem[];
}

export interface IncomeExpenseMonthRow {
	month: Month;
	income: Minor;
	expenses: Minor;
	net: Minor;
}

export interface IncomeExpenseReport {
	startMonth: Month;
	endMonth: Month;
	rows: IncomeExpenseMonthRow[];
}

export interface NetWorthPoint {
	month: Month;
	assets: Minor;
	liabilities: Minor;
	netWorth: Minor;
}

export interface NetWorthReport {
	startMonth: Month;
	endMonth: Month;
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
}

export interface AddMemberInput {
	email: string;
	role: BudgetRole;
}

export interface UpdateMemberRoleInput {
	role: BudgetRole;
}
