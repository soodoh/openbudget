import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ruleDraft } from "@/components/rules/rule-editor-draft";
import type {
	PreviewTransactionRuleInput,
	TransactionRulePreviewRow,
} from "@/lib/contracts/transaction-rules";
import {
	makeRule,
	renderRulesSettings,
	rulesUrl,
	stubRulesApi,
} from "./rules-settings-harness";

const rename = makeRule({
	id: "r-rename",
	name: "Rename Blue Bottle",
	conditions: [
		{
			field: "originalStatement",
			enabled: true,
			operator: "contains",
			value: "SQ *BLUE BOTTLE",
		},
	],
	actions: {
		setPayeeId: "p-blue-bottle",
		classification: { type: "unchanged" },
		addTagIds: ["t-coffee"],
		removeTagIds: [],
	},
});
const coffee = makeRule({
	id: "r-coffee",
	name: "Blue Bottle is coffee",
	conditions: [
		{
			field: "payee",
			enabled: true,
			operator: "is",
			payeeIds: ["p-blue-bottle"],
		},
	],
	actions: {
		classification: { type: "setCategory", categoryId: "c-coffee" },
		addTagIds: [],
		removeTagIds: [],
	},
});
const hide = makeRule({ id: "r-hide", name: "Hide transfers" });

afterEach(() => vi.unstubAllGlobals());

function ruleNames() {
	return page
		.getByRole("rowheader")
		.elements()
		.map((cell) => cell.querySelector("[data-rule-name]")?.textContent);
}

const editor = () => page.getByRole("dialog");
const position = () => editor().getByLabelText("Rule position");
const nameInput = () => editor().getByRole("textbox", { name: "Rule name" });
async function closeEditor() {
	await editor().getByRole("button", { name: "Done" }).click();
	await expect.element(editor()).not.toBeInTheDocument();
}

it("opens New Rule in a wide panel instead of the 384px Sheet", async () => {
	await page.viewport(1440, 900);
	stubRulesApi([]);
	await renderRulesSettings("editor");

	await page.getByRole("button", { name: "New Rule" }).click();

	const panel = page.getByRole("dialog", { name: "New Transaction Rule" });
	await expect.element(panel).toBeVisible();
	const element = panel.element();
	expect(element.className).toContain(
		"data-[side=right]:sm:max-w-[min(1260px,92vw)]",
	);
	expect(element.getBoundingClientRect().width).toBeGreaterThan(384);
	expect(element.getBoundingClientRect().width).toBeCloseTo(1260, 0);
});

it("saves a new rule at #1 of the cascade", async () => {
	const { mutations } = stubRulesApi([coffee]);
	await renderRulesSettings("editor");

	await page.getByRole("button", { name: "New Rule" }).click();
	await nameInput().fill("Rename Blue Bottle");
	await editor()
		.getByRole("textbox", { name: "Condition 1 value" })
		.fill("SQ *BLUE BOTTLE");
	await editor()
		.getByRole("combobox", { name: "Set Payee" })
		.selectOptions("Blue Bottle");
	await editor().getByRole("button", { name: "Save Rule" }).click();

	expect(mutations).toHaveBeenCalledWith(
		rulesUrl,
		"POST",
		expect.objectContaining({
			name: "Rename Blue Bottle",
			position: 0,
			conditions: [
				{
					field: "originalStatement",
					enabled: true,
					operator: "contains",
					value: "SQ *BLUE BOTTLE",
				},
			],
			actions: expect.objectContaining({ setPayeeId: "p-blue-bottle" }),
		}),
	);
	await expect.element(position()).toHaveTextContent("#1 / 2");
	await closeEditor();
	expect(ruleNames()).toEqual(["Rename Blue Bottle", "Blue Bottle is coffee"]);
});

it("blocks saving until every condition is filled in", async () => {
	stubRulesApi([]);
	await renderRulesSettings("editor");

	await page.getByRole("button", { name: "New Rule" }).click();
	await nameInput().fill("Unfinished");

	await expect
		.element(editor().getByRole("button", { name: "Save Rule" }))
		.toBeDisabled();
	await expect.element(editor().getByText("Finish condition 1.")).toBeVisible();
});

