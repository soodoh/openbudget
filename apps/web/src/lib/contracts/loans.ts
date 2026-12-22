import { z } from "zod";
import {
	BUDGET_MODE_LABELS,
	type BudgetMode,
	type Day,
	isLoanAccountType,
	isTrackingAccountType,
	isValidDay,
	isValidDayOfMonth,
	isValidMinor,
	isValidMonth,
	LOAN_ACCOUNT_TYPES,
	type LoanAccountType,
	type Minor,
	type Month,
	type SyncMode,
} from "./common";

export const MAX_APR_BASIS_POINTS = 100_000;

export function isValidAprBasisPoints(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isSafeInteger(value) &&
		value >= 0 &&
		value <= MAX_APR_BASIS_POINTS
	);
}

export function defaultAutoInterestEnabled(
	syncMode: SyncMode | "manual",
): boolean {
	return syncMode !== "balance_only";
}

/**
 * Why `onBudget` is invalid for `account.type`, or null when allowed.
 * Shared across `AccountService` and Migration Import validation (`validate.ts`).
 */
export function offBudgetAccountProblem(account: {
	type: string;
	onBudget: boolean;
}): string | null {
	if (!account.onBudget) return null;
	if (isLoanAccountType(account.type)) {
		return "Loan accounts must be off-budget";
	}
	if (isTrackingAccountType(account.type)) {
		return "Tracking accounts must be off-budget";
	}
	return null;
}

/**
 * Why a Loan Account cannot pair with a Category in `mode`, or null when it can.
 * Shared across `LoanService` and Migration Import validation (`validate.ts`).
 */
export function pairedLoanCategoryModeRefusal(mode: BudgetMode): string | null {
	return mode === "forecast"
		? `Paired Loan Account categories are only available in ${BUDGET_MODE_LABELS.zero_based}`
		: null;
}

/**
 * Why a Category cannot be paired 1:1 with a Loan Account, or null when it is a
 * regular expense Category. Shared across `LoanService` and `validate.ts`.
 */
export function pairedLoanCategoryEligibilityProblem(category: {
	groupKind: string;
	isCreditCardPaymentCategory: boolean;
}): string | null {
	if (
		category.groupKind !== "expense" ||
		category.isCreditCardPaymentCategory
	) {
		return "Paired Loan Account categories must be regular expense Categories, not Credit Card Payment Categories";
	}
	return null;
}

export interface CreditCardDebtTerms {
	aprBasisPoints?: number | null;
	minimumPayment?: Minor | null;
}

/**
 * Why a Credit Card APR or minimum payment setting is invalid on `account`, or
 * null when it is allowed. Shared across `AccountService` and `validate.ts`.
 */
export function creditCardDebtMetadataProblem(account: {
	type: string;
	onBudget: boolean;
	aprBasisPoints: number | null | undefined;
	minimumPayment: Minor | null | undefined;
}): string | null {
	const hasAny =
		account.aprBasisPoints != null || account.minimumPayment != null;
	if (!hasAny) return null;
	if (account.type !== "credit_card" || !account.onBudget) {
		return "Credit Card APR and minimum payment metadata can only be set on Credit Card Budget Accounts";
	}
	if (
		account.aprBasisPoints != null &&
		!isValidAprBasisPoints(account.aprBasisPoints)
	) {
		return "Credit Card APR basis points must be an integer between 0 and 100000";
	}
	if (
		account.minimumPayment != null &&
		(!isValidMinor(account.minimumPayment) || account.minimumPayment < 0)
	) {
		return "Credit Card minimum payment must be a nonnegative integer amount";
	}
	return null;
}

/**
 * Why a paired Loan Account's `Monthly Debt Payment` Target is missing or
 * invalid against the loan's `minimumPayment`, or null when valid.
 * Shared across `LoanService`, `TargetService`, and `validate.ts`.
 */
export function pairedLoanTargetProblem(
	target: { cadence: string; amount: Minor } | null | undefined,
	minimumPayment: Minor,
): string | null {
	if (!target) {
		return "A paired Loan Account Category requires a Monthly Debt Payment Target";
	}
	if (target.cadence !== "monthly") {
		return "A paired Loan Account Category requires a monthly Target";
	}
	if (target.amount < minimumPayment) {
		return "Monthly Debt Payment Target for a paired Loan Account must be at least the loan's minimum payment";
	}
	return null;
}

