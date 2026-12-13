import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Mock, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import {
	AmountsWorkspace,
	stubAmountsWorkspaceFetch,
} from "@/__tests__/components/amounts-workspace";
import { RecurringPage } from "@/components/recurring/recurring-page";
import type { Month, ScheduleStatus } from "@/lib/contracts/common";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import type {
	RecurringMonthDto,
	RecurringOccurrenceDto,
} from "@/lib/contracts/recurring";

/** Today in the harness budget (UTC): the month the List opens on. */
export const TODAY_MONTH = new Date().toISOString().slice(0, 7);

export const DEFAULT_ACCOUNTS = [
	{
		id: "checking",
		budgetId: "budget",
		name: "Checking",
		type: "checking",
		onBudget: true,
		closed: false,
		notes: null,
		sortOrder: 0,
		workingBalance: 0,
		clearedBalance: 0,
		unclearedBalance: 0,
		linkedCategoryId: null,
	},
];

export function schedule(
	overrides: Partial<ScheduledTransactionDto> & { id: string },
): ScheduledTransactionDto {
	return {
		accountId: "checking",
		accountName: "Checking",
		transferAccountId: null,
		transferAccountName: null,
		frequency: "monthly",
		intervalDays: null,
		nextDate: `${TODAY_MONTH}-28`,
		endDate: null,
		anchorDay: 28,
		autoPost: false,
		status: "active",
		amount: -299,
		payeeId: "apple",
		payeeName: "Apple",
		categoryId: null,
		categoryName: "Subscriptions",
		memo: null,
		tags: [],
		splits: [],
		...overrides,
	};
}

export function historyEntry(
	overrides: Partial<RecurringOccurrenceDto>,
): RecurringOccurrenceDto {
	return {
		scheduleId: "music",
		dueDate: "2026-02-03",
		scheduleStatus: "active",
		accountName: "Checking",
		transferAccountName: null,
		payeeName: "Apple",
		categoryName: "Subscriptions",
		expectedAmount: -299,
		status: "paid_as_expected",
		override: null,
		awaitingConfirmation: false,
		delta: null,
		resolution: {
			transactionId: "t1",
			accountId: "checking",
			date: "2026-02-04",
			amount: -299,
			via: "link",
		},
		...overrides,
	};
}

export interface AllRecurringApi {
	schedules: ScheduledTransactionDto[];
	history: Record<string, RecurringOccurrenceDto[]>;
	/** Every non-GET request the page sent, as `METHOD path` plus its body. */
	writes: { method: string; path: string; body: unknown }[];
	/** Every request the page sent, as `(url, init)` calls. */
	requests: Mock<(url: string, init?: RequestInit) => Promise<Response>>;
}

/**
 * Renders the Recurring page over one fake API that holds the schedules, so a
 * PATCH to one schedule shows up in the next list and month responses.
 */
export async function renderRecurring({
	schedules,
	history = {},
	readOnly = false,
	month,
	fetchMonth,
	fetchDetected,
	fetchAccounts,
	write,
	timezone = "UTC",
}: {
	schedules: ScheduledTransactionDto[];
	history?: Record<string, RecurringOccurrenceDto[]>;
	readOnly?: boolean;
	/** Overrides the month response; defaults to each Active schedule's due. */
	month?: (api: AllRecurringApi) => RecurringMonthDto;
	/** Answers each month request by its `month` query; wins over `month`. */
	fetchMonth?: (month: Month) => Promise<Response>;
	/** Answers `/recurring/detected` requests; defaults to an empty list. */
	fetchDetected?: () => Promise<Response>;
	/** Answers `/accounts` requests (for example, to hold accounts pending). */
	fetchAccounts?: () => Promise<Response>;
	/**
	 * Answers every write, and every read under a schedule other than its
	 * history (such as link candidates), instead of the schedule store.
	 */
	write?: (url: string, init?: RequestInit) => Promise<Response>;
	timezone?: string;
}) {
	const api: AllRecurringApi = {
		schedules: schedules.map((s) => ({ ...s })),
		history,
		writes: [],
		requests: vi.fn(async () => Response.json(null)),
	};
	const monthOf = (): RecurringMonthDto =>
		month?.(api) ?? {
			month: TODAY_MONTH as RecurringMonthDto["month"],
			today: `${TODAY_MONTH}-15`,
			occurrences: [],
		};
	api.requests = vi.fn(async (url: string, init?: RequestInit) => {
		const [path, query] = url.split("?");
		const method = init?.method ?? "GET";
		if (method !== "GET") {
			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			api.writes.push({ method, path, body });
			if (write) return write(url, init);
			const id = path.split("/").at(-1) ?? "";
			const target = api.schedules.find((s) => s.id === id);
			if (method === "PATCH" && target) {
				Object.assign(target, body);
				return Response.json(target);
			}
			if (method === "POST" && path.endsWith("/scheduled-transactions")) {
				const created = schedule({ id: "created", ...body });
				api.schedules.push(created);
				return Response.json(created);
			}
			throw new Error(`Unexpected write ${method} ${url}`);
		}
		if (path === "/api/budgets/budget/scheduled-transactions") {
			return Response.json(api.schedules);
		}
		if (
			write &&
			path.startsWith("/api/budgets/budget/scheduled-transactions/") &&
			!path.endsWith("/history")
		) {
			return write(url, init);
		}
		const historyMatch = path.match(
			/^\/api\/budgets\/budget\/scheduled-transactions\/([^/]+)\/history$/,
		);
		if (historyMatch) {
			return Response.json(api.history[historyMatch[1]] ?? []);
		}
		if (path === "/api/budgets/budget/recurring/detected") {
			return fetchDetected ? fetchDetected() : Response.json([]);
		}
		if (path === "/api/budgets/budget/recurring") {
			if (fetchMonth) {
				return fetchMonth(new URLSearchParams(query).get("month") as Month);
			}
			return Response.json(monthOf());
		}
		if (path === "/api/budgets/budget/accounts") {
			if (fetchAccounts) return fetchAccounts();
			return Response.json(DEFAULT_ACCOUNTS);
		}
		if (path === "/api/budgets/budget/payees") {
			return Response.json([
				{
					id: "apple",
					name: "Apple",
					autoCategoryId: null,
					autoCategoryMode: "off",
				},
			]);
		}
		if (path === "/api/budgets/budget/tags") return Response.json([]);
		if (path === "/api/budgets/budget/grid") {
			return Response.json({
				currency: "USD",
				month: TODAY_MONTH,
				groups: [],
			});
		}
		throw new Error(`Unexpected request ${url}`);
	});
	stubAmountsWorkspaceFetch(api.requests);
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await render(
		<QueryClientProvider client={client}>
			<AmountsWorkspace>
				<RecurringPage
					budgetId="budget"
					budgetMode="zero_based"
					currency="USD"
					timezone={timezone}
					readOnly={readOnly}
				/>
			</AmountsWorkspace>
		</QueryClientProvider>,
	);
	return api;
}

export async function openAllRecurring() {
	await page.getByRole("tab", { name: "All Recurring" }).click();
}

/** The schedule section for one lifecycle status. */
export function section(status: ScheduleStatus) {
	return page.getByTestId(`all-recurring-${status}`);
}
