import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { MemberService } from "@/lib/services/member-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

const SESSION_COOKIE = "better-auth.session_token=signed-in";
const routesRoot = join(import.meta.dirname, "../../routes");
const apiRoot = join(routesRoot, "api");

/** Internal routes that don't use session auth at all. */
const NOT_SESSION_ROUTES = new Set([
	"api/auth/$.ts", // Better Auth's own endpoints: cookies only, no bearer plugin.
	"api/bank-sync/run.ts", // Cron trigger: its own shared secret, never a PAT.
]);

function routeFiles(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) return routeFiles(path);
		return entry.name.endsWith(".ts") ? [path] : [];
	});
}

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown> | unknown;

async function respond(
	handler: Handler,
	request: Request,
	params: Record<string, string>,
) {
	try {
		const response = await handler({ request, params });
		return response instanceof Response ? response : null;
	} catch (thrown) {
		if (thrown instanceof Response) return thrown;
		throw thrown;
	}
}

describe("Personal Access Tokens never reach workspace administration (ADR-0008)", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let budgetId: string;
	let editorMemberId: string;
	let secret: string;
	let tokenId: string;

	beforeAll(() => {
		vi.resetModules();
		db = createTestDb();
		const addUser = (email: string) => {
			const id = generateId();
			db.insert(schema.user)
				.values({
					id,
					name: email,
					email,
					emailVerified: false,
					createdAt: new Date(),
					updatedAt: new Date(),
				})
				.run();
			return id;
		};
		ownerId = addUser("owner@example.com");
		addUser("editor@example.com");
		budgetId = new BudgetService(db).create(ownerId, { name: "Household" }).id;
		editorMemberId = new MemberService(db).addByEmail(budgetId, {
			email: "editor@example.com",
			role: "editor",
		}).id;
		const created = new PersonalAccessTokenService(db).create(ownerId, {
			name: "Owner script",
			capability: "read_write",
			scopeMode: "all_budgets",
			expiry: "never",
		});
		secret = created.secret;
		tokenId = created.token.id;

		mockConfig();
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async ({ headers }: { headers: Headers }) =>
						headers.get("cookie")?.includes(SESSION_COOKIE)
							? {
									user: { id: ownerId, name: "Owner" },
									session: { id: "session-1" },
								}
							: null,
					),
				},
			},
		}));
	});

	afterAll(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
		vi.doUnmock("@/server/config");
	});

	const sessionRoutes = routeFiles(apiRoot)
		.map((path) => relative(routesRoot, path))
		.filter((path) => !path.startsWith("api/v1/"))
		.filter((path) => !NOT_SESSION_ROUTES.has(path))
		.sort();

	it("covers the admin routes the ADR names", () => {
		expect(sessionRoutes).toEqual(
			expect.arrayContaining([
				"api/settings/personal-access-tokens/index.ts",
				"api/settings/personal-access-tokens/$tokenId.ts",
				"api/budgets/$budgetId/members/index.ts",
				"api/budgets/$budgetId/members/$memberId.ts",
				"api/budgets/$budgetId.ts",
				"api/budgets/$budgetId/bank-sync/connections/index.ts",
				"api/budgets/$budgetId/bank-sync/connections/$connectionId.ts",
				"api/budgets/$budgetId/bank-sync/connections/$connectionId.reconnect.ts",
			]),
		);
	});

	it.each(sessionRoutes)(
		"%s refuses an Owner's read_write Personal Access Token, even beside a valid session cookie",
		async (file) => {
			const { Route } = await import(
				/* @vite-ignore */ `@/routes/${file.replace(/\.ts$/, "")}`
			);
			const handlers = Route.options.server?.handlers as
				| Record<string, Handler>
				| undefined;
			expect(handlers, file).toBeTruthy();
			const params: Record<string, string> = {
				budgetId,
				memberId: editorMemberId,
				tokenId,
			};
			const url = `http://localhost/${file.replace(/\.ts$/, "")}`;
			for (const [method, handler] of Object.entries(handlers ?? {})) {
				const bearerOnly: Record<string, string> = {
					authorization: `Bearer ${secret}`,
				};
				for (const headers of [
					bearerOnly,
					{ ...bearerOnly, cookie: SESSION_COOKIE },
				]) {
					const response = await respond(
						handler,
						new Request(url, {
							method,
							headers: { ...headers, "content-type": "application/json" },
							body: method === "GET" ? undefined : "{}",
						}),
						new Proxy(params, {
							get: (target, key: string) => target[key] ?? "unknown-id",
						}),
					);
					expect(
						response?.status,
						`${method} ${file} ${headers.cookie ? "with" : "without"} session`,
					).toBe(401);
				}
			}

			// Nothing an admin route guards changed.
			expect(new BudgetService(db).getById(budgetId)).toBeTruthy();
			expect(
				new MemberService(db)
					.list(budgetId)
					.map(({ role }) => role)
					.sort(),
			).toEqual(["editor", "owner"]);
			expect(
				new PersonalAccessTokenService(db).list(ownerId).map(({ id }) => id),
			).toEqual([tokenId]);
		},
	);

	it("ignores a bearer value that isn't a Personal Access Token and lets the session cookie decide", async () => {
		const { Route } = await import(
			"@/routes/api/settings/personal-access-tokens/index"
		);
		const handlers = Route.options.server?.handlers as unknown as Record<
			string,
			Handler
		>;
		const list = (headers: Record<string, string>) =>
			respond(
				handlers.GET,
				new Request("http://localhost/api/settings/personal-access-tokens", {
					headers,
				}),
				{},
			);
		const proxyBearer = { authorization: "Bearer proxy-forward-auth-token" };

		const withCookie = await list({ ...proxyBearer, cookie: SESSION_COOKIE });
		expect(withCookie?.status).toBe(200);
		const listed = ((await withCookie?.json()) ?? []) as { id: string }[];
		expect(listed.map(({ id }) => id)).toEqual([tokenId]);
		expect((await list(proxyBearer))?.status).toBe(401);
	});

	it("exposes no admin operation on /api/v1", () => {
		const forbidden =
			/token|member|invite|owner|bank-sync|bank-connection|connection|credential|secret|market-data|provider/i;
		for (const { method, path, operationId } of API_V1_ENDPOINTS) {
			expect(path, operationId).not.toMatch(forbidden);
			expect(operationId).not.toMatch(forbidden);
			if (path === "/budgets/{budgetId}") expect(method).not.toBe("DELETE");
		}
	});
});