it("steps through rules in priority order with Prev and Next", async () => {
	stubRulesApi([rename, coffee, hide]);
	await renderRulesSettings("editor");

	await page
		.getByRole("button", { name: "Rename Blue Bottle", exact: true })
		.click();
	await expect.element(position()).toHaveTextContent("#1 / 3");
	await expect.element(nameInput()).toHaveValue("Rename Blue Bottle");

	await editor().getByRole("button", { name: "Next rule" }).click();
	await expect.element(position()).toHaveTextContent("#2 / 3");
	await expect.element(nameInput()).toHaveValue("Blue Bottle is coffee");
	await editor().getByRole("button", { name: "Next rule" }).click();
	await expect.element(nameInput()).toHaveValue("Hide transfers");
	await editor().getByRole("button", { name: "Next rule" }).click();
	await expect.element(position()).toHaveTextContent("#1 / 3");
	await editor().getByRole("button", { name: "Previous rule" }).click();
	await expect.element(position()).toHaveTextContent("#3 / 3");
});

it("asks before Prev or Next discards unsaved edits", async () => {
	stubRulesApi([rename, coffee, hide]);
	await renderRulesSettings("editor");

	await page
		.getByRole("button", { name: "Rename Blue Bottle", exact: true })
		.click();
	await nameInput().fill("Rename Blue Bottle (edited)");
	await editor().getByRole("button", { name: "Next rule" }).click();

	const confirm = editor().getByRole("alertdialog", {
		name: "Discard unsaved changes?",
	});
	await expect.element(confirm).toBeVisible();
	await expect.element(position()).toHaveTextContent("#1 / 3");
	await confirm.getByRole("button", { name: "Keep editing" }).click();
	await expect.element(confirm).not.toBeInTheDocument();
	await expect.element(nameInput()).toHaveValue("Rename Blue Bottle (edited)");

	await editor().getByRole("button", { name: "Previous rule" }).click();
	await editor()
		.getByRole("alertdialog", { name: "Discard unsaved changes?" })
		.getByRole("button", { name: "Discard changes" })
		.click();
	await expect.element(position()).toHaveTextContent("#3 / 3");
	await expect.element(nameInput()).toHaveValue("Hide transfers");
	await editor().getByRole("button", { name: "Next rule" }).click();
	await expect.element(position()).toHaveTextContent("#1 / 3");
	await expect.element(nameInput()).toHaveValue("Rename Blue Bottle");
});

it("duplicates a rule directly below its source", async () => {
	const { mutations } = stubRulesApi([rename, coffee, hide]);
	await renderRulesSettings("editor");

	await page
		.getByRole("button", { name: "Rename Blue Bottle", exact: true })
		.click();
	await editor().getByRole("button", { name: "Duplicate" }).click();

	expect(mutations).toHaveBeenCalledWith(
		rulesUrl,
		"POST",
		expect.objectContaining({
			name: "Rename Blue Bottle (Copy)",
			position: 1,
			conditions: rename.conditions,
			actions: rename.actions,
		}),
	);
	await expect.element(position()).toHaveTextContent("#2 / 4");
	await expect.element(nameInput()).toHaveValue("Rename Blue Bottle (Copy)");
	await closeEditor();
	expect(ruleNames()).toEqual([
		"Rename Blue Bottle",
		"Rename Blue Bottle (Copy)",
		"Blue Bottle is coffee",
		"Hide transfers",
	]);
});

it("still allows duplicating a valid saved rule when the unsaved draft has errors", async () => {
	const { mutations } = stubRulesApi([rename, coffee]);
	await renderRulesSettings("editor");

	await page
		.getByRole("button", { name: "Rename Blue Bottle", exact: true })
		.click();
	await nameInput().fill("");
	await expect
		.element(editor().getByRole("button", { name: "Save Rule" }))
		.toBeDisabled();
	await expect
		.element(editor().getByRole("button", { name: "Duplicate" }))
		.toBeEnabled();

	await editor().getByRole("button", { name: "Duplicate" }).click();
	expect(mutations).toHaveBeenCalledWith(
		rulesUrl,
		"POST",
		expect.objectContaining({
			name: "Rename Blue Bottle (Copy)",
			position: 1,
			conditions: rename.conditions,
			actions: rename.actions,
		}),
	);
});

