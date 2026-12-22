import type { TargetDefinition } from "@/lib/contracts/budget";
import {
	type AccountType,
	type CATEGORY_TARGET_ROLLOVER_BEHAVIORS,
	clampDayToMonth,
	type Day,
	isValidDay,
	isValidDayOfMonth,
	isValidDayOfWeek,
	isValidMonth,
	isValidTagColor,
	lastDayOfMonth,
	type Minor,
	type Month,
	monthFromDay,
	type ReviewStatus,
	type ScheduleFrequency,
	TAG_COLOR_LABELS,
	type TagColor,
	type TargetIntervalUnit,
} from "@/lib/contracts/common";
import {
	type MigrationFlagTagMapping,
	YNAB_LOAN_SUBTYPE_LABELS,
	type YnabLoanAccountType,
} from "@/lib/contracts/migration";
import {
	canFundCardPayoff,
	startsAfterDueMonth,
	type UpsertTargetInput,
} from "@/lib/contracts/planning";
import { formatSafeCurrency, getMinorUnitExponent } from "@/lib/currency";
import { tryAddMonths } from "@/lib/planning/occurrences";
import {
	isAcceptedTargetDefinition,
	targetDefinitionFromInput,
} from "@/lib/planning/target-definition";
import type { NormalizedTag } from "./normalized-import";

export { YNAB_LOAN_SUBTYPE_LABELS, type YnabLoanAccountType };

export const YNAB_FLAG_COLORS = [
	"red",
	"orange",
	"yellow",
	"green",
	"blue",
	"purple",
] as const;

const YNAB_FLAG_COLOR_ORDER = new Map<string, number>(
	YNAB_FLAG_COLORS.map((color, index) => [color, index]),
);

const INTERNAL_MASTER_GROUP_NAMES = new Set(["internal master category"]);

const READY_TO_ASSIGN_CATEGORY_NAMES = new Set([
	"inflow: ready to assign",
	"to be budgeted",
	"immediate income subcategory",
]);

function normalizeZero(value: number): number {
	return value === 0 ? 0 : value;
}

/**
 * Converts YNAB milliunits (`1000 = 1.00`) into exact integer minor units for
 * `currencyCode` using `getMinorUnitExponent` (0-, 2-, and 3-decimal
 * currencies). Never returns `-0`.
 */
export function milliunitsToMinor(
	milliunits: number,
	currencyCode: string,
): Minor {
	const exponent = getMinorUnitExponent(currencyCode);
	const shift = 3 - exponent;
	const converted =
		shift <= 0
			? Math.round(milliunits * 10 ** -shift)
			: Math.round(milliunits / 10 ** shift);
	return normalizeZero(converted);
}

/**
 * Converts split milliunit amounts into exact minor units whose sum equals
 * `parentMinor` when the discrepancy is a genuine sub-minor rounding residual
 * (`|diff| <= splits.length`). Adjusts lines by largest remainder and prefers
 * non-transfer lines so transfer splits stay aligned with their counterparts.
 * Larger discrepancies are left unadjusted so `validateNormalizedImport`
 * blocks corrupt split totals instead of masking them or looping `O(|diff|)`.
 */
export function reconcileSplitMinorAmounts(
	parentMinor: Minor,
	splits: ReadonlyArray<{ milliunits: number; isTransfer: boolean }>,
	currencyCode: string,
): Minor[] {
	if (splits.length === 0) return [];
	const exponent = getMinorUnitExponent(currencyCode);
	const divisor = 10 ** (3 - exponent);
	const amounts = splits.map(({ milliunits }) =>
		milliunitsToMinor(milliunits, currencyCode),
	);
	const diff = parentMinor - amounts.reduce((sum, n) => sum + n, 0);
	if (diff === 0 || Math.abs(diff) > splits.length) return amounts;

	const residuals = splits.map(({ milliunits }, index) => ({
		index,
		isTransfer: splits[index].isTransfer,
		residual: milliunits / divisor - amounts[index],
	}));

	const step = diff > 0 ? 1 : -1;
	const byResidual = (
		a: (typeof residuals)[number],
		b: (typeof residuals)[number],
	) =>
		step > 0
			? b.residual - a.residual || a.index - b.index
			: a.residual - b.residual || a.index - b.index;
	const ordered = [
		...residuals.filter((r) => !r.isTransfer).sort(byResidual),
		...residuals.filter((r) => r.isTransfer).sort(byResidual),
	];

	const adjustments = Math.abs(diff);
	for (let i = 0; i < adjustments; i += 1) {
		const target = ordered[i];
		amounts[target.index] = normalizeZero(amounts[target.index] + step);
	}
	return amounts;
}

