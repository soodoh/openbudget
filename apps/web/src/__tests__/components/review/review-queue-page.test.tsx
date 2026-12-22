import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ReviewQueuePage } from "@/components/review/review-queue-page";
import type { ReviewQueueSummary } from "@/lib/contracts/budget";
import type { BudgetMode } from "@/lib/contracts/common";
import type { AccountSummary, TransactionDto } from "@/lib/contracts/ledger";
import type { BudgetMemberDto } from "@/lib/contracts/planning";
import { HideAmountsProvider } from "@/lib/hide-amounts";

const member = (
	userId: string,
	name: string,
	role: BudgetMemberDto["role"],
): BudgetMemberDto => ({
	id: `m-${userId}`,
	budgetId: "b",
	userId,
	name,
	email: `${userId}@example.com`,
	role,
	avatarMode: "initials_color",
	avatarEmoji: null,
	hasAvatarImage: false,
});
const members = [
	member("ana", "Ana", "owner"),
	member("bo", "Bo", "editor"),
	member("vi", "Vi", "viewer"),
];
const summary: ReviewQueueSummary = {
	total: 3,
	assignedToMe: 1,
	anyone: 1,
	byReviewer: [{ userId: "bo", count: 1 }],
	groups: { uncategorized: 1, matchedImports: 0, transfers: 0 },
};

function row(
	id: string,
	payeeName: string,
	extra: Partial<TransactionDto> = {},
) {
	return {
		id,
		accountId: "a",
		accountName: "Checking",
		date: "2026-01-05",
		amount: -1250,
		payeeId: `p-${payeeName}`,
		payeeName,
		categoryId: "c",
		categoryName: "Dining",
		memo: null,
		originalStatement: null,
		cleared: true,
		reconciled: false,
		reviewStatus: "needs_review",
		reviewerId: "ana",
		reviewNote: null,
		isHidden: false,
		transferTransactionId: null,
		scheduledTransactionId: null,
		importId: null,
		entryKind: "normal",
		tags: [],
		splits: [],
		...extra,
	} satisfies TransactionDto;
}

const defaultAccounts: AccountSummary[] = [
	{
		id: "a",
		budgetId: "b",
		name: "Checking",
		type: "checking",
		onBudget: true,
		closed: false,
		closedDate: null,
		notes: null,
		sortOrder: 0,
		workingBalance: 0,
		clearedBalance: 0,
		unclearedBalance: 0,
		linkedCategoryId: null,
	},
	{
		id: "track",
		budgetId: "b",
		name: "Brokerage",
		type: "other_asset",
		onBudget: false,
		closed: false,
		closedDate: null,
		notes: null,
		sortOrder: 1,
		workingBalance: 0,
		clearedBalance: 0,
		unclearedBalance: 0,
		linkedCategoryId: null,
	},
];

/** Answers the page's reads; every write is recorded and answered ok. */
function stubFetch(
	rows: TransactionDto[],
	{
		pages,
	}: {
		pages?: Record<
			string,
			{ transactions: TransactionDto[]; nextCursor: string | null }
		>;
	} = {},
) {
	const writes = vi.fn();
	const reads: URL[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (init?.method && init.method !== "GET") {
				writes(url, init.method, JSON.parse(String(init.body)));
				return Response.json({ ok: true, count: 1 });
			}
			if (url === "/api/budgets/b/members") return Response.json(members);
			if (url === "/api/budgets/b/accounts")
				return Response.json(defaultAccounts);
			if (url === "/api/budgets/b/review-queue/summary")
				return Response.json(summary);
			if (url.startsWith("/api/budgets/b/transactions?")) {
				const parsed = new URL(url, "http://localhost");
				reads.push(parsed);
				const cursorKey = parsed.searchParams.get("cursor") ?? "";
				if (pages && cursorKey in pages) {
					return Response.json({
						...pages[cursorKey],
						hiddenCount: 0,
					});
				}
				return Response.json({
					transactions: rows,
					nextCursor: null,
					hiddenCount: 0,
				});
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	return { writes, reads };
}

function renderQueue({
	budgetMode = "zero_based",
	readOnly = false,
	hideAmounts = false,
	pageSize,
}: {
	budgetMode?: BudgetMode;
	readOnly?: boolean;
	hideAmounts?: boolean;
	pageSize?: number;
} = {}) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<HideAmountsProvider hideAmounts={hideAmounts}>
				<ReviewQueuePage
					budgetId="b"
					budgetMode={budgetMode}
					currency="USD"
					currentUserId="ana"
					readOnly={readOnly}
					pageSize={pageSize}
				/>
			</HideAmountsProvider>
		</QueryClientProvider>,
	);
}