it("saves edits to an existing rule", async () => {
	const { mutations } = stubRulesApi([rename, coffee]);
	await renderRulesSettings("editor");

	await page
		.getByRole("button", { name: "Blue Bottle is coffee", exact: true })
		.click();
	await nameInput().fill("Coffee shops");
	await editor().getByText("Stop further rules").click();
	await editor().getByRole("button", { name: "Save Rule" }).click();

	expect(mutations).toHaveBeenCalledWith(
		`${rulesUrl}/r-coffee`,
		"PATCH",
		expect.objectContaining({ name: "Coffee shops", stopProcessing: true }),
	);
	await expect
		.element(editor().getByRole("button", { name: "Save Rule" }))
		.toBeDisabled();
});

it.each([
	["zero_based", "Hide from reports"],
	["forecast", "Hide from budget & reports"],
] as const)("words the Hide action for a %s Budget", async (mode, label) => {
	stubRulesApi([rename]);
	await renderRulesSettings("editor", { mode });

	await page
		.getByRole("button", { name: "Rename Blue Bottle", exact: true })
		.click();
	const visibility = editor().getByRole("combobox", { name: "Visibility" });
	await visibility.selectOptions(label);

	await expect.element(visibility).toHaveDisplayValue(label);
});

const blueBottleRow = (
	overrides: Partial<TransactionRulePreviewRow> = {},
): TransactionRulePreviewRow => {
	const before = {
		accountId: "a-checking",
		amount: -550,
		payeeName: "SQ *BLUE BOTTLE 0423",
		categoryId: null,
		isSplit: false,
		transferAccountId: null,
		memo: null,
		tagIds: [],
		isHidden: false,
		reviewStatus: "needs_review" as const,
		reviewerId: null,
	};
	return {
		transactionId: "t-1",
		date: "2026-03-10",
		originalStatement: "SQ *BLUE BOTTLE 0423",
		reconciled: false,
		alreadySplit: false,
		before,
		after: {
			...before,
			payeeName: "Blue Bottle",
			categoryId: "c-coffee",
			tagIds: ["t-coffee"],
		},
		firedRules: [
			{
				ruleId: "r-rename",
				ruleName: "Rename Blue Bottle",
				order: 1,
				isDraft: false,
				stopped: false,
			},
			{
				ruleId: "r-coffee",
				ruleName: "Blue Bottle is coffee",
				order: 2,
				isDraft: true,
				stopped: true,
			},
		],
		transferCounterpart: null,
		...overrides,
	};
};

it("previews the draft at its cascade position as Before → After cards", async () => {
	const previews: PreviewTransactionRuleInput[] = [];
	stubRulesApi(
		[rename, coffee],
		{},
		{
			preview: (body) => {
				previews.push(body);
				return {
					total: 2,
					rows: [
						blueBottleRow(),
						blueBottleRow({
							transactionId: "t-2",
							originalStatement: "SQ *BLUE BOTTLE 0611",
							reconciled: true,
							alreadySplit: true,
						}),
					],
				};
			},
		},
	);
	await renderRulesSettings("editor");

	await page
		.getByRole("button", { name: "Blue Bottle is coffee", exact: true })
		.click();

	const card = editor().getByRole("article", { name: "SQ *BLUE BOTTLE 0423" });
	await expect.element(card).toMatchTextContent("SQ *BLUE BOTTLE 0423");
	await expect.element(card).toMatchTextContent("Blue Bottle");
	await expect.element(card).toMatchTextContent("Ready to Assign");
	await expect.element(card).toMatchTextContent("Coffee");
	await expect.element(card).toMatchTextContent("+Coffee Runs");
	expect(
		card
			.getByRole("list", { name: "Rules that fired" })
			.getByRole("listitem")
			.elements()
			.map((pill) => pill.textContent),
	).toEqual(["#1", "#2 ⛔ STOP"]);
	const guarded = editor().getByRole("article", {
		name: "SQ *BLUE BOTTLE 0611",
	});
	await expect.element(guarded).toMatchTextContent("Reconciled");
	await expect.element(guarded).toMatchTextContent("Already Split");
	await expect
		.element(editor().getByLabelText("Preview matches"))
		.toHaveTextContent("(2 matches)");
	expect(previews.at(-1)).toEqual({
		ruleId: "r-coffee",
		position: 1,
		rule: expect.objectContaining({ name: "Blue Bottle is coffee" }),
	});
});

