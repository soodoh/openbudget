import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BudgetRole } from "@/lib/contracts/common";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

const KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";
const budgetId = "budget-1";

describe("/api/budgets/$budgetId/bank-sync", () => {
	beforeEach(() => {
		vi.resetModules();
	});

	afterEach(() => {
		vi.doUnmock("@/server/config");
		vi.doUnmock("@/lib/auth-middleware");
		vi.doUnmock("@/db");
	});

	async function getOverview(role: BudgetRole): Promise<Response> {
		vi.doMock("@/db", () => ({ db: createTestDb() }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: "user-1" },
				budgetRole: role,
			})),
		}));
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/bank-sync/index"
		);
		const handlers = Route.options.server?.handlers;
		const handler =
			handlers && typeof handlers !== "function" ? handlers.GET : undefined;
		if (typeof handler !== "function") {
			throw new Error("Missing bank-sync GET handler");
		}
		const response = await handler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/bank-sync`,
			),
			params: { budgetId },
		} as Parameters<typeof handler>[0]);
		if (!(response instanceof Response)) throw new Error("Expected Response");
		return response;
	}

	it("reports Bank Sync as disabled with setup instructions when the key is unset", async () => {
		mockConfig({ encryptionKey: null });

		const response = await getOverview("owner");

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			status: {
				enabled: false,
				reason: "missing_key",
				message: expect.stringContaining("OPENBUDGET_ENCRYPTION_KEY_FILE"),
			},
			permissions: { canConfigure: true, canSync: true },
			connections: [],
			links: [],
		});
	});

	it("reports an invalid key as disabled without echoing the key", async () => {
		const badKey = "correct horse battery staple";
		mockConfig({ encryptionKey: badKey });

		const response = await getOverview("owner");
		const text = await response.text();

		expect(response.status).toBe(200);
		expect(JSON.parse(text).status).toMatchObject({
			enabled: false,
			reason: "invalid_key",
		});
		expect(text).not.toContain(badKey);
	});

	it("reports Bank Sync as enabled without exposing key material", async () => {
		mockConfig({ encryptionKey: KEY });

		const response = await getOverview("owner");
		const text = await response.text();

		expect(JSON.parse(text).status).toEqual({ enabled: true });
		expect(text).not.toContain(KEY);
		expect(text).not.toContain(Buffer.from(KEY, "base64").toString("hex"));
	});

	it.each([
		["owner", { canConfigure: true, canSync: true }],
		["editor", { canConfigure: false, canSync: true }],
		["viewer", { canConfigure: false, canSync: false }],
	] as const)(
		"lets %s open Bank Sync with role-based permissions",
		async (role, permissions) => {
			mockConfig({ encryptionKey: KEY });

			const response = await getOverview(role);

			expect(response.status).toBe(200);
			expect((await response.json()).permissions).toEqual(permissions);
		},
	);
});
