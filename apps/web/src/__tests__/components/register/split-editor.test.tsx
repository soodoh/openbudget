import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { TransactionFormRow } from "@/components/register/transaction-form-row";
import type { GridGroup } from "@/lib/contracts/budget";
import type {
	AccountSummary,
	PayeeSummary,
	TagSummary,
} from "@/lib/contracts/ledger";

const transactionPost = vi.fn();

function renderForm(form: ReactElement) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>{form}</QueryClientProvider>,
	);
}

const accounts: AccountSummary[] = [
	{
		id: "acc-checking",
		budgetId: "budget-1",
		name: "Checking",
		type: "checking",
		onBudget: true,
		closed: false,
		closedDate: null,
		notes: null,
		sortOrder: 0,
		workingBalance: 100000,
		clearedBalance: 100000,
		unclearedBalance: 0,
		linkedCategoryId: null,
	},
];

const marketPayee: PayeeSummary = {
	id: "payee-market",
	budgetId: "budget-1",
	name: "Market",
	autoCategoryId: null,
	autoCategoryMode: "auto_learn",
	isHidden: false,
};

const hiddenPayee: PayeeSummary = {
	...marketPayee,
	id: "payee-diner",
	name: "Old Diner",
	isHidden: true,
};

const tax: TagSummary = {
	id: "tag-tax",
	budgetId: "budget-1",
	name: "Tax",
	color: "purple",
	isArchived: false,
	sortOrder: 0,
	usageCount: 0,
	usage: { transactions: 0, splits: 0, scheduledTransactions: 0, total: 0 },
};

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
		sortOrder: 0,
		isHidden: false,
		assigned: 0,
		activity: 0,
		available: 0,
		categories: [
			{ ...categoryDefaults, id: "cat-groceries", name: "Groceries" },
			{
				...categoryDefaults,
				id: "cat-household",
				name: "Household",
				sortOrder: 1,
			},
		],
	},
];

beforeEach(() => {
	transactionPost.mockReset();
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (
			url === "/api/budgets/budget-1/transactions" &&
			init?.method === "POST"
		) {
			transactionPost(JSON.parse(String(init.body)));
			return Response.json({ id: "created" }, { status: 201 });
		}
		if (url === "/api/budgets/budget-1/tags") return Response.json([tax]);
		if (url === "/api/budgets/budget-1/payees")
			return Response.json([marketPayee, hiddenPayee]);
		throw new Error(`Unexpected request ${url}`);
	});
});

afterEach(() => vi.unstubAllGlobals());

function renderCreateForm(registerAccounts = accounts) {
	return renderForm(
		<TransactionFormRow
			budgetId="budget-1"
			accounts={registerAccounts}
			groups={groups}
			currency="USD"
			defaultAccountId="acc-checking"
			mode="create"
			onCancel={vi.fn()}
		/>,
	);
}

