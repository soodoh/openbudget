import {
	type AccountType,
	type Minor,
	type ReviewStatus,
	TAG_COLOR_LABELS,
	TAG_COLORS,
	type TagColor,
} from "@/lib/contracts/common";
import type { MigrationFlagTagMapping } from "@/lib/contracts/migration";
import { formatCurrency, getMinorUnitExponent } from "@/lib/currency";
import type { NormalizedTag } from "./normalized-import";

export const YNAB_LOAN_SUBTYPE_LABELS = {
	mortgage: "Mortgage",
	autoLoan: "Auto Loan",
	studentLoan: "Student Loan",
	personalLoan: "Personal Loan",
	medicalDebt: "Medical Debt",
	otherDebt: "Other Debt",
} as const;

export type YnabLoanAccountType = keyof typeof YNAB_LOAN_SUBTYPE_LABELS;

export const YNAB_ACCOUNT_TYPE_LABELS: Record<string, string> = {
	checking: "Checking",
	savings: "Savings",
	cash: "Cash",
	creditCard: "Credit Card",
	lineOfCredit: "Line of Credit",
	otherAsset: "Other Asset",
	otherLiability: "Other Liability",
	...YNAB_LOAN_SUBTYPE_LABELS,
};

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

const TAG_COLOR_SET = new Set<string>(TAG_COLORS);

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
 * `parentMinor`. When sub-minor rounding leaves a residual, adjusts lines by
 * largest remainder and prefers non-transfer lines so transfer splits stay
 * aligned with their counterparts.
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
	let diff = parentMinor - amounts.reduce((sum, n) => sum + n, 0);
	if (diff === 0) return amounts;

	const residuals = splits.map(({ milliunits }, index) => ({
		index,
		isTransfer: splits[index].isTransfer,
		residual: milliunits / divisor - amounts[index],
	}));

	const step = diff > 0 ? 1 : -1;
	const preferred = residuals.filter((r) => !r.isTransfer);
	const candidates = preferred.length > 0 ? preferred : residuals;
	const ordered = [...candidates].sort((a, b) =>
		step > 0
			? b.residual - a.residual || a.index - b.index
			: a.residual - b.residual || a.index - b.index,
	);

	let cursor = 0;
	while (diff !== 0) {
		const target = ordered[cursor % ordered.length];
		amounts[target.index] = normalizeZero(amounts[target.index] + step);
		diff -= step;
		cursor += 1;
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

export function mapYnabAccountType(
	ynabType: string,
	fallback?: { onBudget?: boolean; balance?: number },
): MappedYnabAccountType {
	switch (ynabType) {
		case "checking":
			return {
				type: "checking",
				onBudget: true,
				sourceAccountType: ynabType,
				canOverrideAsCreditCard: false,
				isLoan: false,
				loanSubtypeLabel: null,
				unknownType: false,
			};
		case "savings":
			return {
				type: "savings",
				onBudget: true,
				sourceAccountType: ynabType,
				canOverrideAsCreditCard: false,
				isLoan: false,
				loanSubtypeLabel: null,
				unknownType: false,
			};
		case "cash":
			return {
				type: "cash",
				onBudget: true,
				sourceAccountType: ynabType,
				canOverrideAsCreditCard: false,
				isLoan: false,
				loanSubtypeLabel: null,
				unknownType: false,
			};
		case "creditCard":
			return {
				type: "credit_card",
				onBudget: true,
				sourceAccountType: ynabType,
				canOverrideAsCreditCard: false,
				isLoan: false,
				loanSubtypeLabel: null,
				unknownType: false,
			};
		case "otherAsset":
			return {
				type: "other_asset",
				onBudget: false,
				sourceAccountType: ynabType,
				canOverrideAsCreditCard: false,
				isLoan: false,
				loanSubtypeLabel: null,
				unknownType: false,
			};
		case "otherLiability":
			return {
				type: "other_liability",
				onBudget: false,
				sourceAccountType: ynabType,
				canOverrideAsCreditCard: false,
				isLoan: false,
				loanSubtypeLabel: null,
				unknownType: false,
			};
		case "lineOfCredit":
			return {
				type: "other_liability",
				onBudget: false,
				sourceAccountType: ynabType,
				canOverrideAsCreditCard: true,
				isLoan: false,
				loanSubtypeLabel: null,
				unknownType: false,
			};
		default: {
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
	}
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
			`Minimum Monthly Payment: ${formatCurrency(minor, params.currency)}`,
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

export function isYnabTransferPayeeName(name: string): boolean {
	return /^transfer\s*:/i.test(name.trim());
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
	return TAG_COLOR_SET.has(normalized) ? (normalized as TagColor) : "slate";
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
