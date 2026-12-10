import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { MemberService } from "@/lib/services/member-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

function handlersOf(route: {
	options: { server?: { handlers?: unknown } };
}): Record<string, Handler> {
	const handlers = route.options.server?.handlers;
	if (!handlers || typeof handlers === "function") {
		throw new Error("Missing route handlers");
	}
	return handlers as Record<string, Handler>;
}

async function respond(
	handler: Handler | undefined,
	request: Request,
): Promise<Response> {
	if (!handler) throw new Error(`No ${request.method} handler`);
	try {
		const response = await handler({ request, params: {} });
		if (!(response instanceof Response)) throw new Error("Expected Response");
		return response;
	} catch (thrown) {
		if (thrown instanceof Response) return thrown;
		throw thrown;
	}
}

describe("/api/v1 Budget reads", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let otherId: string;

	function addUser(name: string, email: string): string {
		const id = generateId();
		db.insert(schema.user)
			.values({
				id,
				name,
				email,
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		return id;
	}

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		ownerId = addUser("Token Owner", "owner@example.com");
		otherId = addUser("Other Person", "other@example.com");
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
		vi.doUnmock("@/server/config");
	});

	async function loadApi() {
		mockConfig();
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: { api: { getSession: vi.fn(async () => null) } },
		}));
		const route = await import("@/routes/api/v1/$");
		const handlers = handlersOf(route.Route);
		return (
			secret: string,
			path: string,
			init: { method?: string; body?: unknown } = {},
		) => {
			const method = init.method ?? "GET";
			return respond(
				handlers[method],
				new Request(`http://localhost/api/v1${path}`, {
					method,
					headers: { authorization: `Bearer ${secret}` },
					body: init.body === undefined ? undefined : JSON.stringify(init.body),
				}),
			);
		};
	}

	/** A Budget created by someone else, which `ownerId` joins with `role`. */
	function sharedBudget(
		name: string,
		role: "owner" | "editor" | "viewer",
		input: { currency?: string; mode?: "zero_based" | "forecast" } = {},
	) {
		const created = new BudgetService(db).create(otherId, { name, ...input });
		const member = new MemberService(db).addByEmail(created.id, {
			email: "owner@example.com",
			role,
		});
		return { id: created.id, memberId: member.id };
	}

	function createToken(
		input: { capability?: "read" | "read_write"; budgetIds?: string[] } = {},
	): string {
		return new PersonalAccessTokenService(db).create(ownerId, {
			name: "Companion",
			capability: input.capability ?? "read_write",
			scopeMode: input.budgetIds ? "selected_budgets" : "all_budgets",
			budgetIds: input.budgetIds,
			expiry: "never",
		}).secret;
	}

	it("worked example: a token scoped to Budget A sees only A, and losing membership in A refuses the next read", async () => {
		const call = await loadApi();
		const a = sharedBudget("Budget A", "editor");
		const b = sharedBudget("Budget B", "editor");
		const token = createToken({ budgetIds: [a.id] });

		const listed = await call(token, "/budgets");
		expect(listed.status).toBe(200);
		const { data } = (await listed.json()) as { data: Array<{ id: string }> };
		expect(data.map(({ id }) => id)).toEqual([a.id]);

		expect((await call(token, `/budgets/${b.id}`)).status).toBe(404);
		expect((await call(token, `/budgets/${a.id}`)).status).toBe(200);

		new MemberService(db).remove(a.id, a.memberId);

		const refused = await call(token, `/budgets/${a.id}`);
		expect(refused.status).toBe(404);
		expect(await refused.json()).toEqual({
			error: { code: "not_found", message: "Budget not found" },
		});
		expect(
			(await (await call(token, "/budgets")).json()) as { data: unknown[] },
		).toEqual({ data: [] });
		// The token itself is still live: it was neither revoked nor expired.
		expect((await call(token, "/user")).status).toBe(200);
	});

	it("lets an all_budgets token see every Budget its owner currently belongs to, including ones joined after it was created", async () => {
		const call = await loadApi();
		const own = new BudgetService(db).create(ownerId, { name: "Own" });
		const token = createToken();
		const later = sharedBudget("Joined later", "viewer");
		new BudgetService(db).create(otherId, { name: "Not a member" });

		const { data } = (await (await call(token, "/budgets")).json()) as {
			data: Array<{ id: string; name: string; role: string }>;
		};
		expect(
			data
				.map(({ name, role }) => ({ name, role }))
				.sort((x, y) => x.name.localeCompare(y.name)),
		).toEqual([
			{ name: "Joined later", role: "viewer" },
			{ name: "Own", role: "owner" },
		]);
		expect((await call(token, `/budgets/${later.id}`)).status).toBe(200);
		expect((await call(token, `/budgets/${own.id}`)).status).toBe(200);
	});

	it("describes each Budget with its currency and minor-unit exponent", async () => {
		const call = await loadApi();
		const yen = sharedBudget("Tokyo", "editor", {
			currency: "JPY",
			mode: "forecast",
		});
		const dinar = sharedBudget("Kuwait", "viewer", { currency: "KWD" });
		const token = createToken();

		const response = await call(token, `/budgets/${yen.id}`);
		expect(response.status).toBe(200);
		const { data } = (await response.json()) as {
			data: Record<string, unknown>;
		};
		expect(data).toEqual({
			id: yen.id,
			name: "Tokyo",
			mode: "forecast",
			currency: "JPY",
			minor_unit_exponent: 0,
			timezone: "UTC",
			role: "editor",
			created_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
			updated_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
		});

		const listed = (await (await call(token, "/budgets")).json()) as {
			data: Array<{
				id: string;
				currency: string;
				minor_unit_exponent: number;
			}>;
		};
		expect(listed.data.find(({ id }) => id === dinar.id)).toMatchObject({
			currency: "KWD",
			minor_unit_exponent: 3,
		});
	});

	it("answers 401 without a valid token and 404 for an unknown path", async () => {
		const call = await loadApi();
		const token = createToken();
		expect((await call("ob_pat_unknown", "/budgets")).status).toBe(401);
		const missing = await call(token, "/nothing-here");
		expect(missing.status).toBe(404);
		expect(await missing.json()).toMatchObject({
			error: { code: "not_found" },
		});
	});
});
