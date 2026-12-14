import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { createTestDb } from "../test-utils";

type Handler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

const REPORTS = ["spending-breakdown", "income-expense", "net-worth"] as const;

describe("in-app report routes range cap", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		const now = new Date();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Viewer",
				email: "viewer@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		budgetId = new BudgetService(db).create(userId, {
			name: "Household",
			mode: "forecast",
		}).id;
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
	});

	async function loadHandler(
		report: (typeof REPORTS)[number],
	): Promise<Handler> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: { getSession: vi.fn(async () => ({ user: { id: userId } })) },
			},
		}));
		const route = await import(
			`@/routes/api/budgets/$budgetId/reports/${report}`
		);
		const handlers = route.Route.options.server?.handlers as Record<
			string,
			Handler
		>;
		return handlers.GET;
	}

	async function get(
		handler: Handler,
		startMonth: string,
		endMonth: string,
	): Promise<Response> {
		const response = await handler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/reports/x?startMonth=${startMonth}&endMonth=${endMonth}`,
			),
			params: { budgetId },
		});
		if (!(response instanceof Response)) throw new Error("Expected Response");
		return response;
	}

	it.each(REPORTS)(
		"%s answers 200 for 60 months and 400 for 61",
		async (report) => {
			const handler = await loadHandler(report);

			expect((await get(handler, "2020-01", "2024-12")).status).toBe(200);

			const tooLong = await get(handler, "2020-01", "2025-01");
			expect(tooLong.status).toBe(400);
			expect(await tooLong.json()).toEqual({
				error: expect.stringContaining("60 months"),
			});
		},
	);
});
