import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	budget,
	budgetMember,
	category,
	categoryGroup,
	financialAccount,
	user,
} from "@/db/schema";
import type { Day } from "@/lib/contracts/common";
import { AccountService } from "@/lib/services/account-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

type Handler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response>;

interface Load {
	name: string;
	route: () => Promise<{
		Route: { options: { server?: { handlers?: unknown } } };
	}>;
	path: string;
	/** The figures in the response that what is due changes. */
	figures: (response: Response) => Promise<unknown>;
	expected: unknown;
}

const json =
	// biome-ignore lint/suspicious/noExplicitAny: each case picks from its own response shape
	(pick: (body: any) => unknown) => async (response: Response) =>
		pick(await response.json());

/** Rent of $1,500.00 on 2026-03-01, and two months of loan interest. */
const LOADS: Load[] = [
	{
		name: "Budget grid",
		route: () => import("@/routes/api/budgets/$budgetId/grid"),
		path: "grid?month=2026-03",
		figures: json(({ summary }) => summary.totalActivity),
		expected: -150_000,
	},
	{
		name: "register",
		route: () => import("@/routes/api/budgets/$budgetId/transactions/index"),
		path: "transactions?accountId=checking&reviewStatus=needs_review",
		figures: json(({ transactions }) =>
			transactions.map(({ date, amount }: { date: Day; amount: number }) => [
				date,
				amount,
			]),
		),
		expected: [["2026-03-01", -150_000]],
	},
	{
		name: "accounts",
		route: () => import("@/routes/api/budgets/$budgetId/accounts/index"),
		path: "accounts",
		figures: json((accounts) =>
			accounts.map(({ workingBalance }: { workingBalance: number }) => [
				workingBalance,
			]),
		),
		expected: [[-150_000], [-1_222_055]],
	},
	{
		name: "Scheduled Transactions",
		route: () =>
			import("@/routes/api/budgets/$budgetId/scheduled-transactions/index"),
		path: "scheduled-transactions",
		figures: json(([{ nextDate }]) => nextDate),
		expected: "2026-04-01",
	},
	{
		name: "Dashboard",
		route: () => import("@/routes/api/budgets/$budgetId/dashboard/index"),
		path: "dashboard",
		figures: json(({ payloads }) => payloads.net_worth.netWorth),
		expected: -1_372_055,
	},
	{
		name: "Net Worth report",
		route: () => import("@/routes/api/budgets/$budgetId/reports/net-worth"),
		path: "reports/net-worth?preset=last_6_months",
		figures: json(({ points }) => points.at(-1).netWorth),
		expected: -1_372_055,
	},
	{
		name: "Cash Flow report",
		route: () => import("@/routes/api/budgets/$budgetId/reports/cash-flow"),
		path: "reports/cash-flow?startDate=2026-03-01&endDate=2026-03-31",
		figures: json(({ totalExpenses }) => totalExpenses),
		expected: 150_000,
	},
	{
		name: "report export",
		route: () => import("@/routes/api/budgets/$budgetId/reports/export"),
		path: "reports/export?report=income_expense&format=csv&startDate=2026-03-01&endDate=2026-03-31",
		figures: async (response) => (await response.text()).includes("1500.00"),
		expected: true,
	},
	{
		name: "Review Queue summary",
		route: () => import("@/routes/api/budgets/$budgetId/review-queue/summary"),
		path: "review-queue/summary",
		figures: json(({ total }) => total),
		expected: 3,
	},
];

