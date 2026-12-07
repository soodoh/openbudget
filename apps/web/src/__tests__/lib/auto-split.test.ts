import { describe, expect, it } from "vitest";
import { allocateAutoSplit, autoSplitRuleIssues } from "@/lib/auto-split";
import type { AutoSplitMode } from "@/lib/contracts/common";
import type {
	AutoSplitLine,
	RuleClassification,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";

const percent = (basisPoints: number): Pick<AutoSplitLine, "share"> => ({
	share: { type: "percent", basisPoints },
});

const fixed = (amount: number): Pick<AutoSplitLine, "share"> => ({
	share: { type: "fixed", amount },
});

describe("allocateAutoSplit", () => {
	it("rounds percent lines down to whole cents and gives the leftover cent to the largest line", () => {
		const result = allocateAutoSplit(-1000, "percent", [
			percent(3333),
			percent(3333),
			percent(3334),
		]);

		expect(result).toEqual({
			amounts: [-333, -333, -334],
			residual: 1,
			residualIndex: 2,
		});
	});

	it("gives the leftover to the first of the lines tied for largest", () => {
		expect(
			allocateAutoSplit(-999, "percent", [
				percent(2000),
				percent(4000),
				percent(4000),
			]),
		).toEqual({ amounts: [-199, -401, -399], residual: 2, residualIndex: 1 });
	});

	it("keeps an inflow's sign and leaves nothing over when the cents divide evenly", () => {
		expect(
			allocateAutoSplit(1000, "percent", [percent(7000), percent(3000)]),
		).toEqual({ amounts: [700, 300], residual: 0, residualIndex: null });
	});

	it("uses fixed amounts as-is when they add up to the row", () => {
		expect(allocateAutoSplit(-1000, "fixed", [fixed(600), fixed(400)])).toEqual(
			{ amounts: [-600, -400], residual: 0, residualIndex: null },
		);
	});

	it("does not split a row whose amount differs from the fixed lines' total", () => {
		expect(
			allocateAutoSplit(-1200, "fixed", [fixed(600), fixed(400)]),
		).toBeNull();
	});

	it("splits what is left after the fixed lines by percent, with the leftover on the largest percent line", () => {
		expect(
			allocateAutoSplit(-5001, "fixed_plus_percent_remainder", [
				fixed(2000),
				percent(5000),
				percent(5000),
			]),
		).toEqual({
			amounts: [-2000, -1501, -1500],
			residual: 1,
			residualIndex: 1,
		});
	});

	it("does not split when the fixed lines leave no remainder", () => {
		const lines = [fixed(2000), percent(10000)];
		expect(
			allocateAutoSplit(-2000, "fixed_plus_percent_remainder", lines),
		).toBeNull();
		expect(
			allocateAutoSplit(-1500, "fixed_plus_percent_remainder", lines),
		).toBeNull();
	});

	it("does not split a zero amount", () => {
		expect(
			allocateAutoSplit(0, "percent", [percent(5000), percent(5000)]),
		).toBeNull();
	});
});

function autoSplit(
	mode: AutoSplitMode,
	shares: Pick<AutoSplitLine, "share">[],
): RuleClassification {
	return {
		type: "autoSplit",
		mode,
		lines: shares.map((line, index) => ({
			categoryId: `c-${index}`,
			payeeId: null,
			memo: null,
			tagIds: [],
			...line,
		})),
	};
}

const statement: RuleCondition = {
	field: "originalStatement",
	enabled: true,
	operator: "contains",
	value: "COSTCO",
};
const amount = (
	operator: "=" | ">" | ">=" | "<",
	value: number,
	enabled = true,
): RuleCondition => ({
	field: "amount",
	enabled,
	direction: "outflow",
	operator,
	amount: value,
});

describe("autoSplitRuleIssues", () => {
	it("has nothing to say about rules that don't Auto-Split", () => {
		expect(
			autoSplitRuleIssues([statement], {
				type: "setCategory",
				categoryId: "c",
			}),
		).toEqual({ errors: [], warnings: [] });
	});

	it("accepts percent lines totaling 100%", () => {
		expect(
			autoSplitRuleIssues(
				[statement],
				autoSplit("percent", [percent(3333), percent(3333), percent(3334)]),
			),
		).toEqual({ errors: [], warnings: [] });
	});

	it("blocks percent lines that don't total 100%", () => {
		expect(
			autoSplitRuleIssues(
				[statement],
				autoSplit("percent", [percent(3333), percent(3333), percent(3333)]),
			).errors,
		).toEqual(["Auto-Split percentages must total 100% (now 99.99%)."]);
	});

	it("blocks a fixed line in a percent Auto-Split", () => {
		expect(
			autoSplitRuleIssues(
				[statement],
				autoSplit("percent", [percent(10000), fixed(100)]),
			).errors,
		).toEqual(["A percent Auto-Split uses percent lines only."]);
	});

	it("accepts a fixed Auto-Split with an Amount = condition equal to its lines", () => {
		expect(
			autoSplitRuleIssues(
				[statement, amount("=", 1000)],
				autoSplit("fixed", [fixed(600), fixed(400)]),
			),
		).toEqual({ errors: [], warnings: [] });
	});

	it("blocks a fixed Auto-Split without a matching, enabled Amount = condition", () => {
		const message =
			"A fixed Auto-Split needs an enabled Amount = condition equal to its lines' total.";
		const lines = autoSplit("fixed", [fixed(600), fixed(400)]);
		expect(autoSplitRuleIssues([statement], lines).errors).toEqual([message]);
		expect(
			autoSplitRuleIssues([statement, amount("=", 1200)], lines).errors,
		).toEqual([message]);
		expect(
			autoSplitRuleIssues([statement, amount(">", 1000)], lines).errors,
		).toEqual([message]);
		expect(
			autoSplitRuleIssues([statement, amount("=", 1000, false)], lines).errors,
		).toEqual([message]);
	});

	it("blocks a percent line in a fixed Auto-Split", () => {
		expect(
			autoSplitRuleIssues(
				[statement, amount("=", 1000)],
				autoSplit("fixed", [fixed(1000), percent(5000)]),
			).errors,
		).toEqual(["A fixed Auto-Split uses fixed lines only."]);
	});

	it("blocks a fixed + remainder Auto-Split whose percentages don't total 100%, or that lacks either kind of line", () => {
		expect(
			autoSplitRuleIssues(
				[statement, amount(">", 2000)],
				autoSplit("fixed_plus_percent_remainder", [
					fixed(2000),
					percent(6000),
					percent(3000),
				]),
			).errors,
		).toEqual(["Auto-Split percentages must total 100% (now 90%)."]);
		expect(
			autoSplitRuleIssues(
				[statement, amount(">", 2000)],
				autoSplit("fixed_plus_percent_remainder", [
					percent(5000),
					percent(5000),
				]),
			).errors,
		).toEqual([
			"A fixed + remainder Auto-Split needs at least one fixed line and one percent line.",
		]);
	});

	it("warns, without blocking, when no Amount guard keeps a remainder after the fixed lines", () => {
		const lines = autoSplit("fixed_plus_percent_remainder", [
			fixed(2000),
			percent(10000),
		]);
		const warning =
			"No Amount > or between condition guarantees a remainder after the fixed lines, so smaller rows won't be split.";

		expect(autoSplitRuleIssues([statement], lines)).toEqual({
			errors: [],
			warnings: [warning],
		});
		expect(
			autoSplitRuleIssues([statement, amount(">", 1999)], lines).warnings,
		).toEqual([warning]);
		expect(
			autoSplitRuleIssues([statement, amount(">", 2000)], lines).warnings,
		).toEqual([]);
		expect(
			autoSplitRuleIssues(
				[
					statement,
					{
						field: "amount",
						enabled: true,
						direction: "outflow",
						operator: "between",
						min: 2001,
						max: 9000,
					},
				],
				lines,
			).warnings,
		).toEqual([]);
	});

	it("blocks a line with a zero share", () => {
		expect(
			autoSplitRuleIssues(
				[statement],
				autoSplit("percent", [percent(10000), percent(0)]),
			).errors,
		).toEqual(["Give every Auto-Split line an amount above zero."]);
	});
});
