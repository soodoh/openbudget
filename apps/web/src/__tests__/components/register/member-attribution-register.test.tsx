import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { SidebarAccounts } from "@/components/navigation/sidebar-accounts";
import {
	SplitEditor,
	validateSplitLines,
} from "@/components/register/split-editor";
import { TransactionRegister } from "@/components/register/transaction-register";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { BudgetSummary, MemberAvatarDto } from "@/lib/contracts/budget";
import type { BudgetRole } from "@/lib/contracts/common";
import type {
	AccountSummary,
	TransactionDto,
	UpdateTransactionInput,
} from "@/lib/contracts/ledger";

const members: MemberAvatarDto[] = [
	{
		userId: "ana",
		name: "Ana",
		avatarMode: "initials_color",
		avatarEmoji: null,
		hasAvatarImage: false,
	},
	{
		userId: "bo",
		name: "Bo",
		avatarMode: "initials_color",
		avatarEmoji: null,
		hasAvatarImage: false,
	},
];

const sharedBudget: BudgetSummary = {
	id: "b1",
	name: "Household",
	currency: "USD",
	mode: "zero_based",
	timezone: "UTC",
	role: "owner",
	members,
};

const accounts: AccountSummary[] = [
	{
		id: "acc-joint",
		budgetId: "b1",
		name: "Joint Checking",
		type: "checking",
		onBudget: true,
		closed: false,
		closedDate: null,
		notes: null,
		sortOrder: 0,
		attributedUserId: null,
		workingBalance: 50000,
		clearedBalance: 50000,
		unclearedBalance: 0,
		linkedCategoryId: null,
	},
	{
		id: "acc-ana",
		budgetId: "b1",
		name: "Ana Card",
		type: "credit_card",
		onBudget: true,
		closed: false,
		closedDate: null,
		notes: null,
		sortOrder: 1,
		attributedUserId: "ana",
		workingBalance: -12000,
		clearedBalance: -12000,
		unclearedBalance: 0,
		linkedCategoryId: null,
	},
];

function stubRegisterApi(
	initialTransactions: TransactionDto[],
	role: BudgetRole = "owner",
) {
	let accountRows = accounts.map((account) => ({ ...account }));
	let rows = initialTransactions.map((tx) => ({
		...tx,
		splits: tx.splits.map((s) => ({ ...s })),
	}));
	const writes = vi.fn();

	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			const [path] = url.split("?");
			if (method === "GET") {
				if (path === "/api/budgets")
					return Response.json([{ ...sharedBudget, role }]);
				if (path === "/api/budgets/b1/accounts")
					return Response.json(accountRows);
				if (path === "/api/budgets/b1/tags") return Response.json([]);
				if (path === "/api/budgets/b1/payees") return Response.json([]);
				if (path === "/api/budgets/b1/imports/mappings")
					return Response.json([]);
				if (path === "/api/budgets/b1/bank-sync/pending")
					return Response.json([]);
				if (path === "/api/budgets/b1/scheduled-transactions")
					return Response.json([]);
				if (path === "/api/budgets/b1/grid") {
					return Response.json({
						currency: "USD",
						groups: [
							{
								id: "g-everyday",
								name: "Everyday",
								isHidden: false,
								categories: [
									{ id: "cat-food", name: "Food", isHidden: false },
									{ id: "cat-gear", name: "Gear", isHidden: false },
								],
							},
						],
					});
				}
				if (path === "/api/budgets/b1/transactions") {
					return Response.json({
						transactions: rows,
						nextCursor: null,
						hiddenCount: 0,
					});
				}
			}

			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			writes(path, method, body);

			if (method === "POST" && path === "/api/budgets/b1/transactions/bulk") {
				if (body.action === "set_attribution") {
					const ids = new Set<string>(body.transactionIds);
					rows = rows.map((tx) =>
						ids.has(tx.id)
							? { ...tx, attributedUserId: body.attributedUserId }
							: tx,
					);
				}
				return Response.json({ ok: true, count: body.transactionIds.length });
			}

			if (
				method === "PATCH" &&
				path.startsWith("/api/budgets/b1/transactions/")
			) {
				const txId = path.split("/").pop() ?? "";
				const patch = body as UpdateTransactionInput;
				rows = rows.map((tx) => {
					if (tx.id !== txId) return tx;
					const nextAttribution =
						patch.attributedUserId !== undefined
							? patch.attributedUserId
							: (tx.attributedUserId ?? null);
					const nextSplits = patch.splits
						? patch.splits.map((draft, i) => ({
								id: draft.id ?? `sp-new-${i}`,
								transactionId: tx.id,
								payeeId: draft.payeeId ?? null,
								transferTransactionId: null,
								transferAccountId: draft.transferAccountId ?? null,
								categoryId: draft.categoryId ?? null,
								categoryName:
									draft.categoryId === "cat-food"
										? "Food"
										: draft.categoryId === "cat-gear"
											? "Gear"
											: null,
								amount: draft.amount,
								memo: draft.memo ?? null,
								attributedUserId:
									draft.attributedUserId !== undefined
										? draft.attributedUserId
										: nextAttribution,
								tags: [],
							}))
						: tx.splits.map((s) =>
								s.attributedUserId === tx.attributedUserId
									? { ...s, attributedUserId: nextAttribution }
									: s,
							);
					return {
						...tx,
						...(patch.memo !== undefined ? { memo: patch.memo } : {}),
						attributedUserId: nextAttribution,
						splits: nextSplits,
					};
				});
				const saved = rows.find((tx) => tx.id === txId);
				return Response.json(saved);
			}

			if (method === "PATCH" && path.startsWith("/api/budgets/b1/accounts/")) {
				const accId = path.split("/").pop() ?? "";
				accountRows = accountRows.map((acc) =>
					acc.id === accId
						? {
								...acc,
								...(body.name !== undefined ? { name: body.name } : {}),
								...(body.attributedUserId !== undefined
									? { attributedUserId: body.attributedUserId }
									: {}),
							}
						: acc,
				);
				return Response.json(accountRows.find((acc) => acc.id === accId));
			}

			throw new Error(`Unexpected request ${method} ${url}`);
		}),
	);

	return { writes };
}

