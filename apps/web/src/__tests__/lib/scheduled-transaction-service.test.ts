import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { CreateScheduledInput } from "@/lib/contracts/planning";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const base: CreateScheduledInput = {
	accountId: "checking",
	categoryId: "rent",
	payeeId: "landlord",
	frequency: "monthly",
	nextDate: "2024-01-31",
	amount: -1500,
	memo: "Rent payment",
};

describe("ScheduledTransactionService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: ScheduledTransactionService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({
				id: "u",
				name: "User",
				email: "u@example.com",
				emailVerified: false,
			})
			.run();
		db.insert(schema.budget)
			.values([
				{ id: "budget", name: "Budget", createdBy: "u" },
				{ id: "other", name: "Other", createdBy: "u" },
			])
			.run();
		db.insert(schema.financialAccount)
			.values([
				{
					id: "checking",
					budgetId: "budget",
					name: "Checking",
					type: "checking",
				},
				{ id: "savings", budgetId: "budget", name: "Savings", type: "savings" },
				{
					id: "other-account",
					budgetId: "other",
					name: "Other Checking",
					type: "checking",
				},
			])
			.run();
		db.insert(schema.payee)
			.values([
				{ id: "landlord", budgetId: "budget", name: "Landlord" },
				{ id: "other-payee", budgetId: "other", name: "Other Payee" },
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{ id: "group", budgetId: "budget", name: "Group" },
				{ id: "other-group", budgetId: "other", name: "Other group" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "rent", groupId: "group", name: "Rent" },
				{
					id: "other-category",
					groupId: "other-group",
					name: "Other Category",
				},
			])
			.run();
		service = new ScheduledTransactionService(db);
	});

	it("lists joined DTOs by nextDate and supports partial update, explicit nulls, and deletion", () => {
		const later = service.create("budget", { ...base, endDate: "2024-04-01" });
		const earlier = service.create("budget", {
			accountId: "savings",
			nextDate: "2024-01-01",
			frequency: "once",
			amount: 250,
		});
		const updated = service.update("budget", later.id, { amount: -2000 });
		expect(service.list("budget")).toEqual([
			{
				...earlier,
				accountName: "Savings",
				payeeId: null,
				payeeName: null,
				categoryId: null,
				categoryName: null,
				endDate: null,
				intervalDays: null,
				memo: null,
			},
			{
				...later,
				accountName: "Checking",
				payeeName: "Landlord",
				categoryName: "Rent",
				amount: -2000,
			},
		]);
		const cleared = service.update("budget", later.id, {
			payeeId: null,
			categoryId: null,
			endDate: null,
			memo: null,
		});
		expect(cleared).toEqual({
			...updated,
			payeeId: null,
			payeeName: null,
			categoryId: null,
			categoryName: null,
			endDate: null,
			memo: null,
		});
		service.delete("budget", later.id);
		expect(service.list("budget")).toEqual([earlier]);
	});

	it.each([
		{ frequency: "fortnightly" },
		{ frequency: "custom_days" },
		{ frequency: "custom_days", intervalDays: 0 },
		{ intervalDays: -1 },
		{ intervalDays: 1.25 },
		{ nextDate: "2023-02-29" },
		{ endDate: "2024-02-30" },
		{ endDate: "2024-01-30" },
		{ amount: 1.5 },
		{ amount: Number.MAX_SAFE_INTEGER + 1 },
		{ amount: "10" },
	])("rejects invalid schedule input %o", (patch) => {
		expect(() =>
			service.create("budget", { ...base, ...patch } as CreateScheduledInput),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(service.list("budget")).toEqual([]);
	});

	it("validates the merged state when patching a schedule", () => {
		const created = service.create("budget", {
			...base,
			endDate: "2024-02-29",
		});
		expect(() =>
			service.update("budget", created.id, { nextDate: "2024-03-01" }),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() =>
			service.update("budget", created.id, { frequency: "custom_days" }),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(service.list("budget")).toEqual([created]);
		expect(
			service.update("budget", created.id, {
				frequency: "custom_days",
				intervalDays: 5,
			}),
		).toMatchObject({ frequency: "custom_days", intervalDays: 5 });
	});

	it("posts a normal transaction at nextDate and advances month-end into leap February", () => {
		const scheduled = service.create("budget", base);
		const result = service.postOccurrence("budget", scheduled.id);
		expect(result).toEqual({
			transactionId: expect.any(String),
			nextDate: "2024-02-29",
			completed: false,
		});
		expect(db.select().from(schema.transaction).all()).toMatchObject([
			{
				id: result.transactionId,
				accountId: "checking",
				date: "2024-01-31",
				amount: -1500,
				categoryId: "rent",
				payeeId: "landlord",
				memo: "Rent payment",
				cleared: false,
				reconciled: false,
				reviewStatus: "reviewed",
				reviewerId: null,
				reviewNote: null,
				entryKind: "normal",
			},
		]);
		expect(service.list("budget")).toEqual([
			{ ...scheduled, nextDate: "2024-02-29" },
		]);
	});

	it("posts a yearly leap-day occurrence, allows the inclusive end date, then deletes the schedule", () => {
		const scheduled = service.create("budget", {
			...base,
			frequency: "yearly",
			nextDate: "2024-02-29",
			endDate: "2025-02-28",
		});
		expect(service.postOccurrence("budget", scheduled.id)).toMatchObject({
			nextDate: "2025-02-28",
			completed: false,
		});
		expect(service.postOccurrence("budget", scheduled.id)).toMatchObject({
			nextDate: null,
			completed: true,
		});
		expect(
			db
				.select({ date: schema.transaction.date })
				.from(schema.transaction)
				.all(),
		).toEqual([{ date: "2024-02-29" }, { date: "2025-02-28" }]);
		expect(service.list("budget")).toEqual([]);
	});

	it("completes a one-time schedule after posting", () => {
		const scheduled = service.create("budget", { ...base, frequency: "once" });
		expect(service.postOccurrence("budget", scheduled.id)).toEqual({
			transactionId: expect.any(String),
			nextDate: null,
			completed: true,
		});
		expect(service.list("budget")).toEqual([]);
	});

	it("skips without inserting a transaction, including when the schedule completes", () => {
		const scheduled = service.create("budget", {
			...base,
			frequency: "custom_days",
			intervalDays: 5,
			endDate: "2024-02-05",
		});
		expect(service.skipOccurrence("budget", scheduled.id)).toEqual({
			nextDate: "2024-02-05",
			completed: false,
		});
		expect(service.list("budget")).toEqual([
			{ ...scheduled, nextDate: "2024-02-05" },
		]);
		expect(service.skipOccurrence("budget", scheduled.id)).toEqual({
			nextDate: null,
			completed: true,
		});
		expect(service.list("budget")).toEqual([]);
		expect(db.select().from(schema.transaction).all()).toEqual([]);
	});

	it("rejects posting to a closed account without changing the schedule", () => {
		const scheduled = service.create("budget", base);
		db.update(schema.financialAccount)
			.set({ closed: true })
			.where(eq(schema.financialAccount.id, "checking"))
			.run();
		expect(() => service.postOccurrence("budget", scheduled.id)).toThrow(
			expect.objectContaining({ status: 409 }),
		);
		expect(service.list("budget")).toEqual([scheduled]);
		expect(db.select().from(schema.transaction).all()).toEqual([]);
		expect(service.skipOccurrence("budget", scheduled.id)).toMatchObject({
			nextDate: "2024-02-29",
			completed: false,
		});
	});

	it("rolls back the inserted transaction if advancing the schedule fails", () => {
		const scheduled = service.create("budget", base);
		db.run(
			sql`create trigger fail_schedule_update before update on scheduled_transaction begin select raise(abort, 'test failure'); end`,
		);
		expect(() => service.postOccurrence("budget", scheduled.id)).toThrow();
		expect(service.list("budget")).toEqual([scheduled]);
		expect(db.select().from(schema.transaction).all()).toEqual([]);
	});

	it("isolates schedule IDs and rejects cross-budget account, payee, and category references", () => {
		const scheduled = service.create("budget", base);
		const other = service.create("other", {
			...base,
			accountId: "other-account",
			categoryId: "other-category",
			payeeId: "other-payee",
		});
		for (const patch of [
			{ accountId: "other-account" },
			{ payeeId: "other-payee" },
			{ categoryId: "other-category" },
		]) {
			expect(() => service.create("budget", { ...base, ...patch })).toThrow(
				expect.objectContaining({ status: 404 }),
			);
			expect(() => service.update("budget", scheduled.id, patch)).toThrow(
				expect.objectContaining({ status: 404 }),
			);
		}
		expect(() => service.update("other", scheduled.id, {})).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(() => service.delete("other", scheduled.id)).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(() => service.postOccurrence("other", scheduled.id)).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(() => service.skipOccurrence("other", scheduled.id)).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(service.list("budget")).toEqual([scheduled]);
		expect(service.list("other")).toEqual([other]);
		expect(db.select().from(schema.transaction).all()).toEqual([]);
	});

	it("attaches multiple tags, validates budget ownership and RBAC, and carries tags onto posted occurrences", () => {
		const tags = new TagService(db);
		const tax = tags.create("budget", { name: "Tax", color: "purple" });
		const business = tags.create("budget", {
			name: "Business",
			color: "teal",
		});
		const foreignTag = tags.create("other", { name: "Foreign", color: "red" });

		// Reject foreign-budget tags and Viewer writes
		expect(() =>
			service.create("budget", { ...base, tagIds: [foreignTag.id] }),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() =>
			service.create("budget", { ...base, tagIds: [tax.id] }, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));

		const created = service.create(
			"budget",
			{ ...base, frequency: "once", tagIds: [business.id, tax.id, tax.id] },
			"owner",
		);
		expect(created.tags).toEqual([
			{ id: tax.id, name: "Tax", color: "purple", isArchived: false },
			{ id: business.id, name: "Business", color: "teal", isArchived: false },
		]);

		// Viewer blocked on update, post, skip, delete
		expect(() =>
			service.update("budget", created.id, { tagIds: [tax.id] }, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			service.postOccurrence("budget", created.id, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			service.skipOccurrence("budget", created.id, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() => service.delete("budget", created.id, "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);

		// Reject foreign tag on update
		expect(() =>
			service.update("budget", created.id, { tagIds: [foreignTag.id] }),
		).toThrow(expect.objectContaining({ status: 404 }));

		// Posting a one-time schedule copies tags onto the created transaction before completing
		const posted = service.postOccurrence("budget", created.id, "editor");
		expect(posted.completed).toBe(true);
		const tx = new TransactionService(db).getById(
			"budget",
			posted.transactionId,
		);
		expect(tx.tags).toEqual([
			{ id: tax.id, name: "Tax", color: "purple", isArchived: false },
			{ id: business.id, name: "Business", color: "teal", isArchived: false },
		]);

		// Deleting a tag cascades cleanly off remaining schedules
		const recurring = service.create("budget", {
			...base,
			tagIds: [tax.id, business.id],
		});
		tags.delete("budget", tax.id, "owner");
		expect(service.list("budget")).toEqual([
			{
				...recurring,
				tags: [
					{
						id: business.id,
						name: "Business",
						color: "teal",
						isArchived: false,
					},
				],
			},
		]);
	});
});