it("opens read-only for a Viewer, with the preview", async () => {
	stubRulesApi(
		[rename],
		{},
		{ preview: () => ({ total: 1, rows: [blueBottleRow()] }) },
	);
	await renderRulesSettings("viewer");

	await expect
		.element(page.getByRole("button", { name: "New Rule" }))
		.not.toBeInTheDocument();
	await page
		.getByRole("button", { name: "Rename Blue Bottle", exact: true })
		.click();

	await expect.element(nameInput()).toHaveAttribute("readonly");
	await expect
		.element(editor().getByRole("combobox", { name: "Set Payee" }))
		.toBeDisabled();
	await expect
		.element(editor().getByRole("button", { name: "Save Rule" }))
		.not.toBeInTheDocument();
	await expect
		.element(editor().getByRole("button", { name: "Duplicate" }))
		.not.toBeInTheDocument();
	await expect
		.element(editor().getByRole("button", { name: "Add Condition" }))
		.not.toBeInTheDocument();
	await expect
		.element(editor().getByRole("article", { name: "SQ *BLUE BOTTLE 0423" }))
		.toBeVisible();
});

it("opens on a saved rule or a pre-filled new rule from the page link", async () => {
	stubRulesApi([rename, coffee]);
	await renderRulesSettings("editor", {
		initialEditor: { ruleId: "r-coffee" },
	});
	await expect.element(position()).toHaveTextContent("#2 / 2");
	await expect.element(nameInput()).toHaveValue("Blue Bottle is coffee");
});

it("opens a pre-filled new rule, such as Set Payee from Payee settings", async () => {
	stubRulesApi([]);
	await renderRulesSettings("editor", {
		initialEditor: {
			draft: ruleDraft({
				name: "Rename to Blue Bottle",
				actions: { setPayeeId: "p-blue-bottle" },
			}),
		},
	});

	await expect.element(position()).toHaveTextContent("New · #1");
	await expect.element(nameInput()).toHaveValue("Rename to Blue Bottle");
	await expect
		.element(editor().getByRole("combobox", { name: "Set Payee" }))
		.toHaveDisplayValue("Blue Bottle");
	await userEvent.keyboard("{Escape}");
	await expect.element(editor()).not.toBeInTheDocument();
});