async function renderRegister() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<Outlet />
			</QueryClientProvider>
		),
	});
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/accounts/$accountId",
				component: () => (
					<TransactionRegister budgetId="b1" accountId="acc-joint" />
				),
			}),
		]),
		history: createMemoryHistory({
			initialEntries: ["/budgets/b1/accounts/acc-joint"],
		}),
	});
	return render(<RouterProvider router={router} />);
}

afterEach(() => vi.unstubAllGlobals());

it("groups Register transactions by Member Attribution and bulk-updates attribution", async () => {
	const { writes } = stubRegisterApi([
		{
			id: "tx-shared",
			accountId: "acc-joint",
			accountName: "Joint Checking",
			date: "2026-04-02",
			amount: -4000,
			payeeId: null,
			payeeName: "Grocer",
			categoryId: "cat-food",
			categoryName: "Food",
			memo: null,
			originalStatement: null,
			cleared: false,
			reconciled: false,
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
			attributedUserId: null,
			isHidden: false,
			transferTransactionId: null,
			scheduledTransactionId: null,
			importId: null,
			entryKind: "normal",
			tags: [],
			splits: [],
		},
		{
			id: "tx-ana",
			accountId: "acc-joint",
			accountName: "Joint Checking",
			date: "2026-04-01",
			amount: -2500,
			payeeId: null,
			payeeName: "Trail Shop",
			categoryId: "cat-gear",
			categoryName: "Gear",
			memo: null,
			originalStatement: null,
			cleared: false,
			reconciled: false,
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
			attributedUserId: "ana",
			isHidden: false,
			transferTransactionId: null,
			scheduledTransactionId: null,
			importId: null,
			entryKind: "normal",
			tags: [],
			splits: [],
		},
	]);

	await renderRegister();
	await expect.element(page.getByText("Grocer")).toBeVisible();

	await page
		.getByRole("button", { name: "Group transactions by Member Attribution" })
		.click();
	await expect
		.element(page.getByTestId("attribution-group-shared"))
		.toMatchTextContent("Shared");
	await expect
		.element(page.getByTestId("attribution-group-ana"))
		.toMatchTextContent("Ana");

	await page
		.getByRole("checkbox", { name: "Select transaction Grocer" })
		.click();
	await page.getByRole("button", { name: "Set Attribution" }).click();
	await page.getByRole("menuitem", { name: "Bo" }).click();

	await vi.waitFor(() =>
		expect(writes).toHaveBeenCalledWith(
			"/api/budgets/b1/transactions/bulk",
			"POST",
			{
				transactionIds: ["tx-shared"],
				action: "set_attribution",
				attributedUserId: "bo",
			},
		),
	);
	await expect
		.element(page.getByTestId("attribution-group-bo"))
		.toMatchTextContent("Bo");
	await expect
		.element(page.getByTestId("bulk-action-bar"))
		.not.toBeInTheDocument();
});

