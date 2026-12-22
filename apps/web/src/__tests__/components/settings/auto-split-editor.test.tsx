import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { ruleDraft } from "@/components/rules/rule-editor-draft";
import type {
	RuleActions,
	RuleCondition,
	TransactionRulePreviewRow,
} from "@/lib/contracts/transaction-rules";
import {
	makeRule,
	renderRulesSettings,
	rulesUrl,
	stubRulesApi,
} from "./rules-settings-harness";

afterEach(() => vi.unstubAllGlobals());

const editor = () => page.getByRole("dialog");
const saveButton = () => editor().getByRole("button", { name: "Save Rule" });
const line = (n: number) =>
	editor().getByRole("listitem", { name: `Split line ${n}` });

const costco: RuleCondition = {
	field: "originalStatement",
	enabled: true,
	operator: "contains",
	value: "COSTCO",
};

function splitActions(
	classification: Extract<RuleActions["classification"], { type: "autoSplit" }>,
): RuleActions {
	return { classification, addTagIds: [], removeTagIds: [] };
}

const percentLine = (categoryId: string, basisPoints: number) => ({
	categoryId,
	payeeId: null,
	memo: null,
	tagIds: [],
	share: { type: "percent" as const, basisPoints },
});
const fixedLine = (categoryId: string, amount: number) => ({
	categoryId,
	payeeId: null,
	memo: null,
	tagIds: [],
	share: { type: "fixed" as const, amount },
});

async function openDraft(
	conditions: RuleCondition[],
	actions: RuleActions,
	role: "editor" | "viewer" = "editor",
) {
	await renderRulesSettings(role, {
		initialEditor: {
			draft: ruleDraft({ name: "Costco split", conditions, actions }),
		},
	});
}

it("builds a percent Auto-Split and blocks saving until the lines total 100%", async () => {
	const { mutations } = stubRulesApi([]);
	await renderRulesSettings("editor", {
		initialEditor: {
			draft: ruleDraft({ name: "Costco split", conditions: [costco] }),
		},
	});

	await editor()
		.getByRole("combobox", { name: "Set Category" })
		.selectOptions("Auto-Split");
	await expect
		.element(editor().getByRole("combobox", { name: "Auto-Split mode" }))
		.toHaveDisplayValue("Percent");
	await expect.element(saveButton()).toBeDisabled();

	await line(1)
		.getByRole("combobox", { name: "Split line 1 category" })
		.selectOptions("Groceries");
	await line(2)
		.getByRole("combobox", { name: "Split line 2 category" })
		.selectOptions("Gas");
	await line(1)
		.getByRole("textbox", { name: "Split line 1 percent" })
		.fill("33.33");
	await line(2)
		.getByRole("textbox", { name: "Split line 2 percent" })
		.fill("66.66");

	await expect
		.element(editor().getByRole("alert"))
		.toHaveTextContent("Auto-Split percentages must total 100% (now 99.99%).");
	await expect.element(saveButton()).toBeDisabled();

	await line(2)
		.getByRole("textbox", { name: "Split line 2 percent" })
		.fill("66.67");
	await expect.element(editor().getByRole("alert")).not.toBeInTheDocument();
	const bar = editor().getByRole("img", { name: /Allocation of \$100\.00/ });
	await expect.element(bar).toBeVisible();
	await expect
		.element(bar)
		.toHaveAccessibleName(
			"Allocation of $100.00: Groceries $33.33, Gas $66.67",
		);
	await saveButton().click();

	expect(mutations).toHaveBeenCalledWith(
		rulesUrl,
		"POST",
		expect.objectContaining({
			actions: expect.objectContaining({
				classification: {
					type: "autoSplit",
					mode: "percent",
					lines: [percentLine("c-groceries", 3333), percentLine("c-gas", 6667)],
				},
			}),
		}),
	);
});

it("blocks a fixed Auto-Split without a matching Amount = condition", async () => {
	stubRulesApi([]);
	await openDraft(
		[costco],
		splitActions({
			type: "autoSplit",
			mode: "fixed",
			lines: [fixedLine("c-groceries", 600), fixedLine("c-gas", 400)],
		}),
	);

	await expect
		.element(editor().getByRole("alert"))
		.toHaveTextContent(
			"A fixed Auto-Split needs an enabled Amount = condition equal to its lines' total.",
		);
	await expect.element(saveButton()).toBeDisabled();
});

