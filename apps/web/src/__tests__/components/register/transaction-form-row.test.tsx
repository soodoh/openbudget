import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { TransactionFormRow } from "@/components/register/transaction-form-row";
import type { GridGroup } from "@/lib/contracts/budget";
import type {
	AccountSummary,
	PayeeSummary,
	TagSummary,
	TransactionDto,
} from "@/lib/contracts/ledger";
import { makeAccount } from "../../account-fixture";

const { createMutate, updateMutate } = vi.hoisted(() => ({
	createMutate: vi.fn(),
	updateMutate: vi.fn(),
}));

const mockPayees: PayeeSummary[] = [
	{
		id: "payee-tj",
		budgetId: "budget-1",
		name: "Trader Joe's",
		autoCategoryId: "cat-groceries",
		autoCategoryMode: "auto_learn",
		isHidden: false,
	},
	{
		id: "payee-coffee",
		budgetId: "budget-1",
		name: "Blue Bottle",
		autoCategoryId: "cat-dining",
		autoCategoryMode: "auto_learn",
		isHidden: false,
	},
	{
		id: "payee-hidden",
		budgetId: "budget-1",
		name: "Corner Cafe",
		autoCategoryId: null,
		autoCategoryMode: "auto_learn",
		isHidden: true,
	},
	{
		id: "payee-costco",
		budgetId: "budget-1",
		name: "Costco",
		autoCategoryId: "cat-groceries",
		autoCategoryMode: "off",
		isHidden: false,
	},
];

const mockTags: TagSummary[] = [
	{
		id: "tag-tax",
		budgetId: "budget-1",
		name: "Tax",
		color: "purple",
		isArchived: false,
		sortOrder: 0,
		usageCount: 0,
		usage: { transactions: 0, splits: 0, scheduledTransactions: 0, total: 0 },
	},
	{
		id: "tag-biz",
		budgetId: "budget-1",
		name: "Business",
		color: "teal",
		isArchived: false,
		sortOrder: 1,
		usageCount: 0,
		usage: { transactions: 0, splits: 0, scheduledTransactions: 0, total: 0 },
	},
	{
		id: "tag-archived",
		budgetId: "budget-1",
		name: "Archived Old",
		color: "slate",
		isArchived: true,
		sortOrder: 2,
		usageCount: 1,
		usage: { transactions: 1, splits: 0, scheduledTransactions: 0, total: 1 },
	},
];

vi.mock("@/lib/hooks/use-payees", () => ({
	usePayees: () => ({ data: mockPayees }),
}));

vi.mock("@/lib/hooks/use-tags", () => ({
	useTags: () => ({ data: mockTags }),
}));

vi.mock("@/lib/hooks/use-transactions", () => ({
	useCreateTransaction: () => ({ mutate: createMutate, isPending: false }),
	useUpdateTransaction: () => ({ mutate: updateMutate, isPending: false }),
}));

const accounts: AccountSummary[] = [
	makeAccount({
		id: "acc-checking",
		name: "Checking",
		type: "checking",
		workingBalance: 200000,
		clearedBalance: 200000,
	}),
	makeAccount({
		id: "acc-savings",
		name: "Savings",
		type: "savings",
		sortOrder: 1,
		workingBalance: 500000,
		clearedBalance: 500000,
	}),
	makeAccount({
		id: "acc-brokerage",
		name: "Brokerage",
		type: "other_asset",
		onBudget: false,
		sortOrder: 2,
		workingBalance: 1000000,
		clearedBalance: 1000000,
	}),
];

const categoryDefaults = {
	sortOrder: 0,
	isHidden: false,
	assigned: 0,
	activity: 0,
	available: 0,
	rollover: 0,
	notes: null,
	linkedAccountId: null,
	cashOverspent: 0,
	creditOverspent: 0,
	plan: {
		target: null,
		targetProgress: null,
		targetSnoozed: false,
		scheduledOutflow: 0,
		scheduledCount: 0,
		funded: 0,
		needed: 0,
		status: "none" as const,
	},
};

const groups: GridGroup[] = [
	{
		id: "grp-1",
		name: "Everyday",
		kind: "expense",
		sortOrder: 0,
		isHidden: false,
		assigned: 0,
		activity: 0,
		available: 0,
		categories: [
			{ ...categoryDefaults, id: "cat-groceries", name: "Groceries" },
			{
				...categoryDefaults,
				id: "cat-dining",
				name: "Dining Out",
				sortOrder: 1,
			},
			{
				...categoryDefaults,
				id: "cat-investing",
				name: "Investing",
				sortOrder: 2,
			},
		],
	},
];

