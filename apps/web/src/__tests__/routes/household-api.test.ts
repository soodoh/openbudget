import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { createTestDb } from "../test-utils";

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response> | Response;

/** Invite, redeem, leave, transfer and preference routes, signed in as one user at a time. */
describe("household collaboration routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ids: Record<"owner" | "editor" | "viewer" | "newcomer", string>;
	let activeUserId: string;
	let budgetId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		ids = {
			owner: generateId(),
			editor: generateId(),
			viewer: generateId(),
			newcomer: generateId(),
		};
		activeUserId = ids.owner;
		db.insert(schema.user)
			.values(
				Object.entries(ids).map(([name, id]) => ({
					id,
					name,
					email: `${name}@example.com`,
					emailVerified: false,
				})),
			)
			.run();
		budgetId = new BudgetService(db).create(ids.owner, {
			name: "Home",
			mode: "zero_based",
		}).id;
		db.insert(schema.budgetMember)
			.values([
				{ id: generateId(), budgetId, userId: ids.editor, role: "editor" },
				{ id: generateId(), budgetId, userId: ids.viewer, role: "viewer" },
			])
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
	});

	async function call(
		module: string,
		method: string,
		path: string,
		params: Record<string, string>,
		body?: unknown,
		as = activeUserId,
	): Promise<Response> {
		activeUserId = as;
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () => ({ user: { id: activeUserId } })),
				},
			},
		}));
		const route = await import(/* @vite-ignore */ module);
		const handlers = route.Route.options.server?.handlers;
		const handler = handlers?.[method] as Handler | undefined;
		if (!handler) throw new Error(`Missing ${method} handler for ${module}`);
		try {
			const response = await handler({
				request: new Request(`http://localhost${path}`, {
					method,
					body: body === undefined ? undefined : JSON.stringify(body),
				}),
				params,
			});
			return response;
		} catch (thrown) {
			if (thrown instanceof Response) return thrown;
			throw thrown;
		}
	}

	const invites = (method: string, body?: unknown, as?: string) =>
		call(
			"@/routes/api/budgets/$budgetId/invites/index",
			method,
			`/api/budgets/${budgetId}/invites`,
			{ budgetId },
			body,
			as,
		);
	const redeem = (token: string, as: string) =>
		call(
			"@/routes/api/invites/redeem",
			"POST",
			"/api/invites/redeem",
			{},
			{ token },
			as,
		);

	it("lets only an Owner create and list invite links", async () => {
		expect((await invites("POST", { role: "viewer" }, ids.editor)).status).toBe(
			403,
		);
		expect((await invites("GET", undefined, ids.viewer)).status).toBe(403);
		const created = await invites("POST", { role: "editor" }, ids.owner);
		expect(created.status).toBe(201);
		const { invite, token } = (await created.json()) as {
			invite: { id: string; role: string };
			token: string;
		};
		expect(token.length).toBeGreaterThan(30);
		const listed = await (await invites("GET", undefined, ids.owner)).json();
		expect(listed).toEqual([expect.objectContaining({ id: invite.id })]);
		expect(JSON.stringify(listed)).not.toContain(token);
	});

	it("rejects an Owner-role invite and malformed payloads", async () => {
		const response = await invites("POST", { role: "owner" }, ids.owner);
		expect(response.status).toBe(400);
		expect((await invites("POST", {}, ids.owner)).status).toBe(400);
		expect((await redeem("   ", ids.newcomer)).status).toBe(400);
	});

	it("redeems once for a signed-in user, then rejects reuse", async () => {
		const created = await invites("POST", { role: "viewer" }, ids.owner);
		const { token } = (await created.json()) as { token: string };
		const joined = await redeem(token, ids.newcomer);
		expect(joined.status).toBe(200);
		expect(await joined.json()).toEqual({ budgetId, role: "viewer" });
		expect((await redeem(token, ids.editor)).status).toBe(410);
		expect((await redeem("unknown", ids.editor)).status).toBe(404);
	});

	it("refuses a revoked link and lets an Owner revoke it", async () => {
		const created = await invites("POST", { role: "editor" }, ids.owner);
		const { invite, token } = (await created.json()) as {
			invite: { id: string };
			token: string;
		};
		const revoke = (as: string) =>
			call(
				"@/routes/api/budgets/$budgetId/invites/$inviteId",
				"DELETE",
				`/api/budgets/${budgetId}/invites/${invite.id}`,
				{ budgetId, inviteId: invite.id },
				undefined,
				as,
			);
		expect((await revoke(ids.editor)).status).toBe(403);
		expect((await revoke(ids.owner)).status).toBe(200);
		expect((await redeem(token, ids.newcomer)).status).toBe(410);
	});

	const leave = (as: string) =>
		call(
			"@/routes/api/budgets/$budgetId/members/leave",
			"POST",
			`/api/budgets/${budgetId}/members/leave`,
			{ budgetId },
			undefined,
			as,
		);
	const transfer = (body: unknown, as: string) =>
		call(
			"@/routes/api/budgets/$budgetId/members/transfer-ownership",
			"POST",
			`/api/budgets/${budgetId}/members/transfer-ownership`,
			{ budgetId },
			body,
			as,
		);

	it("lets a Viewer leave but keeps the sole Owner until they transfer", async () => {
		expect((await leave(ids.viewer)).status).toBe(200);
		expect((await leave(ids.owner)).status).toBe(409);
		expect(
			(await transfer({ targetUserId: ids.editor }, ids.owner)).status,
		).toBe(200);
		expect((await leave(ids.owner)).status).toBe(200);
		const roles = db.select().from(schema.budgetMember).all();
		expect(roles).toEqual([
			expect.objectContaining({ userId: ids.editor, role: "owner" }),
		]);
	});

	it("limits Transfer Ownership to an Owner and validates payload shape", async () => {
		expect(
			(await transfer({ targetUserId: ids.viewer }, ids.editor)).status,
		).toBe(403);
		expect((await transfer({ targetUserId: "" }, ids.owner)).status).toBe(400);
		expect(
			(
				await transfer(
					{ targetUserId: ids.editor, keepCoOwner: "yes" },
					ids.owner,
				)
			).status,
		).toBe(400);
	});

	it("lets an Editor, not a Viewer, change the auto-flag preferences and validates boolean collaboration settings", async () => {
		const patch = (as: string, body: unknown) =>
			call(
				"@/routes/api/budgets/$budgetId",
				"PATCH",
				`/api/budgets/${budgetId}`,
				{ budgetId },
				body,
				as,
			);
		expect(
			(
				await patch(ids.viewer, {
					autoFlagImported: false,
					autoAssignReviewerFromAttribution: true,
				})
			).status,
		).toBe(403);
		const response = await patch(ids.editor, {
			autoFlagImported: false,
			autoAssignReviewerFromAttribution: true,
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			autoFlagImported: false,
			autoAssignReviewerFromAttribution: true,
			autoFlagScheduled: true,
		});

		const badFlag = await patch(ids.editor, { autoFlagImported: "yes" });
		expect(badFlag.status).toBe(400);
		expect(await badFlag.json()).toEqual({
			error: "autoFlagImported must be true or false",
		});

		const badSolo = await patch(ids.owner, { showAttributionOnSolo: 1 });
		expect(badSolo.status).toBe(400);
		expect(await badSolo.json()).toEqual({
			error: "showAttributionOnSolo must be true or false",
		});
	});
});
