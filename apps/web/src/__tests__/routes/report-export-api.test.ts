import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { EXPORTS_DISABLED_MESSAGE } from "@/lib/contracts/export";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { UserSettingsService } from "@/lib/services/user-settings-service";
import { createTestDb } from "../test-utils";

type Handler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response>;

const JANUARY = "startDate=2026-01-01&endDate=2026-01-31";

describe("report export route", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let sessionUser: string;
	let ownerId: string;
	let budgetId: string;

	function addUser(email: string) {
		const id = generateId();
		db.insert(schema.user).values({ id, name: email, email }).run();
		return id;
	}

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		ownerId = addUser("owner@example.com");
		sessionUser = ownerId;
		budgetId = new BudgetService(db).create(ownerId, {
			name: "Household",
		}).id;
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
	});

	async function get(query: string): Promise<Response> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () => ({ user: { id: sessionUser } })),
				},
			},
		}));
		const route = await import("@/routes/api/budgets/$budgetId/reports/export");
		const handlers = route.Route.options.server?.handlers as unknown as {
			GET: Handler;
		};
		return handlers.GET({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/reports/export?${query}`,
			),
			params: { budgetId },
		});
	}

	it.each([
		["csv", "text/csv; charset=utf-8"],
		["tsv", "text/tab-separated-values; charset=utf-8"],
	])("sends a Viewer a %s attachment", async (format, contentType) => {
		sessionUser = addUser("viewer@example.com");
		db.insert(schema.budgetMember)
			.values({
				id: generateId(),
				budgetId,
				userId: sessionUser,
				role: "viewer",
			})
			.run();

		const response = await get(
			`report=spending-trends&format=${format}&${JANUARY}`,
		);

		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toBe(contentType);
		expect(response.headers.get("Content-Disposition")).toBe(
			`attachment; filename="spending-trends-2026-01-01-to-2026-01-31.${format}"`,
		);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
	});

	it.each([
		`report=income-expense&format=csv&${JANUARY}`,
		`report=net-worth&format=tsv&${JANUARY}`,
		"report=nonsense&format=xlsx&preset=never&filters={&grouping=nope",
		"",
	])(
		"answers 403 with no report data under Hide Amounts: %s",
		async (query) => {
			new UserSettingsService(db).setHideAmounts(ownerId, true);

			const response = await get(query);

			expect(response.status).toBe(403);
			expect(response.headers.get("Content-Disposition")).toBeNull();
			expect(await response.json()).toEqual({
				error: EXPORTS_DISABLED_MESSAGE,
			});
		},
	);

	it.each([
		[
			`report=cash&format=csv&${JANUARY}`,
			"report must be one of: spending-breakdown, spending-trends, income-expense, net-worth",
		],
		[
			`report=net-worth&format=json&${JANUARY}`,
			"format must be one of: csv, tsv",
		],
		[
			`report=net-worth&format=csv&grouping=nope&${JANUARY}`,
			"Invalid report grouping",
		],
		[
			`report=net-worth&format=csv&filters={&${JANUARY}`,
			"Invalid report filters",
		],
	])("refuses %s", async (query, error) => {
		const response = await get(query);

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error });
	});
});
