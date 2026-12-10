import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { mockConfig, type TestConfigOverrides } from "../test-config";
import { createTestDb } from "../test-utils";

const SESSION_COOKIE = "better-auth.session_token=signed-in";
const APP = "https://app.example.com";
const OTHER = "https://evil.example.com";
const START = new Date("2026-12-01T12:00:00.000Z");

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

function handlersOf(route: {
	options: { server?: { handlers?: unknown } };
}): Record<string, Handler | undefined> {
	const handlers = route.options.server?.handlers;
	if (!handlers || typeof handlers === "function") {
		throw new Error("Missing route handlers");
	}
	return handlers as Record<string, Handler | undefined>;
}

async function call(
	handler: Handler | undefined,
	request: Request,
): Promise<Response> {
	if (!handler) throw new Error("Missing HTTP handler");
	try {
		const response = await handler({ request, params: {} });
		if (!(response instanceof Response)) throw new Error("Expected Response");
		return response;
	} catch (thrown) {
		if (thrown instanceof Response) return thrown;
		throw thrown;
	}
}

describe("/api/v1 rate limiting and CORS", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;

	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(START);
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
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
		vi.doUnmock("@/server/config");
	});

	async function setup(config: TestConfigOverrides = {}) {
		mockConfig(config);
		const getSession = vi.fn(async ({ headers }: { headers: Headers }) =>
			headers.get("cookie")?.includes(SESSION_COOKIE)
				? {
						user: { id: userId, name: "Budget Owner" },
						session: { id: "session-1" },
					}
				: null,
		);
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({ auth: { api: { getSession } } }));
		const [userRoute, tokensRoute] = await Promise.all([
			import("@/routes/api/v1/$"),
			import("@/routes/api/settings/personal-access-tokens/index"),
		]);
		const user = handlersOf(userRoute.Route);
		const tokens = handlersOf(tokensRoute.Route);
		const createToken = () =>
			new PersonalAccessTokenService(db).create(userId, {
				name: "Companion",
				capability: "read",
				scopeMode: "all_budgets",
				expiry: "never",
			}).secret;
		return {
			user,
			tokens,
			createToken,
			getUser: (secret: string, headers: Record<string, string> = {}) =>
				call(
					user.GET,
					new Request("http://localhost/api/v1/user", {
						headers: { authorization: `Bearer ${secret}`, ...headers },
					}),
				),
			preflight: (origin: string) =>
				call(
					user.OPTIONS,
					new Request("http://localhost/api/v1/user", {
						method: "OPTIONS",
						headers: {
							origin,
							"access-control-request-method": "GET",
							"access-control-request-headers": "authorization",
						},
					}),
				),
		};
	}

	function advance(ms: number) {
		vi.setSystemTime(new Date(Date.now() + ms));
	}

	describe("rate limiting", () => {
		it("limits each token on its own over a sliding 60 seconds", async () => {
			const api = await setup({ apiRateLimitPerMin: 3 });
			const t = api.createToken();
			const u = api.createToken();

			const first = await api.getUser(t);
			expect(first.status).toBe(200);
			expect(first.headers.get("ratelimit-limit")).toBe("3");
			expect(first.headers.get("ratelimit-remaining")).toBe("2");
			expect(first.headers.get("ratelimit-reset")).toBe("60");
			expect(first.headers.get("retry-after")).toBeNull();

			advance(10_000);
			const second = await api.getUser(t);
			expect(second.status).toBe(200);
			expect(second.headers.get("ratelimit-remaining")).toBe("1");
			advance(10_000);
			const third = await api.getUser(t);
			expect(third.status).toBe(200);
			expect(third.headers.get("ratelimit-remaining")).toBe("0");

			advance(10_000);
			const fourth = await api.getUser(t);
			expect(fourth.status).toBe(429);
			expect(fourth.headers.get("retry-after")).toBe("30");
			expect(fourth.headers.get("ratelimit-limit")).toBe("3");
			expect(fourth.headers.get("ratelimit-remaining")).toBe("0");
			expect(fourth.headers.get("ratelimit-reset")).toBe("30");
			expect(await fourth.json()).toEqual({
				error: {
					code: "rate_limited",
					message: expect.stringContaining("too many requests"),
				},
			});

			// Token U, owned by the same user, has its own window.
			const other = await api.getUser(u);
			expect(other.status).toBe(200);
			expect(other.headers.get("ratelimit-remaining")).toBe("2");

			// Just before T's first request leaves the window, T is still refused.
			advance(29_999);
			const early = await api.getUser(t);
			expect(early.status).toBe(429);
			expect(early.headers.get("retry-after")).toBe("1");

			// Once the window slides past T's first request, T gets one more.
			advance(1);
			const slid = await api.getUser(t);
			expect(slid.status).toBe(200);
			expect(slid.headers.get("ratelimit-remaining")).toBe("0");
			expect((await api.getUser(t)).status).toBe(429);
		});

		it("shares one allowance across every endpoint and marks error responses", async () => {
			const api = await setup({ apiRateLimitPerMin: 2 });
			const t = api.createToken();
			const get = (path: string) =>
				call(
					api.user.GET,
					new Request(`http://localhost/api/v1${path}`, {
						headers: { authorization: `Bearer ${t}` },
					}),
				);

			const budgets = await get("/budgets");
			expect(budgets.status).toBe(200);
			expect(budgets.headers.get("ratelimit-remaining")).toBe("1");

			const missing = await get("/no-such-endpoint");
			expect(missing.status).toBe(404);
			expect(missing.headers.get("ratelimit-remaining")).toBe("0");

			expect((await api.getUser(t)).status).toBe(429);
		});

		it("never limits, and adds no headers, when the limit is 0", async () => {
			const api = await setup({
				apiRateLimitPerMin: 0,
				apiCorsOrigins: [APP],
			});
			const t = api.createToken();
			for (let i = 0; i < 25; i += 1) {
				const response = await api.getUser(t, { origin: APP });
				expect(response.status).toBe(200);
				expect(response.headers.get("access-control-allow-origin")).toBe(APP);
				expect(
					response.headers.get("access-control-expose-headers"),
				).toBeNull();
				expect(response.headers.get("ratelimit-limit")).toBeNull();
				expect(response.headers.get("ratelimit-remaining")).toBeNull();
				expect(response.headers.get("ratelimit-reset")).toBeNull();
				expect(response.headers.get("retry-after")).toBeNull();
			}
		});

		it("limits by default at 300 requests a minute", async () => {
			const api = await setup();
			const t = api.createToken();
			for (let i = 0; i < 300; i += 1) {
				expect((await api.getUser(t)).status).toBe(200);
			}
			expect((await api.getUser(t)).status).toBe(429);
		});

		it("does not spend a token's allowance on requests that fail to authenticate", async () => {
			const api = await setup({ apiRateLimitPerMin: 1 });
			const t = api.createToken();
			for (let i = 0; i < 3; i += 1) {
				const response = await api.getUser("ob_pat_doesnotexist");
				expect(response.status).toBe(401);
				expect(response.headers.get("ratelimit-limit")).toBeNull();
			}
			expect((await api.getUser(t)).status).toBe(200);
		});
	});

	describe("CORS", () => {
		it("answers a preflight from an allowlisted origin without authentication", async () => {
			const api = await setup({ apiCorsOrigins: [APP] });
			const response = await api.preflight(APP);
			expect(response.status).toBe(204);
			expect(response.headers.get("access-control-allow-origin")).toBe(APP);
			expect(response.headers.get("access-control-allow-methods")).toContain(
				"GET",
			);
			expect(
				response.headers.get("access-control-allow-headers")?.toLowerCase(),
			).toContain("authorization");
			expect(response.headers.get("vary")).toContain("Origin");
			expect(
				response.headers.get("access-control-allow-credentials"),
			).toBeNull();
		});

		it("adds the allowlisted origin to real responses, including errors", async () => {
			const api = await setup({ apiCorsOrigins: [APP], apiRateLimitPerMin: 1 });
			const t = api.createToken();

			const ok = await api.getUser(t, { origin: APP });
			expect(ok.status).toBe(200);
			expect(ok.headers.get("access-control-allow-origin")).toBe(APP);
			expect(ok.headers.get("vary")).toContain("Origin");
			expect(ok.headers.get("access-control-expose-headers")).toMatch(
				/RateLimit-Limit.*Retry-After/i,
			);

			const limited = await api.getUser(t, { origin: APP });
			expect(limited.status).toBe(429);
			expect(limited.headers.get("access-control-allow-origin")).toBe(APP);

			const unauthorized = await api.getUser("ob_pat_nope", { origin: APP });
			expect(unauthorized.status).toBe(401);
			expect(unauthorized.headers.get("access-control-allow-origin")).toBe(APP);
		});

		it("keeps the CORS and rate-limit headers on an unexpected server error", async () => {
			const api = await setup({ apiCorsOrigins: [APP], apiRateLimitPerMin: 5 });
			const { UserSettingsService } = await import(
				"@/lib/services/user-settings-service"
			);
			vi.spyOn(UserSettingsService.prototype, "getProfile").mockImplementation(
				() => {
					throw new Error("SQLITE_IOERR: disk I/O error");
				},
			);
			const errors = vi.spyOn(console, "error").mockImplementation(() => {});
			try {
				const failed = await api.getUser(api.createToken(), { origin: APP });
				expect(failed.status).toBe(500);
				expect(await failed.json()).toEqual({
					error: {
						code: "internal_error",
						message: "Something went wrong on the server",
					},
				});
				expect(failed.headers.get("access-control-allow-origin")).toBe(APP);
				expect(failed.headers.get("ratelimit-remaining")).toBe("4");
				expect(errors).toHaveBeenCalled();
			} finally {
				errors.mockRestore();
				vi.restoreAllMocks();
			}
		});

		it("gives other origins, and requests without an origin, no CORS headers", async () => {
			const api = await setup({ apiCorsOrigins: [APP] });
			const t = api.createToken();

			const preflight = await api.preflight(OTHER);
			expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
			expect(preflight.headers.get("access-control-allow-methods")).toBeNull();

			const real = await api.getUser(t, { origin: OTHER });
			expect(real.status).toBe(200);
			expect(real.headers.get("access-control-allow-origin")).toBeNull();

			const sameSite = await api.getUser(t);
			expect(sameSite.headers.get("access-control-allow-origin")).toBeNull();
		});

		it("allows no origin when the allowlist is empty", async () => {
			const api = await setup();
			const preflight = await api.preflight(APP);
			expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
			const real = await api.getUser(api.createToken(), { origin: APP });
			expect(real.headers.get("access-control-allow-origin")).toBeNull();
		});

		it("does not rate-limit preflights", async () => {
			const api = await setup({ apiCorsOrigins: [APP], apiRateLimitPerMin: 1 });
			const t = api.createToken();
			for (let i = 0; i < 5; i += 1) {
				expect((await api.preflight(APP)).status).toBe(204);
			}
			expect((await api.getUser(t, { origin: APP })).status).toBe(200);
		});

		it("does not apply to the internal session routes", async () => {
			const api = await setup({ apiCorsOrigins: [APP] });
			expect(api.tokens.OPTIONS).toBeUndefined();
			const response = await call(
				api.tokens.GET,
				new Request("http://localhost/api/settings/personal-access-tokens", {
					headers: { cookie: SESSION_COOKIE, origin: APP },
				}),
			);
			expect(response.status).toBe(200);
			expect(response.headers.get("access-control-allow-origin")).toBeNull();
			expect(response.headers.get("ratelimit-limit")).toBeNull();
		});
	});
});
