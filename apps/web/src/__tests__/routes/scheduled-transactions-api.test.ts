import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/scheduled-transactions routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;
	let checkingId: string;
	let cashId: string;
	let rentCategoryId: string;
	let landlordPayeeId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "API User",
				email: "sched-api@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		budgetId = new BudgetService(db).create(userId, {
			name: "Household",
			timezone: "America/New_York",
		}).id;
		const accountService = new AccountService(db);
		checkingId = accountService.create(budgetId, {
			name: "Checking",
			type: "checking",
		}).id;
		cashId = accountService.create(budgetId, {
			name: "Wallet Cash",
			type: "cash",
		}).id;
		const categoryService = new CategoryService(db);
		const group = categoryService.createGroup(budgetId, { name: "Housing" });
		rentCategoryId = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		}).id;
		landlordPayeeId = new PayeeService(db).create(budgetId, {
			name: "Landlord",
		}).id;
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function loadHandlers(
		initialRole: "owner" | "editor" | "viewer" = "owner",
	) {
		let currentRole: "owner" | "editor" | "viewer" = initialRole;
		const requireBudgetAccess = vi.fn(
			async (
				_request: Request,
				_budgetId: string,
				minRole: "owner" | "editor" | "viewer" = "viewer",
			) => {
				const rank = { viewer: 0, editor: 1, owner: 2 };
				if (rank[currentRole] < rank[minRole]) {
					throw Response.json({ error: "Forbidden" }, { status: 403 });
				}
				return {
					user: { id: userId },
					budgetRole: currentRole,
				};
			},
		);
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({ requireBudgetAccess }));

		const [indexRoute, detailRoute, postRoute, skipRoute] = await Promise.all([
			import("@/routes/api/budgets/$budgetId/scheduled-transactions/index"),
			import(
				"@/routes/api/budgets/$budgetId/scheduled-transactions/$scheduleId"
			),
			import(
				"@/routes/api/budgets/$budgetId/scheduled-transactions/$scheduleId.post"
			),
			import(
				"@/routes/api/budgets/$budgetId/scheduled-transactions/$scheduleId.skip"
			),
		]);

		const indexHandlers = indexRoute.Route.options.server?.handlers;
		const detailHandlers = detailRoute.Route.options.server?.handlers;
		const postHandlers = postRoute.Route.options.server?.handlers;
		const skipHandlers = skipRoute.Route.options.server?.handlers;
		if (
			!indexHandlers ||
			typeof indexHandlers === "function" ||
			!detailHandlers ||
			typeof detailHandlers === "function" ||
			!postHandlers ||
			typeof postHandlers === "function" ||
			!skipHandlers ||
			typeof skipHandlers === "function"
		) {
			throw new Error("Missing scheduled transaction route handlers");
		}
		const listHandler = indexHandlers.GET;
		const createHandler = indexHandlers.POST;
		const updateHandler = detailHandlers.PATCH;
		const deleteHandler = detailHandlers.DELETE;
		const postHandler = postHandlers.POST;
		const skipHandler = skipHandlers.POST;
		if (
			typeof listHandler !== "function" ||
			typeof createHandler !== "function" ||
			typeof updateHandler !== "function" ||
			typeof deleteHandler !== "function" ||
			typeof postHandler !== "function" ||
			typeof skipHandler !== "function"
		) {
			throw new Error("Missing expected scheduled HTTP handlers");
		}

		return {
			listHandler: async (arg: never) =>
				(await listHandler(arg)) as unknown as Response,
			createHandler: async (arg: never) =>
				(await createHandler(arg)) as unknown as Response,
			updateHandler: async (arg: never) =>
				(await updateHandler(arg)) as unknown as Response,
			deleteHandler: async (arg: never) =>
				(await deleteHandler(arg)) as unknown as Response,
			postHandler: async (arg: never) =>
				(await postHandler(arg)) as unknown as Response,
			skipHandler: async (arg: never) =>
				(await skipHandler(arg)) as unknown as Response,
			setRole: (role: "owner" | "editor" | "viewer") => {
				currentRole = role;
			},
		};
	}

	it("supports expanded frequencies, autoPost, lifecycle states, anchor-day clamping, cash auto-clear, and ended transitions", async () => {
		const {
			listHandler,
			createHandler,
			updateHandler,
			deleteHandler,
			postHandler,
			skipHandler,
		} = await loadHandlers("editor");

		// Create monthly month-end schedule (defaults autoPost=true, status=active, anchorDay=31)
		const createRes = await createHandler({
			request: new Request("http://localhost/scheduled", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					accountId: checkingId,
					frequency: "monthly",
					nextDate: "2026-01-31",
					amount: -150000,
					payeeId: landlordPayeeId,
					categoryId: rentCategoryId,
					memo: "Rent",
				}),
			}),
			params: { budgetId },
		} as never);
		expect(createRes.status).toBe(201);
		const rentSchedule = (await createRes.json()) as ScheduledTransactionDto;
		expect(rentSchedule).toMatchObject({
			frequency: "monthly",
			nextDate: "2026-01-31",
			anchorDay: 31,
			autoPost: true,
			status: "active",
		});

		// Post Jan 31 -> advances to Feb 28; post Feb 28 -> advances back to Mar 31
		const post1Res = await postHandler({
			request: new Request("http://localhost/post", { method: "POST" }),
			params: { budgetId, scheduleId: rentSchedule.id },
		} as never);
		expect(post1Res.status).toBe(200);
		const post1 = (await post1Res.json()) as {
			transactionId: string;
			nextDate: string | null;
			completed: boolean;
		};
		expect(post1).toMatchObject({ nextDate: "2026-02-28", completed: false });

		const postedTx1 = new TransactionService(db).getById(
			budgetId,
			post1.transactionId,
		);
		expect(postedTx1).toMatchObject({
			date: "2026-01-31",
			cleared: false,
			reviewStatus: "reviewed",
			scheduledTransactionId: rentSchedule.id,
		});

		const skipRes = await skipHandler({
			request: new Request("http://localhost/skip", { method: "POST" }),
			params: { budgetId, scheduleId: rentSchedule.id },
		} as never);
		expect(skipRes.status).toBe(200);
		expect(await skipRes.json()).toEqual({
			nextDate: "2026-03-31",
			completed: false,
		});

		// Pause blocks post/skip with 409, resume re-enables
		const pauseRes = await updateHandler({
			request: new Request("http://localhost/patch", {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: "paused", autoPost: false }),
			}),
			params: { budgetId, scheduleId: rentSchedule.id },
		} as never);
		expect(pauseRes.status).toBe(200);
		expect(await pauseRes.json()).toMatchObject({
			status: "paused",
			autoPost: false,
			anchorDay: 31,
		});

		const blockedPostRes = await postHandler({
			request: new Request("http://localhost/post", { method: "POST" }),
			params: { budgetId, scheduleId: rentSchedule.id },
		} as never);
		expect(blockedPostRes.status).toBe(409);

		const blockedSkipRes = await skipHandler({
			request: new Request("http://localhost/skip", { method: "POST" }),
			params: { budgetId, scheduleId: rentSchedule.id },
		} as never);
		expect(blockedSkipRes.status).toBe(409);

		// Create a one-time cash schedule with autoPost: false
		const cashRes = await createHandler({
			request: new Request("http://localhost/scheduled", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					accountId: cashId,
					frequency: "once",
					nextDate: "2026-03-10",
					autoPost: false,
					amount: -2500,
					memo: "Cash bill",
				}),
			}),
			params: { budgetId },
		} as never);
		expect(cashRes.status).toBe(201);
		const cashSchedule = (await cashRes.json()) as ScheduledTransactionDto;

		const cashPostRes = await postHandler({
			request: new Request("http://localhost/post", { method: "POST" }),
			params: { budgetId, scheduleId: cashSchedule.id },
		} as never);
		expect(cashPostRes.status).toBe(200);
		const cashPost = (await cashPostRes.json()) as {
			transactionId: string;
			nextDate: string | null;
			completed: boolean;
		};
		expect(cashPost).toMatchObject({ nextDate: null, completed: true });

		const cashTx = new TransactionService(db).getById(
			budgetId,
			cashPost.transactionId,
		);
		expect(cashTx).toMatchObject({
			accountId: cashId,
			cleared: true,
			reviewStatus: "reviewed",
			scheduledTransactionId: cashSchedule.id,
		});

		// Schedule remains in list with status="ended"
		const listRes = await listHandler({
			request: new Request("http://localhost/scheduled"),
			params: { budgetId },
		} as never);
		expect(listRes.status).toBe(200);
		const listed = (await listRes.json()) as ScheduledTransactionDto[];
		expect(listed.find((s) => s.id === cashSchedule.id)?.status).toBe("ended");

		// Deleting schedule returns 200 and nulls transaction.scheduledTransactionId
		const deleteRes = await deleteHandler({
			request: new Request("http://localhost/delete", { method: "DELETE" }),
			params: { budgetId, scheduleId: cashSchedule.id },
		} as never);
		expect(deleteRes.status).toBe(200);
		expect(
			new TransactionService(db).getById(budgetId, cashPost.transactionId)
				.scheduledTransactionId,
		).toBeNull();
	});

	it("enforces Viewer read-only RBAC on all write endpoints", async () => {
		const {
			listHandler,
			createHandler,
			updateHandler,
			deleteHandler,
			postHandler,
			skipHandler,
			setRole,
		} = await loadHandlers("owner");

		const createdRes = await createHandler({
			request: new Request("http://localhost/scheduled", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					accountId: checkingId,
					frequency: "twice_a_month",
					nextDate: "2026-04-01",
					amount: -5000,
				}),
			}),
			params: { budgetId },
		} as never);
		expect(createdRes.status).toBe(201);
		const created = (await createdRes.json()) as ScheduledTransactionDto;

		setRole("viewer");

		const getRes = await listHandler({
			request: new Request("http://localhost/scheduled"),
			params: { budgetId },
		} as never);
		expect(getRes.status).toBe(200);
		expect(await getRes.json()).toHaveLength(1);

		const postCreateRes = await createHandler({
			request: new Request("http://localhost/scheduled", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					accountId: checkingId,
					frequency: "monthly",
					nextDate: "2026-04-01",
					amount: -1000,
				}),
			}),
			params: { budgetId },
		} as never);
		expect(postCreateRes.status).toBe(403);

		const patchRes = await updateHandler({
			request: new Request("http://localhost/patch", {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: "paused" }),
			}),
			params: { budgetId, scheduleId: created.id },
		} as never);
		expect(patchRes.status).toBe(403);

		const enterRes = await postHandler({
			request: new Request("http://localhost/post", { method: "POST" }),
			params: { budgetId, scheduleId: created.id },
		} as never);
		expect(enterRes.status).toBe(403);

		const skipRes = await skipHandler({
			request: new Request("http://localhost/skip", { method: "POST" }),
			params: { budgetId, scheduleId: created.id },
		} as never);
		expect(skipRes.status).toBe(403);

		const delRes = await deleteHandler({
			request: new Request("http://localhost/delete", { method: "DELETE" }),
			params: { budgetId, scheduleId: created.id },
		} as never);
		expect(delRes.status).toBe(403);
	});
});