export function isYnabLoanAccountType(
	value: string,
): value is YnabLoanAccountType {
	return value in YNAB_LOAN_SUBTYPE_LABELS;
}

export interface MappedYnabAccountType {
	type: AccountType;
	onBudget: boolean;
	sourceAccountType: string;
	canOverrideAsCreditCard: boolean;
	isLoan: boolean;
	loanSubtypeLabel: string | null;
	unknownType: boolean;
}

const KNOWN_YNAB_ACCOUNT_MAPPINGS: Record<
	string,
	Pick<MappedYnabAccountType, "type" | "onBudget" | "canOverrideAsCreditCard">
> = {
	checking: {
		type: "checking",
		onBudget: true,
		canOverrideAsCreditCard: false,
	},
	savings: {
		type: "savings",
		onBudget: true,
		canOverrideAsCreditCard: false,
	},
	cash: { type: "cash", onBudget: true, canOverrideAsCreditCard: false },
	creditCard: {
		type: "credit_card",
		onBudget: true,
		canOverrideAsCreditCard: false,
	},
	otherAsset: {
		type: "other_asset",
		onBudget: false,
		canOverrideAsCreditCard: false,
	},
	otherLiability: {
		type: "other_liability",
		onBudget: false,
		canOverrideAsCreditCard: false,
	},
	lineOfCredit: {
		type: "other_liability",
		onBudget: false,
		canOverrideAsCreditCard: true,
	},
};

/**
 * Maps a YNAB account type to an OpenBudget account type. `asCreditCard`
 * applies the Preview override that imports an overridable account
 * (`lineOfCredit`) as a Credit Card **Budget Account**.
 */
export function mapYnabAccountType(
	ynabType: string,
	fallback?: { onBudget?: boolean; balance?: number },
	options?: { asCreditCard?: boolean },
): MappedYnabAccountType {
	const known = KNOWN_YNAB_ACCOUNT_MAPPINGS[ynabType];
	if (known) {
		const overridden = known.canOverrideAsCreditCard && options?.asCreditCard;
		return {
			...known,
			...(overridden ? { type: "credit_card" as const, onBudget: true } : {}),
			sourceAccountType: ynabType,
			isLoan: false,
			loanSubtypeLabel: null,
			unknownType: false,
		};
	}
	if (isYnabLoanAccountType(ynabType)) {
		return {
			type: "other_liability",
			onBudget: false,
			sourceAccountType: ynabType,
			canOverrideAsCreditCard: false,
			isLoan: true,
			loanSubtypeLabel: YNAB_LOAN_SUBTYPE_LABELS[ynabType],
			unknownType: false,
		};
	}
	const onBudget = Boolean(fallback?.onBudget);
	const type: AccountType = onBudget
		? "checking"
		: (fallback?.balance ?? 0) < 0
			? "other_liability"
			: "other_asset";
	return {
		type,
		onBudget,
		sourceAccountType: ynabType,
		canOverrideAsCreditCard: false,
		isLoan: false,
		loanSubtypeLabel: null,
		unknownType: true,
	};
}

function latestPeriodicValue(
	values: Record<string, number> | null | undefined,
): number | null {
	if (!values) return null;
	const entries = Object.entries(values).filter(
		([, value]) => typeof value === "number" && Number.isFinite(value),
	);
	if (entries.length === 0) return null;
	entries.sort(([a], [b]) => b.localeCompare(a));
	return entries[0][1];
}

function formatYnabApr(milliunitRate: number): string {
	const percent = milliunitRate / 1000;
	const formatted = Number(percent.toFixed(4)).toString();
	return `${formatted}%`;
}

export function normalizeYnabText(
	value: string | null | undefined,
): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

/**
 * Formats YNAB loan account metadata (subtype, latest APR, latest minimum
 * monthly payment) into account `notes`, preserving any existing note text.
 */
