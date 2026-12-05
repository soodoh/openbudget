import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { TransactionRegister } from "@/components/register/transaction-register";
import type { GridData } from "@/lib/contracts/budget";
import type {
	AccountSummary,
	TagSummary,
	TransactionDto,
	TransactionListResponse,
} from "@/lib/contracts/ledger";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import { queryKeys } from "@/lib/contracts/query-keys";

const {
	bulkMutate,
	deleteMutate,
	updateMutate,
	ledgerRequestMock,
	useAccountsMock,
	useBudgetGridMock,
	useScheduledMock,
	useTagsMock,
} = vi.hoisted(() => ({
	bulkMutate: vi.fn(),
	deleteMutate: vi.fn(),
	updateMutate: vi.fn(),
	ledgerRequestMock: vi.fn(),
	useAccountsMock: vi.fn(),
	useBudgetGridMock: vi.fn(),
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

const mockAccounts: AccountSummary[] = [
	{
		id: "acc-checking",
		budgetId: "budget-1",
		name: "Main Checking",
		type: "checking",
		onBudget: true,
		closed: false,
		sortOrder: 0,
		workingBalance: 95000,
		clearedBalance: 100000,
		unclearedBalance: -5000,
		linkedCategoryId: null,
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
		approved: true,
		transferTransactionId: null,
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
		approved: false,
		transferTransactionId: null,
		importId: null,
		entryKind: "normal",
		tags: [{ id: "tag-tax", name: "Tax", color: "purple", isArchived: false }],
		splits: [],
	},
];

const mockGridData: GridData = {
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
					notes: null,
					linkedAccountId: null,
					cashOverspent: 0,
					creditOverspent: 0,
					plan: {
						target: null,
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

vi.mock("@/lib/hooks/use-accounts", () => ({
	useAccounts: () => useAccountsMock(),
	useUpdateAccount: () => ({ mutate: vi.fn(), isPending: false }),
	useReconcilePreview: () => ({ data: undefined, isLoading: false }),
	useReconcileAccount: () => ({ mutate: vi.fn(), isPending: false }),
	ledgerRequest: (...args: unknown[]) => ledgerRequestMock(...args),
}));

vi.mock("@/lib/hooks/use-budget-grid", () => ({
	useBudgetGrid: () => useBudgetGridMock(),
}));

vi.mock("@/lib/hooks/use-payees", () => ({
	usePayees: () => ({ data: [] }),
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

vi.mock("@/lib/hooks/use-imports", () => ({
	useImportMappings: () => ({ data: [] }),
	useCreateImportMapping: () => ({ mutate: vi.fn(), isPending: false }),
	usePreviewImport: () => ({ mutate: vi.fn(), isPending: false }),
	useCommitImport: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/lib/hooks/use-transactions", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("@/lib/hooks/use-transactions")>();
	return {
		...actual,
		useCreateTransaction: () => ({ mutate: vi.fn(), isPending: false }),
		useUpdateTransaction: () => ({ mutate: updateMutate, isPending: false }),
		useDeleteTransaction: () => ({ mutate: deleteMutate, isPending: false }),
		useBulkTransactionAction: () => ({ mutate: bulkMutate, isPending: false }),
	};
});

function renderRegister(
	props: { budgetId: string; accountId?: string },
	queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	}),
) {
	return {
		queryClient,
		renderResult: render(
			<QueryClientProvider client={queryClient}>
				<TransactionRegister {...props} />
			</QueryClientProvider>,
		),
	};
}

beforeEach(() => {
	bulkMutate.mockReset();
	deleteMutate.mockReset();
	updateMutate.mockReset();
	ledgerRequestMock.mockReset();
	useAccountsMock.mockReturnValue({ data: mockAccounts, isLoading: false });
	useBudgetGridMock.mockReturnValue({
		data: mockGridData,
		isLoading: false,
		isError: false,
		error: null,
	});
	useScheduledMock.mockReturnValue({ data: [] });
	useTagsMock.mockReturnValue({ data: mockTags });
	ledgerRequestMock.mockResolvedValue({
		transactions: mockTransactions,
		nextCursor: null,
	} satisfies TransactionListResponse);
});

describe("TransactionRegister reconciled row protection, currency gating, pagination, closed-account guards, and approval toggles", () => {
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
				} satisfies TransactionListResponse);
			}
			return Promise.resolve({
				transactions: [mockTransactions[0]],
				nextCursor: "cursor-2",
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

	it("toggles approval both ways per row and via bulk Approve / Unapprove actions", async () => {
		const { renderResult } = renderRegister({
			budgetId: "budget-1",
			accountId: "acc-checking",
		});
		await renderResult;

		// Approve unapproved row
		await page.getByLabelText("Approve transaction Coffee Shop").click();
		expect(updateMutate).toHaveBeenCalledWith(
			{ transactionId: "tx-open", approved: true },
			expect.any(Object),
		);

		// Unapprove approved row
		await page.getByLabelText("Unapprove transaction Electric Co").click();
		expect(updateMutate).toHaveBeenCalledWith(
			{ transactionId: "tx-reconciled", approved: false },
			expect.any(Object),
		);

		// Bulk Unapprove and Bulk Approve
		await page.getByLabelText("Select transaction Coffee Shop").click();
		await page.getByRole("button", { name: "Unapprove", exact: true }).click();
		expect(bulkMutate).toHaveBeenCalledWith(
			{
				transactionIds: ["tx-open"],
				action: "set_approved",
				approved: false,
			},
			expect.any(Object),
		);

		bulkMutate.mockReset();
		await page
			.getByTestId("bulk-action-bar")
			.getByRole("button", { name: "Approve", exact: true })
			.click();
		expect(bulkMutate).toHaveBeenCalledWith(
			{
				transactionIds: ["tx-open"],
				action: "set_approved",
				approved: true,
			},
			expect.any(Object),
		);
	});

	it("enforces closed-account guards on schedules and bulk selection", async () => {
		const closedAccount: AccountSummary = {
			id: "acc-closed",
			budgetId: "budget-1",
			name: "Old Closed Card",
			type: "credit_card",
			onBudget: true,
			closed: true,
			sortOrder: 1,
			workingBalance: 0,
			clearedBalance: 0,
			unclearedBalance: 0,
			linkedCategoryId: null,
		};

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
				frequency: "monthly",
				intervalDays: null,
				nextDate: "2026-04-01",
				endDate: null,
				amount: -10000,
				payeeId: null,
				payeeName: "Rent",
				categoryId: "cat-util",
				categoryName: "Utilities",
				memo: null,
				tags: [],
			},
			{
				id: "sched-closed",
				accountId: "acc-closed",
				accountName: "Old Closed Card",
				frequency: "monthly",
				intervalDays: null,
				nextDate: "2026-04-01",
				endDate: null,
				amount: -2500,
				payeeId: null,
				payeeName: "Old Gym",
				categoryId: "cat-util",
				categoryName: "Utilities",
				memo: null,
				tags: [],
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
});