it("edits transaction and per-split Member Attribution in the Register form", async () => {
	const { writes } = stubRegisterApi([
		{
			id: "tx-split",
			accountId: "acc-joint",
			accountName: "Joint Checking",
			date: "2026-04-03",
			amount: -3000,
			payeeId: null,
			payeeName: "Market",
			categoryId: null,
			categoryName: null,
			memo: null,
			originalStatement: null,
			cleared: false,
			reconciled: false,
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
			attributedUserId: null,
			isHidden: false,
			transferTransactionId: null,
			scheduledTransactionId: null,
			importId: null,
			entryKind: "normal",
			tags: [],
			splits: [
				{
					id: "sp-1",
					transactionId: "tx-split",
					payeeId: null,
					transferTransactionId: null,
					transferAccountId: null,
					categoryId: "cat-food",
					categoryName: "Food",
					amount: -2000,
					memo: null,
					attributedUserId: null,
					tags: [],
				},
				{
					id: "sp-2",
					transactionId: "tx-split",
					payeeId: null,
					transferTransactionId: null,
					transferAccountId: null,
					categoryId: "cat-gear",
					categoryName: "Gear",
					amount: -1000,
					memo: null,
					attributedUserId: null,
					tags: [],
				},
			],
		},
	]);

	await renderRegister();
	await page.getByRole("button", { name: "Edit transaction Market" }).click();

	const form = page.getByTestId("edit-transaction-form");
	await form
		.getByRole("combobox", { name: "Member Attribution" })
		.selectOptions("Ana");
	await form
		.getByRole("combobox", { name: "Split 2 Member Attribution" })
		.selectOptions("Bo");
	await form.getByRole("button", { name: "Save Changes" }).click();

	await vi.waitFor(() =>
		expect(writes).toHaveBeenCalledWith(
			"/api/budgets/b1/transactions/tx-split",
			"PATCH",
			expect.objectContaining({
				attributedUserId: "ana",
				splits: [
					expect.objectContaining({ id: "sp-1", attributedUserId: "ana" }),
					expect.objectContaining({ id: "sp-2", attributedUserId: "bo" }),
				],
			}),
		),
	);

	await page.getByRole("button", { name: /Split \(2\)/ }).click();
	await expect
		.element(page.getByTestId("split-attribution-badge-sp-1"))
		.toMatchTextContent("Attributed to Ana");
	await expect
		.element(page.getByTestId("split-attribution-badge-sp-2"))
		.toMatchTextContent("Attributed to Bo");
});

it("groups sidebar accounts by Member Attribution when toggled", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url.endsWith("/starred-accounts")) return Response.json([]);
			throw new Error(`Unexpected request ${url}`);
		}),
	);

	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<SidebarProvider>
					<SidebarAccounts
						userId="ana"
						budget={sharedBudget}
						accounts={accounts}
						loading={false}
						error={false}
					/>
				</SidebarProvider>
			</QueryClientProvider>
		),
	});
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/accounts/$accountId",
				component: () => null,
			}),
		]),
		history: createMemoryHistory({
			initialEntries: ["/budgets/b1/accounts/acc-joint"],
		}),
	});
	await render(<RouterProvider router={router} />);

	await expect
		.element(page.getByRole("list", { name: "Budget Accounts" }))
		.toBeVisible();
	await page
		.getByRole("button", { name: "Group accounts by Member Attribution" })
		.click();
	await expect
		.element(page.getByRole("list", { name: "Shared" }))
		.toMatchTextContent("Joint Checking");
	await expect
		.element(page.getByRole("list", { name: "Ana" }))
		.toMatchTextContent("Ana Card");
});