export function formatYnabLoanNotes(params: {
	existingNote: string | null | undefined;
	loanSubtypeLabel: string;
	debtInterestRates?: Record<string, number> | null;
	debtMinimumPayments?: Record<string, number> | null;
	currency: string;
}): string {
	const lines: string[] = [`YNAB Loan Type: ${params.loanSubtypeLabel}`];
	const latestApr = latestPeriodicValue(params.debtInterestRates);
	if (latestApr !== null) {
		lines.push(`APR: ${formatYnabApr(latestApr)}`);
	}
	const latestMinPayment = latestPeriodicValue(params.debtMinimumPayments);
	if (latestMinPayment !== null) {
		const minor = milliunitsToMinor(latestMinPayment, params.currency);
		lines.push(
			`Minimum Monthly Payment: ${formatSafeCurrency(minor, params.currency)}`,
		);
	}
	const existing = normalizeYnabText(params.existingNote);
	const metadataBlock = lines.join("\n");
	return existing ? `${existing}\n\n${metadataBlock}` : metadataBlock;
}

export function isYnabInternalMasterGroup(name: string): boolean {
	return INTERNAL_MASTER_GROUP_NAMES.has(name.trim().toLowerCase());
}

export function isYnabReadyToAssignCategory(name: string): boolean {
	return READY_TO_ASSIGN_CATEGORY_NAMES.has(name.trim().toLowerCase());
}

export function isYnabReadyToAssignCategoryPair(
	groupName: string | null | undefined,
	categoryName: string | null | undefined,
): boolean {
	const group = groupName?.trim().toLowerCase() ?? "";
	const category = categoryName?.trim().toLowerCase() ?? "";
	if (!category) return false;
	if (READY_TO_ASSIGN_CATEGORY_NAMES.has(category)) return true;
	if (group && READY_TO_ASSIGN_CATEGORY_NAMES.has(`${group}: ${category}`)) {
		return true;
	}
	if (
		category === "ready to assign" &&
		(group === "" ||
			group === "inflow" ||
			INTERNAL_MASTER_GROUP_NAMES.has(group))
	) {
		return true;
	}
	return false;
}

export function isYnabTransferPayeeName(name: string): boolean {
	return /^transfer\s*:/i.test(name.trim());
}

export function extractYnabTransferAccountName(name: string): string | null {
	const match = /^transfer\s*:\s*(.+)$/i.exec(name.trim());
	if (!match) return null;
	const target = match[1].trim();
	return target.length > 0 ? target : null;
}

export function mapYnabClearedState(cleared: string | null | undefined): {
	cleared: boolean;
	reconciled: boolean;
} {
	switch (cleared?.trim().toLowerCase()) {
		case "reconciled":
			return { cleared: true, reconciled: true };
		case "cleared":
			return { cleared: true, reconciled: false };
		default:
			return { cleared: false, reconciled: false };
	}
}

export function mapYnabApprovedStatus(
	approved: boolean | null | undefined,
): ReviewStatus {
	return approved === false ? "needs_review" : "reviewed";
}

export function mapYnabFlagColorToTagColor(flagColor: string): TagColor {
	const normalized = flagColor.trim().toLowerCase();
	return isValidTagColor(normalized) ? normalized : "slate";
}

interface FlagEntry {
	ref: string;
	flagColor: string;
	flagName: string | null;
	tagColor: TagColor;
	transactionCount: number;
}

export interface YnabFlagTagRegistry {
	register(
		flagColor: string | null | undefined,
		flagName?: string | null,
		options?: { countTransaction?: boolean },
	): string | null;
	finalize(): {
		tags: NormalizedTag[];
		flagTagMappings: MigrationFlagTagMapping[];
	};
}

/**
 * Shared YNAB Flag → OpenBudget **Tag** registry. Unifies flag colors and
 * custom `flag_name` values across transactions, splits, and scheduled rows,
 * guaranteeing unique Tag names.
 */
