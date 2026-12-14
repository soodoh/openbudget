import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { ReviewQueueService } from "@/lib/services/review-queue-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const status = (code: number) => expect.objectContaining({ status: code });

describe("Review Queue", () => {
	let db: ReturnType<typeof createTestDb>;
	let transactions: TransactionService;
	let queue: ReviewQueueService;
	let checking: string;
	let savings: string;
	const flagged: Record<string, string> = {};

	function flag(
		key: string,
		input: Record<string, unknown> = {},
		accountId = checking,
	) {
		flagged[key] = transactions.create("b", {
			accountId,
			date: "2026-01-10",
			amount: -100,
			categoryId: "c",
			reviewStatus: "needs_review",
			...input,
		}).id;
		return flagged[key];
	}

	beforeEach(() => {
		db = createTestDb();
		transactions = new TransactionService(db);
		queue = new ReviewQueueService(db);
		db.insert(schema.user)
			.values(
				["ana", "bo", "vi", "out"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		db.insert(schema.budget)
			.values({ id: "b", name: "B", createdBy: "ana" })
			.run();
		db.insert(schema.budgetMember)
			.values([
				{ id: "m1", budgetId: "b", userId: "ana", role: "owner" },
				{ id: "m2", budgetId: "b", userId: "bo", role: "editor" },
				{ id: "m3", budgetId: "b", userId: "vi", role: "viewer" },
			])
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "g", budgetId: "b", name: "G" })
			.run();
		db.insert(schema.category)
			.values({ id: "c", groupId: "g", name: "Food" })
			.run();
		const accounts = new AccountService(db);
		checking = accounts.create("b", { name: "Checking", type: "checking" }).id;
		savings = accounts.create("b", { name: "Savings", type: "savings" }).id;
	});

	describe("filters", () => {
		it("lists rows by Reviewer, with none meaning Anyone", () => {
			flag("mine", { reviewerId: "ana" });
			flag("bos", { reviewerId: "bo" });
			flag("anyone");
			const ids = (reviewerId: string) =>
				transactions
					.list("b", { reviewStatus: "needs_review", reviewerId })
					.transactions.map((row) => row.id);
			expect(ids("ana")).toEqual([flagged.mine]);
			expect(ids("none")).toEqual([flagged.anyone]);
		});

		it("lists rows by Member Attribution, including split-level attribution overrides", () => {
			flag("bos", { attributedUserId: "bo" });
			flag("shared", { attributedUserId: null });
			flag("splitWithBo", {
				categoryId: null,
				attributedUserId: "ana",
				splits: [
					{ amount: -60, categoryId: "c" },
					{ amount: -40, categoryId: "c", attributedUserId: "bo" },
				],
			});
			flag("splitWithShared", {
				categoryId: null,
				attributedUserId: "ana",
				splits: [
					{ amount: -60, categoryId: "c" },
					{ amount: -40, categoryId: "c", attributedUserId: null },
				],
			});
			const ids = (attributedUserId: string) =>
				transactions
					.list("b", { attributedUserId })
					.transactions.map((row) => row.id)
					.sort();
			expect(ids("bo")).toEqual([flagged.bos, flagged.splitWithBo].sort());
			expect(ids("shared")).toEqual(
				[flagged.shared, flagged.splitWithShared].sort(),
			);
		});
	});

	describe("bulk actions", () => {
		it("reassigns Reviewers in bulk, back to Anyone with null", () => {
			const a = flag("a");
			const b = flag("b");
			transactions.bulkAction("b", {
				transactionIds: [a, b],
				action: "set_reviewer",
				reviewerId: "bo",
			});
			expect(transactions.getById("b", a).reviewerId).toBe("bo");
			transactions.bulkAction("b", {
				transactionIds: [a, b],
				action: "set_reviewer",
				reviewerId: null,
			});
			expect(transactions.getById("b", b).reviewerId).toBeNull();
		});

		it("only lets an Owner or Editor be the Reviewer", () => {
			const a = flag("a");
			expect(() =>
				transactions.bulkAction("b", {
					transactionIds: [a],
					action: "set_reviewer",
					reviewerId: "vi",
				}),
			).toThrow(status(422));
			expect(() =>
				transactions.bulkAction("b", {
					transactionIds: [a],
					action: "set_reviewer",
					reviewerId: "out",
				}),
			).toThrow(status(404));
		});

		it("refuses a Reviewer on a row that is not in the queue", () => {
			const reviewed = transactions.create("b", {
				accountId: checking,
				date: "2026-01-10",
				amount: -100,
				categoryId: "c",
			}).id;
			expect(() =>
				transactions.bulkAction("b", {
					transactionIds: [reviewed],
					action: "set_reviewer",
					reviewerId: "bo",
				}),
			).toThrow(status(422));
		});

		it("clears Needs Review in bulk and drops the note", () => {
			const a = flag("a", { reviewNote: "check" });
			transactions.bulkAction("b", {
				transactionIds: [a],
				action: "set_review_status",
				reviewStatus: "reviewed",
			});
			expect(transactions.getById("b", a)).toMatchObject({
				reviewStatus: "reviewed",
				reviewNote: null,
			});
		});

		it("sets Member Attribution in bulk, taking inherited split lines along", () => {
			const split = flag("split", {
				categoryId: null,
				attributedUserId: "bo",
				splits: [
					{ amount: -50, categoryId: "c" },
					{ amount: -50, categoryId: "c", attributedUserId: "vi" },
				],
			});
			transactions.bulkAction("b", {
				transactionIds: [split],
				action: "set_attribution",
				attributedUserId: "ana",
			});
			const row = transactions.getById("b", split);
			expect(row.attributedUserId).toBe("ana");
			expect(row.splits.map((line) => line.attributedUserId).sort()).toEqual([
				"ana",
				"vi",
			]);
			expect(() =>
				transactions.bulkAction("b", {
					transactionIds: [split],
					action: "set_attribution",
					attributedUserId: "out",
				}),
			).toThrow(status(404));
		});
	});

	describe("summary", () => {
		it("counts the queue by Reviewer and batch grouping, excluding Tracking Accounts from uncategorized", () => {
			const tracking = new AccountService(db).create("b", {
				name: "Brokerage",
				type: "other_asset",
				onBudget: false,
			}).id;
			flag("mine", { reviewerId: "ana" });
			flag("bos", { reviewerId: "bo" });
			flag("anyone", { categoryId: null });
			flag("tracking", { accountId: tracking, categoryId: null });
			flag("bos2", { reviewerId: "bo" });
			flag("transfer", { transferAccountId: savings, categoryId: null });
			db.update(schema.transaction)
				.set({ matchState: "matched" })
				.where(eq(schema.transaction.id, flagged.bos2))
				.run();
			const summary = queue.summary("b", "ana");
			expect(summary.total).toBe(7);
			expect(summary.assignedToMe).toBe(1);
			expect(summary.anyone).toBe(4);
			expect(summary.byReviewer).toEqual([{ userId: "bo", count: 2 }]);
			expect(summary.groups.matchedImports).toBe(1);
			expect(summary.groups.uncategorized).toBe(1);
			expect(summary.groups.transfers).toBe(2);
		});

		it("never counts reviewed rows or hidden Needs Review entries", () => {
			transactions.create("b", {
				accountId: checking,
				date: "2026-01-10",
				amount: -100,
				categoryId: "c",
			});
			flag("hidden", { reviewerId: "ana", isHidden: true });
			expect(queue.summary("b", "ana")).toEqual({
				total: 0,
				assignedToMe: 0,
				anyone: 0,
				byReviewer: [],
				groups: { uncategorized: 0, matchedImports: 0, transfers: 0 },
			});
		});
	});
});
