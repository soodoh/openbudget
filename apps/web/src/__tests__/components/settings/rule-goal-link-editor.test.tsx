import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { LinkableGoal } from "@/lib/contracts/goals";
import type {
	RulePreviewSnapshot,
	TransactionRulePreviewRow,
} from "@/lib/contracts/transaction-rules";
import {
	makeRule,
	makeTransaction,
	makeXRay,
	renderRulesSettings,
	rulesUrl,
	stubRulesApi,
} from "./rules-settings-harness";

afterEach(() => vi.unstubAllGlobals());

const editor = () => page.getByRole("dialog");
const goalSelect = () =>
	editor().getByRole("combobox", { name: "Link to Goal" });
const kindSelect = () =>
	editor().getByRole("combobox", { name: "Goal link type" });
const optionsOf = (select: ReturnType<typeof goalSelect>) =>
	[...(select.element() as HTMLSelectElement).options].map((option) => ({
		label: option.text,
		disabled: option.disabled,
	}));

const goals: LinkableGoal[] = [
	{ id: "g-japan", name: "Japan Trip", kind: "save_up", isArchived: false },
	{ id: "g-card", name: "Card Freedom", kind: "pay_down", isArchived: false },
	{ id: "g-old", name: "Old Trip", kind: "save_up", isArchived: true },
];

const link = {
	goalId: "g-japan",
	goalLinkKind: "spend_from_goal",
} as const;

const ana = makeRule({
	id: "r-ana",
	name: "ANA flights",
	actions: {
		classification: { type: "unchanged" },
		addTagIds: [],
		removeTagIds: [],
		linkGoalId: link.goalId,
		goalLinkKind: link.goalLinkKind,
	},
});
const coffee = makeRule({ id: "r-coffee", name: "Coffee" });

const before: RulePreviewSnapshot = {
	accountId: "a-checking",
	amount: -142_000,
	payeeName: "ANA Airlines",
	categoryId: null,
	isSplit: false,
	transferAccountId: null,
	memo: null,
	tagIds: [],
	isHidden: false,
	reviewStatus: "needs_review",
	reviewerId: null,
	goalId: null,
	goalLinkKind: null,
};

function previewRow(
	originalStatement: string,
	overrides: Partial<TransactionRulePreviewRow>,
	guards?: TransactionRulePreviewRow["firedRules"][number]["guards"],
): TransactionRulePreviewRow {
	return {
		transactionId: originalStatement,
		date: "2026-05-14",
		originalStatement,
		reconciled: false,
		alreadySplit: false,
		before,
		after: before,
		firedRules: [
			{
				ruleId: "r-ana",
				ruleName: "ANA flights",
				order: 1,
				isDraft: true,
				stopped: false,
				guards,
			},
		],
		transferCounterpart: null,
		...overrides,
	};
}

const openRule = (name: string) =>
	page.getByRole("button", { name, exact: true }).click();

it("links to an active Goal, offering only the link types it takes", async () => {
	const { mutations } = stubRulesApi([coffee], {}, { goals });
	await renderRulesSettings("editor", { mode: "forecast" });
	await openRule("Coffee");

	await expect
		.element(goalSelect().getByRole("option", { name: "Japan Trip" }))
		.toBeInTheDocument();
	expect(optionsOf(goalSelect()).map(({ label }) => label)).toEqual([
		"Leave unchanged",
		"Japan Trip",
		"Card Freedom",
	]);
	await expect.element(kindSelect()).not.toBeInTheDocument();

	await goalSelect().selectOptions("Japan Trip");
	await expect.element(kindSelect()).toHaveDisplayValue("Contribution");
	await kindSelect().selectOptions("Spend from Goal");
	await editor().getByRole("button", { name: "Save Rule" }).click();
	expect(mutations).toHaveBeenCalledWith(
		`${rulesUrl}/r-coffee`,
		"PATCH",
		expect.objectContaining({
			actions: expect.objectContaining({
				linkGoalId: "g-japan",
				goalLinkKind: "spend_from_goal",
			}),
		}),
	);

	// A Pay Down Goal can't be spent from, so the type falls back.
	await goalSelect().selectOptions("Card Freedom");
	await expect.element(kindSelect()).toHaveDisplayValue("Contribution");
	expect(optionsOf(kindSelect())).toEqual([
		{ label: "Contribution", disabled: false },
		{ label: "Spend from Goal", disabled: true },
	]);
});

it("removes the whole action when the Goal is cleared", async () => {
	const { mutations } = stubRulesApi([ana], {}, { goals });
	await renderRulesSettings("editor", { mode: "forecast" });
	await openRule("ANA flights");

	await expect.element(goalSelect()).toHaveDisplayValue("Japan Trip");
	await goalSelect().selectOptions("Leave unchanged");
	await expect.element(kindSelect()).not.toBeInTheDocument();
	await editor().getByRole("button", { name: "Save Rule" }).click();

	const saved = mutations.mock.calls.find(
		([url, method]) => url === `${rulesUrl}/r-ana` && method === "PATCH",
	);
	expect(saved?.[2].actions).toEqual({
		classification: { type: "unchanged" },
		addTagIds: [],
		removeTagIds: [],
	});
});

