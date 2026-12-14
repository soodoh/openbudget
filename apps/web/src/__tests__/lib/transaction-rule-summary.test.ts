import { describe, expect, it } from "vitest";
import {
	describeRuleActions,
	describeRuleCondition,
	describeRuleConditions,
	type RuleNames,
} from "@/lib/transaction-rule-summary";

const names: RuleNames = {
	payees: new Map([["p-1", "Blue Bottle"]]),
	accounts: new Map([["a-1", "Checking"]]),
	categories: new Map([["c-groceries", "Groceries"]]),
	tags: new Map([["t-1", "Coffee"]]),
	members: new Map([["u-1", "Alex"]]),
	currency: "USD",
	mode: "zero_based",
};

describe("transaction-rule-summary unresolved formatting", () => {
	it.each([
		[
			"empty payeeIds",
			{
				field: "payee" as const,
				enabled: true,
				operator: "is_not" as const,
				payeeIds: [],
			},
			"Payee is not (unset)",
		],
		[
			"empty accountIds",
			{
				field: "account" as const,
				enabled: true,
				operator: "is" as const,
				accountIds: [],
			},
			"Account is (unset)",
		],
		[
			"empty categoryIds",
			{
				field: "category" as const,
				enabled: true,
				operator: "is_not" as const,
				categoryIds: [],
			},
			"Category is not (unset)",
		],
		[
			"empty tagIds",
			{
				field: "tags" as const,
				enabled: true,
				operator: "has_none" as const,
				tagIds: [],
			},
			"Tags has none of (unset)",
		],
		[
			"empty userIds",
			{
				field: "memberAttribution" as const,
				enabled: true,
				operator: "is" as const,
				userIds: [],
			},
			"Member is (unset)",
		],
	])(
		"formats %s cleanly without trailing whitespace or Unknown fallbacks",
		(_label, condition, expected) => {
			const rendered = describeRuleCondition(condition, names);
			expect(rendered).toBe(expected);
			expect(rendered).not.toMatch(/\s$/);
			expect(rendered).not.toContain("Unknown");
		},
	);

	it("formats blank Auto-Split line categoryId cleanly without Unknown fallback", () => {
		const parts = describeRuleActions(
			{
				classification: {
					type: "autoSplit",
					mode: "percent",
					lines: [
						{
							categoryId: "",
							payeeId: null,
							memo: null,
							tagIds: [],
							share: { type: "percent", basisPoints: 5000 },
						},
						{
							categoryId: "c-groceries",
							payeeId: null,
							memo: null,
							tagIds: [],
							share: { type: "percent", basisPoints: 5000 },
						},
					],
				},
				addTagIds: [],
				removeTagIds: [],
			},
			names,
		);

		expect(parts).toEqual([
			"Auto-Split (50% (unset Category) / 50% Groceries)",
		]);
		expect(parts[0]).not.toContain("Unknown");
	});

	it("still uses Unknown fallbacks for non-blank missing IDs", () => {
		expect(
			describeRuleConditions(
				[
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: ["deleted-cat"],
					},
				],
				names,
			),
		).toBe("Category is Unknown Category");
		expect(
			describeRuleActions(
				{
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: "deleted-cat",
								payeeId: null,
								memo: null,
								tagIds: [],
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: "c-groceries",
								payeeId: null,
								memo: null,
								tagIds: [],
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
					addTagIds: [],
					removeTagIds: [],
				},
				names,
			),
		).toEqual(["Auto-Split (50% Unknown Category / 50% Groceries)"]);
	});
});
