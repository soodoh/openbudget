import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type {
	RulePreviewSnapshot,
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

const savingsTransfer = makeRule({
	id: "r-savings",
	name: "Savings transfers",
	conditions: [
		{
			field: "originalStatement",
			enabled: true,
			operator: "contains",
			value: "ONLINE TRANSFER TO SAV",
		},
	],
	actions: {
		classification: { type: "convertToTransfer", targetAccountId: "a-savings" },
		addTagIds: [],
		removeTagIds: [],
	},
});

function transferRow(
	transactionId: string,
	originalStatement: string,
	transferCounterpart: TransactionRulePreviewRow["transferCounterpart"],
): TransactionRulePreviewRow {
	const before: RulePreviewSnapshot = {
		accountId: "a-checking",
		amount: -50_000,
		payeeName: originalStatement,
		categoryId: null,
		isSplit: false,
		transferAccountId: null,
		memo: null,
		tagIds: [],
		isHidden: false,
		reviewStatus: "needs_review",
		reviewerId: null,
	};
	return {
		transactionId,
		date: "2026-11-03",
		originalStatement,
		reconciled: false,
		alreadySplit: false,
		before,
		after: { ...before, transferAccountId: "a-savings" },
		firedRules: [
			{
				ruleId: "r-savings",
				ruleName: "Savings transfers",
				order: 1,
				isDraft: true,
				stopped: false,
			},
		],
		transferCounterpart,
	};
}

it("picks the transfer's target Account, which replaces Set Category", async () => {
	const coffee = makeRule({
		id: "r-coffee",
		name: "Coffee",
		actions: {
			classification: { type: "setCategory", categoryId: "c-coffee" },
			addTagIds: [],
			removeTagIds: [],
		},
	});
	const { mutations } = stubRulesApi([coffee]);
	await renderRulesSettings("editor");

	await page.getByRole("button", { name: "Coffee", exact: true }).click();
	await editor()
		.getByRole("combobox", { name: "Convert to Transfer" })
		.selectOptions("Savings");

	await expect
		.element(editor().getByRole("combobox", { name: "Set Category" }))
		.toBeDisabled();
	await editor().getByRole("button", { name: "Save Rule" }).click();
	expect(mutations).toHaveBeenCalledWith(
		`${rulesUrl}/r-coffee`,
		"PATCH",
		expect.objectContaining({
			actions: expect.objectContaining({
				classification: {
					type: "convertToTransfer",
					targetAccountId: "a-savings",
				},
			}),
		}),
	);
});

it("previews whether each transfer links an existing row or creates a counterpart", async () => {
	stubRulesApi(
		[savingsTransfer],
		{},
		{
			preview: () => ({
				total: 2,
				rows: [
					transferRow("t-link", "ONLINE TRANSFER TO SAV 1234", {
						action: "link",
						transactionId: "t-savings",
						date: "2026-11-04",
					}),
					transferRow("t-create", "ONLINE TRANSFER TO SAV 5678", {
						action: "create",
					}),
				],
			}),
		},
	);
	await renderRulesSettings("editor");

	await page
		.getByRole("button", { name: "Savings transfers", exact: true })
		.click();

	await expect
		.element(editor().getByRole("combobox", { name: "Convert to Transfer" }))
		.toHaveDisplayValue("Savings");
	const linked = editor().getByRole("article", {
		name: "ONLINE TRANSFER TO SAV 1234",
	});
	await expect.element(linked).toMatchTextContent("Transfer ↔ Savings");
	await expect
		.element(linked)
		.toMatchTextContent("Links the existing Savings row from 2026-11-04");
	await expect
		.element(
			editor().getByRole("article", { name: "ONLINE TRANSFER TO SAV 5678" }),
		)
		.toMatchTextContent("Creates a new Savings row");
});

it("shows the target Account read-only for a Viewer", async () => {
	stubRulesApi([savingsTransfer]);
	await renderRulesSettings("viewer");

	await page
		.getByRole("button", { name: "Savings transfers", exact: true })
		.click();

	await expect
		.element(editor().getByRole("combobox", { name: "Convert to Transfer" }))
		.toBeDisabled();
});