afterEach(() => vi.unstubAllGlobals());

it("shows the Reviewer tabs with their counts and loads the member's queue first", async () => {
	const { reads } = stubFetch([row("t1", "Cafe")]);
	await renderQueue();
	await expect
		.element(page.getByRole("tab", { name: "Assigned to Me (1)" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("tab", { name: "Anyone / Unassigned (1)" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("tab", { name: "Assigned to Bo (1)" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("tab", { name: "All Needs Review (3)" }))
		.toBeVisible();
	await expect.element(page.getByText("Cafe")).toBeVisible();
	expect(reads[0].searchParams.get("reviewStatus")).toBe("needs_review");
	expect(reads[0].searchParams.get("reviewerId")).toBe("ana");
});

it("asks for Anyone rows on the Anyone tab", async () => {
	const { reads } = stubFetch([row("t1", "Cafe", { reviewerId: null })]);
	await renderQueue();
	await page.getByRole("tab", { name: /Anyone \/ Unassigned/ }).click();
	await vi.waitFor(() =>
		expect(reads.at(-1)?.searchParams.get("reviewerId")).toBe("none"),
	);
});

it("clears a row with one click", async () => {
	const { writes } = stubFetch([row("t1", "Cafe")]);
	await renderQueue();
	await page.getByRole("button", { name: "Mark Cafe reviewed" }).click();
	await vi.waitFor(() =>
		expect(writes).toHaveBeenCalledWith(
			"/api/budgets/b/transactions/bulk",
			"POST",
			{
				transactionIds: ["t1"],
				action: "set_review_status",
				reviewStatus: "reviewed",
			},
		),
	);
});

it("reassigns the Reviewer from the row, offering only Owners and Editors", async () => {
	const { writes } = stubFetch([row("t1", "Cafe")]);
	await renderQueue();
	const reviewer = page.getByRole("combobox", { name: "Reviewer for Cafe" });
	await expect.element(reviewer).toBeVisible();
	await expect
		.element(page.getByRole("option", { name: "Vi" }))
		.not.toBeInTheDocument();
	await reviewer.selectOptions("bo");
	await vi.waitFor(() =>
		expect(writes).toHaveBeenCalledWith(
			"/api/budgets/b/transactions/bulk",
			"POST",
			{ transactionIds: ["t1"], action: "set_reviewer", reviewerId: "bo" },
		),
	);
});

it("marks several selected rows reviewed or reassigns them together", async () => {
	const { writes } = stubFetch([row("t1", "Cafe"), row("t2", "Market")]);
	await renderQueue();
	await page.getByRole("checkbox", { name: "Select Cafe" }).click();
	await page.getByRole("checkbox", { name: "Select Market" }).click();
	await expect.element(page.getByText("2 selected")).toBeVisible();
	await page.getByRole("button", { name: "Mark Reviewed" }).click();
	await vi.waitFor(() =>
		expect(writes).toHaveBeenCalledWith(
			"/api/budgets/b/transactions/bulk",
			"POST",
			{
				transactionIds: ["t1", "t2"],
				action: "set_review_status",
				reviewStatus: "reviewed",
			},
		),
	);
});

it("groups by Payee and by Uncategorized, excluding Tracking Account rows", async () => {
	stubFetch([
		row("t1", "Cafe"),
		row("t2", "Cafe"),
		row("t3", "Market", { categoryId: null, categoryName: null }),
		row("t4", "ETF Buy", {
			accountId: "track",
			accountName: "Brokerage",
			categoryId: null,
			categoryName: null,
		}),
	]);
	await renderQueue();
	await expect
		.element(page.getByText(/Brokerage · Category not needed/))
		.toBeVisible();
	await page.getByRole("button", { name: "By Payee" }).click();
	await expect
		.element(page.getByRole("heading", { name: "Cafe" }))
		.toBeVisible();
	await page.getByRole("button", { name: "Uncategorized" }).click();
	const uncategorizedList = page.getByRole("list", {
		name: "Uncategorized transactions",
	});
	await expect.element(uncategorizedList).toBeVisible();
	await expect.element(uncategorizedList.getByText("Market")).toBeVisible();
	await expect
		.element(uncategorizedList.getByText("ETF Buy"))
		.not.toBeInTheDocument();
});

it("hides amounts when Hide Amounts is on", async () => {
	stubFetch([row("t1", "Cafe")]);
	await renderQueue({ hideAmounts: true });
	await expect.element(page.getByText("Cafe")).toBeVisible();
	await expect.element(page.getByText("••••••")).toBeVisible();
	await expect.element(page.getByText("$12.50")).not.toBeInTheDocument();
});

it("is read-only for a Viewer", async () => {
	const { writes } = stubFetch([
		row("t1", "Cafe", { reviewNote: "  keep untouched  " }),
	]);
	await renderQueue({ readOnly: true });
	await expect.element(page.getByText("Cafe")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Mark Cafe reviewed" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("checkbox", { name: "Select Cafe" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("combobox", { name: "Reviewer for Cafe" }))
		.not.toBeInTheDocument();

	// Blurring a pre-existing untrimmed note as a Viewer never fires a PATCH.
	const noteInput = page.getByLabelText("Review note for Cafe");
	await noteInput.click();
	(noteInput.element() as HTMLElement).blur();
	expect(writes).not.toHaveBeenCalled();
});

it("says so when nothing needs review", async () => {
	stubFetch([]);
	await renderQueue();
	await expect.element(page.getByText("Nothing to review")).toBeVisible();
});

it("labels uncategorized rows Ready to Assign in Zero-Based Mode and Uncategorized in Forecast Mode", async () => {
	stubFetch([row("t1", "Market", { categoryId: null, categoryName: null })]);
	const zeroBased = await renderQueue({ budgetMode: "zero_based" });
	await expect.element(page.getByText(/Ready to Assign/)).toBeVisible();
	await zeroBased.unmount();

	stubFetch([row("t1", "Market", { categoryId: null, categoryName: null })]);
	await renderQueue({ budgetMode: "forecast" });
	await expect
		.element(page.getByText(/Checking · Uncategorized/))
		.toBeVisible();
});

it("paginates large Review Queues via cursor Load More in list and quick review", async () => {
	const { reads } = stubFetch([], {
		pages: {
			"": {
				transactions: [row("t1", "First Page Cafe")],
				nextCursor: "cursor-page-2",
			},
			"cursor-page-2": {
				transactions: [row("t2", "Second Page Bakery")],
				nextCursor: null,
			},
		},
	});
	await renderQueue({ pageSize: 1 });
	await expect.element(page.getByText("First Page Cafe")).toBeVisible();
	await expect
		.element(page.getByText("Second Page Bakery"))
		.not.toBeInTheDocument();
	expect(reads[0].searchParams.get("limit")).toBe("1");

	await page.getByRole("button", { name: "Load More" }).click();
	await expect.element(page.getByText("Second Page Bakery")).toBeVisible();
	expect(reads[1].searchParams.get("cursor")).toBe("cursor-page-2");
	await expect
		.element(page.getByRole("button", { name: "Load More" }))
		.not.toBeInTheDocument();
});

it("does not say everything is reviewed while a grouping's rows may be on a later page", async () => {
	stubFetch([], {
		pages: {
			"": {
				transactions: [row("t1", "First Page Cafe")],
				nextCursor: "cursor-page-2",
			},
			"cursor-page-2": {
				transactions: [
					row("t2", "Second Page Bakery", { matchState: "matched" }),
				],
				nextCursor: null,
			},
		},
	});
	await renderQueue({ pageSize: 1 });
	await page.getByRole("button", { name: "Matched Imports" }).click();
	await expect
		.element(page.getByText(/No matching transactions loaded yet/))
		.toBeVisible();
	await expect
		.element(page.getByText("Nothing to review"))
		.not.toBeInTheDocument();

	await page.getByRole("button", { name: "Load More" }).click();
	await expect.element(page.getByText("Second Page Bakery")).toBeVisible();

	await page.getByRole("button", { name: "Transfers" }).click();
	await expect.element(page.getByText("Nothing to review")).toBeVisible();
});