it("warns, without blocking, when no Amount guard keeps a remainder", async () => {
	stubRulesApi([]);
	await openDraft(
		[costco],
		splitActions({
			type: "autoSplit",
			mode: "fixed_plus_percent_remainder",
			lines: [fixedLine("c-groceries", 2000), percentLine("c-gas", 10000)],
		}),
	);

	await expect
		.element(editor().getByRole("status", { name: "Auto-Split warning" }))
		.toMatchTextContent("No Amount > or between condition");
	await expect.element(editor().getByRole("alert")).not.toBeInTheDocument();
	await expect.element(saveButton()).toBeEnabled();
});

it("adds and removes split lines, keeping at least two", async () => {
	stubRulesApi([]);
	await openDraft(
		[costco],
		splitActions({
			type: "autoSplit",
			mode: "percent",
			lines: [percentLine("c-groceries", 5000), percentLine("c-gas", 5000)],
		}),
	);

	await expect
		.element(editor().getByRole("button", { name: "Remove split line 1" }))
		.toBeDisabled();
	await editor().getByRole("button", { name: "Add split line" }).click();
	await expect.element(line(3)).toBeVisible();
	await editor().getByRole("button", { name: "Remove split line 1" }).click();
	await expect.element(line(3)).not.toBeInTheDocument();
	await expect
		.element(line(1).getByRole("combobox", { name: "Split line 1 category" }))
		.toHaveDisplayValue("Gas");
});

it("shows each preview line's amount and marks the +1¢ rounding leftover", async () => {
	const before = {
		accountId: "a-checking",
		amount: -1000,
		payeeName: "Costco",
		categoryId: null,
		isSplit: false,
		transferAccountId: null,
		memo: null,
		tagIds: [],
		isHidden: false,
		reviewStatus: "needs_review" as const,
		reviewerId: null,
	};
	const row: TransactionRulePreviewRow = {
		transactionId: "t-costco",
		date: "2026-03-10",
		originalStatement: "COSTCO WHSE #123",
		reconciled: false,
		alreadySplit: false,
		transferCounterpart: null,
		before,
		after: {
			...before,
			isSplit: true,
			splitLines: [
				{
					categoryId: "c-groceries",
					payeeName: null,
					memo: null,
					tagIds: [],
					amount: -333,
					residual: 0,
				},
				{
					categoryId: "c-household",
					payeeName: null,
					memo: null,
					tagIds: [],
					amount: -333,
					residual: 0,
				},
				{
					categoryId: "c-gas",
					payeeName: null,
					memo: null,
					tagIds: [],
					amount: -334,
					residual: 1,
				},
			],
		},
		firedRules: [
			{
				ruleId: "r-split",
				ruleName: "Costco split",
				order: 1,
				isDraft: true,
				stopped: false,
			},
		],
	};
	const rule = makeRule({
		id: "r-split",
		name: "Costco split",
		conditions: [costco],
		actions: splitActions({
			type: "autoSplit",
			mode: "percent",
			lines: [
				percentLine("c-groceries", 3333),
				percentLine("c-household", 3333),
				percentLine("c-gas", 3334),
			],
		}),
	});
	stubRulesApi([rule], {}, { preview: () => ({ total: 1, rows: [row] }) });
	await renderRulesSettings("editor", { initialEditor: { ruleId: "r-split" } });

	const card = editor().getByRole("article", { name: "COSTCO WHSE #123" });
	const lines = card.getByRole("list", { name: "Split lines" });
	await expect.element(lines).toBeVisible();
	expect(
		lines
			.getByRole("listitem")
			.elements()
			.map((item) => item.textContent),
	).toEqual(["Groceries-$3.33", "Household-$3.33", "Gas-$3.34+1¢"]);
	await expect
		.element(card.getByTitle("Rounding leftover"))
		.toHaveTextContent("+1¢");
});

