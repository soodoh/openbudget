import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import type { RecurringOccurrenceDto } from "@/lib/contracts/recurring";
import { RecurringService } from "@/lib/services/recurring-service";
import { createTestDb } from "../test-utils";

type RouteHandler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

const ROLE_RANK: Record<BudgetRole, number> = {
	viewer: 0,
	editor: 1,
	owner: 2,
};

describe("All Recurring manager API", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let actorRole: BudgetRole;
	const budgetId = "budget";

	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-03-20T12:00:00Z"));
		actorRole = "editor";
		db = createTestDb();
		db.insert(schema.user)
			.values({
				id: "u",
				name: "U",
				email: "u@example.com",
				emailVerified: false,
			})
			.run();
		db.insert(schema.budget)
			.values([
				{ id: budgetId, name: "Budget", createdBy: "u" },
				{ id: "other", name: "Other", createdBy: "u" },
			])
			.run();
		db.insert(schema.financialAccount)
			.values([
				{ id: "checking", budgetId, name: "Checking", type: "checking" },
				{
					id: "other-checking",
					budgetId: "other",
					name: "Other Checking",
					type: "checking",
				},
			])
			.run();
		db.insert(schema.payee)
			.values({ id: "apple", budgetId, name: "Apple" })
			.run();
		// Two schedules on the same Payee.
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "small",
					accountId: "checking",
					frequency: "monthly",
					nextDate: "2026-03-03",
					anchorDay: 3,
					amount: -299,
					payeeId: "apple",
					autoPost: false,
				},
				{
					id: "large",
					accountId: "checking",
					frequency: "monthly",
					nextDate: "2026-03-10",
					anchorDay: 10,
					amount: -999,
					payeeId: "apple",
					autoPost: false,
				},
				{
					id: "foreign",
					accountId: "other-checking",
					frequency: "monthly",
					nextDate: "2026-03-10",
					anchorDay: 10,
					amount: -100,
					autoPost: false,
				},
			])
			.run();
		db.insert(schema.transaction)
			.values({
				id: "feb",
				accountId: "checking",
				date: "2026-02-04",
				amount: -299,
				payeeId: "apple",
				cleared: true,
			})
			.run();
		db.insert(schema.scheduledTransactionOccurrence)
			.values({
				scheduledTransactionId: "small",
				occurrenceDate: "2026-02-03",
				status: "linked",
				linkedTransactionId: "feb",
			})
			.run();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function call(
		route: "" | ".history",
		scheduleId: string,
		init: { method: "GET" | "PATCH"; body?: unknown; budget?: string },
	): Promise<Response> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(
				async (
					_request: Request,
					_id: string,
					minRole: BudgetRole = "viewer",
				) => {
					if (ROLE_RANK[actorRole] < ROLE_RANK[minRole]) {
						throw Response.json({ error: "Forbidden" }, { status: 403 });
					}
					return { user: { id: "u" }, budgetRole: actorRole };
				},
			),
		}));
		const routeModule = await import(
			`@/routes/api/budgets/$budgetId/scheduled-transactions/$scheduleId${route}.ts`
		);
		const handler = (
			routeModule.Route.options.server?.handlers as
				| Record<string, RouteHandler>
				| undefined
		)?.[init.method];
		if (!handler) throw new Error(`Missing ${init.method} ${route} handler`);
		const res = await handler({
			request: new Request("http://localhost/schedule", {
				method: init.method,
				...(init.body === undefined
					? {}
					: {
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify(init.body),
						}),
			}),
			params: { budgetId: init.budget ?? budgetId, scheduleId },
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	function projected() {
		return new RecurringService(db)
			.getMonth(budgetId, "2026-04")
			.occurrences.map(({ scheduleId }) => scheduleId);
	}

	it.each(["paused", "ended"] as const)(
		"lets an Editor move one schedule to %s and back, leaving its sibling on the same Payee alone and keeping its history",
		async (status) => {
			expect(projected()).toEqual(["small", "large"]);

			const changed = await call("", "small", {
				method: "PATCH",
				body: { status },
			});
			expect(changed.status).toBe(200);
			expect(((await changed.json()) as ScheduledTransactionDto).status).toBe(
				status,
			);
			expect(projected()).toEqual(["large"]);

			const history = await call(".history", "small", { method: "GET" });
			expect(history.status).toBe(200);
			expect(
				((await history.json()) as RecurringOccurrenceDto[]).map(
					({ dueDate, scheduleStatus }) => [dueDate, scheduleStatus],
				),
			).toEqual([["2026-02-03", status]]);

			const resumed = await call("", "small", {
				method: "PATCH",
				body: { status: "active" },
			});
			expect(resumed.status).toBe(200);
			expect(projected()).toEqual(["small", "large"]);
		},
	);

	it("rejects a Viewer's Pause, Resume and End, and changes nothing, yet lets them read history", async () => {
		actorRole = "viewer";
		for (const status of ["paused", "ended", "active"] as const) {
			const res = await call("", "small", {
				method: "PATCH",
				body: { status },
			});
			expect(res.status).toBe(403);
		}
		expect(
			db
				.select()
				.from(schema.scheduledTransaction)
				.all()
				.map((s) => s.status),
		).toEqual(["active", "active", "active"]);

		const history = await call(".history", "small", { method: "GET" });
		expect(history.status).toBe(200);
		expect(((await history.json()) as unknown[]).length).toBe(1);
	});

	it("answers 404 for another budget's schedule", async () => {
		const res = await call(".history", "foreign", { method: "GET" });
		expect(res.status).toBe(404);
		const patched = await call("", "foreign", {
			method: "PATCH",
			body: { status: "paused" },
		});
		expect(patched.status).toBe(404);
	});
});