export const loanProfileFieldsSchema = z.object({
	aprBasisPoints: z
		.number()
		.refine(
			isValidAprBasisPoints,
			"Expected APR basis points between 0 and 100000",
		),
	minimumPayment: z
		.number()
		.refine(
			(v): v is Minor => isValidMinor(v) && v >= 0,
			"Expected nonnegative integer minor units for minimum payment",
		),
	monthlyEscrowFees: z
		.number()
		.refine(
			(v): v is Minor => isValidMinor(v) && v >= 0,
			"Expected nonnegative integer minor units for monthly escrow/fees",
		)
		.default(0),
	paymentDueDay: z
		.number()
		.refine(isValidDayOfMonth, "Expected payment due day between 1 and 31")
		.default(1),
	autoInterestEnabled: z.boolean().optional(),
	lastInterestPostedMonth: z
		.string()
		.refine(isValidMonth, "Expected YYYY-MM month")
		.nullable()
		.optional(),
	pairedCategoryId: z.string().min(1).nullable().optional(),
});

export type LoanProfileFieldsInput = z.input<typeof loanProfileFieldsSchema>;

export const createLoanAccountInputSchema = loanProfileFieldsSchema.extend({
	name: z.string().trim().min(1, "Enter a loan account name"),
	type: z.enum(LOAN_ACCOUNT_TYPES),
	principalBalance: z
		.number()
		.refine(
			(v): v is Minor => isValidMinor(v) && v >= 0,
			"Expected nonnegative integer minor units for principal balance",
		)
		.default(0),
	openingDate: z
		.string()
		.refine(isValidDay, "Expected a valid YYYY-MM-DD date")
		.optional(),
	notes: z.string().nullable().optional(),
	targetAmount: z
		.number()
		.refine(
			(v): v is Minor => isValidMinor(v) && v >= 0,
			"Expected nonnegative integer minor units for target amount",
		)
		.optional(),
	createPairedCategory: z
		.object({
			groupId: z.string().min(1),
			name: z.string().trim().min(1),
		})
		.optional(),
});

export type CreateLoanAccountInput = z.input<
	typeof createLoanAccountInputSchema
>;

export const updateLoanAccountInputSchema = loanProfileFieldsSchema
	.partial()
	.extend({
		name: z.string().trim().min(1).optional(),
		type: z.enum(LOAN_ACCOUNT_TYPES).optional(),
		notes: z.string().nullable().optional(),
		closed: z.boolean().optional(),
		targetAmount: z
			.number()
			.refine(
				(v): v is Minor => isValidMinor(v) && v >= 0,
				"Expected nonnegative integer minor units for target amount",
			)
			.optional(),
		createPairedCategory: z
			.object({
				groupId: z.string().min(1),
				name: z.string().trim().min(1),
			})
			.optional(),
	});

export type UpdateLoanAccountInput = z.input<
	typeof updateLoanAccountInputSchema
>;

export const updateCreditCardTermsInputSchema = z.object({
	aprBasisPoints: z
		.number()
		.refine(
			isValidAprBasisPoints,
			"Expected APR basis points between 0 and 100000",
		)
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
});

export type UpdateCreditCardTermsInput = z.input<
	typeof updateCreditCardTermsInputSchema
>;

export interface LoanAccountProfileDto {
	accountId: string;
	aprBasisPoints: number;
	minimumPayment: Minor;
	monthlyEscrowFees: Minor;
	paymentDueDay: number;
	autoInterestEnabled: boolean;
	lastInterestPostedMonth: Month | null;
	pairedCategoryId: string | null;
	pairedCategoryName: string | null;
	pairedTargetAmount: Minor | null;
}

export interface LoanAccountDto {
	accountId: string;
	name: string;
	type: LoanAccountType;
	closed: boolean;
	notes: string | null;
	workingBalance: Minor;
	principalBalance: Minor;
	syncMode: SyncMode | "manual";
	estimatedMonthlyInterestMinor: Minor;
	profile: LoanAccountProfileDto;
}

export interface CarryingCreditCardDto {
	accountId: string;
	name: string;
	closed: boolean;
	workingBalance: Minor;
	principalBalance: Minor;
	isCarryingBalance: boolean;
	aprBasisPoints: number | null;
	minimumPayment: Minor | null;
	linkedCategoryId: string | null;
	syncMode: SyncMode | "manual";
}

export interface LoanExpenseCategoryOptionDto {
	id: string;
	name: string;
	pairedLoanAccountId: string | null;
}

export interface LoanExpenseGroupDto {
	id: string;
	name: string;
	categories: LoanExpenseCategoryOptionDto[];
}

export interface LoanPlannerOverviewDto {
	budgetId: string;
	budgetMode: BudgetMode;
	currency: string;
	currentMonth: Month;
	today: Day;
	loans: LoanAccountDto[];
	creditCards: CarryingCreditCardDto[];
	expenseGroups?: LoanExpenseGroupDto[];
}