describe("in-app loads of what is due", () => {
	let db: ReturnType<typeof createTestDb>;
	const budgetId = "household";
	const on = (day: Day) => vi.setSystemTime(new Date(`${day}T12:00:00Z`));

	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers({ toFake: ["Date"] });
		on("2026-01-20");
		db = createTestDb();
		db.insert(user)
			.values(
				["owner", "editor", "viewer", "outsider"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		db.insert(budget)
			.values({ id: budgetId, name: "Household", createdBy: "owner" })
			.run();
		db.insert(budgetMember)
			.values(
				(["owner", "editor", "viewer"] as const).map((role) => ({
					id: role,
					budgetId,
					userId: role,
					role,
				})),
			)
			.run();
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: async ({ headers }: { headers: Headers }) => {
						const id = headers.get("x-test-user");
						return id ? { user: { id } } : null;
					},
				},
			},
		}));
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
	});

	/** $12,000.00 owed at 6.00% APR with $50.00 escrow, due on the 15th. */
	const openLoan = () =>
		new AccountService(db).create(budgetId, {
			name: "Car",
			type: "loan_auto",
			openingBalance: -1_200_000,
			openingDate: "2025-11-01",
			loanTerms: {
				aprBasisPoints: 600,
				minimumPayment: 40_000,
				monthlyEscrowFees: 5_000,
				paymentDueDay: 15,
			},
		});

	function scheduleRent() {
		db.insert(financialAccount)
			.values({ id: "checking", budgetId, name: "Checking", type: "checking" })
			.run();
		db.insert(categoryGroup)
			.values({ id: "housing", budgetId, name: "Housing" })
			.run();
		db.insert(category)
			.values({ id: "rent", groupId: "housing", name: "Rent" })
			.run();
		new ScheduledTransactionService(db).create(budgetId, {
			accountId: "checking",
			categoryId: "rent",
			frequency: "monthly",
			nextDate: "2026-03-01",
			amount: -150_000,
		});
	}

	/** What was posted, without the loan's Starting Balance. */
	const posted = () =>
		new TransactionService(db)
			.list(budgetId, { entryKind: "normal" })
			.transactions.map(({ date, amount }) => [date, amount])
			.sort();

	/** Opens the route as `userId`. Some routes throw a refusal, others return it. */
	async function open({ route, path }: Pick<Load, "route" | "path">) {
		const { Route } = await route();
		const handlers = Route.options.server?.handlers as { GET: Handler };
		return async (userId: string): Promise<Response> => {
			try {
				return await handlers.GET({
					params: { budgetId },
					request: new Request(
						`http://localhost/api/budgets/${budgetId}/${path}`,
						{ headers: { "x-test-user": userId } },
					),
				});
			} catch (refusal) {
				if (refusal instanceof Response) return refusal;
				throw refusal;
			}
		};
	}

	it.each(LOADS)(
		"$name posts nothing for an outsider, and once for a Viewer's overlapping requests",
		async ({ figures, expected, ...load }) => {
			scheduleRent();
			openLoan();
			on("2026-03-20");
			const get = await open(load);

			expect((await get("outsider")).status).toBe(403);
			expect(posted()).toEqual([]);

			const responses = await Promise.all([get("viewer"), get("viewer")]);
			for (const response of responses) {
				expect(response.status).toBe(200);
				expect(await figures(response)).toEqual(expected);
			}
			expect(posted()).toEqual([
				["2026-02-15", -11_000],
				["2026-03-01", -150_000],
				["2026-03-15", -11_055],
			]);
		},
	);

	it.each([
		[
			"flex-bucket-suggestions",
			() =>
				import(
					"@/routes/api/budgets/$budgetId/fresh-start.flex-bucket-suggestions"
				),
		],
		[
			"investment-accounts",
			() =>
				import(
					"@/routes/api/budgets/$budgetId/fresh-start.investment-accounts"
				),
		],
		[
			"rollover-balances?month=2026-04",
			() =>
				import("@/routes/api/budgets/$budgetId/fresh-start.rollover-balances"),
		],
	])(
		"Fresh Start %s posts nothing for a member who isn't the Owner",
		async (path, route) => {
			openLoan();
			on("2026-03-20");
			const get = await open({ route, path: `fresh-start/${path}` });

			for (const userId of ["viewer", "editor"])
				expect((await get(userId)).status).toBe(403);
			expect(posted()).toEqual([]);

			await get("owner");
			expect(posted()).toHaveLength(2);
		},
	);

	it("worked example: the Net Worth report's first request agrees with the Dashboard", async () => {
		openLoan();
		on("2026-03-20");
		const report = await open({
			route: () => import("@/routes/api/budgets/$budgetId/reports/net-worth"),
			path: "reports/net-worth?preset=last_6_months",
		});
		const dashboard = await open({
			route: () => import("@/routes/api/budgets/$budgetId/dashboard/index"),
			path: "dashboard",
		});

		const { points } = await (await report("viewer")).json();
		expect(points.at(-1)).toMatchObject({
			isToday: true,
			netWorth: -1_222_055,
		});
		const { payloads } = await (await dashboard("viewer")).json();
		expect(payloads.net_worth.netWorth).toBe(-1_222_055);
	});
});
