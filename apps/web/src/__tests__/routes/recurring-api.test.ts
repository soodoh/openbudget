import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import type {
	DetectedRecurringCandidateDto,
	RecurringMonthDto,
} from "@/lib/contracts/recurring";
import { generateId } from "@/lib/id";
import { createTestDb } from "../test-utils";

type RouteHandler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

describe("Recurring month API", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let actorRole: BudgetRole;

	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-03-15T12:00:00Z"));
		actorRole = "owner";
		db = createTestDb();
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "API User",
				email: "api@example.com",
				emailVerified: false,
			})
			.run();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	function seedBudget(mode: BudgetMode): string {
		const budgetId = generateId();
		const accountId = generateId();
		db.insert(schema.budget)
			.values({ id: budgetId, name: "Budget", mode, createdBy: userId })
			.run();
		db.insert(schema.financialAccount)
			.values({ id: accountId, budgetId, name: "Checking", type: "checking" })
			.run();
		db.insert(schema.scheduledTransaction)
			.values({
				id: generateId(),
				accountId,
				frequency: "monthly",
				nextDate: "2026-03-05",
				amount: -5_500,
				autoPost: true,
			})
			.run();
		return budgetId;
	}

	async function getMonth(budgetId: string, query: string): Promise<Response> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireSession: vi.fn(async () => ({ user: { id: userId } })),
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: userId },
				budgetRole: actorRole,
			})),
		}));
		const routeModule = await import(
			"@/routes/api/budgets/$budgetId/recurring"
		);
		const handlers = routeModule.Route.options.server?.handlers as
			| Record<string, RouteHandler>
			| undefined;
		const handler = handlers?.GET;
		if (!handler) throw new Error("Missing GET route handler");
		const res = await handler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/recurring${query}`,
			),
			params: { budgetId },
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	it.each(["zero_based", "forecast"] as const)(
		"lets a Viewer read a month in %s mode, with due auto-posts awaiting confirmation",
		async (mode) => {
			actorRole = "viewer";
			const budgetId = seedBudget(mode);

			const res = await getMonth(budgetId, "?month=2026-03");

			expect(res.status).toBe(200);
			const body = (await res.json()) as RecurringMonthDto;
			expect(body).toMatchObject({
				month: "2026-03",
				today: "2026-03-15",
				occurrences: [
					{
						dueDate: "2026-03-05",
						status: "upcoming",
						awaitingConfirmation: true,
						resolution: { via: "schedule", amount: -5_500 },
					},
				],
			});
		},
	);

	it("rejects a missing or malformed month with 400", async () => {
		const budgetId = seedBudget("zero_based");

		for (const query of ["", "?month=2026-13", "?month=2026-03-01"]) {
			expect((await getMonth(budgetId, query)).status).toBe(400);
		}
	});

	it.each(["zero_based", "forecast"] as const)(
		"lets a Viewer read Detected Recurring candidates in %s mode",
		async (mode) => {
			actorRole = "viewer";
			const budgetId = seedBudget(mode);
			const account = db.select().from(schema.financialAccount).get();
			const payeeId = generateId();
			db.insert(schema.payee)
				.values({ id: payeeId, budgetId, name: "Apple" })
				.run();
			for (const date of ["2026-01-03", "2026-02-03", "2026-03-03"]) {
				db.insert(schema.transaction)
					.values({
						id: generateId(),
						accountId: account?.id ?? "",
						payeeId,
						date,
						amount: -299,
					})
					.run();
			}
			vi.doMock("@/db", () => ({ db }));
			vi.doMock("@/lib/auth-middleware", () => ({
				requireSession: vi.fn(async () => ({ user: { id: userId } })),
				requireBudgetAccess: vi.fn(async () => ({
					user: { id: userId },
					budgetRole: actorRole,
				})),
			}));
			const routeModule = await import(
				"@/routes/api/budgets/$budgetId/recurring.detected"
			);
			const handler = (
				routeModule.Route.options.server?.handlers as
					| Record<string, RouteHandler>
					| undefined
			)?.GET;
			if (!handler) throw new Error("Missing GET route handler");
			const res = await handler({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/recurring/detected`,
				),
				params: { budgetId },
			});
			if (!(res instanceof Response)) throw new Error("Expected Response");

			expect(res.status).toBe(200);
			const body = (await res.json()) as DetectedRecurringCandidateDto[];
			expect(body).toMatchObject([
				{
					patternKey: '["apple","monthly","-299"]',
					payeeId,
					frequency: "monthly",
					suggestedAutoPost: true,
					occurrences: [
						{ date: "2026-01-03" },
						{ date: "2026-02-03" },
						{ date: "2026-03-03" },
					],
				},
			]);
		},
	);
});
