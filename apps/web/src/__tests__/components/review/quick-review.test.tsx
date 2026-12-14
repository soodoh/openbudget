import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { QuickReview } from "@/components/review/quick-review";
import type { BudgetMode } from "@/lib/contracts/common";
import type { TransactionDto } from "@/lib/contracts/ledger";
import type { BudgetMemberDto } from "@/lib/contracts/planning";
import { HideAmountsProvider } from "@/lib/hide-amounts";

const bo: BudgetMemberDto = {
	id: "m-bo",
	budgetId: "b",
	userId: "bo",
	name: "Bo",
	email: "bo@example.com",
	role: "editor",
	avatarMode: "initials_color",
	avatarEmoji: null,
	hasAvatarImage: false,
};

function card(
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
		payeeId: null,
		payeeName,
		categoryId: "c",
		categoryName: "Dining",
		memo: null,
		originalStatement: null,
		cleared: true,
		reconciled: false,
		reviewStatus: "needs_review",
		reviewerId: null,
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

function stubWrites() {
	const writes = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			writes(url, init?.method, JSON.parse(String(init?.body)));
			return Response.json({ ok: true, count: 1 });
		}),
	);
	return writes;
}

function renderCards(
	cards: TransactionDto[],
	{
		budgetMode = "zero_based",
		readOnly = false,
		hideAmounts = false,
	}: {
		budgetMode?: BudgetMode;
		readOnly?: boolean;
		hideAmounts?: boolean;
	} = {},
) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<HideAmountsProvider hideAmounts={hideAmounts}>
				<QuickReview
					budgetId="b"
					budgetMode={budgetMode}
					currency="USD"
					cards={cards}
					reviewers={[bo]}
					readOnly={readOnly}
					loading={false}
				/>
			</HideAmountsProvider>
		</QueryClientProvider>,
	);
}

afterEach(() => vi.unstubAllGlobals());

it("marks a card reviewed, moves to the next, and offers Undo", async () => {
	const writes = stubWrites();
	await renderCards([card("t1", "Cafe"), card("t2", "Market")]);
	await expect.element(page.getByText("1 of 2")).toBeVisible();
	await page.getByRole("button", { name: "Mark Reviewed" }).click();
	await expect.element(page.getByText("Market")).toBeVisible();
	await expect.element(page.getByText("Marked reviewed")).toBeVisible();
	expect(writes).toHaveBeenCalledWith(
		"/api/budgets/b/transactions/bulk",
		"POST",
		{
			transactionIds: ["t1"],
			action: "set_review_status",
			reviewStatus: "reviewed",
		},
	);
});

it("undoes Mark Reviewed, restoring Needs Review and the note", async () => {
	const writes = stubWrites();
	await renderCards([card("t1", "Cafe", { reviewNote: "split it?" })]);
	await page.getByRole("button", { name: "Mark Reviewed" }).click();
	await expect.element(page.getByText("All caught up")).toBeVisible();
	await page.getByRole("button", { name: "Undo" }).click();
	await expect.element(page.getByText("Cafe")).toBeVisible();
	expect(writes).toHaveBeenLastCalledWith(
		"/api/budgets/b/transactions/bulk",
		"POST",
		{
			transactionIds: ["t1"],
			action: "set_review_status",
			reviewStatus: "needs_review",
			reviewNote: "split it?",
		},
	);
});

it("skips without a server call and undoes the skip", async () => {
	const writes = stubWrites();
	await renderCards([card("t1", "Cafe"), card("t2", "Market")]);
	await page.getByRole("button", { name: "Skip" }).click();
	await expect.element(page.getByText("Market")).toBeVisible();
	await page.getByRole("button", { name: "Undo" }).click();
	await expect.element(page.getByText("Cafe")).toBeVisible();
	expect(writes).not.toHaveBeenCalled();
});

it("reassigns to a member", async () => {
	const writes = stubWrites();
	await renderCards([card("t1", "Cafe")]);
	await page.getByRole("combobox", { name: "Reassign to" }).selectOptions("bo");
	await page.getByRole("button", { name: "Reassign" }).click();
	await expect.element(page.getByText("Reassigned")).toBeVisible();
	expect(writes).toHaveBeenCalledWith(
		"/api/budgets/b/transactions/bulk",
		"POST",
		{
			transactionIds: ["t1"],
			action: "set_reviewer",
			reviewerId: "bo",
		},
	);
});

it("masks the amount under Hide Amounts and never edits it", async () => {
	stubWrites();
	await renderCards([card("t1", "Cafe")], { hideAmounts: true });
	await expect.element(page.getByText("••••••")).toBeVisible();
	await expect.element(page.getByText("$12.50")).not.toBeInTheDocument();
	await expect
		.element(page.getByRole("textbox", { name: /amount/i }))
		.not.toBeInTheDocument();
});

it("lets a Viewer skip but not mark reviewed or reassign", async () => {
	stubWrites();
	await renderCards([card("t1", "Cafe")], { readOnly: true });
	await expect
		.element(page.getByRole("button", { name: "Skip" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Mark Reviewed" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("combobox", { name: "Reassign to" }))
		.not.toBeInTheDocument();
});

it("labels uncategorized cards Ready to Assign in Zero-Based Mode and Uncategorized in Forecast Mode", async () => {
	stubWrites();
	const zeroBased = await renderCards(
		[card("t1", "Cafe", { categoryId: null, categoryName: null })],
		{ budgetMode: "zero_based" },
	);
	await expect
		.element(page.getByText("Ready to Assign", { exact: true }))
		.toBeVisible();
	await zeroBased.unmount();

	await renderCards(
		[card("t1", "Cafe", { categoryId: null, categoryName: null })],
		{ budgetMode: "forecast" },
	);
	await expect
		.element(page.getByText("Uncategorized", { exact: true }))
		.toBeVisible();
});

it("offers Load More instead of All caught up when more pages remain", async () => {
	stubWrites();
	const onLoadMore = vi.fn();
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await render(
		<QueryClientProvider client={client}>
			<HideAmountsProvider hideAmounts={false}>
				<QuickReview
					budgetId="b"
					currency="USD"
					cards={[card("t1", "Cafe")]}
					reviewers={[bo]}
					readOnly={false}
					loading={false}
					hasMore
					onLoadMore={onLoadMore}
				/>
			</HideAmountsProvider>
		</QueryClientProvider>,
	);

	await page.getByRole("button", { name: "Skip" }).click();
	await expect.element(page.getByText("More to review")).toBeVisible();
	await page.getByRole("button", { name: "Load More" }).click();
	expect(onLoadMore).toHaveBeenCalledOnce();
});
