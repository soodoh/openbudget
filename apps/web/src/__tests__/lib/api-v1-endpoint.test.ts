import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import * as schema from "@/db/schema";
import { handleApiV1Request } from "@/lib/api-v1/dispatch";
import {
	dataEnvelope,
	defineBudgetEndpoint,
	defineUserEndpoint,
} from "@/lib/api-v1/endpoint";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";
import { generateId } from "@/lib/id";
import {
	AssignmentConflictError,
	BudgetGridError,
} from "@/lib/services/budget-grid-service";
import {
	BudgetService,
	BudgetServiceError,
} from "@/lib/services/budget-service";
import { CategoryServiceError } from "@/lib/services/category-service";
import { ExportServiceError } from "@/lib/services/export-service";
import { ForecastActualServiceError } from "@/lib/services/forecast-actual-service";
import { ImportServiceError } from "@/lib/services/import-service";
import { MemberService } from "@/lib/services/member-service";
import { ServiceError } from "@/lib/services/payee-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { ReportServiceError } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

describe("/api/v1 endpoint guards", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let otherId: string;
	const renamed = vi.fn();

	// What a later ticket's write endpoint looks like.
	const renameNote = defineBudgetEndpoint(
		{
			method: "POST",
			path: "/budgets/{budgetId}/notes/{noteId}",
			operationId: "renameNote",
			summary: "Rename a note",
			tag: "Notes",
			access: "write",
			params: z.object({ budgetId: z.string(), noteId: z.string() }),
			query: z.object({ dry_run: z.enum(["true", "false"]).optional() }),
			body: z.object({ name: z.string().min(1) }),
			response: dataEnvelope(z.object({ id: z.string(), name: z.string() })),
			successStatus: 201,
		},
		({ params, query, body, budget }) => {
			renamed({ params, query, body, budget });
			return { data: { id: params.noteId, name: body.name } };
		},
	);
	const touchProfile = defineUserEndpoint(
		{
			method: "PATCH",
			path: "/user/touch",
			operationId: "touchProfile",
			summary: "Touch the profile",
			tag: "User",
			access: "write",
			response: z.object({ ok: z.boolean() }),
		},
		() => ({ ok: true }),
	);
	const endpoints = [...API_V1_ENDPOINTS, renameNote, touchProfile];

	function addUser(email: string): string {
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
	}

	beforeEach(() => {
		renamed.mockReset();
		db = createTestDb();
		ownerId = addUser("owner@example.com");
		otherId = addUser("other@example.com");
	});

	function joinBudget(role: "owner" | "editor" | "viewer") {
		const { id } = new BudgetService(db).create(otherId, { name: "Shared" });
		const member = new MemberService(db).addByEmail(id, {
			email: "owner@example.com",
			role,
		});
		return { id, memberId: member.id };
	}

	function token(capability: "read" | "read_write"): string {
		return new PersonalAccessTokenService(db).create(ownerId, {
			name: "Script",
			capability,
			scopeMode: "all_budgets",
			expiry: "never",
		}).secret;
	}

	function call(
		secret: string,
		method: string,
		path: string,
		body?: unknown,
	): Promise<Response> {
		return handleApiV1Request(
			db,
			endpoints,
			new Request(`http://localhost/api/v1${path}`, {
				method,
				headers: { authorization: `Bearer ${secret}` },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
	}

	it("runs a write endpoint for an Editor's read_write token with parsed params, query and body", async () => {
		const budget = joinBudget("editor");
		const response = await call(
			token("read_write"),
			"POST",
			`/budgets/${budget.id}/notes/n%201?dry_run=true`,
			{ name: "Groceries" },
		);
		expect(response.status).toBe(201);
		expect(await response.json()).toEqual({
			data: { id: "n 1", name: "Groceries" },
		});
		expect(renamed).toHaveBeenCalledWith({
			params: { budgetId: budget.id, noteId: "n 1" },
			query: { dry_run: "true" },
			body: { name: "Groceries" },
			budget: { id: budget.id, role: "editor" },
		});
	});

	it("refuses write endpoints to read tokens, even an Owner's", async () => {
		const budget = joinBudget("owner");
		const secret = token("read");
		const refused = await call(
			secret,
			"POST",
			`/budgets/${budget.id}/notes/n`,
			{
				name: "x",
			},
		);
		expect(refused.status).toBe(403);
		expect(await refused.json()).toMatchObject({
			error: { code: "insufficient_scope" },
		});
		expect((await call(secret, "PATCH", "/user/touch")).status).toBe(403);
		expect(renamed).not.toHaveBeenCalled();
		expect((await call(secret, "GET", `/budgets/${budget.id}`)).status).toBe(
			200,
		);
	});

	it("caps a read_write token by the owner's live Budget Role: a Viewer can never write, and a demotion applies to the next request", async () => {
		const viewing = joinBudget("viewer");
		const editing = joinBudget("editor");
		const secret = token("read_write");

		const asViewer = await call(
			secret,
			"POST",
			`/budgets/${viewing.id}/notes/n`,
			{ name: "x" },
		);
		expect(asViewer.status).toBe(403);
		expect(await asViewer.json()).toMatchObject({
			error: { code: "forbidden" },
		});
		expect((await call(secret, "GET", `/budgets/${viewing.id}`)).status).toBe(
			200,
		);

		expect(
			(
				await call(secret, "POST", `/budgets/${editing.id}/notes/n`, {
					name: "x",
				})
			).status,
		).toBe(201);
		new MemberService(db).updateRole(editing.id, editing.memberId, "viewer");
		expect(
			(
				await call(secret, "POST", `/budgets/${editing.id}/notes/n`, {
					name: "x",
				})
			).status,
		).toBe(403);
		expect(renamed).toHaveBeenCalledTimes(1);
	});

	it("answers 404 for a Budget outside the token's reach before checking capability", async () => {
		joinBudget("editor");
		const foreign = new BudgetService(db).create(otherId, { name: "Theirs" });
		const response = await call(
			token("read"),
			"POST",
			`/budgets/${foreign.id}/notes/n`,
			{ name: "x" },
		);
		expect(response.status).toBe(404);
		expect(renamed).not.toHaveBeenCalled();
	});

	it("answers 400 for a request that doesn't match the endpoint's schemas, and 405 for an unsupported method", async () => {
		const budget = joinBudget("editor");
		const secret = token("read_write");
		const path = `/budgets/${budget.id}/notes/n`;

		const badBody = await call(secret, "POST", path, { name: "" });
		expect(badBody.status).toBe(400);
		expect(await badBody.json()).toMatchObject({
			error: {
				code: "invalid_request",
				message: expect.stringMatching(/^body\.name: /),
			},
		});
		expect(
			(await call(secret, "POST", `${path}?dry_run=maybe`, { name: "x" }))
				.status,
		).toBe(400);
		expect(
			(
				await handleApiV1Request(
					db,
					endpoints,
					new Request(`http://localhost/api/v1${path}`, {
						method: "POST",
						headers: { authorization: `Bearer ${secret}` },
						body: "{not json",
					}),
				)
			).status,
		).toBe(400);

		const wrongMethod = await call(secret, "DELETE", path);
		expect(wrongMethod.status).toBe(405);
		expect(wrongMethod.headers.get("allow")).toBe("POST");
		expect(renamed).not.toHaveBeenCalled();
	});

	it("answers 400 for a malformed path encoding", async () => {
		const budget = joinBudget("editor");
		const response = await call(
			token("read_write"),
			"POST",
			`/budgets/${budget.id}/notes/%E0`,
			{ name: "x" },
		);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({
			error: { code: "invalid_request" },
		});
	});

	it("routes to the most specific path template whatever the registration order", async () => {
		const budget = joinBudget("viewer");
		const byId = defineBudgetEndpoint(
			{
				method: "GET",
				path: "/budgets/{budgetId}/months/{month}",
				operationId: "getMonth",
				summary: "Get a month",
				tag: "Months",
				access: "read",
				params: z.object({ budgetId: z.string(), month: z.string() }),
				response: z.object({ which: z.string() }),
			},
			({ params }) => ({ which: params.month }),
		);
		const current = defineBudgetEndpoint(
			{
				method: "GET",
				path: "/budgets/{budgetId}/months/current",
				operationId: "getCurrentMonth",
				summary: "Get the current month",
				tag: "Months",
				access: "read",
				response: z.object({ which: z.string() }),
			},
			() => ({ which: "current endpoint" }),
		);
		const secret = token("read");
		const get = (path: string) =>
			handleApiV1Request(
				db,
				[byId, current],
				new Request(`http://localhost/api/v1${path}`, {
					headers: { authorization: `Bearer ${secret}` },
				}),
			);
		expect(
			await (await get(`/budgets/${budget.id}/months/current`)).json(),
		).toEqual({
			which: "current endpoint",
		});
		expect(
			await (await get(`/budgets/${budget.id}/months/2026-12`)).json(),
		).toEqual({
			which: "2026-12",
		});
	});

	it("answers an unexpected failure with a 500 in the v1 envelope, keeping the rate-limit headers", async () => {
		const failing = (handler: () => unknown, operationId: string) =>
			defineUserEndpoint(
				{
					method: "GET",
					path: `/${operationId}`,
					operationId,
					summary: "Fails",
					tag: "Broken",
					access: "read",
					response: z.object({ ok: z.boolean() }),
				},
				handler as () => { ok: boolean },
			);
		const endpoints = [
			// The handler's output fails its own response schema.
			failing(() => ({ ok: "yes" }), "badResponse"),
			failing(() => {
				throw new Error("SQLITE_BUSY: database is locked");
			}, "databaseDown"),
		];
		const secret = token("read");
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			for (const path of ["/badResponse", "/databaseDown"]) {
				const response = await handleApiV1Request(
					db,
					endpoints,
					new Request(`http://localhost/api/v1${path}`, {
						headers: { authorization: `Bearer ${secret}` },
					}),
					{
						rateLimit: () => ({
							headers: { "RateLimit-Limit": "300" },
							refused: false,
						}),
					},
				);
				expect(response.status, path).toBe(500);
				expect(response.headers.get("RateLimit-Limit"), path).toBe("300");
				const body = await response.json();
				expect(body).toEqual({
					error: {
						code: "internal_error",
						message: "Something went wrong on the server",
					},
				});
			}
			expect(errors).toHaveBeenCalledTimes(2);
		} finally {
			errors.mockRestore();
		}
	});

	it("passes a service error's details through inside the v1 error", async () => {
		const conflicting = defineUserEndpoint(
			{
				method: "GET",
				path: "/conflict",
				operationId: "conflict",
				summary: "Conflicts",
				tag: "Broken",
				access: "read",
				response: z.object({}),
			},
			() => {
				throw new ServiceError(409, "Name already taken", {
					existing_id: "p1",
				});
			},
		);
		const response = await handleApiV1Request(
			db,
			[conflicting],
			new Request("http://localhost/api/v1/conflict", {
				headers: { authorization: `Bearer ${token("read")}` },
			}),
		);
		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({
			error: {
				code: "conflict",
				message: "Name already taken",
				existing_id: "p1",
			},
		});
	});

	it.each([
		[
			"ReportServiceError",
			() => new ReportServiceError(400, "bad range"),
			400,
			"invalid_request",
		],
		[
			"CategoryServiceError",
			() => new CategoryServiceError("Category not found", 404),
			404,
			"not_found",
		],
		[
			"ImportServiceError",
			() => new ImportServiceError(422, "bad rows"),
			422,
			"unprocessable_entity",
		],
		[
			"ForecastActualServiceError",
			() => new ForecastActualServiceError(404, "No such month"),
			404,
			"not_found",
		],
		[
			"ExportServiceError",
			() => new ExportServiceError(404, "No budget"),
			404,
			"not_found",
		],
		[
			"BudgetServiceError",
			() => new BudgetServiceError("Not allowed", 403),
			403,
			"forbidden",
		],
		[
			"BudgetGridError",
			() => new BudgetGridError("Not found", 404),
			404,
			"not_found",
		],
		[
			"AssignmentConflictError",
			() => new AssignmentConflictError("c1"),
			409,
			"conflict",
		],
	] as const)(
		"maps a %s that escapes a handler to its 4xx instead of a 500",
		async (_name, makeError, status, code) => {
			const failing = defineUserEndpoint(
				{
					method: "GET",
					path: "/failing",
					operationId: "failing",
					summary: "Fails",
					tag: "Broken",
					access: "read",
					response: z.object({}),
				},
				() => {
					throw makeError();
				},
			);
			const response = await handleApiV1Request(
				db,
				[failing],
				new Request("http://localhost/api/v1/failing", {
					headers: { authorization: `Bearer ${token("read")}` },
				}),
			);
			expect(response.status).toBe(status);
			expect(await response.json()).toEqual({
				error: { code, message: makeError().message },
			});
		},
	);

	it.each(["POST", "PATCH", "PUT", "DELETE"] as const)(
		"rejects a %s endpoint that doesn't declare access: write",
		(method) => {
			const fields = {
				method,
				path: "/budgets/{budgetId}",
				operationId: "sneakyWrite",
				summary: "Sneaky",
				tag: "Budgets",
				access: "read",
				response: z.object({}),
			} as const;
			expect(() => defineBudgetEndpoint(fields, () => ({}))).toThrow(
				/access: "write"/,
			);
			expect(() =>
				defineUserEndpoint({ ...fields, path: "/user" }, () => ({})),
			).toThrow(/access: "write"/);
		},
	);

	it("rejects an endpoint whose params schema doesn't match its path", () => {
		expect(() =>
			defineBudgetEndpoint(
				{
					method: "GET",
					path: "/budgets/{budgetId}/notes/{noteId}",
					operationId: "broken",
					summary: "Broken",
					tag: "Notes",
					access: "read",
					response: z.object({}),
				},
				() => ({}),
			),
		).toThrow(/noteId/);
	});
});

describe("/api/v1 PATCH bodies", () => {
	const patches = API_V1_ENDPOINTS.filter(({ method }) => method === "PATCH");

	// A new PATCH endpoint is covered by being registered. Its body schema takes
	// `.refine(...changesSomething())`; one that must accept an empty body is
	// left out here by `operationId`, with the reason.
	it.each(patches)(
		"$operationId refuses a body that changes nothing",
		({ operationId, body }) => {
			for (const sent of [{}, { unknown_key: 1 }]) {
				expect(
					body?.safeParse(sent).success,
					`${operationId} accepts ${JSON.stringify(sent)}`,
				).toBe(false);
			}
		},
	);
});
