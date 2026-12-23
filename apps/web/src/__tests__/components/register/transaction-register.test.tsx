import { QueryClientProvider } from "@tanstack/react-query";
import type * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { TransactionRegister } from "@/components/register/transaction-register";
import type { BudgetSummary, GridData } from "@/lib/contracts/budget";
import type {
	AccountBalanceSnapshotDto,
	AccountSummary,
	TagSummary,
	TransactionDto,
	TransactionListResponse,
} from "@/lib/contracts/ledger";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import { queryKeys } from "@/lib/contracts/query-keys";
import { AMOUNT_MASK } from "@/lib/hide-amounts";
import { makeAccount } from "../../account-fixture";
import { renderRegister } from "./register-harness";

const {
	bulkMutate,
	deleteMutate,
	updateMutate,
	updateAccountMutate,
	ledgerRequestMock,
	useAccountsMock,
	useBudgetGridMock,
	useBudgetsMock,
	useScheduledMock,
	useTagsMock,
} = vi.hoisted(() => ({
	bulkMutate: vi.fn(),
	deleteMutate: vi.fn(),
	updateMutate: vi.fn(),
	updateAccountMutate: vi.fn(),
	ledgerRequestMock: vi.fn(),
	useAccountsMock: vi.fn(),
	useBudgetGridMock: vi.fn(),
	useBudgetsMock: vi.fn(),
	useScheduledMock: vi.fn(),
	useTagsMock: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		children,
		className,
	}: {
		children: React.ReactNode;
		className?: string;
	}) => (
		<a href="#mock" className={className}>
			{children}
		</a>
	),
}));

const mockBudgets: BudgetSummary[] = [
	{
		id: "budget-1",
		name: "Household",
		currency: "USD",
		mode: "zero_based",
		timezone: "UTC",
		role: "owner",
	},
];

const mockAccounts: AccountSummary[] = [
	makeAccount({
		id: "acc-checking",
		name: "Main Checking",
		type: "checking",
		workingBalance: 95000,
		clearedBalance: 100000,
		unclearedBalance: -5000,
	}),
];

const mockTags: TagSummary[] = [
	{
		id: "tag-tax",
		budgetId: "budget-1",
		name: "Tax",
		color: "purple",
		isArchived: false,
		sortOrder: 0,
		usageCount: 2,
		usage: { transactions: 1, splits: 1, scheduledTransactions: 0, total: 2 },
	},
	{
		id: "tag-business",
		budgetId: "budget-1",
		name: "Business",
		color: "teal",
		isArchived: false,
		sortOrder: 1,
		usageCount: 1,
		usage: { transactions: 1, splits: 0, scheduledTransactions: 0, total: 1 },
	},
	{
		id: "tag-legacy",
		budgetId: "budget-1",
		name: "Legacy Flag",
		color: "blue",
		isArchived: true,
		sortOrder: 2,
		usageCount: 1,
		usage: { transactions: 1, splits: 0, scheduledTransactions: 0, total: 1 },
	},
];

const mockTransactions: TransactionDto[] = [
	{
		id: "tx-reconciled",
		accountId: "acc-checking",
		accountName: "Main Checking",
		date: "2026-03-01",
		amount: -12000,
		payeeId: "p-1",
		payeeName: "Electric Co",
		categoryId: "cat-util",
		categoryName: "Utilities",
		memo: "March bill",
		originalStatement: null,
		cleared: true,
		reconciled: true,
		reviewStatus: "reviewed",
		reviewerId: null,
		reviewNote: null,
		isHidden: false,
		transferTransactionId: null,
		scheduledTransactionId: null,
		importId: null,
		entryKind: "normal",
		tags: [
			{
				id: "tag-legacy",
				name: "Legacy Flag",
				color: "blue",
				isArchived: true,
			},
		],
		splits: [],
	},
	{
		id: "tx-open",
		accountId: "acc-checking",
		accountName: "Main Checking",
		date: "2026-03-05",
		amount: -5000,
		payeeId: "p-2",
		payeeName: "Coffee Shop",
		categoryId: "cat-util",
		categoryName: "Utilities",
		memo: "Latte",
		originalStatement: null,
		cleared: false,
		reconciled: false,
		reviewStatus: "needs_review",
		reviewerId: null,
		reviewNote: "Confirm split with partner",
		isHidden: false,
		transferTransactionId: null,
		scheduledTransactionId: null,
		importId: null,
		entryKind: "normal",
		tags: [{ id: "tag-tax", name: "Tax", color: "purple", isArchived: false }],
		splits: [],
	},
];

const mockGridData: GridData = {
	targetsSummary: null,
	currency: "USD",
	month: "2026-03",
	readyToAssign: 0,
	readyToAssignBreakdown: {
		inflows: 0,
		leftoverFromPriorMonth: 0,
		assignedThisMonth: 0,
		assignedInFuture: 0,
		priorCashOverspent: 0,
		stealingFromFuture: 0,
	},
	summary: {
		leftoverFromLastMonth: 0,
		totalAssigned: 0,
		totalActivity: 0,
		totalAvailable: 0,
		totalUnderfunded: 0,
	},
	groups: [
		{
			id: "grp-1",
			name: "Bills",
			kind: "expense",
			sortOrder: 0,
			isHidden: false,
			assigned: 0,
			activity: 0,
			available: 0,
			categories: [
				{
					id: "cat-util",
					name: "Utilities",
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
						status: "none",
					},
				},
			],
		},
	],
};

vi.mock("@/lib/hooks/use-accounts", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/hooks/use-accounts")>()),
	useAccounts: () => useAccountsMock(),
	useUpdateAccount: () => ({ mutate: updateAccountMutate, isPending: false }),
	useReconcilePreview: () => ({ data: undefined, isLoading: false }),
	useReconcileAccount: () => ({ mutate: vi.fn(), isPending: false }),
	ledgerRequest: (...args: unknown[]) => ledgerRequestMock(...args),
}));

vi.mock("@/lib/hooks/use-budget-grid", () => ({
	useBudgetGrid: () => useBudgetGridMock(),
}));

vi.mock("@/lib/hooks/use-budgets", () => ({
	useBudgets: () => useBudgetsMock(),
}));

vi.mock("@/lib/hooks/use-payees", () => ({
	usePayees: () => ({ data: [{ id: "p-2", name: "Coffee Shop" }] }),
}));

vi.mock("@/lib/hooks/use-tags", () => ({
	useTags: () => useTagsMock(),
}));

vi.mock("@/lib/hooks/use-scheduled-transactions", () => ({
	useScheduledTransactions: () => useScheduledMock(),
	useCreateScheduledTransaction: () => ({ mutate: vi.fn(), isPending: false }),
	useUpdateScheduledTransaction: () => ({ mutate: vi.fn(), isPending: false }),
	useDeleteScheduledTransaction: () => ({ mutate: vi.fn(), isPending: false }),
	usePostScheduledOccurrence: () => ({ mutate: vi.fn(), isPending: false }),
	useSkipScheduledOccurrence: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/lib/hooks/use-bank-sync", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/hooks/use-bank-sync")>()),
	usePendingTransactions: () => ({ data: [] }),
}));

vi.mock("@/lib/hooks/use-imports", () => ({
	useImportMappings: () => ({ data: [] }),
	useCreateImportMapping: () => ({ mutate: vi.fn(), isPending: false }),
	usePreviewImport: () => ({ mutate: vi.fn(), isPending: false }),
	useCommitImport: () => ({ mutate: vi.fn(), isPending: false }),
}));

const bulkActionFixture = vi.hoisted(() => ({ useRealHook: false }));

vi.mock("@/lib/hooks/use-transactions", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("@/lib/hooks/use-transactions")>();
	return {
		...actual,
		useCreateTransaction: () => ({ mutate: vi.fn(), isPending: false }),
		useUpdateTransaction: () => ({ mutate: updateMutate, isPending: false }),
		useDeleteTransaction: () => ({ mutate: deleteMutate, isPending: false }),
		useBulkTransactionAction: (budgetId: string) => {
			const useAction = bulkActionFixture.useRealHook
				? actual.useBulkTransactionAction
				: () => ({ mutate: bulkMutate, isPending: false });
			return useAction(budgetId);
		},
	};
});

const mockBalanceSnapshots: AccountBalanceSnapshotDto[] = [
	{
		id: "snap-1",
		accountId: "acc-home",
		date: "2026-02-28",
		balance: 46000000,
		source: "manual",
		createdAt: "2026-03-01T00:00:00.000Z",
		updatedAt: "2026-03-01T00:00:00.000Z",
	},
];

vi.mock("@/lib/hooks/use-account-balance-snapshots", () => ({
	useAccountBalanceSnapshots: () => ({
		data: mockBalanceSnapshots,
		isLoading: false,
		isError: false,
		error: null,
	}),
	useUpsertAccountBalanceSnapshot: () => ({
		mutate: vi.fn(),
		isPending: false,
	}),
	useDeleteAccountBalanceSnapshot: () => ({
		mutate: vi.fn(),
		isPending: false,
	}),
	useImportAccountBalanceSnapshotsCsv: () => ({
		mutate: vi.fn(),
		isPending: false,
	}),
}));