beforeEach(() => {
	createMutate.mockReset();
	updateMutate.mockReset();
});

describe("TransactionFormRow transfers and payee auto-categorization", () => {
	it("auto-fills category from payee.autoCategoryId when category is empty", async () => {
		await render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="create"
				onCancel={vi.fn()}
			/>,
		);

		const payeeInput = page.getByLabelText("Payee");
		await payeeInput.click();
		await payeeInput.fill("Trader");
		await page.getByRole("option", { name: /Trader Joe's/ }).click();

		await expect
			.element(page.getByLabelText("Category"))
			.toMatchTextContent("Groceries");

		// Supports math expressions in outflow input
		await page.getByLabelText("Outflow (USD)").fill("25 + 10.50");
		await page.getByRole("button", { name: "Save Transaction" }).click();

		expect(createMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: "acc-checking",
				payeeId: "payee-tj",
				categoryId: "cat-groceries",
				amount: -3550,
			}),
			expect.any(Object),
		);
	});

	it("leaves the category blank for a payee whose auto-categorization is Off", async () => {
		await render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="create"
				onCancel={vi.fn()}
			/>,
		);

		const payeeInput = page.getByLabelText("Payee");
		await payeeInput.click();
		await payeeInput.fill("Costco");
		const option = page.getByRole("option", { name: /Costco/ });
		await expect.element(option).not.toMatchTextContent("Groceries");
		await option.click();

		await expect
			.element(page.getByLabelText("Category"))
			.not.toMatchTextContent("Groceries");
		await page.getByLabelText("Outflow (USD)").fill("40");
		await page.getByRole("button", { name: "Save Transaction" }).click();

		expect(createMutate).toHaveBeenCalledWith(
			expect.objectContaining({ payeeId: "payee-costco", categoryId: null }),
			expect.any(Object),
		);
	});

	it("submits transferAccountId with disabled category for on-budget transfers and allows category for tracking transfers", async () => {
		await render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="create"
				onCancel={vi.fn()}
			/>,
		);

		// Toggle Transfer mode -> defaults to Savings (on-budget)
		await page.getByLabelText("Transfer").click();
		await expect.element(page.getByLabelText("Category")).toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "Split", exact: true }))
			.not.toBeInTheDocument();

		await page.getByLabelText("Outflow (USD)").fill("250.00");
		await page.getByRole("button", { name: "Save Transaction" }).click();

		expect(createMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: "acc-checking",
				transferAccountId: "acc-savings",
				categoryId: null,
				amount: -25000,
			}),
			expect.any(Object),
		);

		// Switch transfer destination to Tracking account -> Category becomes enabled
		createMutate.mockReset();
		await page.getByLabelText("Transfer account").click();
		await page.getByRole("option", { name: /Transfer : Brokerage/ }).click();

		await expect.element(page.getByLabelText("Category")).toBeEnabled();
		await page.getByLabelText("Category").click();
		await page.getByRole("option", { name: "Investing", exact: true }).click();
		await page.getByRole("button", { name: "Save Transaction" }).click();

		expect(createMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: "acc-checking",
				transferAccountId: "acc-brokerage",
				categoryId: "cat-investing",
				amount: -25000,
			}),
			expect.any(Object),
		);
	});

	it("preserves transfer category by omitting categoryId and transferAccountId on a memo-only edit", async () => {
		const categorizedTransfer: TransactionDto = {
			id: "tx-transfer-1",
			accountId: "acc-checking",
			accountName: "Checking",
			date: "2026-03-10",
			amount: -50000,
			payeeId: null,
			payeeName: "Transfer : Brokerage",
			categoryId: "cat-investing",
			categoryName: "Investing",
			memo: "Initial memo",
			originalStatement: null,
			cleared: false,
			reconciled: false,
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
			isHidden: false,
			transferTransactionId: "tx-transfer-2",
			scheduledTransactionId: null,
			importId: null,
			entryKind: "normal",
			tags: [],
			splits: [],
		};

		await render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="edit"
				transaction={categorizedTransfer}
				onCancel={vi.fn()}
			/>,
		);

		// Category remains enabled and displays existing category even when counterpart isn't loaded
		await expect.element(page.getByLabelText("Category")).toBeEnabled();
		await expect
			.element(page.getByLabelText("Category"))
			.toMatchTextContent("Investing");

		await page.getByLabelText("Memo").fill("Updated transfer memo");
		await page.getByRole("button", { name: "Save Changes" }).click();

		expect(updateMutate).toHaveBeenCalledTimes(1);
		const payload = updateMutate.mock.calls[0][0];
		expect(payload).toMatchObject({
			transactionId: "tx-transfer-1",
			memo: "Updated transfer memo",
		});
		expect("categoryId" in payload).toBe(false);
		expect("transferAccountId" in payload).toBe(false);
	});

	it("resolves initialTransferAccountId when counterpart is loaded and sends categoryId only if user changes it", async () => {
		const categorizedTransfer: TransactionDto = {
			id: "tx-transfer-3",
			accountId: "acc-checking",
			accountName: "Checking",
			date: "2026-03-10",
			amount: -50000,
			payeeId: null,
			payeeName: "Transfer : Brokerage",
			categoryId: "cat-investing",
			categoryName: "Investing",
			memo: "Monthly contribution",
			originalStatement: null,
			cleared: false,
			reconciled: false,
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
			isHidden: false,
			transferTransactionId: "tx-transfer-4",
			scheduledTransactionId: null,
			importId: null,
			entryKind: "normal",
			tags: [],
			splits: [],
		};

		await render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				initialTransferAccountId="acc-brokerage"
				mode="edit"
				transaction={categorizedTransfer}
				onCancel={vi.fn()}
			/>,
		);

		await expect
			.element(page.getByLabelText("Transfer account"))
			.toMatchTextContent("Transfer : Brokerage");
		await expect.element(page.getByLabelText("Category")).toBeEnabled();

		// Explicitly change category
		await page.getByLabelText("Category").click();
		await page.getByRole("option", { name: "Groceries", exact: true }).click();
		await page.getByRole("button", { name: "Save Changes" }).click();

		expect(updateMutate).toHaveBeenCalledTimes(1);
		const payload = updateMutate.mock.calls[0][0];
		expect(payload.categoryId).toBe("cat-groceries");
		expect("transferAccountId" in payload).toBe(false);
	});

	it("preserves needs_review when editing fields and sends reviewNote when edited", async () => {
		const needsReviewTx: TransactionDto = {
			id: "tx-review-1",
			accountId: "acc-checking",
			accountName: "Checking",
			date: "2026-03-12",
			amount: -4500,
			payeeId: "payee-coffee",
			payeeName: "Blue Bottle",
			categoryId: "cat-dining",
			categoryName: "Dining Out",
			memo: "Original memo",
			originalStatement: null,
			cleared: false,
			reconciled: false,
			reviewStatus: "needs_review",
			reviewerId: null,
			reviewNote: "Check receipt",
			isHidden: false,
			transferTransactionId: null,
			scheduledTransactionId: null,
			importId: "csv:1",
			entryKind: "normal",
			tags: [],
			splits: [],
		};

		await render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="edit"
				transaction={needsReviewTx}
				onCancel={vi.fn()}
			/>,
		);

		await page.getByLabelText("Memo").fill("Updated coffee memo");
		await page.getByLabelText("Review Note").fill("Split with work?");
		await page.getByRole("button", { name: "Save Changes" }).click();

		expect(updateMutate).toHaveBeenCalledTimes(1);
		const payload = updateMutate.mock.calls[0][0];
		expect(payload).toMatchObject({
			transactionId: "tx-review-1",
			memo: "Updated coffee memo",
			reviewNote: "Split with work?",
		});
		expect("reviewStatus" in payload).toBe(false);
	});

	it("renders mode-specific hide checkbox on normal entries and omits it on opening entries", async () => {
		const forecastCreate = await render(
			<TransactionFormRow
				budgetId="budget-1"
				budgetMode="forecast"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="create"
				onCancel={vi.fn()}
			/>,
		);

		await page.getByLabelText("Hide from budget & reports").click();
		await page.getByLabelText("Outflow (USD)").fill("42.00");
		await page.getByRole("button", { name: "Save Transaction" }).click();

		expect(createMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				amount: -4200,
				isHidden: true,
			}),
			expect.any(Object),
		);
		await forecastCreate.unmount();

		// Opening balance entry in edit mode omits hide toggle and never submits isHidden
		const openingEntry: TransactionDto = {
			id: "tx-opening",
			accountId: "acc-checking",
			accountName: "Checking",
			date: "2026-03-01",
			amount: 100000,
			payeeId: null,
			payeeName: "Starting Balance",
			categoryId: null,
			categoryName: null,
			memo: null,
			originalStatement: null,
			cleared: true,
			reconciled: false,
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
			isHidden: false,
			transferTransactionId: null,
			scheduledTransactionId: null,
			importId: null,
			entryKind: "opening",
			tags: [],
			splits: [],
		};

		await render(
			<TransactionFormRow
				budgetId="budget-1"
				budgetMode="zero_based"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="edit"
				transaction={openingEntry}
				onCancel={vi.fn()}
			/>,
		);

		await expect
			.element(page.getByLabelText("Hide from reports"))
			.not.toBeInTheDocument();
		await page.getByLabelText("Memo").fill("Opening note");
		await page.getByRole("button", { name: "Save Changes" }).click();

		expect(updateMutate).toHaveBeenCalledTimes(1);
		expect("isHidden" in updateMutate.mock.calls[0][0]).toBe(false);
	});

	it("displays Original Statement read-only alongside editable Payee in edit mode without sending it on update", async () => {
		const importedTx: TransactionDto = {
			id: "tx-imported-1",
			accountId: "acc-checking",
			accountName: "Checking",
			date: "2026-03-12",
			amount: -1999,
			payeeId: null,
			payeeName: "AMZN MKTP US*2K4H",
			categoryId: "cat-groceries",
			categoryName: "Groceries",
			memo: null,
			originalStatement: "AMZN MKTP US*2K4H",
			cleared: false,
			reconciled: false,
			reviewStatus: "needs_review",
			reviewerId: null,
			reviewNote: null,
			isHidden: false,
			transferTransactionId: null,
			scheduledTransactionId: null,
			importId: "ofx:123",
			entryKind: "normal",
			tags: [],
			splits: [],
		};

		const firstRender = await render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="edit"
				transaction={importedTx}
				onCancel={vi.fn()}
			/>,
		);

		const originalStmt = page.getByTestId("original-statement-readonly");
		await expect.element(originalStmt).toBeVisible();
		await expect.element(originalStmt).toMatchTextContent("Original Statement");
		await expect.element(originalStmt).toMatchTextContent("AMZN MKTP US*2K4H");

		// Payee remains editable and update omits originalStatement
		const payeeInput = page.getByLabelText("Payee");
		await expect.element(payeeInput).toBeEnabled();
		await payeeInput.fill("Amazon");
		await page.getByRole("button", { name: "Save Changes" }).click();

		expect(updateMutate).toHaveBeenCalledTimes(1);
		const payload = updateMutate.mock.calls[0][0];
		expect(payload).toMatchObject({
			transactionId: "tx-imported-1",
			payeeName: "Amazon",
		});
		expect("originalStatement" in payload).toBe(false);

		await firstRender.unmount();

		// When originalStatement is null, read-only display is omitted
		await render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="edit"
				transaction={{
					...importedTx,
					id: "tx-manual-1",
					originalStatement: null,
				}}
				onCancel={vi.fn()}
			/>,
		);

		await expect
			.element(page.getByTestId("original-statement-readonly"))
			.not.toBeInTheDocument();
	});

	it("attaches transaction and split-level tags while hiding archived tags in the picker", async () => {
		await render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="create"
				onCancel={vi.fn()}
			/>,
		);

		// Legacy Flag control is gone
		await expect
			.element(page.getByLabelText("Flag color"))
			.not.toBeInTheDocument();

		// Select transaction-level tags (archived tag is hidden from picker)
		await page.getByLabelText("Transaction tags").click();
		const txOptions = page.getByRole("listbox", {
			name: "Transaction tags options",
		});
		await expect
			.element(txOptions.getByRole("option", { name: "Archived Old" }))
			.not.toBeInTheDocument();
		await txOptions.getByRole("option", { name: "Tax" }).click();

		// Switch to Split mode and attach a split-level tag
		await page.getByLabelText("Outflow (USD)").fill("50.00");
		await page.getByRole("button", { name: "Split", exact: true }).click();
		await page.getByLabelText("Split 1 outflow").fill("30.00");
		await page.getByLabelText("Split 1 tags").click();
		await page
			.getByRole("listbox", { name: "Split 1 tags options" })
			.getByRole("option", { name: "Business" })
			.click();
		await page.getByLabelText("Split 2 outflow").fill("20.00");

		await page.getByRole("button", { name: "Save Transaction" }).click();

		expect(createMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				tagIds: ["tag-tax"],
				splits: [
					expect.objectContaining({
						amount: -3000,
						tagIds: ["tag-biz"],
					}),
					expect.objectContaining({
						amount: -2000,
						tagIds: [],
					}),
				],
			}),
			expect.any(Object),
		);
	});
});