export function createYnabFlagTagRegistry(): YnabFlagTagRegistry {
	const entries: FlagEntry[] = [];
	const primaryByColor = new Map<string, FlagEntry>();
	const byColorAndName = new Map<string, FlagEntry>();

	function register(
		rawFlagColor: string | null | undefined,
		rawFlagName?: string | null,
		options?: { countTransaction?: boolean },
	): string | null {
		const flagColor = normalizeYnabText(rawFlagColor)?.toLowerCase();
		if (!flagColor) return null;
		const flagName = normalizeYnabText(rawFlagName);
		const increment = options?.countTransaction === false ? 0 : 1;

		const existingPrimary = primaryByColor.get(flagColor);
		if (flagName === null) {
			if (existingPrimary) {
				existingPrimary.transactionCount += increment;
				return existingPrimary.ref;
			}
			const entry: FlagEntry = {
				ref: `ynab:flag:${flagColor}`,
				flagColor,
				flagName: null,
				tagColor: mapYnabFlagColorToTagColor(flagColor),
				transactionCount: increment,
			};
			entries.push(entry);
			primaryByColor.set(flagColor, entry);
			return entry.ref;
		}

		const nameKey = `${flagColor}\u0000${flagName.toLowerCase()}`;
		const existingNamed = byColorAndName.get(nameKey);
		if (existingNamed) {
			existingNamed.transactionCount += increment;
			return existingNamed.ref;
		}

		if (existingPrimary && existingPrimary.flagName === null) {
			existingPrimary.flagName = flagName;
			existingPrimary.transactionCount += increment;
			byColorAndName.set(nameKey, existingPrimary);
			return existingPrimary.ref;
		}

		const suffix = existingPrimary ? `:${entries.length}` : "";
		const entry: FlagEntry = {
			ref: `ynab:flag:${flagColor}${suffix}`,
			flagColor,
			flagName,
			tagColor: mapYnabFlagColorToTagColor(flagColor),
			transactionCount: increment,
		};
		entries.push(entry);
		if (!existingPrimary) primaryByColor.set(flagColor, entry);
		byColorAndName.set(nameKey, entry);
		return entry.ref;
	}

	function finalize(): {
		tags: NormalizedTag[];
		flagTagMappings: MigrationFlagTagMapping[];
	} {
		const sorted = [...entries].sort((a, b) => {
			const orderA = YNAB_FLAG_COLOR_ORDER.get(a.flagColor) ?? 99;
			const orderB = YNAB_FLAG_COLOR_ORDER.get(b.flagColor) ?? 99;
			if (orderA !== orderB) return orderA - orderB;
			return (a.flagName ?? "").localeCompare(b.flagName ?? "");
		});

		const usedNames = new Set<string>();
		const tags: NormalizedTag[] = [];
		const flagTagMappings: MigrationFlagTagMapping[] = [];

		for (const [sortOrder, entry] of sorted.entries()) {
			const colorLabel = TAG_COLOR_LABELS[entry.tagColor];
			const baseName = entry.flagName ?? colorLabel;
			let tagName = baseName;
			if (usedNames.has(tagName)) {
				tagName = `${baseName} (${colorLabel})`;
			}
			let disambiguator = 2;
			while (usedNames.has(tagName)) {
				tagName = `${baseName} (${colorLabel} ${disambiguator})`;
				disambiguator += 1;
			}
			usedNames.add(tagName);

			tags.push({
				ref: entry.ref,
				name: tagName,
				color: entry.tagColor,
				isArchived: false,
				sortOrder,
			});
			flagTagMappings.push({
				flagColor: entry.flagColor,
				flagName: entry.flagName,
				tagName,
				tagColor: entry.tagColor,
				transactionCount: entry.transactionCount,
			});
		}

		return { tags, flagTagMappings };
	}

	return { register, finalize };
}

/** Exact mapping of all 13 YNAB API scheduled transaction frequencies. */
export const YNAB_SCHEDULE_FREQUENCY_MAP: Record<string, ScheduleFrequency> = {
	never: "once",
	daily: "daily",
	weekly: "weekly",
	everyOtherWeek: "biweekly",
	twiceAMonth: "twice_a_month",
	every4Weeks: "every_4_weeks",
	monthly: "monthly",
	everyOtherMonth: "every_other_month",
	every3Months: "every_3_months",
	every4Months: "every_4_months",
	twiceAYear: "twice_a_year",
	yearly: "yearly",
	everyOtherYear: "every_other_year",
};

