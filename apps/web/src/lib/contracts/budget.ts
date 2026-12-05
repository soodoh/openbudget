import type {
	BudgetMode,
	BudgetRole,
	Day,
	Minor,
	Month,
	TargetType,
} from "./common";

export interface TargetSpec {
	type: TargetType;
	amount: Minor;
	targetDate: Day | null;
	monthlyContribution: Minor | null;
}

export interface CategoryPlan {
	target: TargetSpec | null;
	scheduledOutflow: Minor;
	scheduledCount: number;
	funded: Minor;
	needed: Minor;
	status:
		| "none"
		| "funded"
		| "underfunded"
		| "overspent"
		| "upcoming_shortfall";
}

export interface GridCategory {
	id: string;
	name: string;
	sortOrder: number;
	isHidden: boolean;
	assigned: Minor;
	activity: Minor;
	available: Minor;
	notes: string | null;
	linkedAccountId: string | null;
	cashOverspent: Minor;
	creditOverspent: Minor;
	plan: CategoryPlan;
}

export interface GridGroup {
	id: string;
	name: string;
	sortOrder: number;
	isHidden: boolean;
	assigned: Minor;
	activity: Minor;
	available: Minor;
	categories: GridCategory[];
}

export interface ReadyToAssignBreakdown {
	inflows: Minor;
	leftoverFromPriorMonth: Minor;
	assignedThisMonth: Minor;
	assignedInFuture: Minor;
	priorCashOverspent: Minor;
	stealingFromFuture: Minor;
}

export interface MonthSummary {
	leftoverFromLastMonth: Minor;
	totalAssigned: Minor;
	totalActivity: Minor;
	totalAvailable: Minor;
	totalUnderfunded: Minor;
}

export interface GridData {
	readyToAssign: Minor;
	readyToAssignBreakdown: ReadyToAssignBreakdown;
	summary: MonthSummary;
	currency: string;
	month: Month;
	groups: GridGroup[];
}

export interface AssignmentChange {
	categoryId: string;
	before: Minor;
	after: Minor;
}

export interface AssignmentBatchInput {
	month: Month;
	changes: AssignmentChange[];
}

// A null endpoint represents Ready to Assign.
export interface MoveMoneyInput {
	month: Month;
	amount: Minor;
	fromCategoryId: string | null;
	toCategoryId: string | null;
}

export type BudgetTemplateId = "blank" | "standard";

export interface BudgetSummary {
	id: string;
	name: string;
	currency: string;
	mode: BudgetMode;
	timezone: string;
	role: BudgetRole;
}

export interface FreshStartInput {
	name: string;
	month: Month;
	mode?: BudgetMode;
}
