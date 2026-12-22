import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import type { DetectedRecurringCandidateDto } from "@/lib/contracts/recurring";
import { generateId } from "@/lib/id";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { createTestDb, rowCounts } from "../test-utils";

type RouteHandler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

const ROLE_RANK: Record<BudgetRole, number> = {
	viewer: 0,
	editor: 1,
	owner: 2,
};

const APPLE_299 = '["apple","monthly","-299"]';

describe("Detected Recurring actions API", () => {
	let db: ReturnType<typeof createTestDb>;
	let actorRole: BudgetRole;
	const budgetId = "budget";

	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-03-15T12:00:00Z"));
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
		db.insert(schema.payee)
			.values({ id: "apple", budgetId, name: "Apple" })
			.run();
		for (const date of ["2026-01-03", "2026-02-03", "2026-03-03"]) {
			db.insert(schema.transaction)
				.values({
					id: generateId(),
					accountId: "checking",
					payeeId: "apple",
					date,
					amount: -299,
				})
				.run();
		}
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function call(
		route: "detected" | "detected.dismiss" | "detected.promote",
		method: "GET" | "POST",
		body?: unknown,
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
			`@/routes/api/budgets/$budgetId/recurring.${route}.ts`
		);
		const handler = (
			routeModule.Route.options.server?.handlers as
				| Record<string, RouteHandler>
				| undefined
		)?.[method];
		if (!handler) throw new Error(`Missing ${method} ${route} handler`);
		const res = await handler({
			request: new Request(`http://localhost/${route}`, {
				method,
				...(body === undefined
					? {}
					: {
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify(body),
						}),
			}),
			params: { budgetId },
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	async function detectedKeys(): Promise<string[]> {
		const res = await call("detected", "GET");
		return ((await res.json()) as DetectedRecurringCandidateDto[]).map(
			({ patternKey }) => patternKey,
		);
	}

	it("dismisses a candidate for good, and again without error", async () => {
		expect(await detectedKeys()).toEqual([APPLE_299]);

		for (let attempt = 0; attempt < 2; attempt++) {
			const res = await call("detected.dismiss", "POST", {
				patternKey: APPLE_299,
			});
			expect(res.status).toBe(200);
		}

		expect(await detectedKeys()).toEqual([]);
	});

	it("promotes a candidate into a Scheduled Transaction with the chosen autoPost", async () => {
		const res = await call("detected.promote", "POST", {
			patternKey: APPLE_299,
			frequency: "monthly",
			autoPost: false,
		});

		expect(res.status).toBe(201);
		expect((await res.json()) as ScheduledTransactionDto).toMatchObject({
			payeeId: "apple",
			amount: -299,
			frequency: "monthly",
			autoPost: false,
			nextDate: "2026-04-03",
		});
		expect(new ScheduledTransactionService(db).list(budgetId)).toHaveLength(1);
		expect(await detectedKeys()).toEqual([]);
	});

	it("rejects a Viewer's dismiss and promote with 403 and writes nothing", async () => {
		actorRole = "viewer";
		const before = rowCounts(db);

		const dismissed = await call("detected.dismiss", "POST", {
			patternKey: APPLE_299,
		});
		const promoted = await call("detected.promote", "POST", {
			patternKey: APPLE_299,
			frequency: "monthly",
			autoPost: true,
		});

		expect([dismissed.status, promoted.status]).toEqual([403, 403]);
		expect(rowCounts(db)).toEqual(before);
		expect(await detectedKeys()).toEqual([APPLE_299]);
	});

	it("rejects a malformed body with 400 and an unknown pattern with 404", async () => {
		const malformed = await call("detected.promote", "POST", {
			patternKey: APPLE_299,
			frequency: "fortnightly",
			autoPost: true,
		});
		const unknown = await call("detected.dismiss", "POST", {
			patternKey: '["netflix","monthly","-1599"]',
		});

		expect(malformed.status).toBe(400);
		expect(unknown.status).toBe(404);
	});
});