describe("TransactionFormRow hidden payees", () => {
	function renderCreateForm() {
		return render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="create"
				onCancel={vi.fn()}
			/>,
		);
	}

	it("leaves hidden payees out of the suggestions", async () => {
		await renderCreateForm();

		const payeeInput = page.getByLabelText("Payee");
		await payeeInput.fill("e");
		const suggestions = page.getByRole("listbox", {
			name: "Payee suggestions",
		});
		await expect
			.element(suggestions.getByRole("option", { name: /Blue Bottle/ }))
			.toBeVisible();
		await expect
			.element(suggestions.getByRole("option", { name: /Corner Cafe/ }))
			.not.toBeInTheDocument();

		await payeeInput.fill("Corner");
		await expect
			.element(page.getByRole("option", { name: /Corner Cafe/ }))
			.not.toBeInTheDocument();
	});

	it("reuses a hidden payee when its exact name is typed in any case", async () => {
		await renderCreateForm();

		await page.getByLabelText("Payee").fill("corner CAFE");
		await page.getByLabelText("Outflow (USD)").fill("4.50");
		await page.getByRole("button", { name: "Save Transaction" }).click();

		expect(createMutate).toHaveBeenCalledTimes(1);
		expect(createMutate.mock.calls[0][0]).toMatchObject({
			payeeId: "payee-hidden",
			amount: -450,
		});
		expect(createMutate.mock.calls[0][0].payeeName).toBeUndefined();
	});

	it("omits reviewStatus on create so the Budget's ReviewPolicy decides autoFlagUncategorized", async () => {
		await renderCreateForm();

		await page.getByLabelText("Outflow (USD)").fill("18.25");
		await page.getByRole("button", { name: "Save Transaction" }).click();

		expect(createMutate).toHaveBeenCalledTimes(1);
		const payload = createMutate.mock.calls[0][0];
		expect(payload).toMatchObject({
			accountId: "acc-checking",
			amount: -1825,
			categoryId: null,
		});
		expect("reviewStatus" in payload).toBe(false);
	});
});

