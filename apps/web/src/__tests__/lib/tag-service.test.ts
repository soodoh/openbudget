import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	scheduledTransaction,
	scheduledTransactionTag,
	tag,
	transaction,
	transactionRule,
	transactionSplit,
	transactionSplitTag,
	transactionTag,
	user,
} from "@/db/schema";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { createTestDb } from "../test-utils";

describe("TagService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: TagService;

	beforeEach(() => {
		db = createTestDb();
		service = new TagService(db);
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		for (const id of ["budget", "other"]) {
			db.insert(budget).values({ id, name: id, createdBy: "owner" }).run();
		}
	});

	it("creates tags with trimmed names, default or explicit colors, and sequential sortOrder", () => {
		const first = service.create("budget", { name: "  Vacation  " });
		const second = service.create("budget", {
			name: "Home Reno",
			color: "green",
		});

		expect(first).toEqual({
			id: expect.any(String),
			budgetId: "budget",
			name: "Vacation",
			color: "slate",
			isArchived: false,
			sortOrder: 0,
			usageCount: 0,
			usage: {
				transactions: 0,
				splits: 0,
				scheduledTransactions: 0,
				total: 0,
			},
		});
		expect(second).toMatchObject({
			budgetId: "budget",
			name: "Home Reno",
			color: "green",
			isArchived: false,
			sortOrder: 1,
		});

		expect(() => service.create("budget", { name: "   " })).toThrow(
			expect.objectContaining({ status: 400 }),
		);
		expect(() =>
			service.create("budget", {
				name: "Bad Color",
				color: "magenta" as never,
			}),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() => service.create("missing", { name: "Tax" })).toThrow(
			expect.objectContaining({ status: 404 }),
		);
	});

	it("enforces case-insensitive uniqueness per budget across active and archived tags", () => {
		const tax = service.create("budget", { name: "Tax", color: "purple" });
		const cafe = service.create("budget", { name: "Café", color: "orange" });

		// Same name in another budget is allowed
		const otherTax = service.create("other", { name: "tax", color: "blue" });
		expect(otherTax.budgetId).toBe("other");

		// Case-insensitive collision in same budget fails with 409
		expect(() => service.create("budget", { name: "  TAX  " })).toThrow(
			expect.objectContaining({ status: 409 }),
		);
		expect(() => service.create("budget", { name: "café" })).toThrow(
			expect.objectContaining({ status: 409 }),
		);

		// Archiving still blocks duplicate names so unarchiving cannot collide
		service.update("budget", tax.id, { isArchived: true });
		expect(() => service.create("budget", { name: "tax" })).toThrow(
			expect.objectContaining({ status: 409 }),
		);

		// Renaming to another existing tag fails, while changing own casing succeeds
		expect(() => service.update("budget", cafe.id, { name: "TAX" })).toThrow(
			expect.objectContaining({ status: 409 }),
		);
		const recased = service.update("budget", cafe.id, { name: "CAFÉ" });
		expect(recased.name).toBe("CAFÉ");
	});

	it("lists tags in sortOrder, supports hiding archived tags for pickers, and scopes by budget", () => {
		const a = service.create("budget", { name: "Alpha", color: "blue" });
		const b = service.create("budget", { name: "Beta", color: "green" });
		const c = service.create("budget", { name: "Gamma", color: "red" });
		service.create("other", { name: "Other Budget Tag" });

		service.update("budget", b.id, { isArchived: true });

		expect(service.list("budget").map((t) => [t.id, t.isArchived])).toEqual([
			[a.id, false],
			[b.id, true],
			[c.id, false],
		]);
		expect(
			service
				.list("budget", { includeArchived: false })
				.map((t) => [t.id, t.isArchived]),
		).toEqual([
			[a.id, false],
			[c.id, false],
		]);
		expect(() => service.list("missing")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
	});

	it("updates name, color, archive state, and sortOrder with strict budget scoping", () => {
		const created = service.create("budget", {
			name: "Business",
			color: "teal",
		});

		const updated = service.update("budget", created.id, {
			name: "  Work Expenses  ",
			color: "pink",
			isArchived: true,
			sortOrder: 4,
		});
		expect(updated).toMatchObject({
			id: created.id,
			name: "Work Expenses",
			color: "pink",
			isArchived: true,
			sortOrder: 4,
		});

		const unarchived = service.update("budget", created.id, {
			isArchived: false,
		});
		expect(unarchived.isArchived).toBe(false);

		expect(() =>
			service.update("other", created.id, { name: "Hijack" }),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => service.getById("other", created.id)).toThrow(
			expect.objectContaining({ status: 404 }),
		);
	});

	it("reorders tags cleanly and rejects unknown or duplicate IDs", () => {
		const a = service.create("budget", { name: "First" });
		const b = service.create("budget", { name: "Second" });
		const c = service.create("budget", { name: "Third" });
		const foreign = service.create("other", { name: "Foreign" });

		const reordered = service.reorder("budget", [c.id, a.id]);
		expect(reordered.map((t) => [t.id, t.sortOrder])).toEqual([
			[c.id, 0],
			[a.id, 1],
			[b.id, 2],
		]);

		expect(() => service.reorder("budget", [a.id, a.id])).toThrow(
			expect.objectContaining({ status: 400 }),
		);
		expect(() => service.reorder("budget", [foreign.id])).toThrow(
			expect.objectContaining({ status: 400 }),
		);
		expect(() => service.reorder("missing", [a.id])).toThrow(
			expect.objectContaining({ status: 404 }),
		);
	});

	it("enforces Owner/Editor write access and blocks Viewer mutations with 403", () => {
		const ownerTag = service.create(
			"budget",
			{ name: "Owner Tag", color: "blue" },
			"owner",
		);
		const editorTag = service.create(
			"budget",
			{ name: "Editor Tag", color: "green" },
			"editor",
		);

		expect(() =>
			service.create("budget", { name: "Viewer Tag" }, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			service.update("budget", ownerTag.id, { name: "Blocked" }, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			service.reorder("budget", [editorTag.id, ownerTag.id], "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() => service.delete("budget", ownerTag.id, "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);

		// Editor can update, reorder, and delete
		const renamed = service.update(
			"budget",
			ownerTag.id,
			{ name: "Edited by Editor" },
			"editor",
		);
		expect(renamed.name).toBe("Edited by Editor");
		service.reorder("budget", [editorTag.id, ownerTag.id], "editor");
		service.delete("budget", ownerTag.id, "editor");
		expect(service.list("budget").map((t) => t.id)).toEqual([editorTag.id]);
	});

	it("computes live usage counts across transactions, splits, and scheduled transactions on list, detail, and delete and cascades removal", () => {
		const tax = service.create("budget", { name: "Tax", color: "purple" });
		const business = service.create("budget", {
			name: "Business",
			color: "teal",
		});
		const unused = service.create("budget", { name: "Unused" });

		db.insert(financialAccount)
			.values({
				id: "acc-1",
				budgetId: "budget",
				name: "Checking",
				type: "checking",
			})
			.run();
		db.insert(transaction)
			.values([
				{
					id: "tx-1",
					accountId: "acc-1",
					date: "2026-03-01",
					amount: -5000,
				},
				{
					id: "tx-2",
					accountId: "acc-1",
					date: "2026-03-02",
					amount: -3000,
				},
			])
			.run();
		db.insert(transactionSplit)
			.values([
				{ id: "sp-1", transactionId: "tx-2", amount: -1000 },
				{ id: "sp-2", transactionId: "tx-2", amount: -2000 },
			])
			.run();
		db.insert(scheduledTransaction)
			.values({
				id: "sched-1",
				accountId: "acc-1",
				frequency: "monthly",
				nextDate: "2026-04-01",
				amount: -5000,
			})
			.run();

		db.insert(transactionTag)
			.values([
				{ transactionId: "tx-1", tagId: tax.id },
				{ transactionId: "tx-2", tagId: tax.id },
				{ transactionId: "tx-1", tagId: business.id },
			])
			.run();
		db.insert(transactionSplitTag)
			.values([{ splitId: "sp-1", tagId: tax.id }])
			.run();
		db.insert(scheduledTransactionTag)
			.values([
				{ scheduledTransactionId: "sched-1", tagId: tax.id },
				{ scheduledTransactionId: "sched-1", tagId: business.id },
			])
			.run();

		const listed = service.list("budget");
		expect(listed.find((t) => t.id === tax.id)).toMatchObject({
			usageCount: 4,
			usage: {
				transactions: 2,
				splits: 1,
				scheduledTransactions: 1,
				total: 4,
			},
		});
		expect(listed.find((t) => t.id === business.id)).toMatchObject({
			usageCount: 2,
			usage: {
				transactions: 1,
				splits: 0,
				scheduledTransactions: 1,
				total: 2,
			},
		});
		expect(listed.find((t) => t.id === unused.id)).toMatchObject({
			usageCount: 0,
			usage: {
				transactions: 0,
				splits: 0,
				scheduledTransactions: 0,
				total: 0,
			},
		});
		expect(service.getById("budget", tax.id)).toMatchObject({
			usageCount: 4,
			usage: {
				transactions: 2,
				splits: 1,
				scheduledTransactions: 1,
				total: 4,
			},
		});

		const deleted = service.delete("budget", tax.id, "owner");
		expect(deleted).toEqual({
			deletedTagId: tax.id,
			removedUsageCount: 4,
		});

		expect(
			db
				.select()
				.from(tag)
				.all()
				.map((row) => row.id),
		).toEqual([business.id, unused.id]);
		expect(() => service.delete("budget", tax.id)).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(() => service.delete("other", unused.id)).toThrow(
			expect.objectContaining({ status: 404 }),
		);

		expect(db.select().from(transactionTag).all()).toEqual([
			{ transactionId: "tx-1", tagId: business.id },
		]);
		expect(db.select().from(transactionSplitTag).all()).toEqual([]);
		expect(db.select().from(scheduledTransactionTag).all()).toEqual([
			{ scheduledTransactionId: "sched-1", tagId: business.id },
		]);
	});

	it("flags Transaction Rules naming a deleted Tag in criteria, Add/Remove Tags, or Auto-Split lines", () => {
		db.insert(categoryGroup)
			.values({ id: "group", budgetId: "budget", name: "Group" })
			.run();
		db.insert(category)
			.values([
				{ id: "cat-a", groupId: "group", name: "Food" },
				{ id: "cat-b", groupId: "group", name: "Home" },
			])
			.run();

		const bulk = service.create("budget", { name: "Bulk" });
		const online = service.create("budget", { name: "Online" });
		const rules = new TransactionRuleService(db);

		const criterionRule = rules.create(
			"budget",
			{
				name: "Has Bulk tag",
				conditions: [
					{
						field: "tags",
						operator: "has_any",
						tagIds: [bulk.id, online.id],
					},
				],
				actions: { setHidden: true },
			},
			"owner",
		);
		const addTagRule = rules.create(
			"budget",
			{
				name: "Add Bulk tag",
				conditions: [{ field: "memo", operator: "contains", value: "WARE" }],
				actions: { addTagIds: [bulk.id] },
			},
			"owner",
		);
		const removeTagRule = rules.create(
			"budget",
			{
				name: "Remove Bulk tag",
				conditions: [{ field: "memo", operator: "contains", value: "SMALL" }],
				actions: { removeTagIds: [bulk.id] },
			},
			"owner",
		);
		const splitLineTagRule = rules.create(
			"budget",
			{
				name: "Split with Bulk tag",
				conditions: [{ field: "memo", operator: "contains", value: "SPLIT" }],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: "cat-a",
								tagIds: [bulk.id],
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: "cat-b",
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
				},
			},
			"owner",
		);
		db.update(transactionRule)
			.set({
				hasWarning: true,
				warningMessage: "Existing warning.",
			})
			.where(eq(transactionRule.id, splitLineTagRule.id))
			.run();

		const unrelatedRule = rules.create(
			"budget",
			{
				name: "Online only",
				conditions: [{ field: "memo", operator: "contains", value: "WEB" }],
				actions: { addTagIds: [online.id] },
			},
			"owner",
		);
		const pinnedUpdatedAt = new Date("2025-01-01T00:00:00.000Z");
		db.update(transactionRule)
			.set({ updatedAt: pinnedUpdatedAt })
			.where(eq(transactionRule.id, unrelatedRule.id))
			.run();

		// Refused delete (wrong budget / viewer) flags nothing.
		expect(() => service.delete("other", bulk.id, "owner")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(() => service.delete("budget", bulk.id, "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		expect(
			rules
				.list("budget")
				.filter((rule) => rule.id !== splitLineTagRule.id)
				.every((rule) => !rule.hasWarning && rule.warningMessage === null),
		).toBe(true);

		service.delete("budget", bulk.id, "owner");

		const byId = new Map(rules.list("budget").map((rule) => [rule.id, rule]));
		for (const id of [criterionRule.id, addTagRule.id, removeTagRule.id]) {
			expect(byId.get(id)).toMatchObject({
				enabled: true,
				hasWarning: true,
				warningMessage: 'Tag "Bulk" was deleted.',
			});
		}
		expect(byId.get(splitLineTagRule.id)).toMatchObject({
			enabled: true,
			hasWarning: true,
			warningMessage: 'Existing warning. Tag "Bulk" was deleted.',
		});
		expect(byId.get(unrelatedRule.id)).toMatchObject({
			hasWarning: false,
			warningMessage: null,
			updatedAt: pinnedUpdatedAt.toISOString(),
		});
	});
});