export function mapYnabScheduleFrequency(
	frequency: string | null | undefined,
): ScheduleFrequency | null {
	const normalized = normalizeYnabText(frequency);
	if (!normalized) return null;
	return Object.hasOwn(YNAB_SCHEDULE_FREQUENCY_MAP, normalized)
		? YNAB_SCHEDULE_FREQUENCY_MAP[normalized]
		: null;
}

/**
 * Extracts a `YYYY-MM` **Target Snooze** month from a YNAB `goal_snoozed_at`
 * ISO timestamp or date string, or returns `null` if missing or malformed.
 */
export function parseYnabSnoozeMonth(
	snoozedAt: string | null | undefined,
): Month | null {
	const trimmed = normalizeYnabText(snoozedAt);
	if (!trimmed) return null;
	const dayPrefix = trimmed.slice(0, 10);
	if (!isValidDay(dayPrefix)) return null;
	if (trimmed.length > 10) {
		if (!/^\d{4}-\d{2}-\d{2}[T\s]/.test(trimmed)) return null;
		if (!Number.isFinite(Date.parse(trimmed))) return null;
	}
	return monthFromDay(dayPrefix);
}

export interface YnabCategoryGoalFields {
	goal_type?: string | null;
	goal_needs_whole_amount?: boolean | null;
	goal_day?: number | null;
	goal_cadence?: number | null;
	goal_cadence_frequency?: number | null;
	goal_creation_month?: string | null;
	goal_target?: number | null;
	goal_target_month?: string | null;
	goal_snoozed_at?: string | null;
}

export type MappedYnabTargetResult =
	| { ok: true; definition: TargetDefinition }
	| { ok: false; reason: string }
	| null;

type CategoryRolloverBehavior =
	(typeof CATEGORY_TARGET_ROLLOVER_BEHAVIORS)[number];

/** YNAB API `goal_cadence` enum codes (0–14). */
const YNAB_GOAL_CADENCE = {
	NONE: 0,
	MONTHLY: 1,
	WEEKLY: 2,
	EVERY_2_MONTHS: 3,
	EVERY_11_MONTHS: 12,
	YEARLY: 13,
	EVERY_2_YEARS: 14,
} as const;

function parseYnabMonth(value: string | null | undefined): Month | null {
	const trimmed = normalizeYnabText(value);
	if (!trimmed) return null;
	if (trimmed.length >= 10) {
		const dayPrefix = trimmed.slice(0, 10);
		return isValidDay(dayPrefix) ? monthFromDay(dayPrefix) : null;
	}
	return isValidMonth(trimmed) ? trimmed : null;
}

function resolveYnabTargetDate(
	goalTargetMonth: string | null | undefined,
	goalDay: number | null | undefined,
): Day | null {
	const targetMonth = parseYnabMonth(goalTargetMonth);
	if (!targetMonth) return null;
	if (typeof goalDay === "number" && isValidDayOfMonth(goalDay)) {
		return clampDayToMonth(targetMonth, goalDay);
	}
	return lastDayOfMonth(targetMonth);
}

function resolveDatedStartMonth(params: {
	goalCreationMonth: string | null | undefined;
	targetDate: Day;
	intervalMonths: number | null;
	fallbackStartMonth: Month | null;
}): Month {
	const dueMonth = monthFromDay(params.targetDate);
	const cycleStart =
		params.intervalMonths !== null && params.intervalMonths >= 1
			? (tryAddMonths(dueMonth, 1 - params.intervalMonths) ?? dueMonth)
			: null;
	const creationMonth = parseYnabMonth(params.goalCreationMonth);
	if (creationMonth !== null) {
		if (startsAfterDueMonth(creationMonth, params.targetDate)) {
			return dueMonth;
		}
		// For repeating cadences, YNAB's goal_target_month is the next due month
		// while goal_creation_month can be years earlier; clamp to the current
		// cycle start so prior years' Assigned history doesn't over-credit it.
		if (cycleStart !== null && creationMonth < cycleStart) {
			return cycleStart;
		}
		return creationMonth;
	}
	if (cycleStart !== null) {
		return cycleStart;
	}
	if (params.fallbackStartMonth !== null) {
		return startsAfterDueMonth(params.fallbackStartMonth, params.targetDate)
			? dueMonth
			: params.fallbackStartMonth;
	}
	return dueMonth;
}