describe("TransactionFormRow transfer target labels", () => {
	async function renderWithTarget(target: AccountSummary) {
		await render(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={[accounts[0], target]}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="create"
				onCancel={vi.fn()}
			/>,
		);
	}

	it.each([
		{ type: "inv_brokerage", onBudget: false, suffix: " (Investment)" },
		{ type: "loan_mortgage", onBudget: false, suffix: " (Loan)" },
		{ type: "other_asset", onBudget: false, suffix: " (Tracking)" },
		{ type: "savings", onBudget: true, suffix: "" },
	] as const)(
		"labels a $type transfer target '$suffix' in the suggestions and account select",
		async ({ type, onBudget, suffix }) => {
			await renderWithTarget(
				makeAccount({ id: "acc-target", name: "Target", type, onBudget }),
			);
			const tag = suffix.replace(/[ ()]/g, "");

			await page.getByLabelText("Payee").click();
			const suggestion = page.getByRole("option", {
				name: /Transfer : Target/,
			});
			await expect
				.element(suggestion)
				.toHaveTextContent(`Transfer : Target${tag}`);
			await suggestion.click();

			await page.getByLabelText("Transfer account").click();
			await expect
				.element(page.getByRole("option", { name: /Transfer : Target/ }))
				.toHaveTextContent(`Transfer : Target${suffix}`);
		},
	);
});

describe("TransactionFormRow uncategorized label", () => {
	it.each([
		{ mode: "zero_based", label: "Ready to Assign" },
		{ mode: "forecast", label: "Uncategorized" },
	] as const)(
		"shows '$label' on the Category trigger and no-category option in $mode mode",
		async ({ mode, label }) => {
			await render(
				<TransactionFormRow
					budgetId="budget-1"
					budgetMode={mode}
					accounts={accounts}
					groups={groups}
					currency="USD"
					defaultAccountId="acc-checking"
					mode="create"
					onCancel={vi.fn()}
				/>,
			);

			const trigger = page.getByLabelText("Category");
			await expect.element(trigger).toMatchTextContent(label);

			await trigger.click();
			await expect
				.element(page.getByRole("option", { name: label, exact: true }))
				.toBeVisible();
		},
	);
});