const unresolvedBrokenRule = makeRule({
	id: "r-broken",
	name: "Broken Split Rule",
	enabled: false,
	hasWarning: true,
	warningMessage: 'Category "Dining" was deleted.',
	conditions: [
		{
			field: "category",
			enabled: true,
			operator: "is_not",
			categoryIds: [],
		},
	],
	actions: {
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
});

it("shows the warning banner, blank pickers, and blocks saving, previewing, and duplicating an unresolved rule until fixed", async () => {
	const previewSpy = vi.fn(() => ({ total: 1, rows: [blueBottleRow()] }));
	const { mutations } = stubRulesApi(
		[unresolvedBrokenRule],
		{},
		{ preview: previewSpy },
	);
	await renderRulesSettings("editor");

	// Rules table formats empty criterion and blank Auto-Split cleanly.
	const row = page.getByRole("row").filter({ hasText: "Broken Split Rule" });
	await expect.element(row).toMatchTextContent("IF Category is not (unset)");
	await expect
		.element(row)
		.toMatchTextContent("Auto-Split (50% (unset Category) / 50% Groceries)");

	await page
		.getByRole("button", { name: "Broken Split Rule", exact: true })
		.click();

	await expect
		.element(editor().getByRole("status", { name: "Rule warning" }))
		.toMatchTextContent('Category "Dining" was deleted.');
	await expect
		.element(editor().getByRole("combobox", { name: "Condition 1 value" }))
		.toHaveValue("");
	await expect
		.element(editor().getByRole("combobox", { name: "Split line 1 category" }))
		.toHaveDisplayValue("Pick a Category…");
	await expect
		.element(editor().getByRole("button", { name: "Save Rule" }))
		.toBeDisabled();
	await expect
		.element(editor().getByRole("button", { name: "Duplicate" }))
		.toBeDisabled();
	await expect
		.element(editor().getByText("Finish the rule to preview its matches."))
		.toBeVisible();
	expect(
		editor()
			.getByRole("button", { name: /^Apply to / })
			.elements(),
	).toHaveLength(0);
	expect(previewSpy).not.toHaveBeenCalled();

	// Repair both blank slots.
	await editor()
		.getByRole("combobox", { name: "Condition 1 value" })
		.selectOptions("Coffee");
	await editor()
		.getByRole("combobox", { name: "Split line 1 category" })
		.selectOptions("Household");

	await expect
		.element(editor().getByRole("button", { name: "Save Rule" }))
		.toBeEnabled();
	await expect
		.element(editor().getByRole("article", { name: "SQ *BLUE BOTTLE 0423" }))
		.toBeVisible();
	expect(previewSpy).toHaveBeenCalled();

	await editor().getByRole("button", { name: "Save Rule" }).click();
	expect(mutations).toHaveBeenCalledWith(
		`${rulesUrl}/r-broken`,
		"PATCH",
		expect.objectContaining({
			conditions: [
				{
					field: "category",
					enabled: true,
					operator: "is_not",
					categoryIds: ["c-coffee"],
				},
			],
			actions: expect.objectContaining({
				classification: expect.objectContaining({
					lines: expect.arrayContaining([
						expect.objectContaining({ categoryId: "c-household" }),
						expect.objectContaining({ categoryId: "c-groceries" }),
					]),
				}),
			}),
		}),
	);
});

it("renders an unresolved disabled+warned rule read-only for a Viewer", async () => {
	const previewSpy = vi.fn(() => ({ total: 0, rows: [] }));
	stubRulesApi([unresolvedBrokenRule], {}, { preview: previewSpy });
	await renderRulesSettings("viewer");

	await page
		.getByRole("button", { name: "Broken Split Rule", exact: true })
		.click();

	await expect
		.element(editor().getByRole("status", { name: "Rule warning" }))
		.toMatchTextContent('Category "Dining" was deleted.');
	await expect.element(editor().getByText("(unset)")).toBeVisible();
	await expect
		.element(editor().getByRole("combobox", { name: "Split line 1 category" }))
		.toBeDisabled();
	await expect
		.element(editor().getByRole("combobox", { name: "Split line 1 category" }))
		.toHaveDisplayValue("Pick a Category…");
	await expect
		.element(editor().getByRole("button", { name: "Save Rule" }))
		.not.toBeInTheDocument();
	await expect
		.element(editor().getByRole("button", { name: "Duplicate" }))
		.not.toBeInTheDocument();
	await expect
		.element(editor().getByText("Finish the rule to preview its matches."))
		.toBeVisible();
	expect(previewSpy).not.toHaveBeenCalled();
});

it.each([
	["desktop", 1280, 800],
	["phone", 390, 844],
])(
	"keeps Close clickable above the sticky header on %s",
	async (_size, width, height) => {
		await page.viewport(width, height);
		stubRulesApi([coffee]);
		await renderRulesSettings("editor", {
			initialEditor: { ruleId: coffee.id },
		});
		await expect.element(nameInput()).toHaveValue("Blue Bottle is coffee");

		const close = editor().getByRole("button", { name: "Close" });
		await expect
			.poll(() => {
				const button = close.element();
				const { x, y, width, height } = button.getBoundingClientRect();
				return button.contains(
					document.elementFromPoint(x + width / 2, y + height / 2),
				);
			})
			.toBe(true);
	},
);