it("keeps Register attribution badges, filtering, and grouping available to a Viewer while locking Set Attribution, Edit Account, and form/split attribution controls", async () => {
	const { writes } = stubRegisterApi(
		[
			{
				id: "tx-viewer",
				accountId: "acc-joint",
				accountName: "Joint Checking",
				date: "2026-04-04",
				amount: -1500,
				payeeId: null,
				payeeName: "Corner Bakery",
				categoryId: null,
				categoryName: null,
				memo: null,
				originalStatement: null,
				cleared: false,
				reconciled: false,
				reviewStatus: "reviewed",
				reviewerId: null,
				reviewNote: null,
				attributedUserId: "ana",
				isHidden: false,
				transferTransactionId: null,
				scheduledTransactionId: null,
				importId: null,
				entryKind: "normal",
				tags: [],
				splits: [
					{
						id: "sp-v1",
						transactionId: "tx-viewer",
						payeeId: null,
						transferTransactionId: null,
						transferAccountId: null,
						categoryId: "cat-food",
						categoryName: "Food",
						amount: -1500,
						memo: null,
						attributedUserId: "bo",
						tags: [],
					},
				],
			},
		],
		"viewer",
	);

	const reg = await renderRegister();
	await expect.element(page.getByText("Corner Bakery")).toBeVisible();
	await expect
		.element(page.getByTestId("attribution-badge-tx-viewer"))
		.toMatchTextContent("Attributed to Ana");

	// Filtering and grouping remain usable for Viewers.
	await expect
		.element(page.getByRole("combobox", { name: "Member Attribution" }))
		.toBeEnabled();
	await page
		.getByRole("button", { name: "Group transactions by Member Attribution" })
		.click();
	await expect
		.element(page.getByTestId("attribution-group-ana"))
		.toMatchTextContent("Ana");

	// Mutation surfaces (Edit Account dialog, Add Transaction form, row Edit button, row selection, bulk Set Attribution) are hidden or disabled.
	await expect
		.element(page.getByRole("button", { name: /Edit Account/i }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: /Add Transaction/i }))
		.toBeDisabled();
	await expect
		.element(
			page.getByRole("checkbox", { name: "Select transaction Corner Bakery" }),
		)
		.toBeDisabled();
	await expect
		.element(
			page.getByRole("button", { name: "Edit transaction Corner Bakery" }),
		)
		.toBeDisabled();
	await expect
		.element(page.getByRole("button", { name: "Set Attribution" }))
		.not.toBeInTheDocument();
	expect(writes).not.toHaveBeenCalled();
	await reg.unmount();

	// Read-only SplitEditor disables per-split Member Attribution selects.
	const lines = [
		{
			id: "line-1",
			categoryId: "cat-food",
			payeeId: null,
			transferAccountId: null,
			memo: "",
			outflow: "15.00",
			inflow: "",
			tagIds: [],
			attributedUserId: "bo",
		},
	];
	const validation = validateSplitLines(
		lines,
		{ amount: -1500, valid: true },
		"USD",
		{
			accounts,
			source: accounts[0],
			budgetMode: "zero_based",
			parentAttributedUserId: "ana",
		},
	);
	await render(
		<SplitEditor
			validation={validation}
			showValidationError={false}
			parentAmount={-1500}
			payees={[]}
			accounts={accounts}
			source={accounts[0]}
			budgetMode="zero_based"
			currency="USD"
			groups={[]}
			attributionMembers={members}
			lines={lines}
			onChange={vi.fn()}
			disabled
		/>,
	);
	await expect
		.element(page.getByRole("combobox", { name: "Split 1 Member Attribution" }))
		.toBeDisabled();
});

it("disables the retroactive attribution checkbox in EditAccountDialog until Member Attribution changes", async () => {
	const { writes } = stubRegisterApi([]);
	await renderRegister();

	await page.getByRole("button", { name: "Edit Account" }).click();
	const dialog = page.getByRole("dialog", { name: "Edit Account" });
	const attributionSelect = dialog.getByRole("combobox", {
		name: "Member Attribution",
	});
	const retroactiveCheckbox = dialog.getByRole("checkbox", {
		name: "Also update existing transactions in this account",
	});

	await expect.element(retroactiveCheckbox).toBeDisabled();
	await expect.element(retroactiveCheckbox).not.toBeChecked();

	await attributionSelect.selectOptions("Ana");
	await expect.element(retroactiveCheckbox).toBeEnabled();
	await retroactiveCheckbox.click();
	await expect.element(retroactiveCheckbox).toBeChecked();

	// Reverting back to the saved Shared value unchecks and disables the box again.
	await attributionSelect.selectOptions("Shared");
	await expect.element(retroactiveCheckbox).toBeDisabled();
	await expect.element(retroactiveCheckbox).not.toBeChecked();

	// Changing attribution again and checking the box submits applyAttributionToExisting: true.
	await attributionSelect.selectOptions("Bo");
	await expect.element(retroactiveCheckbox).toBeEnabled();
	await retroactiveCheckbox.click();
	await dialog.getByRole("button", { name: "Save Changes" }).click();

	await vi.waitFor(() =>
		expect(writes).toHaveBeenCalledWith(
			"/api/budgets/b1/accounts/acc-joint",
			"PATCH",
			expect.objectContaining({
				attributedUserId: "bo",
				applyAttributionToExisting: true,
			}),
		),
	);
});
