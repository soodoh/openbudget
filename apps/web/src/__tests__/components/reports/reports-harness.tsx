import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi } from "vitest";
import { render } from "vitest-browser-react";
import { AmountsWorkspace } from "@/__tests__/components/amounts-workspace";
import { Reports } from "@/components/reports/reports";
import type { BudgetMode } from "@/lib/contracts/common";

export const MAY = { startDate: "2026-05-01", endDate: "2026-05-31" };

const ACCOUNTS = [
	{ id: "checking", name: "Checking", type: "checking", onBudget: true },
	{
		id: "savings",
		name: "Old Savings",
		type: "savings",
		onBudget: true,
		closed: true,
	},
	{ id: "visa", name: "Visa", type: "credit_card", onBudget: true },
	{ id: "house", name: "House", type: "real_estate", onBudget: false },
];

const category = (id: string, name: string, isHidden = false) => ({
	id,
	name,
	isHidden,
	linkedAccountId: null,
});
const GROUPS = [
	{
		id: "cards",
		name: "Credit Card Payments",
		isHidden: false,
		categories: [{ ...category("pay-visa", "Visa"), linkedAccountId: "visa" }],
	},
	{
		id: "food",
		name: "Food",
		isHidden: false,
		categories: [
			category("groceries", "Groceries"),
			category("dining", "Dining", true),
		],
	},
	{
		id: "home",
		name: "Home",
		isHidden: false,
		categories: [category("rent", "Rent")],
	},
];
const TAGS = [
	{ id: "vacation", name: "Vacation", isArchived: false },
	{ id: "reimbursable", name: "Reimbursable", isArchived: false },
	{ id: "work", name: "Work", isArchived: true },
];
export const ANA = { userId: "ana", name: "Ana" };
export const BEN = { userId: "ben", name: "Ben" };
const PAYEES = [
	{ id: "cafe", name: "Cafe", isHidden: false },
	{ id: "store-b", name: "Store B", isHidden: true },
];

export async function renderReports() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await render(
		<QueryClientProvider client={client}>
			<AmountsWorkspace>
				<Reports
					budgetId="report-budget"
					currency="USD"
					timezone="America/Los_Angeles"
				/>
			</AmountsWorkspace>
		</QueryClientProvider>,
	);
}

export const requestUrl = (report: string, query: string) =>
	`/api/budgets/report-budget/reports/${report}?${query}`;

/**
 * Answers every report, for May 2026 or the custom dates asked for, and the
 * lists the filters offer. The Budget is Ana's alone, and Zero-Based, unless
 * told otherwise.
 */
export function stubReports({
	members = [ANA],
	showAttributionOnSolo = false,
	mode = "zero_based" as BudgetMode,
} = {}) {
	const requests = vi.fn(async (url: string) => {
		const [path, query] = url.split("?");
		const params = new URLSearchParams(query);
		const range = {
			startDate: params.get("startDate") ?? MAY.startDate,
			endDate: params.get("endDate") ?? MAY.endDate,
		};
		if (path.endsWith("/spending-breakdown"))
			return Response.json({
				...range,
				total: 12050,
				items: [
					{ categoryId: "dining", categoryName: "Dining Out", amount: 12050 },
				],
			});
		if (path.endsWith("/income-expense"))
			return Response.json({
				...range,
				rows: [
					{ month: "2026-05", income: 25000, expenses: 12050, net: 12950 },
				],
			});
		if (path.endsWith("/net-worth"))
			return Response.json({
				...range,
				points: [
					{
						month: "2026-05",
						assets: 75000,
						liabilities: 20000,
						netWorth: 55000,
					},
				],
			});
		if (path.endsWith("/accounts")) return Response.json(ACCOUNTS);
		if (path.endsWith("/grid")) return Response.json({ groups: GROUPS });
		if (path.endsWith("/payees")) return Response.json(PAYEES);
		if (path.endsWith("/tags")) return Response.json(TAGS);
		if (path === "/api/budgets")
			return Response.json([
				{ id: "report-budget", mode, members, showAttributionOnSolo },
			]);
		throw new Error(`Unexpected request ${url}`);
	});
	vi.stubGlobal("fetch", requests);
	return {
		requests,
		urls: () => requests.mock.calls.map(([url]) => url),
	};
}