it("shows a Viewer the Auto-Split lines without editing controls", async () => {
	stubRulesApi(
		[],
		{},
		{
			members: [
				{
					id: "m-ana",
					budgetId: "budget-1",
					userId: "u-ana",
					name: "Ana",
					email: "ana@example.com",
					role: "owner",
				},
			],
		},
	);
	await renderRulesSettings("viewer", {
		showAttributionOnSolo: true,
		initialEditor: {
			draft: ruleDraft({
				name: "Costco split",
				conditions: [costco],
				actions: splitActions({
					type: "autoSplit",
					mode: "percent",
					lines: [
						{ ...percentLine("c-groceries", 5000), attributedUserId: "u-ana" },
						percentLine("c-gas", 5000),
					],
				}),
			}),
		},
	});

	await expect
		.element(editor().getByRole("combobox", { name: "Auto-Split mode" }))
		.toBeDisabled();
	await expect
		.element(line(1).getByRole("combobox", { name: "Split line 1 category" }))
		.toBeDisabled();
	await expect
		.element(
			line(1).getByRole("combobox", {
				name: "Split line 1 Member Attribution",
			}),
		)
		.toBeDisabled();
	await expect
		.element(editor().getByRole("combobox", { name: "Member Attribution" }))
		.toBeDisabled();
	await expect
		.element(editor().getByRole("button", { name: "Add split line" }))
		.not.toBeInTheDocument();
	await expect
		.element(editor().getByRole("button", { name: "Remove split line 1" }))
		.not.toBeInTheDocument();
});

it("offers Member Attribution condition, action, and per-split selectors on a solo Budget when showAttributionOnSolo is enabled", async () => {
	const { mutations } = stubRulesApi(
		[],
		{},
		{
			members: [
				{
					id: "m-ana",
					budgetId: "budget-1",
					userId: "u-ana",
					name: "Ana",
					email: "ana@example.com",
					role: "owner",
				},
			],
		},
	);
	await renderRulesSettings("owner", {
		showAttributionOnSolo: true,
		initialEditor: {
			draft: ruleDraft({
				name: "Solo split",
				conditions: [costco],
				actions: splitActions({
					type: "autoSplit",
					mode: "percent",
					lines: [percentLine("c-groceries", 5000), percentLine("c-gas", 5000)],
				}),
			}),
		},
	});

	await editor().getByRole("button", { name: "Add Condition" }).click();
	const condition2Field = editor().getByRole("combobox", {
		name: "Condition 2 field",
	});
	await condition2Field.selectOptions("Member Attribution");
	await expect
		.element(condition2Field)
		.toHaveDisplayValue("Member Attribution");
	await editor().getByRole("button", { name: "Remove Condition 2" }).click();
	await expect
		.element(editor().getByRole("combobox", { name: "Member Attribution" }))
		.toBeVisible();

	await line(1)
		.getByRole("combobox", { name: "Split line 1 Member Attribution" })
		.selectOptions("Ana");
	await line(2)
		.getByRole("combobox", { name: "Split line 2 Member Attribution" })
		.selectOptions("Shared");
	await saveButton().click();

	expect(mutations).toHaveBeenCalledWith(
		rulesUrl,
		"POST",
		expect.objectContaining({
			actions: expect.objectContaining({
				classification: {
					type: "autoSplit",
					mode: "percent",
					lines: [
						{ ...percentLine("c-groceries", 5000), attributedUserId: "u-ana" },
						{ ...percentLine("c-gas", 5000), attributedUserId: null },
					],
				},
			}),
		}),
	);
});

it("keeps a split line's tag picker clear of its remove button on a phone", async () => {
	await page.viewport(390, 844);
	stubRulesApi([]);
	await openDraft(
		[costco],
		splitActions({
			type: "autoSplit",
			mode: "percent",
			lines: [
				percentLine("c-groceries", 5000),
				percentLine("c-household", 5000),
			],
		}),
	);

	for (const n of [1, 2]) {
		const tags = line(n)
			.getByRole("combobox", { name: `Split line ${n} tags` })
			.element()
			.getBoundingClientRect();
		const remove = line(n)
			.getByRole("button", { name: `Remove split line ${n}` })
			.element()
			.getBoundingClientRect();
		const overlaps =
			tags.left < remove.right &&
			remove.left < tags.right &&
			tags.top < remove.bottom &&
			remove.top < tags.bottom;
		expect(overlaps).toBe(false);
	}
});