it("summarizes the action in the table and previews the link and skipped rows", async () => {
	stubRulesApi(
		[ana],
		{},
		{
			goals,
			preview: () => ({
				total: 3,
				rows: [
					previewRow("ANA FLIGHT", { after: { ...before, ...link } }),
					previewRow("ANA BUNDLE", {
						after: {
							...before,
							isSplit: true,
							splitLines: [
								{
									categoryId: "c-coffee",
									payeeName: null,
									memo: null,
									tagIds: [],
									amount: -142_000,
									residual: 0,
									...link,
								},
							],
						},
					}),
					previewRow("ANA REFUND", {}, ["goal_link"]),
				],
			}),
		},
	);
	await renderRulesSettings("editor", { mode: "forecast" });

	await expect
		.element(page.getByText("Link to Goal → Spend from Goal: Japan Trip"))
		.toBeInTheDocument();
	await openRule("ANA flights");

	const card = (name: string) => editor().getByRole("article", { name });
	for (const name of ["ANA FLIGHT", "ANA BUNDLE"]) {
		await expect
			.element(card(name))
			.toMatchTextContent("No GoalSpend from Goal: Japan Trip");
		await expect
			.element(card(name))
			.not.toMatchTextContent("Goal link skipped");
	}
	await expect
		.element(card("ANA REFUND"))
		.toMatchTextContent("#1 · Goal link skipped");
	await expect
		.element(card("ANA REFUND"))
		.not.toMatchTextContent("Spend from Goal");
});

it("shows the link and the skipped-link guard in Transaction X-Ray", async () => {
	const step = {
		haltedByRuleName: null,
		haltedByOrder: null,
		failedCondition: null,
		guards: ["goal_link" as const],
	};
	stubRulesApi(
		[],
		{},
		{
			goals,
			transactions: [makeTransaction({ id: "tx-ana" })],
			xray: () =>
				makeXRay({
					before,
					after: { ...before, ...link },
					steps: [
						{
							...step,
							ruleId: "r-1",
							ruleName: "Skipped",
							order: 1,
							status: "goal_link_skipped",
						},
						{
							...step,
							ruleId: "r-2",
							ruleName: "Split too",
							order: 2,
							status: "already_split_guarded",
							guards: ["already_split", "goal_link"],
						},
						{
							...step,
							ruleId: "r-3",
							ruleName: "Stops",
							order: 3,
							status: "stopped_chain",
						},
					],
				}),
		},
	);
	await renderRulesSettings("viewer", { mode: "forecast" });
	await page.getByRole("button", { name: "Open Transaction X-Ray" }).click();
	await page.getByRole("button", { name: /SQ \*BLUE BOTTLE 0423/ }).click();

	await expect
		.element(page.getByRole("article", { name: "Before" }))
		.toMatchTextContent("GoalNo Goal");
	await expect
		.element(page.getByRole("article", { name: "After" }))
		.toMatchTextContent("GoalSpend from Goal: Japan Trip");
	const trace = page.getByRole("list", { name: "Cascade trace" });
	for (const text of [
		"Matched · Goal link skipped",
		"Already-split guarded · Goal link skipped",
		"Matched · STOPPED CHAIN · Goal link skipped",
	]) {
		await expect
			.element(trace.getByText(text, { exact: true }))
			.toBeInTheDocument();
	}
});

it("doesn't claim an already-split row has no Goal, since its lines hold the links", async () => {
	const split = { ...before, isSplit: true };
	stubRulesApi(
		[],
		{},
		{
			goals,
			transactions: [makeTransaction({ id: "tx-ana" })],
			xray: () => makeXRay({ alreadySplit: true, before: split, after: split }),
		},
	);
	await renderRulesSettings("viewer", { mode: "forecast" });
	await page.getByRole("button", { name: "Open Transaction X-Ray" }).click();
	await page.getByRole("button", { name: /SQ \*BLUE BOTTLE 0423/ }).click();

	for (const name of ["Before", "After"]) {
		const card = page.getByRole("article", { name });
		await expect.element(card).toMatchTextContent("GoalSet on each split line");
		await expect.element(card).not.toMatchTextContent("No Goal");
	}
});

it("shows the action read-only for a Viewer, keeping an archived Goal visible", async () => {
	stubRulesApi(
		[makeRule({ ...ana, actions: { ...ana.actions, linkGoalId: "g-old" } })],
		{},
		{ goals },
	);
	await renderRulesSettings("viewer", { mode: "forecast" });
	await openRule("ANA flights");

	await expect.element(goalSelect()).toHaveDisplayValue("Old Trip (archived)");
	await expect.element(goalSelect()).toBeDisabled();
	await expect.element(kindSelect()).toHaveDisplayValue("Spend from Goal");
	await expect.element(kindSelect()).toBeDisabled();
});

it("hides Goal links everywhere in Zero-Based Mode, and doesn't load Goals", async () => {
	stubRulesApi(
		[ana],
		{},
		{
			preview: () => ({
				total: 1,
				rows: [previewRow("ANA FLIGHT", {}, ["goal_link"])],
			}),
			transactions: [makeTransaction({ id: "tx-ana" })],
			xray: () => makeXRay({ before, after: before }),
		},
	);
	await renderRulesSettings("editor", { mode: "zero_based" });
	await openRule("ANA flights");

	await expect
		.element(editor().getByRole("article", { name: "ANA FLIGHT" }))
		.toBeInTheDocument();
	await expect
		.element(editor().getByRole("combobox", { name: "Set Category" }))
		.toBeInTheDocument();
	await expect.element(goalSelect()).not.toBeInTheDocument();
	expect(document.body.textContent).not.toMatch(/Goal/);

	await editor().getByRole("button", { name: "Done" }).click();
	await page.getByRole("button", { name: "Open Transaction X-Ray" }).click();
	await page.getByRole("button", { name: /SQ \*BLUE BOTTLE 0423/ }).click();
	await expect
		.element(page.getByRole("article", { name: "After" }))
		.toBeInTheDocument();
	expect(document.body.textContent).not.toMatch(/Goal/);
	expect(
		vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/goals")),
	).toBe(false);
});