const zeroBasedBudget: BudgetSummary = {
	id: "budget-1",
	name: "Household Zero-Based",
	currency: "USD",
	mode: "zero_based",
	timezone: "UTC",
	role: "owner",
};

beforeEach(() => {
	bulkActionFixture.useRealHook = false;
	bulkMutate.mockReset();
	deleteMutate.mockReset();
	updateMutate.mockReset();
	updateAccountMutate.mockReset();
	ledgerRequestMock.mockReset();
	useAccountsMock.mockReturnValue({ data: mockAccounts, isLoading: false });
	useBudgetsMock.mockReturnValue({
		data: [zeroBasedBudget],
		isLoading: false,
	});
	useBudgetGridMock.mockReturnValue({
		data: mockGridData,
		isLoading: false,
		isError: false,
		error: null,
	});
	useBudgetsMock.mockReturnValue({ data: mockBudgets, isLoading: false });
	useScheduledMock.mockReturnValue({ data: [] });
	useTagsMock.mockReturnValue({ data: mockTags });
	ledgerRequestMock.mockResolvedValue({
		transactions: mockTransactions,
		nextCursor: null,
		hiddenCount: 0,
	} satisfies TransactionListResponse);
});

describe("TransactionRegister reconciled row protection, currency gating, pagination, closed-account guards, and Review Queue controls", () => {
	it("shows lock indicator and disables unclear & delete on reconciled rows while locking structural fields in edit mode", async () => {
		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		await expect
			.element(page.getByTestId("cleared-balance"))
			.toHaveTextContent("$1,000.00");
		await expect
			.element(page.getByTestId("uncleared-balance"))
			.toHaveTextContent("-$50.00");
		await expect
			.element(page.getByTestId("working-balance"))
			.toHaveTextContent("$950.00");

		const lockBtn = page.getByTestId("reconciled-lock-tx-reconciled");
		await expect.element(lockBtn).toBeVisible();
		await expect.element(lockBtn).toBeDisabled();

		await expect
			.element(page.getByLabelText("Delete transaction Electric Co"))
			.toBeDisabled();

		await expect
			.element(page.getByLabelText("Delete transaction Coffee Shop"))
			.toBeEnabled();

		await page.getByLabelText("Edit transaction Electric Co").click();
		await expect
			.element(page.getByTestId("edit-transaction-form"))
			.toBeVisible();
		await expect.element(page.getByLabelText("Date")).toBeDisabled();
		await expect.element(page.getByLabelText("Outflow (USD)")).toBeDisabled();
		await expect.element(page.getByLabelText("Memo")).toBeEnabled();

		await page.getByLabelText("Memo").fill("Updated memo");
		await page.getByRole("button", { name: "Save Changes" }).click();

		expect(updateMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				transactionId: "tx-reconciled",
				memo: "Updated memo",
			}),
			expect.any(Object),
		);
		const submittedPayload = updateMutate.mock.calls[0][0];
		expect(submittedPayload.amount).toBeUndefined();
		expect(submittedPayload.cleared).toBeUndefined();
		expect(submittedPayload.date).toBeUndefined();
	});

	it.each([
		{
			entryPoint: "row",
			amount: 6000,
			direction: "inflow",
			splitPosition: 2,
			splitCount: 2,
		},
		{
			entryPoint: "row",
			amount: -6000,
			direction: "outflow",
			splitPosition: 1,
			splitCount: 2,
		},
		{
			entryPoint: "bulk",
			amount: 6000,
			direction: "inflow",
			splitPosition: 1,
			splitCount: 1,
		},
	])(
		"identifies the $direction split line before a $entryPoint delete and does nothing on cancel",
		async ({ entryPoint, amount, direction, splitPosition, splitCount }) => {
			const single = entryPoint === "row";
			const deletesParent = splitCount === 1;
			const counterpart: TransactionDto = {
				...mockTransactions[1],
				id: "tx-counterpart",
				payeeName: "Transfer: Checking",
				accountName: "Savings",
				amount,
				transferTransactionId: "tx-parent",
				splitTransferParent: {
					id: "tx-parent",
					accountId: "acc-parent",
					accountName: "Checking",
					date: "2026-03-05",
					splitId: "split-savings",
					splitMemo: "Emergency fund",
					splitPosition,
					splitCount,
				},
			};
			ledgerRequestMock.mockResolvedValue({
				transactions: [counterpart],
				nextCursor: null,
				hiddenCount: 0,
			});
			await renderRegister({ budgetId: "budget-1", accountId: "acc-checking" })
				.renderResult;
			if (!single)
				await page
					.getByLabelText("Select transaction Transfer: Checking")
					.click();
			const deleteButton = page.getByRole("button", {
				name: single ? "Delete transaction Transfer: Checking" : "Delete",
				exact: true,
			});
			await deleteButton.click();
			const dialog = page.getByRole("dialog");
			const warning = dialog.getByRole("listitem");
			await expect.element(warning).toBeVisible();
			expect(warning.element().textContent).toContain(
				`split line ${splitPosition}: $60.00 ${direction} in Savings (Emergency fund)`,
			);
			expect(warning.element().textContent).toContain(
				"parent split in Checking on 2026-03-05",
			);
			await expect
				.element(dialog.getByRole("link", { name: "Open parent split" }))
				.toBeVisible();
			if (deletesParent)
				expect(warning.element().textContent).toContain("also be deleted");
			await dialog.getByRole("button", { name: "Cancel" }).click();
			await expect.element(dialog).not.toBeInTheDocument();
			expect(deleteMutate).not.toHaveBeenCalled();
			expect(bulkMutate).not.toHaveBeenCalled();

			await deleteButton.click();
			await dialog.getByRole("button", { name: "Confirm Delete" }).click();
			const confirmedSplitRemovals = [
				{
					splitId: "split-savings",
					amount: -amount,
					deletesParent,
					parentAccountId: "acc-parent",
					parentDate: "2026-03-05",
				},
			];
			if (single) {
				expect(deleteMutate).toHaveBeenCalledWith(
					{ transactionId: counterpart.id, confirmedSplitRemovals },
					expect.anything(),
				);
			} else {
				expect(bulkMutate).toHaveBeenCalledWith(
					{
						action: "delete",
						transactionIds: [counterpart.id],
						confirmedSplitRemovals,
					},
					expect.anything(),
				);
			}
		},
	);

	it("shows the copies and clears the selection when duplication refreshes the Register", async () => {
		bulkActionFixture.useRealHook = true;
		let listedRows = mockTransactions;
		ledgerRequestMock.mockImplementation(async (_url, method) => {
			if (method === "POST") {
				// The newer page no longer includes one of the selected originals.
				listedRows = [
					...mockTransactions.slice(0, 2).map((row) => ({
						...row,
						id: `copy-${row.id}`,
						date: "2026-03-06",
						cleared: false,
						reconciled: false,
						reviewStatus: "needs_review" as const,
					})),
					mockTransactions[1],
				];
				return { ok: true, count: 2 };
			}
			return {
				transactions: listedRows,
				nextCursor: null,
				hiddenCount: 0,
			} satisfies TransactionListResponse;
		});
		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;
		const duplicate = page.getByRole("button", {
			name: "Duplicate",
			exact: true,
		});
		await expect.element(duplicate).not.toBeInTheDocument();
		await page.getByLabelText("Select transaction Coffee Shop").click();
		await page.getByLabelText("Select transaction Electric Co").click();
		await duplicate.click();
		const needsReviewBadge = (id: string) =>
			page.getByTestId(`review-status-badge-${id}`);
		await expect
			.element(needsReviewBadge("copy-tx-reconciled"))
			.toHaveTextContent("Needs Review");
		await expect
			.element(needsReviewBadge("copy-tx-open"))
			.toHaveTextContent("Needs Review");
		await expect
			.element(needsReviewBadge("tx-reconciled"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByTestId("bulk-action-bar"))
			.not.toBeInTheDocument();
		const posts = ledgerRequestMock.mock.calls.filter(
			([, method]) => method === "POST",
		);
		expect(posts).toEqual([
			[
				"/api/budgets/budget-1/transactions/bulk",
				"POST",
				{ action: "duplicate", transactionIds: ["tx-reconciled", "tx-open"] },
			],
		]);
	});

	it("previews the whole move, requires confirmation, and clears selection only after the move succeeds", async () => {
		bulkActionFixture.useRealHook = true;
		const checking = mockAccounts[0];
		useAccountsMock.mockReturnValue({
			data: [
				checking,
				{ ...checking, id: "acc-savings", name: "Savings" },
				{ ...checking, id: "acc-reserve", name: "Reserve" },
				{ ...checking, id: "acc-closed", name: "Closed Account", closed: true },
			],
			isLoading: false,
		});
		const unchanged = {
			...mockTransactions[1],
			id: "tx-unselected",
			payeeName: "Unselected Store",
		};
		let listedRows = [
			{ ...mockTransactions[0], reconciliationVersion: 1 },
			{ ...mockTransactions[1], transferTransactionId: "tx-savings-leg" },
			unchanged,
		];
		ledgerRequestMock.mockImplementation(async (_url, method, input) => {
			if (method === "POST") {
				if (input.destinationAccountId === "acc-savings")
					throw new Error("Transfer accounts must be distinct");
				listedRows = [unchanged];
				return { ok: true, count: 2 };
			}
			return {
				transactions: listedRows,
				nextCursor: null,
				hiddenCount: 0,
			} satisfies TransactionListResponse;
		});
		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;
		const toolbar = page.getByTestId("bulk-action-bar");
		const move = toolbar.getByRole("button", { name: "Move to Account" });
		const dialog = page.getByRole("dialog", { name: "Move to Account" });
		const destination = dialog.getByRole("combobox", {
			name: "Destination account",
		});
		const acknowledge = dialog.getByRole("checkbox", {
			name: /move reconciled transactions/i,
		});
		const submit = dialog.getByRole("button", { name: "Move Transactions" });
		const posts = () =>
			ledgerRequestMock.mock.calls.filter(([, method]) => method === "POST");
		const electric = page.getByLabelText("Select transaction Electric Co");
		const coffee = page.getByLabelText("Select transaction Coffee Shop");
		await electric.click();
		await coffee.click();
		await move.click();
		await expect.element(dialog).toMatchTextContent("2 selected transactions");
		await expect.element(submit).toBeDisabled();
		await destination.click();
		await expect
			.element(page.getByRole("option", { name: "Main Checking" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("option", { name: "Closed Account" }))
			.not.toBeInTheDocument();
		await page.getByRole("option", { name: "Savings" }).click();
		await expect.element(submit).toBeDisabled();
		await acknowledge.click();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		await expect.element(toolbar).toMatchTextContent("2 selected");
		expect(posts()).toEqual([]);

		await move.click();
		await destination.click();
		await page.getByRole("option", { name: "Savings" }).click();
		await acknowledge.click();
		await submit.click();
		await expect
			.element(dialog.getByRole("alert"))
			.toHaveTextContent("Transfer accounts must be distinct");
		await expect.element(electric).toBeInTheDocument();
		await expect.element(coffee).toBeInTheDocument();
		await destination.click();
		await page.getByRole("option", { name: "Reserve" }).click();
		await expect.element(submit).toBeDisabled();
		await acknowledge.click();
		await submit.click();
		await expect.element(dialog).not.toBeInTheDocument();
		await expect.element(electric).not.toBeInTheDocument();
		await expect.element(coffee).not.toBeInTheDocument();
		await expect
			.element(page.getByLabelText("Select transaction Unselected Store"))
			.not.toBeChecked();
		await expect.element(toolbar).not.toBeInTheDocument();
		expect(posts()).toEqual(
			["acc-savings", "acc-reserve"].map((destinationAccountId) => [
				"/api/budgets/budget-1/transactions/bulk",
				"POST",
				{
					action: "move_to_account",
					destinationAccountId,
					transactionIds: ["tx-reconciled", "tx-open"],
					confirmedReconciledMoves: [
						{
							transactionId: "tx-reconciled",
							sourceAccountId: "acc-checking",
							version: 1,
						},
					],
				},
			]),
		);
	});

	it("explains why an oversized selection cannot be duplicated", async () => {
		ledgerRequestMock.mockResolvedValue({
			transactions: Array.from({ length: 401 }, (_, index) => ({
				...mockTransactions[1],
				id: String(index),
			})),
			nextCursor: null,
			hiddenCount: 0,
		} satisfies TransactionListResponse);
		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;
		await page.getByLabelText("Select all visible transactions").click();
		await expect
			.element(page.getByRole("button", { name: "Duplicate", exact: true }))
			.toBeDisabled();
		await expect
			.element(page.getByText("Select at most 400 transactions to duplicate."))
			.toBeVisible();
		expect(bulkMutate).not.toHaveBeenCalled();
	});

	it("can cancel, set, or explicitly clear memos for the selected Register rows", async () => {
		bulkMutate.mockImplementation((_input, opts) => opts.onSuccess());
		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;
		const coffee = page.getByLabelText("Select transaction Coffee Shop");
		const electric = page.getByLabelText("Select transaction Electric Co");
		const toolbar = page.getByTestId("bulk-action-bar");
		const editMemo = toolbar.getByRole("button", { name: "Edit Memo" });
		const dialog = page.getByRole("dialog", { name: "Edit Memo" });
		const memo = dialog.getByRole("textbox", { name: "Memo" });
		const save = dialog.getByRole("button", { name: "Save Memo" });

		await coffee.click();
		await electric.click();
		await editMemo.click();
		await expect.element(dialog).toMatchTextContent("2 selected transactions");
		await expect.element(save).toBeDisabled();
		await memo.fill("Discard this draft");
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(bulkMutate).not.toHaveBeenCalled();
		await expect.element(toolbar).toMatchTextContent("2 selected");

		await editMemo.click();
		await expect.element(memo).toHaveValue("");
		await memo.fill("Shared memo");
		await save.click();
		await expect.element(toolbar).not.toBeInTheDocument();
		expect(bulkMutate).toHaveBeenNthCalledWith(
			1,
			{
				action: "set_memo",
				transactionIds: expect.arrayContaining(["tx-open", "tx-reconciled"]),
				memo: "Shared memo",
			},
			expect.any(Object),
		);
		expect(bulkMutate.mock.calls[0][0].transactionIds).toHaveLength(2);

		await coffee.click();
		await editMemo.click();
		await dialog.getByRole("button", { name: "Clear Memo" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(bulkMutate).toHaveBeenNthCalledWith(
			2,
			{ action: "set_memo", transactionIds: ["tx-open"], memo: null },
			expect.any(Object),
		);
	});

	it("dismisses the bulk memo draft if a refresh removes a selected row", async () => {
		const { queryClient, renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;
		await page.getByLabelText("Select transaction Coffee Shop").click();
		await page.getByLabelText("Select transaction Electric Co").click();
		const toolbar = page.getByTestId("bulk-action-bar");
		const editMemo = toolbar.getByRole("button", { name: "Edit Memo" });
		const dialog = page.getByRole("dialog", { name: "Edit Memo" });
		const memo = dialog.getByRole("textbox", { name: "Memo" });
		await editMemo.click();
		await memo.fill("Imminent replacement");

		ledgerRequestMock.mockResolvedValue({
			transactions: mockTransactions.filter(
				(row) => row.id !== "tx-reconciled",
			),
			nextCursor: null,
			hiddenCount: 0,
		} satisfies TransactionListResponse);
		await queryClient.invalidateQueries({
			queryKey: queryKeys.transactions("budget-1"),
		});
		await expect
			.element(page.getByLabelText("Select transaction Electric Co"))
			.not.toBeInTheDocument();
		await expect.element(dialog).not.toBeInTheDocument();
		await expect.element(toolbar).toMatchTextContent("1 selected");
		expect(bulkMutate).not.toHaveBeenCalled();

		await editMemo.click();
		await expect.element(memo).toHaveValue("");
		await memo.fill("Coffee only");
		await dialog.getByRole("button", { name: "Save Memo" }).click();
		expect(bulkMutate).toHaveBeenCalledExactlyOnceWith(
			{ action: "set_memo", transactionIds: ["tx-open"], memo: "Coffee only" },
			expect.any(Object),
		);
	});

	it("displays server 409 error banner when bulk action is rejected", async () => {
		bulkMutate.mockImplementation((_input, opts) => {
			opts?.onError?.(new Error("Cannot delete a reconciled transaction"));
		});

		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		await page.getByLabelText("Select transaction Electric Co").click();
		await expect.element(page.getByTestId("bulk-action-bar")).toBeVisible();

		await page.getByRole("button", { name: "Delete", exact: true }).click();
		await page
			.getByRole("button", { name: "Confirm Delete", exact: true })
			.click();

		await expect.element(page.getByTestId("bulk-action-error")).toBeVisible();
		await expect
			.element(page.getByTestId("bulk-action-error"))
			.toMatchTextContent("Cannot delete a reconciled transaction");
	});

	it("shows loading skeleton while grid currency is loading and error alert if currency fails instead of falling back to USD", async () => {
		useBudgetGridMock.mockReturnValue({
			data: undefined,
			isLoading: true,
			isError: false,
			error: null,
		});

		const loadingRender = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		const loadingScreen = await loadingRender.renderResult;

		await expect.element(page.getByTestId("register-loading")).toBeVisible();
		await expect
			.element(page.getByTestId("transaction-register"))
			.not.toBeInTheDocument();

		await loadingScreen.unmount();

		useBudgetGridMock.mockReturnValue({
			data: undefined,
			isLoading: false,
			isError: true,
			error: new Error("Grid service down"),
		});

		const errorRender = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await errorRender.renderResult;

		await expect
			.element(page.getByTestId("register-currency-error"))
			.toMatchTextContent("Grid service down");
		await expect
			.element(page.getByTestId("transaction-register"))
			.not.toBeInTheDocument();
	});

	it("refetches page 2 transactions via useInfiniteQuery when transaction queries invalidate", async () => {
		let page2Memo = "Stale memo";
		ledgerRequestMock.mockImplementation((url: string) => {
			if (url.includes("cursor=cursor-2")) {
				return Promise.resolve({
					transactions: [
						{
							...mockTransactions[1],
							id: "tx-page-2",
							payeeName: "Page Two Store",
							memo: page2Memo,
						},
					],
					nextCursor: null,
					hiddenCount: 0,
				} satisfies TransactionListResponse);
			}
			return Promise.resolve({
				transactions: [mockTransactions[0]],
				nextCursor: "cursor-2",
				hiddenCount: 0,
			} satisfies TransactionListResponse);
		});

		const { queryClient, renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		await page.getByRole("button", { name: "Load More" }).click();
		await expect.element(page.getByText("Page Two Store")).toBeVisible();
		await expect.element(page.getByText("Stale memo")).toBeVisible();

		// Simulate write updating page 2 row and invalidating transactions
		page2Memo = "Fresh memo after write";
		await queryClient.invalidateQueries({
			queryKey: queryKeys.transactions("budget-1"),
		});

		await expect
			.element(page.getByText("Fresh memo after write"))
			.toBeVisible();
	});

	it("displays inline reviewNote, filters by Needs Review, toggles reviewStatus per row and in bulk, and hides toggle on opening/adjustment rows", async () => {
		const openingTx: TransactionDto = {
			...mockTransactions[0],
			id: "tx-opening",
			payeeName: "Starting Balance",
			reconciled: false,
			entryKind: "opening",
			reviewStatus: "reviewed",
			reviewNote: null,
		};
		ledgerRequestMock.mockResolvedValue({
			transactions: [...mockTransactions, openingTx],
			nextCursor: null,
			hiddenCount: 0,
		} satisfies TransactionListResponse);

		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		// Inline reviewNote is visible when present and absent when null
		await expect
			.element(page.getByTestId("review-note-tx-open"))
			.toMatchTextContent("Confirm split with partner");
		await expect
			.element(page.getByTestId("review-note-tx-reconciled"))
			.not.toBeInTheDocument();

		// Needs Review status badge visible on needs_review row
		await expect
			.element(page.getByTestId("review-status-badge-tx-open"))
			.toHaveTextContent("Needs Review");

		// Opening entry has no review status toggle button
		await expect
			.element(page.getByTestId("review-toggle-tx-opening"))
			.not.toBeInTheDocument();

		// Mark needs_review row as reviewed
		await page
			.getByLabelText("Mark transaction Coffee Shop as reviewed")
			.click();
		expect(updateMutate).toHaveBeenCalledWith(
			{ transactionId: "tx-open", reviewStatus: "reviewed" },
			expect.any(Object),
		);

		// Flag reviewed row as needs_review
		await page
			.getByLabelText("Flag transaction Electric Co as needs review")
			.click();
		expect(updateMutate).toHaveBeenCalledWith(
			{ transactionId: "tx-reconciled", reviewStatus: "needs_review" },
			expect.any(Object),
		);

		// Quick filter pill: Needs Review replaces Unapproved and queries reviewStatus=needs_review
		await expect
			.element(page.getByRole("button", { name: "Unapproved", exact: true }))
			.not.toBeInTheDocument();
		ledgerRequestMock.mockClear();
		await page
			.getByRole("group", { name: "Quick status filters" })
			.getByRole("button", { name: "Needs Review", exact: true })
			.click();
		expect(ledgerRequestMock).toHaveBeenCalledWith(
			expect.stringContaining("reviewStatus=needs_review"),
		);

		// Bulk Needs Review and Bulk Mark Reviewed
		await page.getByLabelText("Select transaction Coffee Shop").click();
		await page
			.getByTestId("bulk-action-bar")
			.getByRole("button", { name: "Needs Review", exact: true })
			.click();
		expect(bulkMutate).toHaveBeenCalledWith(
			{
				transactionIds: ["tx-open"],
				action: "set_review_status",
				reviewStatus: "needs_review",
			},
			expect.any(Object),
		);

		bulkMutate.mockReset();
		await page
			.getByTestId("bulk-action-bar")
			.getByRole("button", { name: "Mark Reviewed", exact: true })
			.click();
		expect(bulkMutate).toHaveBeenCalledWith(
			{
				transactionIds: ["tx-open"],
				action: "set_review_status",
				reviewStatus: "reviewed",
			},
			expect.any(Object),
		);
	});

	it("keeps Viewer members strictly read-only while preserving Needs Review filter and inline reviewNote visibility", async () => {
		useBudgetsMock.mockReturnValue({
			data: [{ ...mockBudgets[0], role: "viewer" }],
			isLoading: false,
		});

		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		// Inline note & Needs Review badge & filter still visible
		await expect
			.element(page.getByTestId("review-status-badge-tx-open"))
			.toHaveTextContent("Needs Review");
		await expect
			.element(page.getByTestId("review-note-tx-open"))
			.toMatchTextContent("Confirm split with partner");

		// Review toggles, add/import/reconcile/edit/delete, and selection are disabled for viewers
		await expect
			.element(page.getByLabelText("Mark transaction Coffee Shop as reviewed"))
			.toBeDisabled();
		await expect
			.element(
				page.getByLabelText("Flag transaction Electric Co as needs review"),
			)
			.toBeDisabled();
		await expect
			.element(page.getByLabelText("Select transaction Coffee Shop"))
			.toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "Edit Memo" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Move to Account" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Duplicate", exact: true }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByLabelText("Edit transaction Coffee Shop"))
			.toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "Add Transaction" }))
			.toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "Auto-Distribute" }))
			.not.toBeInTheDocument();
	});

	it("enforces closed-account guards on schedules and bulk selection", async () => {
		const closedAccount: AccountSummary = makeAccount({
			id: "acc-closed",
			name: "Old Closed Card",
			type: "credit_card",
			closed: true,
			sortOrder: 1,
		});

		const closedTx: TransactionDto = {
			...mockTransactions[1],
			id: "tx-closed-acc",
			accountId: "acc-closed",
			accountName: "Old Closed Card",
			payeeName: "Closed Merchant",
		};

		const schedules: ScheduledTransactionDto[] = [
			{
				id: "sched-open",
				accountId: "acc-checking",
				accountName: "Main Checking",
				transferAccountId: null,
				transferAccountName: null,
				frequency: "monthly",
				intervalDays: null,
				nextDate: "2026-04-01",
				endDate: null,
				anchorDay: 1,
				autoPost: true,
				status: "active",
				amount: -10000,
				payeeId: null,
				payeeName: "Rent",
				categoryId: "cat-util",
				categoryName: "Utilities",
				memo: null,
				tags: [],
				splits: [],
			},
			{
				id: "sched-closed",
				accountId: "acc-closed",
				accountName: "Old Closed Card",
				transferAccountId: null,
				transferAccountName: null,
				frequency: "monthly",
				intervalDays: null,
				nextDate: "2026-04-01",
				endDate: null,
				anchorDay: 1,
				autoPost: true,
				status: "active",
				amount: -2500,
				payeeId: null,
				payeeName: "Old Gym",
				categoryId: "cat-util",
				categoryName: "Utilities",
				memo: null,
				tags: [],
				splits: [],
			},
		];

		useAccountsMock.mockReturnValue({
			data: [mockAccounts[0], closedAccount],
			isLoading: false,
		});
		useScheduledMock.mockReturnValue({ data: schedules });
		ledgerRequestMock.mockResolvedValue({
			transactions: [mockTransactions[1], closedTx],
			nextCursor: null,
			hiddenCount: 0,
		} satisfies TransactionListResponse);

		// 1) All Accounts view: closed-account row checkbox disabled & skipped by Select All; closed schedule Enter Now disabled & closed account excluded from dropdown
		const allView = renderRegister({ budgetId: "budget-1" });
		const allViewScreen = await allView.renderResult;

		await expect
			.element(page.getByLabelText("Select transaction Closed Merchant"))
			.toBeDisabled();
		await page.getByLabelText("Select all visible transactions").click();
		await expect
			.element(page.getByTestId("bulk-action-bar"))
			.toMatchTextContent("1 selected");

		// Open Scheduled Transactions drawer
		await page
			.getByRole("button", { name: /Scheduled Transactions \(2\)/ })
			.click();
		await expect
			.element(
				page
					.getByTestId("scheduled-row-sched-closed")
					.getByRole("button", { name: "Enter Now" }),
			)
			.toBeDisabled();
		await expect
			.element(
				page
					.getByTestId("scheduled-row-sched-open")
					.getByRole("button", { name: "Enter Now" }),
			)
			.toBeEnabled();

		// Open Add Scheduled dialog and confirm closed account is excluded from dropdown
		await page.getByRole("button", { name: "Add Scheduled" }).click();
		await page.getByLabelText("Scheduled account").click();
		await expect
			.element(page.getByRole("option", { name: "Main Checking" }))
			.toBeVisible();
		await expect
			.element(page.getByRole("option", { name: "Old Closed Card" }))
			.not.toBeInTheDocument();
		await page.getByRole("button", { name: "Cancel" }).click();

		await allViewScreen.unmount();

		// 2) Closed account register view: "Add Scheduled" button is disabled
		const closedView = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-closed",
		});
		await closedView.renderResult;

		await expect
			.element(
				page
					.getByTestId("scheduled-transactions-section")
					.getByRole("button", { name: "Add Scheduled" }),
			)
			.toBeDisabled();
	});

	it("tucks hidden rows behind mode-specific chip, toggles visibility, and enforces Zero-Based vs Forecast copy", async () => {
		const hiddenTx: TransactionDto = {
			...mockTransactions[1],
			id: "tx-hidden-1",
			payeeName: "Internal Reimbursement",
			amount: -7500,
			isHidden: true,
		};
		const hiddenTx2: TransactionDto = {
			...mockTransactions[1],
			id: "tx-hidden-2",
			payeeName: "Pass-through Expense",
			amount: -3500,
			isHidden: true,
		};

		ledgerRequestMock.mockImplementation((url: string) => {
			const query = new URL(url, "http://localhost").searchParams;
			const isHiddenParam = query.get("isHidden");
			if (isHiddenParam === "false") {
				return Promise.resolve({
					transactions: [mockTransactions[1]],
					nextCursor: null,
					hiddenCount: 2,
				} satisfies TransactionListResponse);
			}
			return Promise.resolve({
				transactions: [mockTransactions[1], hiddenTx, hiddenTx2],
				nextCursor: null,
				hiddenCount: 2,
			} satisfies TransactionListResponse);
		});

		// 1) Zero-Based Mode: "2 hidden from reports — Show" and "Hide from reports" copy
		const zbView = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		const zbScreen = await zbView.renderResult;

		const zbChip = page.getByTestId("hidden-transactions-chip");
		await expect.element(zbChip).toBeVisible();
		await expect
			.element(zbChip)
			.toMatchTextContent("2 hidden from reports — Show");
		await expect
			.element(page.getByText("Internal Reimbursement"))
			.not.toBeInTheDocument();

		// Row action uses Zero-Based copy "Hide from reports"
		await page.getByLabelText("Hide from reports: Coffee Shop").click();
		expect(updateMutate).toHaveBeenCalledWith(
			{ transactionId: "tx-open", isHidden: true },
			expect.any(Object),
		);

		// Toggle chip to reveal hidden rows with Zero-Based hidden badge
		await zbChip.click();
		await expect
			.element(zbChip)
			.toMatchTextContent("2 hidden from reports — Hide");
		await expect
			.element(page.getByText("Internal Reimbursement"))
			.toBeVisible();
		await expect
			.element(page.getByTestId("hidden-badge-tx-hidden-1"))
			.toMatchTextContent("Hidden from reports");

		// Clicking chip again tucks hidden rows away
		await zbChip.click();
		await expect
			.element(page.getByText("Internal Reimbursement"))
			.not.toBeInTheDocument();

		await zbScreen.unmount();

		// 2) Forecast Mode: "2 hidden — Show" and "Hide from budget & reports" copy + bulk hide
		updateMutate.mockReset();
		bulkMutate.mockReset();
		useBudgetsMock.mockReturnValue({
			data: [{ ...zeroBasedBudget, mode: "forecast" }],
			isLoading: false,
		});

		const forecastView = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await forecastView.renderResult;

		const forecastChip = page.getByTestId("hidden-transactions-chip");
		await expect.element(forecastChip).toMatchTextContent("2 hidden — Show");
		await expect
			.element(page.getByLabelText("Hide from budget & reports: Coffee Shop"))
			.toBeEnabled();

		// Bulk action uses Forecast Mode copy
		await page.getByLabelText("Select transaction Coffee Shop").click();
		await page
			.getByTestId("bulk-action-bar")
			.getByRole("button", { name: "Hide from budget & reports" })
			.click();
		expect(bulkMutate).toHaveBeenCalledWith(
			{
				transactionIds: ["tx-open"],
				action: "set_hidden",
				isHidden: true,
			},
			expect.any(Object),
		);

		// Reveal hidden rows in Forecast Mode and verify badge copy
		await forecastChip.click();
		await expect
			.element(page.getByTestId("hidden-badge-tx-hidden-1"))
			.toMatchTextContent("Hidden from budget & reports");
	});

	it.each([
		{
			mode: "zero_based",
			label: "Ready to Assign",
			otherLabel: "Uncategorized",
		},
		{
			mode: "forecast",
			label: "Uncategorized",
			otherLabel: "Ready to Assign",
		},
	] as const)(
		"labels uncategorized rows, split lines, the edit Category select, and the bulk Categorize clear item as '$label' in $mode mode",
		async ({ mode, label, otherLabel }) => {
			const uncategorizedTx: TransactionDto = {
				...mockTransactions[1],
				id: "tx-uncat",
				payeeName: "Corner Store",
				categoryId: null,
				categoryName: null,
				tags: [],
			};
			const splitTx: TransactionDto = {
				...mockTransactions[1],
				id: "tx-split-uncat",
				payeeName: "Department Store",
				categoryId: null,
				categoryName: null,
				tags: [],
				splits: [
					{
						id: "sp-cat",
						transactionId: "tx-split-uncat",
						payeeId: null,
						transferTransactionId: null,
						transferAccountId: null,
						categoryId: "cat-util",
						categoryName: "Utilities",
						amount: -3000,
						memo: null,
						tags: [],
					},
					{
						id: "sp-uncat",
						transactionId: "tx-split-uncat",
						payeeId: null,
						transferTransactionId: null,
						transferAccountId: null,
						categoryId: null,
						categoryName: null,
						amount: -2000,
						memo: null,
						tags: [],
					},
				],
			};
			ledgerRequestMock.mockResolvedValue({
				transactions: [uncategorizedTx, splitTx],
				nextCursor: null,
				hiddenCount: 0,
			} satisfies TransactionListResponse);
			useBudgetsMock.mockReturnValue({
				data: [{ ...zeroBasedBudget, mode }],
				isLoading: false,
			});

			const { renderResult } = renderRegister({
				budgetId: "budget-1",
				accountId: "acc-checking",
			});
			await renderResult;

			// Category cell of a non-split, non-transfer row with no Category
			await expect
				.element(page.getByTestId("transaction-row-tx-uncat"))
				.toMatchTextContent(label);
			await expect
				.element(page.getByTestId("transaction-row-tx-uncat"))
				.not.toMatchTextContent(otherLabel);

			// Expanded split line with no Category
			await page
				.getByTestId("transaction-row-tx-split-uncat")
				.getByRole("button", { name: /Split \(2\)/ })
				.click();
			await expect
				.element(page.getByTestId("split-row-sp-uncat"))
				.toMatchTextContent(`2. ${label}`);
			await expect
				.element(page.getByTestId("split-row-sp-cat"))
				.toMatchTextContent(/1\. Utilities/);

			// Bulk Categorize clear-Category item still sends categoryId: null
			await page.getByLabelText("Select transaction Corner Store").click();
			await page
				.getByTestId("bulk-action-bar")
				.getByRole("button", { name: "Categorize" })
				.click();
			await page.getByRole("menuitem", { name: label, exact: true }).click();
			expect(bulkMutate).toHaveBeenCalledWith(
				{
					transactionIds: ["tx-uncat"],
					action: "set_category",
					categoryId: null,
				},
				expect.any(Object),
			);

			// Edit row's Category trigger
			await page.getByLabelText("Edit transaction Corner Store").click();
			await expect
				.element(
					page.getByTestId("edit-transaction-form").getByLabelText("Category"),
				)
				.toMatchTextContent(label);
		},
	);

	it("always displays hidden rows with a clear badge upon entering Reconciliation regardless of default toggle", async () => {
		const hiddenTx: TransactionDto = {
			...mockTransactions[1],
			id: "tx-hidden-rec",
			payeeName: "Hidden Bank Fee",
			amount: -2500,
			cleared: true,
			isHidden: true,
		};

		ledgerRequestMock.mockImplementation((url: string) => {
			const query = new URL(url, "http://localhost").searchParams;
			if (query.get("isHidden") === "false") {
				return Promise.resolve({
					transactions: [mockTransactions[1]],
					nextCursor: null,
					hiddenCount: 1,
				} satisfies TransactionListResponse);
			}
			return Promise.resolve({
				transactions: [mockTransactions[1], hiddenTx],
				nextCursor: null,
				hiddenCount: 1,
			} satisfies TransactionListResponse);
		});

		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		// Default register hides hidden row behind chip
		await expect
			.element(page.getByText("Hidden Bank Fee"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByTestId("hidden-transactions-chip"))
			.toMatchTextContent("1 hidden from reports — Show");

		// Enter Reconciliation -> hidden row immediately becomes visible with clear hidden badge
		await page.getByRole("button", { name: "Reconcile", exact: true }).click();
		await expect
			.element(page.getByTestId("reconciliation-banner"))
			.toBeVisible();
		await expect.element(page.getByText("Hidden Bank Fee")).toBeVisible();
		await expect
			.element(page.getByTestId("hidden-badge-tx-hidden-rec"))
			.toMatchTextContent("Hidden from reports");

		// Exit Reconciliation -> restores default tucked state
		await page
			.getByRole("button", { name: "Exit Reconciliation", exact: true })
			.click();
		await expect
			.element(page.getByTestId("reconciliation-banner"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByText("Hidden Bank Fee"))
			.not.toBeInTheDocument();
	});

	it("disables hide toggles on opening/adjustment rows and for Viewer role", async () => {
		const openingTx: TransactionDto = {
			...mockTransactions[1],
			id: "tx-opening",
			payeeName: "Starting Balance",
			entryKind: "opening",
			isHidden: false,
		};
		const adjustmentTx: TransactionDto = {
			...mockTransactions[1],
			id: "tx-adjustment",
			payeeName: "Reconciliation Balance Adjustment",
			entryKind: "adjustment",
			reconciled: true,
			isHidden: false,
		};

		ledgerRequestMock.mockResolvedValue({
			transactions: [mockTransactions[1], openingTx, adjustmentTx],
			nextCursor: null,
			hiddenCount: 0,
		} satisfies TransactionListResponse);

		const ownerView = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		const ownerScreen = await ownerView.renderResult;

		await expect
			.element(
				page.getByLabelText(
					"Hide from reports unavailable for Starting Balance",
				),
			)
			.toBeDisabled();
		await expect
			.element(
				page.getByLabelText(
					"Hide from reports unavailable for Reconciliation Balance Adjustment",
				),
			)
			.toBeDisabled();
		await expect
			.element(page.getByLabelText("Hide from reports: Coffee Shop"))
			.toBeEnabled();

		await ownerScreen.unmount();

		// Viewer cannot toggle hide on normal transactions
		useBudgetsMock.mockReturnValue({
			data: [{ ...zeroBasedBudget, role: "viewer" }],
			isLoading: false,
		});

		const viewerView = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await viewerView.renderResult;

		await expect
			.element(page.getByLabelText("Hide from reports: Coffee Shop"))
			.toBeDisabled();
	});

	it("displays read-only Original Statement on hover and in inline edit detail alongside editable Payee, and forwards register search", async () => {
		const importedTx: TransactionDto = {
			...mockTransactions[1],
			id: "tx-imported",
			payeeName: "Coffee Shop",
			originalStatement: "SQ *COFFEE SHOP #42 SAN FRAN",
			importId: "csv:coffee:1",
		};
		const manualTx: TransactionDto = {
			...mockTransactions[0],
			id: "tx-manual",
			payeeName: "Electric Co",
			originalStatement: null,
		};
		ledgerRequestMock.mockResolvedValue({
			transactions: [importedTx, manualTx],
			nextCursor: null,
			hiddenCount: 0,
		} satisfies TransactionListResponse);

		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		// Manual row does not render an Original Statement hover trigger
		await expect
			.element(page.getByTestId("original-statement-trigger-tx-manual"))
			.not.toBeInTheDocument();

		// Hovering over the imported transaction's Payee displays the read-only Original Statement tooltip
		const trigger = page.getByTestId("original-statement-trigger-tx-imported");
		await expect.element(trigger).toBeVisible();
		await trigger.hover();
		await expect
			.element(page.getByTestId("original-statement-tooltip-tx-imported"))
			.toBeVisible();
		await expect
			.element(page.getByTestId("original-statement-tooltip-tx-imported"))
			.toMatchTextContent("Original Statement");
		await expect
			.element(page.getByTestId("original-statement-tooltip-tx-imported"))
			.toMatchTextContent("SQ *COFFEE SHOP #42 SAN FRAN");

		// Searching by Original Statement passes the search term to the transactions API
		const searchInput = page.getByLabelText("Search transactions");
		await searchInput.fill("SQ *COFFEE");
		await expect
			.poll(() =>
				ledgerRequestMock.mock.calls.some(
					([url]) =>
						typeof url === "string" && url.includes("search=SQ+*COFFEE"),
				),
			)
			.toBe(true);

		// Opening inline edit shows read-only Original Statement alongside editable Payee
		await page.getByLabelText("Edit transaction Coffee Shop").click();
		await expect
			.element(page.getByTestId("original-statement-readonly"))
			.toBeVisible();
		await expect
			.element(page.getByTestId("original-statement-readonly"))
			.toMatchTextContent("Original Statement");
		await expect
			.element(page.getByTestId("original-statement-readonly"))
			.toMatchTextContent("SQ *COFFEE SHOP #42 SAN FRAN");

		const payeeInput = page.getByLabelText("Payee");
		await expect.element(payeeInput).toBeEnabled();
		await payeeInput.fill("Local Roasters");
		await page.getByRole("button", { name: "Save Changes" }).click();

		expect(updateMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				transactionId: "tx-imported",
				payeeName: "Local Roasters",
			}),
			expect.any(Object),
		);
		expect("originalStatement" in updateMutate.mock.calls[0][0]).toBe(false);
	});

	it("filters the register to a Payee and lets the filter be cleared", async () => {
		const onClearPayeeFilter = vi.fn();
		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			payeeId: "p-2",
			onClearPayeeFilter,
		});
		await renderResult;

		await expect
			.poll(() =>
				ledgerRequestMock.mock.calls.some(
					([url]) => typeof url === "string" && url.includes("payeeId=p-2"),
				),
			)
			.toBe(true);
		await expect
			.element(page.getByTestId("payee-filter-chip"))
			.toMatchTextContent("Payee: Coffee Shop");

		await page.getByRole("button", { name: "Clear Payee filter" }).click();
		expect(onClearPayeeFilter).toHaveBeenCalledTimes(1);
	});

	it("shows only the Payee's schedules, including ones that use it on a split line", async () => {
		const schedule = (
			id: string,
			payeeId: string | null,
			splitPayeeIds: (string | null)[] = [],
		): ScheduledTransactionDto => ({
			id,
			accountId: "acc-checking",
			accountName: "Main Checking",
			transferAccountId: null,
			transferAccountName: null,
			frequency: "monthly",
			intervalDays: null,
			nextDate: "2026-04-01",
			endDate: null,
			anchorDay: 1,
			autoPost: true,
			status: "active",
			amount: -10000,
			payeeId,
			payeeName: payeeId,
			categoryId: splitPayeeIds.length ? null : "cat-util",
			categoryName: splitPayeeIds.length ? null : "Utilities",
			memo: null,
			tags: [],
			splits: splitPayeeIds.map((splitPayeeId, index) => ({
				id: `${id}-line-${index}`,
				categoryId: "cat-util",
				payeeId: splitPayeeId,
				transferAccountId: null,
				amount: -5000,
				memo: null,
				tags: [],
			})),
		});
		useScheduledMock.mockReturnValue({
			data: [
				schedule("sched-direct", "p-gym"),
				schedule("sched-split", null, [null, "p-gym"]),
				schedule("sched-other", "p-2", ["p-2", null]),
			],
		});
		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			payeeId: "p-gym",
			onClearPayeeFilter: vi.fn(),
		});
		await renderResult;

		await page
			.getByRole("button", { name: /Scheduled Transactions \(2\)/ })
			.click();
		await expect
			.element(page.getByTestId("scheduled-row-sched-direct"))
			.toBeVisible();
		await expect
			.element(page.getByTestId("scheduled-row-sched-split"))
			.toBeVisible();
		await expect
			.element(page.getByTestId("scheduled-row-sched-other"))
			.not.toBeInTheDocument();
	});

	it("reopens a split transfer with its line details and remembers the editor's collapsed state", async () => {
		const tracking: AccountSummary = {
			...mockAccounts[0],
			id: "acc-tracking",
			name: "Brokerage",
			type: "other_asset",
			onBudget: false,
		};
		useAccountsMock.mockReturnValue({
			data: [...mockAccounts, tracking],
			isLoading: false,
		});
		const parent: TransactionDto = {
			...mockTransactions[1],
			id: "tx-split-transfer",
			categoryId: null,
			categoryName: null,
			splits: [
				{
					id: "line-transfer",
					transactionId: "tx-split-transfer",
					categoryId: "cat-util",
					categoryName: "Utilities",
					payeeId: "p-2",
					transferAccountId: tracking.id,
					transferTransactionId: "tx-counterpart",
					amount: -5000,
					memo: "Contribution",
					tags: mockTransactions[1].tags,
				},
			],
		};
		ledgerRequestMock.mockResolvedValue({
			transactions: [parent],
			nextCursor: null,
			hiddenCount: 0,
		});
		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;
		const edit = page.getByRole("button", {
			name: "Edit transaction Coffee Shop",
		});
		await edit.click();
		await expect
			.element(page.getByLabelText("Split 1 transfer account"))
			.toMatchTextContent("Brokerage");
		await expect
			.element(page.getByLabelText("Split 1 payee"))
			.toMatchTextContent("Coffee Shop");
		await expect
			.element(page.getByLabelText("Split 1 category"))
			.toMatchTextContent("Utilities");
		await expect
			.element(page.getByLabelText("Split 1 memo"))
			.toHaveValue("Contribution");
		await expect
			.element(page.getByTestId("split-line-0").getByText("Tax"))
			.toBeVisible();
		await page.getByRole("button", { name: "Hide split lines" }).click();
		await page.getByRole("button", { name: "Cancel" }).click();
		await edit.click();
		await expect
			.element(page.getByTestId("split-editor"))
			.not.toBeInTheDocument();
		await page.getByRole("button", { name: "Show split lines" }).click();
		await expect
			.element(page.getByLabelText("Split 1 memo"))
			.toHaveValue("Contribution");
	});

	it("supports tag pills, split tags, inline picker, ANY/ALL/Exclude filtering, and bulk tag actions", async () => {
		const splitTx: TransactionDto = {
			...mockTransactions[1],
			id: "tx-split",
			payeeName: "Department Store",
			categoryId: null,
			categoryName: null,
			tags: [
				{
					id: "tag-legacy",
					name: "Legacy Flag",
					color: "blue",
					isArchived: true,
				},
			],
			splits: [
				{
					id: "sp-1",
					transactionId: "tx-split",
					payeeId: null,
					transferTransactionId: null,
					transferAccountId: null,
					categoryId: "cat-util",
					categoryName: "Utilities",
					amount: -3000,
					memo: "Office supplies",
					tags: [
						{ id: "tag-tax", name: "Tax", color: "purple", isArchived: false },
					],
				},
				{
					id: "sp-2",
					transactionId: "tx-split",
					payeeId: null,
					transferTransactionId: null,
					transferAccountId: null,
					categoryId: null,
					categoryName: null,
					amount: -2000,
					memo: "Client gift",
					tags: [
						{
							id: "tag-business",
							name: "Business",
							color: "teal",
							isArchived: false,
						},
					],
				},
			],
		};

		ledgerRequestMock.mockResolvedValue({
			transactions: [splitTx, mockTransactions[1]],
			nextCursor: null,
			hiddenCount: 0,
		} satisfies TransactionListResponse);

		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		// Historical archived tag displays on the transaction row
		const splitRow = page.getByTestId("transaction-row-tx-split");
		await expect.element(splitRow.getByText("Legacy Flag")).toBeVisible();

		// Expanding splits displays split-level tag pills
		await splitRow.getByRole("button", { name: /Split \(2\)/ }).click();
		await expect
			.element(page.getByTestId("split-row-sp-1").getByText("Tax"))
			.toBeVisible();
		await expect
			.element(page.getByTestId("split-row-sp-2").getByText("Business"))
			.toBeVisible();

		// Inline multi-tag picker hides archived tags while allowing attaching active tags
		await page.getByLabelText("Edit tags for Department Store").click();
		const pickerListbox = page.getByRole("listbox", {
			name: "Edit tags for Department Store options",
		});
		await expect
			.element(pickerListbox.getByRole("option", { name: "Tax" }))
			.toBeVisible();
		await expect
			.element(pickerListbox.getByRole("option", { name: "Business" }))
			.toBeVisible();
		await expect
			.element(pickerListbox.getByRole("option", { name: /Legacy Flag/ }))
			.not.toBeInTheDocument();

		await pickerListbox.getByRole("option", { name: "Business" }).click();
		expect(updateMutate).toHaveBeenCalledWith(
			{
				transactionId: "tx-split",
				tagIds: ["tag-legacy", "tag-business"],
			},
			expect.any(Object),
		);

		// Register tag filtering supports ANY, ALL, and Exclude modes
		await page.getByLabelText("Filter by tags").click();
		const filterListbox = page.getByRole("listbox", {
			name: "Filter by tags options",
		});
		await filterListbox.getByRole("option", { name: "Tax" }).click();
		await filterListbox.getByRole("option", { name: "Business" }).click();

		await expect
			.poll(() =>
				ledgerRequestMock.mock.calls.some(
					([url]) =>
						typeof url === "string" &&
						url.includes("tagIds=tag-tax") &&
						url.includes("tagIds=tag-business") &&
						url.includes("tagFilterMode=any"),
				),
			)
			.toBe(true);

		// Switch tag filter mode to ALL and then Exclude
		await page.getByLabelText("Tag filter mode").click();
		await page.getByRole("option", { name: "All", exact: true }).click();
		await expect
			.poll(() =>
				ledgerRequestMock.mock.calls.some(
					([url]) =>
						typeof url === "string" && url.includes("tagFilterMode=all"),
				),
			)
			.toBe(true);

		await page.getByLabelText("Tag filter mode").click();
		await page.getByRole("option", { name: "Exclude", exact: true }).click();
		await expect
			.poll(() =>
				ledgerRequestMock.mock.calls.some(
					([url]) =>
						typeof url === "string" && url.includes("tagFilterMode=exclude"),
				),
			)
			.toBe(true);

		// Bulk actions replace Set Flag with Add Tag / Remove Tag
		await page.getByLabelText("Select transaction Coffee Shop").click();
		const bulkBar = page.getByTestId("bulk-action-bar");
		await expect
			.element(bulkBar.getByRole("button", { name: "Set Flag" }))
			.not.toBeInTheDocument();

		await bulkBar.getByRole("button", { name: "Add Tag" }).click();
		await page
			.getByRole("menu", { name: "Add Tag" })
			.getByRole("menuitem", { name: "Business" })
			.click();
		expect(bulkMutate).toHaveBeenCalledWith(
			{
				transactionIds: ["tx-open"],
				action: "add_tags",
				tagIds: ["tag-business"],
			},
			expect.any(Object),
		);

		bulkMutate.mockReset();
		await bulkBar.getByRole("button", { name: "Remove Tag" }).click();
		await page
			.getByRole("menu", { name: "Remove Tag" })
			.getByRole("menuitem", { name: "Tax" })
			.click();
		expect(bulkMutate).toHaveBeenCalledWith(
			{
				transactionIds: ["tx-open"],
				action: "remove_tags",
				tagIds: ["tag-tax"],
			},
			expect.any(Object),
		);
	});

	it("displays subtype badge and inline editable Account Notes in Tracking Account header for Owner/Editor", async () => {
		const trackingAccount: AccountSummary = makeAccount({
			id: "acc-home",
			name: "Primary Home",
			type: "real_estate",
			onBudget: false,
			notes: "123 Oak St",
			workingBalance: 45000000,
			clearedBalance: 45000000,
		});
		useAccountsMock.mockReturnValue({
			data: [trackingAccount],
			isLoading: false,
		});
		useBudgetsMock.mockReturnValue({
			data: [
				{
					id: "budget-1",
					name: "Household",
					currency: "USD",
					mode: "zero_based",
					timezone: "UTC",
					role: "editor",
				},
			],
		});
		ledgerRequestMock.mockResolvedValue({
			transactions: [],
			nextCursor: null,
			hiddenCount: 0,
		} satisfies TransactionListResponse);

		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-home",
		});
		await renderResult;

		const header = page.getByTestId("register-header");
		await expect
			.element(header.getByTestId("account-subtype-badge"))
			.toHaveTextContent("Real Estate");
		await expect
			.element(header.getByText("Tracking", { exact: true }))
			.toBeVisible();

		const notesInput = header.getByLabelText("Account Notes");
		await expect.element(notesInput).toHaveValue("123 Oak St");
		await expect
			.element(header.getByRole("button", { name: "Save Notes" }))
			.toBeDisabled();

		await notesInput.fill("Updated 2026 appraisal");
		await header.getByRole("button", { name: "Save Notes" }).click();
		expect(updateAccountMutate).toHaveBeenCalledWith(
			{ accountId: "acc-home", notes: "Updated 2026 appraisal" },
			expect.any(Object),
		);

		updateAccountMutate.mockReset();
		await notesInput.fill("   ");
		await header.getByRole("button", { name: "Save Notes" }).click();
		expect(updateAccountMutate).toHaveBeenCalledWith(
			{ accountId: "acc-home", notes: null },
			expect.any(Object),
		);
	});

	it("renders Tracking Account header subtype badge and read-only Account Notes for Viewer", async () => {
		const trackingAccount: AccountSummary = makeAccount({
			id: "acc-home",
			name: "Primary Home",
			type: "real_estate",
			onBudget: false,
			notes: "123 Oak St",
			workingBalance: 45000000,
			clearedBalance: 45000000,
		});
		useAccountsMock.mockReturnValue({
			data: [trackingAccount],
			isLoading: false,
		});
		useBudgetsMock.mockReturnValue({
			data: [
				{
					id: "budget-1",
					name: "Household",
					currency: "USD",
					mode: "zero_based",
					timezone: "UTC",
					role: "viewer",
				},
			],
		});
		ledgerRequestMock.mockResolvedValue({
			transactions: [],
			nextCursor: null,
			hiddenCount: 0,
		} satisfies TransactionListResponse);

		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-home",
		});
		await renderResult;

		const header = page.getByTestId("register-header");
		await expect
			.element(header.getByTestId("account-subtype-badge"))
			.toHaveTextContent("Real Estate");
		await expect.element(header.getByText("123 Oak St")).toBeVisible();
		await expect
			.element(header.getByRole("button", { name: "Edit Account" }))
			.not.toBeInTheDocument();
		await expect
			.element(header.getByRole("textbox", { name: "Account Notes" }))
			.not.toBeInTheDocument();
		await expect
			.element(header.getByRole("button", { name: "Save Notes" }))
			.not.toBeInTheDocument();

		// Viewer can switch to Balance History tab and view snapshots strictly read-only
		const tabs = page.getByTestId("tracking-account-tabs");
		await expect.element(tabs).toBeVisible();
		await tabs.getByRole("tab", { name: "Balance History" }).click();
		await expect
			.element(page.getByTestId("account-balance-history"))
			.toBeVisible();
		await expect
			.element(page.getByTestId("snapshot-row-2026-02-28"))
			.toMatchTextContent("$460,000.00");
		await expect
			.element(page.getByRole("button", { name: "Add Snapshot" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Import CSV" }))
			.not.toBeInTheDocument();
	});

	it.each([
		{
			role: "viewer",
			hideAmounts: false,
			minimum: "$400.00",
			escrow: "$50.00",
		},
		{
			role: "editor",
			hideAmounts: true,
			minimum: AMOUNT_MASK,
			escrow: AMOUNT_MASK,
		},
	])(
		"shows a Loan Account's terms in its header to a $role (Hide Amounts: $hideAmounts)",
		async ({ role, hideAmounts, minimum, escrow }) => {
			useAccountsMock.mockReturnValue({
				data: [
					makeAccount({
						id: "acc-loan",
						name: "Home",
						type: "loan_mortgage",
						onBudget: false,
						workingBalance: -28_450_000,
						clearedBalance: -28_450_000,
						loanTerms: {
							aprBasisPoints: 625,
							minimumPayment: 40_000,
							monthlyEscrowFees: 5_000,
							paymentDueDay: 17,
						},
					}),
				],
				isLoading: false,
			});
			useBudgetsMock.mockReturnValue({
				data: [
					{
						id: "budget-1",
						name: "Household",
						currency: "USD",
						mode: "forecast",
						timezone: "UTC",
						role,
					},
				],
			});
			ledgerRequestMock.mockResolvedValue({
				transactions: [],
				nextCursor: null,
				hiddenCount: 0,
			} satisfies TransactionListResponse);

			const { renderResult } = renderRegister(
				{ budgetId: "budget-1", accountId: "acc-loan" },
				{ hideAmounts },
			);
			await renderResult;

			const header = page.getByTestId("register-header");
			await expect
				.element(header.getByTestId("account-subtype-badge"))
				.toHaveTextContent("Mortgage");
			await expect
				.element(header.getByText("Loan", { exact: true }))
				.toBeVisible();
			await expect
				.element(header.getByTestId("working-balance"))
				.toHaveTextContent(hideAmounts ? AMOUNT_MASK : "-$284,500.00");
			const terms = header.getByTestId("loan-terms");
			await expect
				.element(terms)
				.toMatchTextContent(
					`APR6.25%Minimum Monthly Payment${minimum}Monthly Escrow and Fees${escrow}Payment Due Day17`,
				);
			const edit = header.getByRole("button", { name: "Edit Account" });
			if (role === "viewer") await expect.element(edit).not.toBeInTheDocument();
			else await expect.element(edit).toBeVisible();
		},
	);

	it("switches between Transactions and Balance History tabs on Tracking Accounts for Editor and hides tabs on Budget Accounts", async () => {
		const trackingAccount: AccountSummary = makeAccount({
			id: "acc-home",
			name: "Primary Home",
			type: "real_estate",
			onBudget: false,
			notes: "123 Oak St",
			workingBalance: 45000000,
			clearedBalance: 45000000,
		});
		useAccountsMock.mockReturnValue({
			data: [trackingAccount, mockAccounts[0]],
			isLoading: false,
		});
		useBudgetsMock.mockReturnValue({
			data: [
				{
					id: "budget-1",
					name: "Household",
					currency: "USD",
					mode: "zero_based",
					timezone: "UTC",
					role: "editor",
				},
			],
		});
		ledgerRequestMock.mockResolvedValue({
			transactions: [],
			nextCursor: null,
			hiddenCount: 0,
		} satisfies TransactionListResponse);

		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-home",
		});
		await renderResult;

		const tabs = page.getByTestId("tracking-account-tabs");
		await expect.element(tabs).toBeVisible();
		const transactionsTab = tabs.getByRole("tab", { name: "Transactions" });
		const controlledPanelId = transactionsTab
			.element()
			.getAttribute("aria-controls");
		expect(controlledPanelId).toBeTruthy();
		expect(
			controlledPanelId ? document.getElementById(controlledPanelId) : null,
		).not.toBeNull();
		await tabs.getByRole("tab", { name: "Balance History" }).click();

		await expect
			.element(page.getByTestId("account-balance-history"))
			.toBeVisible();
		await expect
			.element(page.getByTestId("snapshot-row-2026-02-28"))
			.toMatchTextContent("$460,000.00");
		await expect
			.element(page.getByRole("button", { name: "Add Snapshot" }))
			.toBeVisible();
		await expect
			.element(page.getByRole("button", { name: "Import CSV" }))
			.toBeVisible();

		// Switching back to Transactions tab hides Balance History
		await tabs.getByRole("tab", { name: "Transactions" }).click();
		await expect
			.element(page.getByTestId("account-balance-history"))
			.not.toBeInTheDocument();
	});

	it("does not display Balance History tab for Budget Accounts", async () => {
		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		await expect
			.element(page.getByTestId("tracking-account-tabs"))
			.not.toBeInTheDocument();
	});

	it("waits for budget settings before defaulting a new schedule to the budget’s calendar day", async () => {
		useBudgetsMock.mockReturnValue({ isLoading: true });
		const { queryClient, renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		const screen = await renderResult;
		await expect
			.element(page.getByRole("button", { name: "Add Scheduled" }))
			.not.toBeInTheDocument();

		useBudgetsMock.mockReturnValue({
			data: [{ ...zeroBasedBudget, timezone: "America/New_York" }],
			isLoading: false,
		});
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-03-09T03:59:59Z"));
		try {
			await screen.rerender(
				<QueryClientProvider client={queryClient}>
					<TransactionRegister budgetId="budget-1" accountId="acc-checking" />
				</QueryClientProvider>,
			);
			await page.getByRole("button", { name: "Add Scheduled" }).click();
			await expect
				.element(page.getByLabelText("Next Date"))
				.toHaveValue("2026-03-08");
		} finally {
			vi.useRealTimers();
		}
	});

	it("renders a scheduled transfer strictly read-only for Viewer", async () => {
		const mockSchedules: ScheduledTransactionDto[] = [
			{
				id: "sched-sweep",
				accountId: "acc-checking",
				accountName: "Main Checking",
				transferAccountId: "acc-savings",
				transferAccountName: "Savings",
				frequency: "monthly",
				intervalDays: null,
				nextDate: "2026-04-01",
				endDate: null,
				anchorDay: 1,
				autoPost: true,
				status: "active",
				amount: -150000,
				payeeId: null,
				payeeName: null,
				categoryId: null,
				categoryName: null,
				memo: "Monthly sweep",
				tags: [
					{ id: "tag-tax", name: "Tax", color: "purple", isArchived: false },
				],
				splits: [],
			},
		];
		useBudgetsMock.mockReturnValue({
			data: [
				{
					id: "budget-1",
					name: "Household",
					currency: "USD",
					mode: "zero_based",
					timezone: "UTC",
					role: "viewer",
				},
			],
		});
		useScheduledMock.mockReturnValue({ data: mockSchedules });

		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		const scheduledSection = page.getByTestId("scheduled-transactions-section");
		await expect.element(scheduledSection).toBeVisible();
		await expect
			.element(scheduledSection.getByRole("button", { name: "Add Scheduled" }))
			.not.toBeInTheDocument();

		await scheduledSection
			.getByRole("button", { name: /Scheduled Transactions \(1\)/ })
			.click();

		const row = scheduledSection.getByTestId("scheduled-row-sched-sweep");
		await expect.element(row).toBeVisible();
		await expect.element(row).toMatchTextContent("Transfer to Savings");
		await expect.element(row).toMatchTextContent("Tax");
		await expect.element(row).toMatchTextContent("-$1,500.00");

		await expect
			.element(row.getByRole("button", { name: "Enter Now" }))
			.not.toBeInTheDocument();
		await expect
			.element(row.getByRole("button", { name: "Skip" }))
			.not.toBeInTheDocument();
		await expect
			.element(row.getByRole("button", { name: "Edit scheduled Savings" }))
			.not.toBeInTheDocument();
		await expect
			.element(row.getByRole("button", { name: "Delete scheduled Savings" }))
			.not.toBeInTheDocument();
	});
});
