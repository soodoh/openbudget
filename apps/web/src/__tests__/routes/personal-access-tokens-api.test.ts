import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type {
	CreatedPersonalAccessToken,
	PersonalAccessTokenSummary,
} from "@/lib/contracts/personal-access-tokens";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

const SESSION_COOKIE = "better-auth.session_token=signed-in";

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

async function call(
	handler: Handler | undefined,
	request: Request,
	params: Record<string, string> = {},
): Promise<Response> {
	if (!handler) throw new Error("Missing HTTP handler");
	try {
		const response = await handler({ request, params });
		if (!(response instanceof Response)) throw new Error("Expected Response");
		return response;
	} catch (thrown) {
		if (thrown instanceof Response) return thrown;
		throw thrown;
	}
}

describe("Personal Access Token routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Budget Owner",
				email: "owner@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		budgetId = new BudgetService(db).create(userId, { name: "Household" }).id;
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
		vi.doUnmock("@/server/config");
	});

	async function loadRoutes() {
		// A session exists only when the browser sends its session cookie.
		const getSession = vi.fn(async ({ headers }: { headers: Headers }) =>
			headers.get("cookie")?.includes(SESSION_COOKIE)
				? {
						user: { id: userId, name: "Budget Owner" },
						session: { id: "session-1" },
					}
				: null,
		);
		mockConfig();
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({ auth: { api: { getSession } } }));
		const [tokensRoute, tokenRoute, userRoute] = await Promise.all([
			import("@/routes/api/settings/personal-access-tokens/index"),
			import("@/routes/api/settings/personal-access-tokens/$tokenId"),
			import("@/routes/api/v1/user"),
		]);
		const tokens = handlersOf(tokensRoute.Route);
		const token = handlersOf(tokenRoute.Route);
		const user = handlersOf(userRoute.Route);
		return {
			list: (headers: HeadersInit) =>
				call(
					tokens.GET,
					new Request("http://localhost/api/settings/personal-access-tokens", {
						headers,
					}),
				),
			create: (headers: HeadersInit, body: unknown) =>
				call(
					tokens.POST,
					new Request("http://localhost/api/settings/personal-access-tokens", {
						method: "POST",
						headers,
						body: JSON.stringify(body),
					}),
				),
			revoke: (headers: HeadersInit, tokenId: string) =>
				call(
					token.DELETE,
					new Request(
						`http://localhost/api/settings/personal-access-tokens/${tokenId}`,
						{ method: "DELETE", headers },
					),
					{ tokenId },
				),
			getUser: (headers: HeadersInit) =>
				call(
					user.GET,
					new Request("http://localhost/api/v1/user", { headers }),
				),
		};
	}

	const session = { cookie: SESSION_COOKIE };
	const bearer = (secret: string) => ({ authorization: `Bearer ${secret}` });

	async function createToken(
		routes: Awaited<ReturnType<typeof loadRoutes>>,
		body: Record<string, unknown> = {},
	) {
		const response = await routes.create(session, {
			name: "Companion",
			capability: "read_write",
			scopeMode: "all_budgets",
			expiry: "never",
			...body,
		});
		expect(response.status).toBe(201);
		return (await response.json()) as CreatedPersonalAccessToken;
	}

	it("creates a token from a session, shows the secret once, lists it without the secret, and revokes it", async () => {
		const routes = await loadRoutes();
		const { secret, token } = await createToken(routes, {
			name: "Shortcuts",
			capability: "read",
			scopeMode: "selected_budgets",
			budgetIds: [budgetId],
			expiry: "1y",
		});
		expect(secret).toMatch(/^ob_pat_/);
		expect(token).toMatchObject({
			name: "Shortcuts",
			tokenPrefix: secret.slice(0, 12),
			capability: "read",
			scopeMode: "selected_budgets",
			budgets: [{ id: budgetId, name: "Household" }],
			lastUsedAt: null,
		});

		const listed = await routes.list(session);
		expect(listed.status).toBe(200);
		const body = await listed.text();
		expect(body).not.toContain(secret);
		expect(JSON.parse(body)).toEqual([token]);

		const revoked = await routes.revoke(session, token.id);
		expect(revoked.status).toBe(200);
		expect(await (await routes.list(session)).json()).toEqual([]);
	});

	it("rejects an invalid create body", async () => {
		const routes = await loadRoutes();
		const response = await routes.create(session, {
			name: "No scope",
			capability: "read",
			scopeMode: "selected_budgets",
			budgetIds: [],
			expiry: "never",
		});
		expect(response.status).toBe(400);
		expect(await (await routes.list(session)).json()).toEqual([]);
	});

	it("refuses to create, list, or revoke tokens with bearer auth, even a read_write token owned by a Budget Owner", async () => {
		const routes = await loadRoutes();
		const { secret, token } = await createToken(routes);
		const withBearer = bearer(secret);
		const withBoth = { ...session, ...withBearer };

		for (const headers of [withBearer, withBoth]) {
			expect((await routes.list(headers)).status).toBe(401);
			expect(
				(
					await routes.create(headers, {
						name: "Minted by a script",
						capability: "read_write",
						scopeMode: "all_budgets",
						expiry: "never",
					})
				).status,
			).toBe(401);
			expect((await routes.revoke(headers, token.id)).status).toBe(401);
		}

		const listed = (await (
			await routes.list(session)
		).json()) as PersonalAccessTokenSummary[];
		expect(listed.map(({ name }) => name)).toEqual(["Companion"]);
	});

	it("returns the token owner from GET /api/v1/user and records lastUsedAt", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-01T12:00:00.000Z"));
		const routes = await loadRoutes();
		const { secret } = await createToken(routes);

		vi.setSystemTime(new Date("2026-12-02T08:30:00.000Z"));
		const response = await routes.getUser(bearer(secret));
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			data: {
				id: userId,
				name: "Budget Owner",
				email: "owner@example.com",
				image: null,
			},
		});
		const [listed] = (await (
			await routes.list(session)
		).json()) as PersonalAccessTokenSummary[];
		expect(listed.lastUsedAt).toBe("2026-12-02T08:30:00.000Z");
	});

	it("answers GET /api/v1/user with 401 for a missing, malformed, unknown, expired, or revoked token", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-01T12:00:00.000Z"));
		const routes = await loadRoutes();
		const expiring = await createToken(routes, { expiry: "30d" });
		const revoked = await createToken(routes);
		expect((await routes.getUser(bearer(revoked.secret))).status).toBe(200);
		expect((await routes.revoke(session, revoked.token.id)).status).toBe(200);

		const unauthorized = [
			{},
			session,
			{ authorization: "Basic dXNlcjpwYXNz" },
			{ authorization: "Bearer" },
			{ authorization: `Token ${expiring.secret}` },
			{ authorization: `Bearer ${expiring.secret} ${expiring.secret}` },
			bearer("ob_pat_doesnotexist"),
			bearer(revoked.secret),
		];
		for (const headers of unauthorized) {
			const response = await routes.getUser(headers);
			expect(response.status, JSON.stringify(headers)).toBe(401);
			expect(response.headers.get("www-authenticate")).toBe("Bearer");
		}

		expect((await routes.getUser(bearer(expiring.secret))).status).toBe(200);
		vi.setSystemTime(new Date("2026-12-31T12:00:00.000Z"));
		expect((await routes.getUser(bearer(expiring.secret))).status).toBe(401);
	});
});
