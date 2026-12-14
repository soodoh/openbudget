import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import type { RecurringLinkCandidateDto } from "@/lib/contracts/recurring";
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

describe("Recurring Enter Now, Skip and Link API", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let actorRole: BudgetRole;
	const budgetId = "budget";
	const scheduleId = "bill";
	const rowId = "row";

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
			.values({ id: budgetId, name: "Budget", createdBy: "u" })
			.run();
		db.insert(schema.financialAccount)
			.values({ id: "checking", budgetId, name: "Checking", type: "checking" })
			.run();
		db.insert(schema.payee).values({ id: "gym", budgetId, name: "Gym" }).run();
		db.insert(schema.scheduledTransaction)
			.values({
				id: scheduleId,
				accountId: "checking",
				frequency: "biweekly",
				nextDate: "2026-03-01",
				anchorDay: 1,
				amount: -4_000,
				payeeId: "gym",
				autoPost: false,
			})
			.run();
		db.insert(schema.transaction)
			.values({
				id: rowId,
				accountId: "checking",
				date: "2026-03-08",
				amount: -4_000,
				payeeId: "gym",
				cleared: true,
			})
			.run();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function call(
		route: "link" | "link-candidates" | "post" | "skip" | "undo",
		init: { method: "GET" | "POST"; query?: string; body?: unknown },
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
			`@/routes/api/budgets/$budgetId/scheduled-transactions/$scheduleId.${route}.ts`
		);
		const handler = (
			routeModule.Route.options.server?.handlers as
				| Record<string, RouteHandler>
				| undefined
		)?.[init.method];
		if (!handler) throw new Error(`Missing ${init.method} ${route} handler`);
		const res = await handler({
			request: new Request(`http://localhost/${route}${init.query ?? ""}`, {
				method: init.method,
				...(init.body === undefined
					? {}
					: {
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify(init.body),
						}),
			}),
			params: { budgetId, scheduleId },
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	function statuses() {
		return new RecurringService(db)
			.getMonth(budgetId, "2026-03")
			.occurrences.map(({ dueDate, status }) => [dueDate, status]);
	}

	it("lets an Editor list candidates, Link one, then Skip the Missed occurrence", async () => {
		const candidates = await call("link-candidates", {
			method: "GET",
			query: "?occurrenceDate=2026-03-15",
		});
		expect(candidates.status).toBe(200);
		expect(
			((await candidates.json()) as RecurringLinkCandidateDto[]).map(
				({ transactionId }) => transactionId,
			),
		).toEqual([rowId]);

		const link = await call("link", {
			method: "POST",
			body: { occurrenceDate: "2026-03-15", transactionId: rowId },
		});
		expect(link.status).toBe(200);
		expect(await link.json()).toEqual({
			nextDate: "2026-03-01",
			completed: false,
		});
		const skip = await call("skip", {
			method: "POST",
			body: { occurrenceDate: "2026-03-01" },
		});
		expect(skip.status).toBe(200);

		expect(statuses()).toEqual([
			["2026-03-01", "skipped"],
			["2026-03-15", "paid_as_expected"],
			["2026-03-29", "upcoming"],
		]);
	});

	it("lets an Editor Enter Now a Missed occurrence without moving nextDate, once", async () => {
		const enter = await call("post", {
			method: "POST",
			body: { occurrenceDate: "2026-03-15" },
		});
		expect(enter.status).toBe(200);
		expect(await enter.json()).toMatchObject({
			nextDate: "2026-03-01",
			completed: false,
		});
		expect(
			db
				.select()
				.from(schema.transaction)
				.all()
				.filter(({ scheduledTransactionId }) => scheduledTransactionId)
				.map(({ date, amount, reviewStatus }) => [date, amount, reviewStatus]),
		).toEqual([["2026-03-15", -4_000, "reviewed"]]);

		const again = await call("post", {
			method: "POST",
			body: { occurrenceDate: "2026-03-15" },
		});
		expect(again.status).toBe(409);
		expect(
			db
				.select()
				.from(schema.transaction)
				.all()
				.filter(({ scheduledTransactionId }) => scheduledTransactionId),
		).toHaveLength(1);
	});

	it("rejects Enter Now with 409 when automatic Payee or Transaction Match resolution already pays the occurrence", async () => {
		// In beforeEach, the cleared 2026-03-08 Gym row resolves 2026-03-01 via Payee.
		const payeeResolved = await call("post", {
			method: "POST",
			body: { occurrenceDate: "2026-03-01" },
		});
		expect(payeeResolved.status).toBe(409);
		expect(await payeeResolved.json()).toEqual({
			error:
				"Scheduled occurrence is already paid by a transaction. Refresh and try again.",
		});

		// Add a Transaction Match row resolving 2026-03-29 and verify the same 409 response.
		db.insert(schema.transaction)
			.values({
				id: "matched-row",
				accountId: "checking",
				date: "2026-03-28",
				amount: -4_000,
				payeeId: "gym",
				cleared: true,
				reviewStatus: "needs_review",
				matchState: "matched",
				externalTransactionId: "ext-gym-28",
			})
			.run();
		const matchResolved = await call("post", {
			method: "POST",
			body: { occurrenceDate: "2026-03-29" },
		});
		expect(matchResolved.status).toBe(409);
		expect(await matchResolved.json()).toEqual({
			error:
				"Scheduled occurrence is already paid by a transaction. Refresh and try again.",
		});

		expect(
			db.select().from(schema.scheduledTransactionOccurrence).all(),
		).toEqual([]);
		expect(
			db
				.select({ nextDate: schema.scheduledTransaction.nextDate })
				.from(schema.scheduledTransaction)
				.all(),
		).toEqual([{ nextDate: "2026-03-01" }]);
		expect(
			db
				.select()
				.from(schema.transaction)
				.all()
				.filter(({ scheduledTransactionId }) => scheduledTransactionId),
		).toEqual([]);
	});

	it("rejects every Enter Now, Skip and Link request from a Viewer and records nothing", async () => {
		actorRole = "viewer";
		const before = statuses();

		for (const res of [
			await call("link-candidates", {
				method: "GET",
				query: "?occurrenceDate=2026-03-15",
			}),
			await call("link", {
				method: "POST",
				body: { occurrenceDate: "2026-03-15", transactionId: rowId },
			}),
			await call("skip", {
				method: "POST",
				body: { occurrenceDate: "2026-03-01" },
			}),
			await call("post", {
				method: "POST",
				body: { occurrenceDate: "2026-03-15" },
			}),
		]) {
			expect(res.status).toBe(403);
		}
		expect(statuses()).toEqual(before);
		expect(
			db.select().from(schema.scheduledTransactionOccurrence).all(),
		).toEqual([]);
	});

	it("lets an Editor undo a Skip and an Unlink; a second undo is a 409", async () => {
		await call("link", {
			method: "POST",
			body: { occurrenceDate: "2026-03-15", transactionId: rowId },
		});
		await call("skip", {
			method: "POST",
			body: { occurrenceDate: "2026-03-01" },
		});

		const unlink = await call("undo", {
			method: "POST",
			body: { occurrenceDate: "2026-03-15" },
		});
		expect(unlink.status).toBe(200);
		expect(await unlink.json()).toEqual({
			nextDate: "2026-03-15",
			completed: false,
		});
		const undoSkip = await call("undo", {
			method: "POST",
			body: { occurrenceDate: "2026-03-01" },
		});
		expect(undoSkip.status).toBe(200);
		expect(await undoSkip.json()).toEqual({
			nextDate: "2026-03-01",
			completed: false,
		});
		expect(statuses()).toEqual([
			["2026-03-01", "paid_as_expected"],
			["2026-03-15", "missed"],
			["2026-03-29", "upcoming"],
		]);

		const again = await call("undo", {
			method: "POST",
			body: { occurrenceDate: "2026-03-01" },
		});
		expect(again.status).toBe(409);
	});

	it("rejects undo from a Viewer and keeps the Skip", async () => {
		await call("skip", {
			method: "POST",
			body: { occurrenceDate: "2026-03-15" },
		});
		const before = statuses();
		actorRole = "viewer";

		const res = await call("undo", {
			method: "POST",
			body: { occurrenceDate: "2026-03-15" },
		});

		expect(res.status).toBe(403);
		expect(statuses()).toEqual(before);
		expect(before).toContainEqual(["2026-03-15", "skipped"]);
	});

	it("rejects malformed requests with 400", async () => {
		expect(
			(await call("link-candidates", { method: "GET", query: "" })).status,
		).toBe(400);
		expect(
			(
				await call("link", {
					method: "POST",
					body: { occurrenceDate: "2026-03-15" },
				})
			).status,
		).toBe(400);
	});
});
