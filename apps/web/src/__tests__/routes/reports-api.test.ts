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

describe("in-app report routes", () => {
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

	async function get(handler: Handler, query: string): Promise<Response> {
		const response = await handler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/reports/x?${query}`,
			),
			params: { budgetId },
		});
		if (!(response instanceof Response)) throw new Error("Expected Response");
		return response;
	}

	it.each(REPORTS)(
		"%s answers a preset or explicit dates with the resolved dates",
		async (report) => {
			const handler = await loadHandler(report);
			const lastYear = new Date().getUTCFullYear() - 1;

			const preset = await get(handler, "preset=last_year");
			expect(preset.status).toBe(200);
			expect(await preset.json()).toMatchObject({
				startDate: `${lastYear}-01-01`,
				endDate: `${lastYear}-12-31`,
			});

			const dates = await get(
				handler,
				"startDate=2020-01-15&endDate=2024-12-20",
			);
			expect(dates.status).toBe(200);
			expect(await dates.json()).toMatchObject({
				startDate: "2020-01-15",
				endDate: "2024-12-20",
			});
		},
	);

	it.each(REPORTS)(
		"%s answers 400 for invalid, reversed and over-cap ranges",
		async (report) => {
			const handler = await loadHandler(report);
			for (const [query, message] of [
				["preset=next_month", "Unknown date preset"],
				["", "valid start and end date"],
				["startDate=2026-02-30&endDate=2026-03-01", "valid start and end date"],
				["startDate=2026-05-02&endDate=2026-05-01", "on or before"],
				["startDate=2020-01-31&endDate=2025-01-01", "60 months"],
			]) {
				const response = await get(handler, query);
				expect(response.status, query).toBe(400);
				expect(await response.json()).toEqual({
					error: expect.stringContaining(message),
				});
			}
		},
	);
});