describe("SplitEditor validation inside TransactionFormRow", () => {
	it.each(["zero_based", "forecast"] as const)(
		"validates a new cross-boundary split in %s mode",
		async (budgetMode) => {
			const brokerage: AccountSummary = {
				...accounts[0],
				id: "acc-brokerage",
				name: "Brokerage",
				type: "other_asset",
				onBudget: false,
			};
			await renderForm(
				<TransactionFormRow
					budgetId="budget-1"
					budgetMode={budgetMode}
					accounts={[...accounts, brokerage]}
					groups={groups}
					currency="USD"
					defaultAccountId="acc-checking"
					mode="create"
					onCancel={vi.fn()}
				/>,
			);
			await page.getByLabelText("Outflow (USD)").fill("100.00");
			await page.getByRole("button", { name: "Split", exact: true }).click();
			await page.getByLabelText("Split 1 outflow").fill("40.00");
			await page.getByLabelText("Split 1 category").click();
			await page.getByRole("option", { name: "Groceries" }).click();
			await page.getByLabelText("Split 2 outflow").fill("60.00");
			await page.getByLabelText("Split 2 transfer account").click();
			await page.getByRole("option", { name: "Brokerage" }).click();
			const save = page.getByRole("button", { name: "Save Transaction" });
			if (budgetMode === "zero_based") {
				await expect.element(save).toBeDisabled();
				await expect
					.element(page.getByTestId("split-validation-error"))
					.toMatchTextContent("requires a category");
				await page.getByLabelText("Split 2 category").click();
				await page.getByRole("option", { name: "Household" }).click();
			}
			await expect.element(save).toBeEnabled();
			await save.click();
			await expect
				.poll(() => transactionPost.mock.calls[0]?.[0])
				.toMatchObject({
					splits: [
						expect.objectContaining({
							categoryId: "cat-groceries",
							amount: -4000,
						}),
						expect.objectContaining({
							transferAccountId: brokerage.id,
							amount: -6000,
							categoryId: budgetMode === "zero_based" ? "cat-household" : null,
						}),
					],
				});
		},
	);
	it("auto-distributes an outflow and saves with split details unchanged", async () => {
		const savings: AccountSummary = {
			...accounts[0],
			id: "acc-savings",
			name: "Savings",
			type: "savings",
		};
		await renderCreateForm([...accounts, savings]);

		await page.getByLabelText("Outflow (USD)").fill("1.03");
		await page.getByRole("button", { name: "Split", exact: true }).click();
		await page.getByRole("button", { name: "Add Split" }).click();
		await page.getByLabelText("Split 1 outflow").fill("0.51");
		await page.getByLabelText("Split 2 outflow").fill("0.30");
		await page.getByLabelText("Split 3 outflow").fill("0.19");
		await page.getByLabelText("Split 1 payee").click();
		await page.getByRole("option", { name: "Market" }).click();
		await page.getByLabelText("Split 1 category").click();
		await page.getByRole("option", { name: "Groceries" }).click();
		await page.getByLabelText("Split 1 tags").click();
		await page.getByRole("option", { name: "Tax" }).click();
		await page.getByLabelText("Split 1 memo").fill("Receipt");
		await page.getByLabelText("Split 2 transfer account").click();
		await page.getByRole("option", { name: "Savings" }).click();

		const distribute = page.getByRole("button", { name: "Auto-Distribute" });
		const save = page.getByRole("button", { name: "Save Transaction" });
		const remaining = page.getByTestId("split-remaining");
		await expect
			.element(remaining)
			.toHaveTextContent("Remaining to assign: -$0.03");
		await expect.element(save).toBeDisabled();
		await distribute.click();

		await expect
			.element(page.getByLabelText("Split 1 outflow"))
			.toHaveValue("0.52");
		await expect
			.element(page.getByLabelText("Split 2 outflow"))
			.toHaveValue("0.31");
		await expect
			.element(page.getByLabelText("Split 3 outflow"))
			.toHaveValue("0.20");
		await expect
			.element(remaining)
			.toHaveTextContent("Remaining to assign: $0.00");
		await expect.element(distribute).not.toBeInTheDocument();
		await expect.element(save).toBeEnabled();
		await save.click();

		await expect
			.poll(() => transactionPost.mock.calls[0]?.[0])
			.toMatchObject({
				amount: -103,
				splits: [
					{
						amount: -52,
						payeeId: marketPayee.id,
						categoryId: "cat-groceries",
						tagIds: [tax.id],
						memo: "Receipt",
					},
					{ amount: -31, transferAccountId: savings.id },
					{ amount: -20 },
				],
			});
	});

	it.each([
		["90071992547409.86", "90071992547409.86", "90071992547409.85"],
		["$90,071,992,547,409.91", "90071992547409.91", "90071992547409.90"],
	])(
		"preserves exact minor units with an inflow of %s",
		async (inflow, outflow, balancedOutflow) => {
			await renderCreateForm();
			await page.getByLabelText("Inflow (USD)").fill("0.01");
			await page.getByRole("button", { name: "Split", exact: true }).click();
			await page.getByLabelText("Split 1 inflow").fill(inflow);
			const outflowInput = page.getByLabelText("Split 2 outflow");
			await outflowInput.fill(outflow);
			const remaining = page.getByTestId("split-remaining");
			await expect
				.element(remaining)
				.toHaveTextContent("Remaining to assign: $0.01");
			await page.getByRole("button", { name: "Auto-Distribute" }).click();

			await expect.element(outflowInput).toHaveValue(balancedOutflow);
			await expect
				.element(remaining)
				.toHaveTextContent("Remaining to assign: $0.00");
			await expect
				.element(page.getByRole("button", { name: "Save Transaction" }))
				.toBeEnabled();
		},
	);

	it("offers Auto-Distribute only when parent and split amounts are valid", async () => {
		await renderCreateForm();
		const parentOutflow = page.getByLabelText("Outflow (USD)");
		const secondOutflow = page.getByLabelText("Split 2 outflow");
		const distribute = page.getByRole("button", { name: "Auto-Distribute" });
		await parentOutflow.fill("1.03");
		await page.getByRole("button", { name: "Split", exact: true }).click();
		await page.getByLabelText("Split 1 outflow").fill("0.51");
		await secondOutflow.fill("0.30+");
		await expect.element(distribute).not.toBeInTheDocument();
		await secondOutflow.fill("0.30");
		await expect.element(distribute).toBeVisible();
		await parentOutflow.fill("1.03+");
		await expect.element(distribute).not.toBeInTheDocument();
	});

	it("blocks submit when split sum mismatches parent amount and submits cleanly once balanced", async () => {
		const onSaved = vi.fn();
		await renderForm(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="create"
				onCancel={vi.fn()}
				onSaved={onSaved}
			/>,
		);

		// Enter $50.00 outflow on parent transaction
		await page.getByLabelText("Outflow (USD)").fill("50.00");

		// Switch to Split mode
		await page.getByRole("button", { name: "Split", exact: true }).click();
		await expect.element(page.getByTestId("split-editor")).toBeVisible();

		// Enter mismatched splits: $30.00 + $10.00 = $40.00 (remaining -$10.00)
		await page.getByLabelText("Split 1 outflow").fill("30.00");
		await page.getByLabelText("Split 2 outflow").fill("10.00");

		// Choose categories for splits
		await page.getByLabelText("Split 1 category").click();
		await page.getByRole("option", { name: "Groceries", exact: true }).click();
		await page.getByLabelText("Split 2 category").click();
		await page.getByRole("option", { name: "Household", exact: true }).click();

		await expect
			.element(page.getByTestId("split-remaining"))
			.toHaveTextContent("Remaining to assign: -$10.00");
		await expect
			.element(page.getByTestId("split-validation-error"))
			.toBeVisible();
		await expect
			.element(page.getByRole("button", { name: "Save Transaction" }))
			.toBeDisabled();
		expect(transactionPost).not.toHaveBeenCalled();

		// Balance Split 2 to $20.00 so total equals -$50.00
		await page.getByLabelText("Split 2 outflow").fill("20.00");
		await expect
			.element(page.getByTestId("split-remaining"))
			.toHaveTextContent("Remaining to assign: $0.00");
		await expect
			.element(page.getByTestId("split-validation-error"))
			.not.toBeInTheDocument();

		const saveBtn = page.getByRole("button", { name: "Save Transaction" });
		await expect.element(saveBtn).toBeEnabled();
		await saveBtn.click();

		await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
		expect(transactionPost).toHaveBeenCalledTimes(1);
		expect(transactionPost.mock.calls[0][0]).toMatchObject({
			accountId: "acc-checking",
			amount: -5000,
			categoryId: null,
			splits: [
				{
					categoryId: "cat-groceries",
					amount: -3000,
					memo: null,
					tagIds: [],
				},
				{
					categoryId: "cat-household",
					amount: -2000,
					memo: null,
					tagIds: [],
				},
			],
		});
	});
});

