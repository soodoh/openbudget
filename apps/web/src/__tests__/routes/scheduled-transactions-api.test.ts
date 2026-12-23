import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { PayeeService } from "@/lib/services/payee-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

function occurrenceRequest(occurrenceDate: string) {
	return new Request("http://localhost/occurrence", {
		method: "POST",
		body: JSON.stringify({ occurrenceDate }),
	});
}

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
		landlordPayeeId = new PayeeService(db).create(
			budgetId,
			{ name: "Landlord" },
			"owner",
		).id;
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

	it.each(["zero_based", "forecast"] as const)(
		"posts split transfers with split metadata in %s mode",
		async (mode) => {
			const target = new BudgetService(db).create(userId, {
				name: "Split budget",
				mode,
			}).id;
			const accounts = new AccountService(db);
			const cash = accounts.create(target, { name: "Cash", type: "cash" });
			const tracking = accounts.create(target, {
				name: "Tracking",
				type: "other_asset",
			});
			const categories = new CategoryService(db);
			const group = categories.createGroup(target, { name: "Expenses" });
			const category = categories.createCategory(target, group.id, {
				name: "Tax",
			});
			const payee = new PayeeService(db).create(
				target,
				{ name: "Revenue service" },
				"owner",
			);
			const tag = new TagService(db).create(target, { name: "Payroll" });
			const {
				createHandler,
				updateHandler,
				listHandler,
				postHandler,
				setRole,
			} = await loadHandlers("editor");
			const params = { budgetId: target };
			const request = (method: string, body?: unknown) =>
				new Request("http://localhost/scheduled", {
					method,
					body: body === undefined ? undefined : JSON.stringify(body),
				});
			const splits = [
				{
					amount: -1000,
					categoryId: category.id,
					payeeId: payee.id,
					memo: "Tax",
					tagIds: [tag.id],
				},
				{ amount: -500, transferAccountId: tracking.id, tagIds: [tag.id] },
			];
			const draft = {
				accountId: cash.id,
				frequency: "once",
				nextDate: "2026-06-01",
				autoPost: false,
				amount: -1500,
				splits,
			};
			const invalid = await createHandler({
				request: request("POST", draft),
				params,
			} as never);
			expect(invalid.status).toBe(mode === "zero_based" ? 422 : 201);
			const appliedSplits = [
				splits[0],
				{
					...splits[1],
					categoryId: mode === "zero_based" ? category.id : null,
				},
			];
			const created = await createHandler({
				request: request("POST", { ...draft, splits: appliedSplits }),
				params,
			} as never);
			expect(created.status).toBe(201);
			const schedule = (await created.json()) as ScheduledTransactionDto;
			const detail = { ...params, scheduleId: schedule.id };
			setRole("viewer");
			const list = await listHandler({
				request: request("GET"),
				params,
			} as never);
			expect(await list.json()).toContainEqual(schedule);
			expect(
				(
					await updateHandler({
						request: request("PATCH", { splits: [] }),
						params: detail,
					} as never)
				).status,
			).toBe(403);
			expect(
				(
					await postHandler({
						request: occurrenceRequest(schedule.nextDate),
						params: detail,
					} as never)
				).status,
			).toBe(403);
			setRole("editor");
			accounts.update(target, tracking.id, { closed: true });
			expect(
				(
					await postHandler({
						request: occurrenceRequest(schedule.nextDate),
						params: detail,
					} as never)
				).status,
			).toBe(409);
			const ledger = new TransactionService(db);
			expect(ledger.list(target).transactions).toEqual([]);
			accounts.update(target, tracking.id, { closed: false });
			const posted = await postHandler({
				request: occurrenceRequest(schedule.nextDate),
				params: detail,
			} as never);
			expect(posted.status).toBe(200);
			const { transactionId } = await posted.json();
			const parent = ledger.getById(target, transactionId);
			const [counterpart] = ledger.list(target, {
				accountId: tracking.id,
			}).transactions;
			expect(parent).toMatchObject({
				amount: -1500,
				cleared: true,
				scheduledTransactionId: schedule.id,
				categoryId: null,
			});
			expect(parent.splits).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						amount: -1000,
						categoryId: category.id,
						payeeId: payee.id,
						memo: "Tax",
						tags: [expect.objectContaining({ id: tag.id })],
					}),
					expect.objectContaining({
						amount: -500,
						transferTransactionId: counterpart.id,
						tags: [expect.objectContaining({ id: tag.id })],
					}),
				]),
			);
			expect(counterpart).toMatchObject({
				amount: 500,
				cleared: false,
				transferTransactionId: parent.id,
				scheduledTransactionId: schedule.id,
			});
			expect(
				new PayeeService(db).list(target).find(({ id }) => id === payee.id)
					?.autoCategoryId,
			).toBeNull();
		},
	);

	it.each(["zero_based", "forecast"] as const)(
		"applies %s cross-boundary category rules to create and patch while Viewers may only read",
		async (mode) => {
			const targetBudgetId = new BudgetService(db).create(userId, {
				name: "Transfers",
				mode,
			}).id;
			const accounts = new AccountService(db);
			const source = accounts.create(targetBudgetId, {
				name: "Checking",
				type: "checking",
			});
			const destination = accounts.create(targetBudgetId, {
				name: "Brokerage",
				type: "other_asset",
			});
			const categories = new CategoryService(db);
			const group = categories.createGroup(targetBudgetId, { name: "Saving" });
			const category = categories.createCategory(targetBudgetId, group.id, {
				name: "Investing",
			});
			const {
				createHandler,
				listHandler,
				updateHandler,
				postHandler,
				setRole,
			} = await loadHandlers("editor");
			const params = { budgetId: targetBudgetId };
			const request = (method: string, body?: unknown) =>
				new Request("http://localhost/scheduled", {
					method,
					body: body === undefined ? undefined : JSON.stringify(body),
				});
			const transfer = {
				accountId: source.id,
				transferAccountId: destination.id,
				frequency: "once",
				nextDate: "2026-06-01",
				amount: -5000,
			};
			const noCategory = await createHandler({
				request: request("POST", transfer),
				params,
			} as never);
			expect(noCategory.status).toBe(mode === "zero_based" ? 422 : 201);

			const created = await createHandler({
				request: request("POST", { ...transfer, categoryId: category.id }),
				params,
			} as never);
			expect(created.status).toBe(201);
			const schedule = (await created.json()) as ScheduledTransactionDto;
			expect(schedule).toMatchObject({
				transferAccountId: destination.id,
				transferAccountName: "Brokerage",
				categoryId: category.id,
			});
			const scheduleParams = { ...params, scheduleId: schedule.id };
			const cleared = await updateHandler({
				request: request("PATCH", { categoryId: null }),
				params: scheduleParams,
			} as never);
			expect(cleared.status).toBe(mode === "zero_based" ? 422 : 200);

			setRole("viewer");
			const listed = await listHandler({
				request: request("GET"),
				params,
			} as never);
			expect(listed.status).toBe(200);
			expect(await listed.json()).toContainEqual(
				expect.objectContaining({
					id: schedule.id,
					transferAccountId: destination.id,
					categoryId: mode === "zero_based" ? category.id : null,
				}),
			);
			expect(
				(
					await createHandler({
						request: request("POST", transfer),
						params,
					} as never)
				).status,
			).toBe(403);
			expect(
				(
					await updateHandler({
						request: request("PATCH", { transferAccountId: null }),
						params: scheduleParams,
					} as never)
				).status,
			).toBe(403);
			expect(
				(
					await postHandler({
						request: request("POST"),
						params: scheduleParams,
					} as never)
				).status,
			).toBe(403);
		},
	);

	it.each([
		{ frequency: "fortnightly" },
		{ frequency: "custom_days", intervalDays: 0 },
		{ intervalDays: -1 },
		{ intervalDays: 1.25 },
		{ nextDate: "2023-02-29", expectedNextDate: "2024-01-31" },
		{ endDate: "2024-02-30" },
		{ autoPost: "yes" },
		{ status: "archived" },
		{ amount: 1.5 },
		{ amount: Number.MAX_SAFE_INTEGER + 1 },
		{ amount: "10" },
		{ transferAccountId: 10 },
		{ transferAccountId: "" },
		{ tagIds: [42] },
		{ splits: [{ amount: "10" }] },
	])(
		"rejects malformed create and patch schedule fields %o",
		async (invalid) => {
			const { createHandler, updateHandler } = await loadHandlers();
			const draft = {
				accountId: checkingId,
				frequency: "monthly" as const,
				nextDate: "2024-01-31",
				amount: -1000,
			};
			const request = (method: string, body: unknown) =>
				new Request("http://localhost/scheduled", {
					method,
					body: JSON.stringify(body),
				});
			const { expectedNextDate: _, ...invalidCreate } = invalid;
			const created = await createHandler({
				request: request("POST", { ...draft, ...invalidCreate }),
				params: { budgetId },
			} as never);
			expect(created.status).toBe(400);
			const schedules = new ScheduledTransactionService(db);
			expect(schedules.list(budgetId)).toEqual([]);

			const schedule = schedules.create(budgetId, draft);
			const updated = await updateHandler({
				request: request("PATCH", invalid),
				params: { budgetId, scheduleId: schedule.id },
			} as never);
			expect(updated.status).toBe(400);
			expect(schedules.list(budgetId)).toEqual([schedule]);
		},
	);

	it.each(["Enter Now", "Skip"])(
		"rejects %s for the date catch-up already posted",
		async (action) => {
			const { postHandler, skipHandler } = await loadHandlers("editor");
			const schedules = new ScheduledTransactionService(db);
			const schedule = schedules.create(budgetId, {
				accountId: checkingId,
				frequency: "monthly",
				nextDate: "2026-04-30",
				amount: -5000,
			});
			schedules.catchUp(budgetId, new Date("2026-05-01T12:00:00Z"));
			const handler = action === "Enter Now" ? postHandler : skipHandler;
			const params = { budgetId, scheduleId: schedule.id };
			const missingDate = await handler({
				request: new Request("http://localhost/occurrence", {
					method: "POST",
					body: "{}",
				}),
				params,
			} as never);
			expect(missingDate.status).toBe(400);
			const stale = await handler({
				request: occurrenceRequest(schedule.nextDate),
				params,
			} as never);
			expect(stale.status).toBe(409);
			expect(schedules.list(budgetId)).toMatchObject([
				{ nextDate: "2026-05-30" },
			]);
			expect(
				new TransactionService(db).list(budgetId).transactions,
			).toMatchObject([{ date: "2026-04-30", reviewStatus: "needs_review" }]);
		},
	);

	it("answers 409 to resuming a schedule with no occurrences left", async () => {
		const { updateHandler } = await loadHandlers("editor");
		const schedules = new ScheduledTransactionService(db);
		const schedule = schedules.create(budgetId, {
			accountId: checkingId,
			frequency: "monthly",
			nextDate: "2026-01-31",
			endDate: "2026-02-28",
			amount: -5000,
		});
		schedules.catchUp(budgetId, new Date("2026-03-15T12:00:00Z"));

		const response = await updateHandler({
			request: new Request("http://localhost/patch", {
				method: "PATCH",
				body: JSON.stringify({ status: "active" }),
			}),
			params: { budgetId, scheduleId: schedule.id },
		} as never);

		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({
			error:
				"This schedule has no occurrences left. Change its end date or next date to resume it.",
		});
		expect(schedules.list(budgetId)).toMatchObject([
			{ status: "ended", nextDate: "2026-02-28" },
		]);
	});

	it("allows a memo edit after month-end catch-up but rejects a stale next-date edit", async () => {
		const { updateHandler } = await loadHandlers("editor");
		const schedules = new ScheduledTransactionService(db);
		const schedule = schedules.create(budgetId, {
			accountId: checkingId,
			frequency: "monthly",
			nextDate: "2026-01-31",
			amount: -5000,
		});
		schedules.catchUp(budgetId, new Date("2026-02-01T12:00:00Z"));
		const displayedDate = "2026-02-28";
		schedules.catchUp(budgetId, new Date("2026-03-01T12:00:00Z"));
		const patch = (body: unknown) =>
			updateHandler({
				request: new Request("http://localhost/scheduled", {
					method: "PATCH",
					body: JSON.stringify(body),
				}),
				params: { budgetId, scheduleId: schedule.id },
			} as never);

		const memoOnly = await patch({ memo: "Updated rent" });
		expect(memoOnly.status).toBe(200);
		expect(await memoOnly.json()).toMatchObject({
			nextDate: "2026-03-31",
			anchorDay: 31,
			memo: "Updated rent",
		});
		expect((await patch({ nextDate: "2026-04-15" })).status).toBe(400);
		expect(
			(await patch({ nextDate: "2026-04-15", expectedNextDate: displayedDate }))
				.status,
		).toBe(409);
		expect(schedules.list(budgetId)).toMatchObject([
			{ nextDate: "2026-03-31", anchorDay: 31 },
		]);
		const dateEdit = await patch({
			nextDate: "2026-04-15",
			expectedNextDate: "2026-03-31",
		});
		expect(dateEdit.status).toBe(200);
		expect(await dateEdit.json()).toMatchObject({
			nextDate: "2026-04-15",
			anchorDay: 15,
		});
	});

	it("Enter Now returns 409 for a closed transfer destination and posts the reciprocal pair after it reopens", async () => {
		const { createHandler, postHandler } = await loadHandlers("owner");
		const created = await createHandler({
			request: new Request("http://localhost/scheduled", {
				method: "POST",
				body: JSON.stringify({
					accountId: checkingId,
					transferAccountId: cashId,
					frequency: "once",
					nextDate: "2026-06-01",
					amount: -5000,
					categoryId: rentCategoryId,
				}),
			}),
			params: { budgetId },
		} as never);
		expect(created.status).toBe(201);
		const schedule = (await created.json()) as ScheduledTransactionDto;
		expect(schedule.categoryId).toBeNull();
		const enterNow = () =>
			postHandler({
				request: occurrenceRequest(schedule.nextDate),
				params: { budgetId, scheduleId: schedule.id },
			} as never);
		const accounts = new AccountService(db);
		const ledger = new TransactionService(db);
		accounts.update(budgetId, cashId, { closed: true });
		expect((await enterNow()).status).toBe(409);
		expect(ledger.list(budgetId).transactions).toEqual([]);

		accounts.update(budgetId, cashId, { closed: false });
		const posted = await enterNow();
		expect(posted.status).toBe(200);
		const { transactionId } = (await posted.json()) as {
			transactionId: string;
		};
		const source = ledger.getById(budgetId, transactionId);
		expect(source).toMatchObject({
			accountId: checkingId,
			amount: -5000,
			cleared: false,
		});
		expect(
			ledger.list(budgetId, { accountId: cashId }).transactions,
		).toMatchObject([
			{
				id: source.transferTransactionId,
				accountId: cashId,
				amount: 5000,
				cleared: true,
				transferTransactionId: source.id,
				scheduledTransactionId: schedule.id,
			},
		]);
	});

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
			request: occurrenceRequest(rentSchedule.nextDate),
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
			request: occurrenceRequest("2026-02-28"),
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
			request: occurrenceRequest("2026-03-31"),
			params: { budgetId, scheduleId: rentSchedule.id },
		} as never);
		expect(blockedPostRes.status).toBe(409);

		const blockedSkipRes = await skipHandler({
			request: occurrenceRequest("2026-03-31"),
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
			request: occurrenceRequest(cashSchedule.nextDate),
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