function resolveCadenceFrequency(
	rawFrequency: number | null | undefined,
): number | null {
	if (rawFrequency == null) return 1;
	if (Number.isInteger(rawFrequency) && rawFrequency >= 1) {
		return rawFrequency;
	}
	return null;
}

/**
 * Maps YNAB category goal fields (`MF`, `NEED`, `TB`, `TBD`, `DEBT`) into an
 * OpenBudget `TargetDefinition` via the canonical `targetDefinitionFromInput`
 * builder and `isAcceptedTargetDefinition` predicate.
 *
 * Returns `null` when no goal is configured (`goal_type` absent), `{ ok: true }`
 * when accepted, or `{ ok: false, reason }` when incomplete or unmappable.
 */
export function mapYnabCategoryGoalToTarget(params: {
	goal: YnabCategoryGoalFields;
	currency: string;
	linkedAccount: { type: AccountType; onBudget: boolean } | null;
	fallbackStartMonth: Month | null;
}): MappedYnabTargetResult {
	const { goal, currency, linkedAccount, fallbackStartMonth } = params;
	const goalType = normalizeYnabText(goal.goal_type)?.toUpperCase();
	if (!goalType) return null;

	const finalizeDefinition = (
		input: UpsertTargetInput,
	): MappedYnabTargetResult => {
		const definition = targetDefinitionFromInput(input);
		if (!isAcceptedTargetDefinition(definition)) {
			return {
				ok: false,
				reason: "target definition is not accepted by OpenBudget",
			};
		}
		return { ok: true, definition };
	};

	// Credit Card Payment Category TBD goals map to cc_payoff_by_date
	if (goalType === "TBD" && linkedAccount && canFundCardPayoff(linkedAccount)) {
		const targetDate = resolveYnabTargetDate(
			goal.goal_target_month,
			goal.goal_day,
		);
		if (!targetDate) {
			return {
				ok: false,
				reason: "missing or invalid due month for credit card payoff Target",
			};
		}
		return finalizeDefinition({
			cadence: "custom",
			rolloverBehavior: "cc_payoff_by_date",
			targetDate,
		});
	}

	let rolloverBehavior: CategoryRolloverBehavior;
	switch (goalType) {
		case "MF":
		case "DEBT":
			rolloverBehavior = "set_aside";
			break;
		case "TB":
		case "TBD":
			rolloverBehavior = "have_balance";
			break;
		case "NEED":
			rolloverBehavior =
				goal.goal_needs_whole_amount === true ? "set_aside" : "refill_up_to";
			break;
		default:
			return {
				ok: false,
				reason: `unsupported YNAB goal_type "${goalType}"`,
			};
	}

	if (
		typeof goal.goal_target !== "number" ||
		!Number.isFinite(goal.goal_target)
	) {
		return { ok: false, reason: "missing goal_target amount" };
	}
	const amount = milliunitsToMinor(goal.goal_target, currency);

	const cadence = goal.goal_cadence;
	if (
		cadence != null &&
		(!Number.isInteger(cadence) ||
			cadence < YNAB_GOAL_CADENCE.NONE ||
			cadence > YNAB_GOAL_CADENCE.EVERY_2_YEARS)
	) {
		return { ok: false, reason: `unsupported goal_cadence (${cadence})` };
	}

	const validDayOfMonth =
		typeof goal.goal_day === "number" && isValidDayOfMonth(goal.goal_day)
			? goal.goal_day
			: null;

	const buildMonthlyTarget = (options: {
		nullDayIsMonthEnd: boolean;
	}): MappedYnabTargetResult =>
		finalizeDefinition({
			cadence: "monthly",
			rolloverBehavior,
			amount,
			dayOfMonth: validDayOfMonth ?? (options.nullDayIsMonthEnd ? 31 : null),
		});

	const buildDatedTarget = (options: {
		cadence: "yearly" | "custom";
		intervalCount?: number | null;
		intervalUnit?: TargetIntervalUnit | null;
		intervalMonths: number | null;
	}): MappedYnabTargetResult => {
		const targetDate = resolveYnabTargetDate(
			goal.goal_target_month,
			goal.goal_day,
		);
		if (!targetDate) {
			return { ok: false, reason: "missing or invalid goal_target_month" };
		}
		const startMonth = resolveDatedStartMonth({
			goalCreationMonth: goal.goal_creation_month,
			targetDate,
			intervalMonths: options.intervalMonths,
			fallbackStartMonth,
		});
		if (options.cadence === "yearly") {
			return finalizeDefinition({
				cadence: "yearly",
				rolloverBehavior,
				amount,
				targetDate,
				startMonth,
			});
		}
		return finalizeDefinition({
			cadence: "custom",
			rolloverBehavior,
			amount,
			targetDate,
			startMonth,
			intervalCount: options.intervalCount ?? null,
			intervalUnit: options.intervalUnit ?? null,
		});
	};

	const buildOneTimeDatedTarget = (): MappedYnabTargetResult =>
		buildDatedTarget({
			cadence: "custom",
			intervalCount: null,
			intervalUnit: null,
			intervalMonths: null,
		});

	// Fixed-index repeating cadences (3..12 = every 2..11 months; 14 = every 2 years)
	if (cadence === YNAB_GOAL_CADENCE.EVERY_2_YEARS) {
		return buildDatedTarget({
			cadence: "custom",
			intervalCount: 2,
			intervalUnit: "years",
			intervalMonths: 24,
		});
	}
	if (
		cadence != null &&
		cadence >= YNAB_GOAL_CADENCE.EVERY_2_MONTHS &&
		cadence <= YNAB_GOAL_CADENCE.EVERY_11_MONTHS
	) {
		const months = cadence - 1;
		return buildDatedTarget({
			cadence: "custom",
			intervalCount: months,
			intervalUnit: "months",
			intervalMonths: months,
		});
	}

	// Multiplier cadences (monthly = 1, weekly = 2, yearly = 13)
	if (
		cadence === YNAB_GOAL_CADENCE.MONTHLY ||
		cadence === YNAB_GOAL_CADENCE.WEEKLY ||
		cadence === YNAB_GOAL_CADENCE.YEARLY
	) {
		const freq = resolveCadenceFrequency(goal.goal_cadence_frequency);
		if (freq === null) {
			return { ok: false, reason: "invalid goal_cadence_frequency" };
		}
		if (cadence === YNAB_GOAL_CADENCE.WEEKLY) {
			if (freq > 1) {
				return {
					ok: false,
					reason: `multi-week cadence (every ${freq} weeks) is not supported`,
				};
			}
			if (
				typeof goal.goal_day !== "number" ||
				!isValidDayOfWeek(goal.goal_day)
			) {
				return {
					ok: false,
					reason: "weekly Target requires a valid day of week",
				};
			}
			return finalizeDefinition({
				cadence: "weekly",
				rolloverBehavior,
				amount,
				dayOfWeek: goal.goal_day,
			});
		}
		if (cadence === YNAB_GOAL_CADENCE.YEARLY) {
			return freq === 1
				? buildDatedTarget({ cadence: "yearly", intervalMonths: 12 })
				: buildDatedTarget({
						cadence: "custom",
						intervalCount: freq,
						intervalUnit: "years",
						intervalMonths: freq * 12,
					});
		}
		// Monthly (cadence 1)
		if (freq > 1) {
			return buildDatedTarget({
				cadence: "custom",
				intervalCount: freq,
				intervalUnit: "months",
				intervalMonths: freq,
			});
		}
		return goalType === "TBD"
			? buildOneTimeDatedTarget()
			: // An explicit monthly cadence with a null goal_day is due on the
				// month's last day (clamped to month end by Target progress).
				buildMonthlyTarget({ nullDayIsMonthEnd: true });
	}

	// None (cadence 0) or unset (null/undefined)
	if (goalType === "TBD") {
		return buildOneTimeDatedTarget();
	}
	if (goalType === "NEED") {
		if (normalizeYnabText(goal.goal_target_month) !== null) {
			return buildOneTimeDatedTarget();
		}
		if (cadence === YNAB_GOAL_CADENCE.NONE) {
			return {
				ok: false,
				reason: "non-repeating NEED Target requires goal_target_month",
			};
		}
	}
	// No cadence (e.g. Target Balance): no due day unless goal_day is set.
	return buildMonthlyTarget({ nullDayIsMonthEnd: false });
}