describe("SplitEditor hidden payees", () => {
	it("keeps a split's hidden payee shown and selectable but leaves it out of other splits' options", async () => {
		const splitLine = {
			transactionId: "tx-split",
			transferTransactionId: null,
			transferAccountId: null,
			categoryId: "cat-groceries",
			categoryName: "Groceries",
			memo: null,
			tags: [],
		};
		await renderForm(
			<TransactionFormRow
				budgetId="budget-1"
				accounts={accounts}
				groups={groups}
				currency="USD"
				defaultAccountId="acc-checking"
				mode="edit"
				transaction={{
					id: "tx-split",
					accountId: "acc-checking",
					accountName: "Checking",
					date: "2026-03-12",
					amount: -5000,
					payeeId: null,
					payeeName: null,
					categoryId: null,
					categoryName: null,
					memo: null,
					originalStatement: null,
					cleared: false,
					reconciled: false,
					reviewStatus: "reviewed",
					reviewerId: null,
					reviewNote: null,
					isHidden: false,
					transferTransactionId: null,
					scheduledTransactionId: null,
					importId: null,
					entryKind: "normal",
					tags: [],
					splits: [
						{
							...splitLine,
							id: "split-1",
							payeeId: hiddenPayee.id,
							amount: -3000,
						},
						{ ...splitLine, id: "split-2", payeeId: null, amount: -2000 },
					],
				}}
				onCancel={vi.fn()}
			/>,
		);

		const hiddenSplit = page.getByLabelText("Split 1 payee");
		await expect.element(hiddenSplit).toMatchTextContent("Old Diner");

		await page.getByLabelText("Split 2 payee").click();
		await expect
			.element(page.getByRole("option", { name: "Market" }))
			.toBeVisible();
		await expect
			.element(page.getByRole("option", { name: "Old Diner" }))
			.not.toBeInTheDocument();
		await page.getByRole("option", { name: "Market" }).click();
		await expect
			.element(page.getByLabelText("Split 2 payee"))
			.toMatchTextContent("Market");

		await hiddenSplit.click();
		await expect
			.element(page.getByRole("option", { name: "Old Diner" }))
			.toBeVisible();
	});
});
