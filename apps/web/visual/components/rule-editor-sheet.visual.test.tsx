import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { RuleEditorSheet } from "@/components/rules/rule-editor-sheet";
import type {
	RulePreviewSnapshot,
	TransactionRuleDto,
	TransactionRulePreview,
} from "@/lib/contracts/transaction-rules";
import type { RuleNames } from "@/lib/transaction-rule-summary";
import { restoreVisualStubs, settleDialog, stubVisualApi } from "../fixtures";
import {
	renderVisual,
	settleVisualFrame,
	type VisualViewportPreset,
} from "../helpers";

afterEach(restoreVisualStubs);

const names: RuleNames = {
	payees: new Map([["p-costco", "Costco"]]),
	accounts: new Map([["a-checking", "Joint Checking"]]),
	categories: new Map([
		["c-groceries", "Groceries"],
		["c-household", "Household Supplies"],
	]),
	tags: new Map([["t-bulk", "Bulk Run"]]),
	members: new Map(),
	currency: "USD",
	mode: "zero_based",
};

const rule: TransactionRuleDto = {
	id: "r-costco",
	budgetId: "budget-1",
	name: "Split the Costco run",
	priority: 0,
	enabled: true,
	stopProcessing: true,
	conditions: [
		{
			field: "originalStatement",
			enabled: true,
			operator: "contains",
			value: "COSTCO WHSE",
		},
		{
			field: "amount",
			enabled: true,
			direction: "outflow",
			operator: ">",
			amount: 5000,
		},
	],
	actions: {
		setPayeeId: "p-costco",
		classification: {
			type: "autoSplit",
			mode: "percent",
			lines: [
				{
					categoryId: "c-groceries",
					payeeId: null,
					memo: "Food",
					tagIds: ["t-bulk"],
					share: { type: "percent", basisPoints: 6667 },
				},
				{
					categoryId: "c-household",
					payeeId: null,
					memo: null,
					tagIds: [],
					share: { type: "percent", basisPoints: 3333 },
				},
			],
		},
		addTagIds: ["t-bulk"],
		removeTagIds: [],
	},
	hasWarning: false,
	warningMessage: null,
	createdAt: "2026-03-01T00:00:00.000Z",
	updatedAt: "2026-03-01T00:00:00.000Z",
};

function previewRow(
	id: string,
	date: string,
	amount: number,
): TransactionRulePreview["rows"][number] {
	const before: RulePreviewSnapshot = {
		accountId: "a-checking",
		amount,
		payeeName: "COSTCO WHSE #0482",
		categoryId: null,
		isSplit: false,
		transferAccountId: null,
		memo: null,
		tagIds: [],
		isHidden: false,
		reviewStatus: "needs_review",
		reviewerId: null,
	};
	const groceries = Math.round((amount * 2) / 3);
	return {
		transactionId: id,
		date,
		originalStatement: "COSTCO WHSE #0482 SEATTLE WA",
		reconciled: id === "tx-2",
		alreadySplit: false,
		before,
		after: {
			...before,
			payeeName: "Costco",
			isSplit: true,
			tagIds: ["t-bulk"],
			splitLines: [
				{
					categoryId: "c-groceries",
					payeeName: null,
					memo: "Food",
					tagIds: ["t-bulk"],
					amount: groceries,
					residual: 1,
				},
				{
					categoryId: "c-household",
					payeeName: null,
					memo: null,
					tagIds: [],
					amount: amount - groceries,
					residual: 0,
				},
			],
		},
		firedRules: [
			{
				ruleId: rule.id,
				order: 1,
				ruleName: rule.name,
				isDraft: true,
				stopped: true,
			},
		],
		transferCounterpart: null,
	};
}

const preview: TransactionRulePreview = {
	total: 12,
	rows: [
		previewRow("tx-1", "2026-03-12", -18432),
		previewRow("tx-2", "2026-02-27", -9610),
	],
};

async function openEditor(viewport: VisualViewportPreset) {
	stubVisualApi((url, method) =>
		method === "POST" && url === "/api/budgets/budget-1/rules/preview"
			? preview
			: undefined,
	);
	await renderVisual(
		<RuleEditorSheet
			budgetId="budget-1"
			names={names}
			readOnly={false}
			rules={[rule]}
			target={{ ruleId: rule.id }}
			onTargetChange={() => {}}
		/>,
		{ viewport },
	);
	const dialog = page.getByRole("dialog");
	await expect.element(dialog.getByRole("article").first()).toBeVisible();
	await settleDialog(dialog);
	return dialog;
}

/** Scrolls an element to the top of whichever pane or panel holds it. */
async function scrollTo(element: Element) {
	element.scrollIntoView({ block: "start" });
	await userEvent.unhover(document.body);
	await settleVisualFrame();
}

describe("RuleEditorSheet", () => {
	it("renders the wide split canvas on desktop", async () => {
		const dialog = await openEditor("desktop");

		await expect(dialog).toMatchScreenshot("rule-editor-desktop");
	});

	it("renders the auto-split editor on desktop", async () => {
		const dialog = await openEditor("desktop");

		await scrollTo(
			dialog.getByRole("combobox", { name: "Auto-Split mode" }).element(),
		);

		await expect(dialog).toMatchScreenshot("rule-editor-desktop-auto-split");
	});

	it("renders the conditions in a narrow viewport", async () => {
		const dialog = await openEditor("phone");

		await expect(dialog).toMatchScreenshot("rule-editor-phone");
	});

	it("renders the auto-split editor in a narrow viewport", async () => {
		const dialog = await openEditor("phone");

		await scrollTo(
			dialog.getByRole("combobox", { name: "Auto-Split mode" }).element(),
		);

		await expect(dialog).toMatchScreenshot("rule-editor-phone-auto-split");
	});

	it("renders the preview cards in a narrow viewport", async () => {
		const dialog = await openEditor("phone");

		await scrollTo(dialog.getByRole("article").first().element());

		await expect(dialog).toMatchScreenshot("rule-editor-phone-preview");
	});
});
