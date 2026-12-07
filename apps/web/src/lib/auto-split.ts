import type { AutoSplitMode, Minor } from "@/lib/contracts/common";
import type {
	AutoSplitLine,
	RuleClassification,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";

/** 100% in basis points. */
export const FULL_BASIS_POINTS = 10000;

/** How an Auto-Split divides one row's amount across its lines. */
export interface AutoSplitAllocation {
	/** Signed like the row, one per line, summing to the row's amount. */
	amounts: Minor[];
	/** Minor units the round-down left over, added to `residualIndex`. */
	residual: Minor;
	/** The line that took the leftover, or null when nothing was left over. */
	residualIndex: number | null;
}

type ShareLine = Pick<AutoSplitLine, "share">;
type Share = AutoSplitLine["share"];

/** How one Auto-Split mode treats its lines, for allocation, validation and the editor. */
export interface AutoSplitModeRule {
	/**
	 * The row must equal the fixed lines' total (`fixed`); otherwise percent
	 * lines share what is left after the fixed lines.
	 */
	exactTotal: boolean;
	/** Whether each line picks its own share type (fixed or percent). */
	perLineType: boolean;
	/** Whether the mode accepts this many fixed and percent lines. */
	validLineMix(fixedLines: number, percentLines: number): boolean;
	lineMixError: string;
	/** The shares `count` lines start with when the member switches to this mode. */
	initialShares(count: number): Share[];
	/** The share a line added in this mode starts with. */
	newLineShare(): Share;
	/** Warn when no Amount condition guarantees a remainder after the fixed lines. */
	warnsWithoutRemainder: boolean;
}

const fixedShare = (): Share => ({ type: "fixed", amount: 0 });
const percentShare = (basisPoints: number): Share => ({
	type: "percent",
	basisPoints,
});

export const AUTO_SPLIT_MODE_RULES: Record<AutoSplitMode, AutoSplitModeRule> = {
	fixed: {
		exactTotal: true,
		perLineType: false,
		validLineMix: (_fixed, percent) => percent === 0,
		lineMixError: "A fixed Auto-Split uses fixed lines only.",
		initialShares: (count) => Array.from({ length: count }, fixedShare),
		newLineShare: fixedShare,
		warnsWithoutRemainder: false,
	},
	percent: {
		exactTotal: false,
		perLineType: false,
		validLineMix: (fixed) => fixed === 0,
		lineMixError: "A percent Auto-Split uses percent lines only.",
		// Even shares; the first line takes what doesn't divide evenly.
		initialShares: (count) => {
			const even = Math.floor(FULL_BASIS_POINTS / count);
			return Array.from({ length: count }, (_, index) =>
				percentShare(
					index === 0 ? FULL_BASIS_POINTS - even * (count - 1) : even,
				),
			);
		},
		newLineShare: () => percentShare(0),
		warnsWithoutRemainder: false,
	},
	fixed_plus_percent_remainder: {
		exactTotal: false,
		perLineType: true,
		validLineMix: (fixed, percent) => fixed > 0 && percent > 0,
		lineMixError:
			"A fixed + remainder Auto-Split needs at least one fixed line and one percent line.",
		// The first line fixed; the rest share the remainder evenly.
		initialShares: (count) =>
			Array.from({ length: count }, (_, index) =>
				index === 0
					? fixedShare()
					: percentShare(Math.floor(FULL_BASIS_POINTS / (count - 1))),
			),
		newLineShare: () => percentShare(0),
		warnsWithoutRemainder: true,
	},
};

function fixedTotal(lines: readonly ShareLine[]): Minor {
	return lines.reduce(
		(sum, line) => sum + (line.share.type === "fixed" ? line.share.amount : 0),
		0,
	);
}

/** The first line with the largest percent share, or null without any. */
function largestPercentLine(lines: readonly ShareLine[]): number | null {
	let largest: number | null = null;
	let largestBasisPoints = -1;
	lines.forEach((line, index) => {
		if (
			line.share.type === "percent" &&
			line.share.basisPoints > largestBasisPoints
		) {
			largest = index;
			largestBasisPoints = line.share.basisPoints;
		}
	});
	return largest;
}

/**
 * Splits `amount` across Auto-Split lines in integer minor units.
 *
 * - `fixed`: the lines' amounts, only when they add up to the row.
 * - `percent`: each line rounds down to whole minor units.
 * - `fixed_plus_percent_remainder`: fixed lines as-is, then percent lines
 *   share what is left, rounding down.
 *
 * Whatever the round-down leaves over goes to the line with the largest
 * percent share, the first of them on a tie. Returns null when the row can't
 * be split this way: a zero amount, fixed lines that don't add up, or fixed
 * lines that leave no remainder.
 */
export function allocateAutoSplit(
	amount: Minor,
	mode: AutoSplitMode,
	lines: readonly ShareLine[],
): AutoSplitAllocation | null {
	const magnitude = Math.abs(amount);
	if (magnitude === 0) return null;
	const fixed = fixedTotal(lines);
	const pool = magnitude - fixed;
	if (AUTO_SPLIT_MODE_RULES[mode].exactTotal ? pool !== 0 : pool <= 0) {
		return null;
	}

	const magnitudes = lines.map((line) =>
		line.share.type === "fixed"
			? line.share.amount
			: Math.floor((pool * line.share.basisPoints) / FULL_BASIS_POINTS),
	);
	const residual =
		magnitude - magnitudes.reduce((sum, value) => sum + value, 0);
	const residualIndex = residual > 0 ? largestPercentLine(lines) : null;
	if (residualIndex !== null) magnitudes[residualIndex] += residual;
	const sign = amount < 0 ? -1 : 1;
	return {
		amounts: magnitudes.map((value) => sign * value),
		residual: residualIndex === null ? 0 : residual,
		residualIndex,
	};
}

export interface AutoSplitRuleIssues {
	/** Block saving the rule. */
	errors: string[];
	/** Shown in the editor; the rule still saves. */
	warnings: string[];
}

type AmountCondition = Extract<RuleCondition, { field: "amount" }>;

function enabledAmountConditions(
	conditions: readonly RuleCondition[],
): AmountCondition[] {
	return conditions.filter(
		(condition): condition is AmountCondition =>
			condition.field === "amount" && condition.enabled,
	);
}

/** Whether every row the condition matches is larger than `fixed`. */
function guaranteesRemainder(condition: AmountCondition, fixed: Minor) {
	switch (condition.operator) {
		case ">":
			return condition.amount >= fixed;
		case ">=":
		case "=":
			return condition.amount > fixed;
		case "between":
			return condition.min > fixed;
		default:
			return false;
	}
}

function formatBasisPoints(basisPoints: number): string {
	return `${basisPoints / 100}%`;
}

/**
 * Checks an Auto-Split classification against the rule's conditions. A
 * `fixed` split needs an `Amount =` condition equal to its lines; the other
 * modes need percentages totaling 100%. A fixed + remainder split warns when
 * no Amount condition keeps a remainder after its fixed lines.
 */
export function autoSplitRuleIssues(
	conditions: readonly RuleCondition[],
	classification: RuleClassification,
): AutoSplitRuleIssues {
	const issues: AutoSplitRuleIssues = { errors: [], warnings: [] };
	if (classification.type !== "autoSplit") return issues;
	const { mode, lines } = classification;
	const fixedLines = lines.filter((line) => line.share.type === "fixed");
	const percentLines = lines.length - fixedLines.length;
	const fixed = fixedTotal(lines);
	const basisPoints = lines.reduce(
		(sum, line) =>
			sum + (line.share.type === "percent" ? line.share.basisPoints : 0),
		0,
	);

	if (
		lines.some((line) =>
			line.share.type === "fixed"
				? line.share.amount <= 0
				: line.share.basisPoints <= 0,
		)
	) {
		issues.errors.push("Give every Auto-Split line an amount above zero.");
	}

	const rule = AUTO_SPLIT_MODE_RULES[mode];
	if (!rule.validLineMix(fixedLines.length, percentLines)) {
		issues.errors.push(rule.lineMixError);
		return issues;
	}
	if (rule.exactTotal) {
		if (
			!enabledAmountConditions(conditions).some(
				(condition) => condition.operator === "=" && condition.amount === fixed,
			)
		) {
			issues.errors.push(
				"A fixed Auto-Split needs an enabled Amount = condition equal to its lines' total.",
			);
		}
		return issues;
	}
	if (basisPoints !== FULL_BASIS_POINTS) {
		issues.errors.push(
			`Auto-Split percentages must total 100% (now ${formatBasisPoints(basisPoints)}).`,
		);
	}
	if (
		rule.warnsWithoutRemainder &&
		!enabledAmountConditions(conditions).some((condition) =>
			guaranteesRemainder(condition, fixed),
		)
	) {
		issues.warnings.push(
			"No Amount > or between condition guarantees a remainder after the fixed lines, so smaller rows won't be split.",
		);
	}
	return issues;
}
