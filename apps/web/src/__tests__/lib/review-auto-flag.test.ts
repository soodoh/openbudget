import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { ingestPostedRows } from "@/lib/services/posted-row-ingestion";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

describe("Review Queue auto-flag preferences", () => {
	let db: ReturnType<typeof createTestDb>;
	let transactions: TransactionService;
	let accounts: AccountService;
	let checking: string;

	function setPreferences(values: Partial<typeof schema.budget.$inferInsert>) {
		db.update(schema.budget).set(values).where(eq(schema.budget.id, "b")).run();
	}

	function importRow(externalId: string, accountId = checking) {
		const [id] = db.transaction((tx) =>
			ingestPostedRows(
				tx,
				{ id: accountId, budgetId: "b" },
				[
					{
						date: "2026-01-05",
						amount: -1200,
						originalStatement: "COFFEE",
						payeeName: null,
						memo: null,
						externalId,
					},
				],
				{ cleared: false },
			),
		);
		return db
			.select()
			.from(schema.transaction)
			.where(eq(schema.transaction.id, id))
			.get();
	}

	beforeEach(() => {
		db = createTestDb();
		transactions = new TransactionService(db);
		accounts = new AccountService(db);
		db.insert(schema.user)
			.values(
				["ana", "bo", "vi"].map((id) => ({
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
		checking = accounts.create("b", { name: "Checking", type: "checking" }).id;
	});

	describe("manual entries", () => {
		const create = (extra: Record<string, unknown> = {}) =>
			transactions.create("b", {
				accountId: checking,
				date: "2026-01-01",
				amount: -500,
				...extra,
			});

		it("are Reviewed unless they still need a Category", () => {
			expect(create({ categoryId: "c" }).reviewStatus).toBe("reviewed");
			expect(create().reviewStatus).toBe("needs_review");
		});

		it("never flag transfers, splits or off-budget rows", () => {
			const savings = accounts.create("b", { name: "S", type: "savings" }).id;
			const tracked = accounts.create("b", {
				name: "House",
				type: "real_estate",
			}).id;
			expect(create({ transferAccountId: savings }).reviewStatus).toBe(
				"reviewed",
			);
			expect(
				create({ splits: [{ amount: -500, categoryId: "c" }] }).reviewStatus,
			).toBe("reviewed");
			expect(create({ accountId: tracked }).reviewStatus).toBe("reviewed");
		});

		it("stay Reviewed when autoFlagUncategorized is off", () => {
			setPreferences({ autoFlagUncategorized: false });
			expect(create().reviewStatus).toBe("reviewed");
		});

		it("let an explicit status or assigned Reviewer win", () => {
			expect(create({ reviewStatus: "reviewed" }).reviewStatus).toBe(
				"reviewed",
			);
			// Assigning a Reviewer on a categorized manual entry puts it in the Review Queue.
			expect(
				create({
					categoryId: "c",
					reviewerId: "bo",
					reviewNote: "Double-check receipt",
				}),
			).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: "bo",
				reviewNote: "Double-check receipt",
			});
		});

		it("assign the attributed Reviewer only when the Budget opts in", () => {
			accounts.update("b", checking, { attributedUserId: "bo" });
			expect(create().reviewerId).toBeNull();
			setPreferences({ autoAssignReviewerFromAttribution: true });
			expect(create()).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: "bo",
			});
			// A categorized manual entry explicitly flagged as Needs Review with omitted
			// reviewerId also assigns the attributed Reviewer when opted in.
			expect(
				create({ categoryId: "c", reviewStatus: "needs_review" }),
			).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: "bo",
			});
			// Explicit reviewerId: null still leaves the row Anyone.
			expect(
				create({
					categoryId: "c",
					reviewStatus: "needs_review",
					reviewerId: null,
				}),
			).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: null,
			});
			// A categorized entry is not flagged, so it gets no Reviewer.
			expect(create({ categoryId: "c" }).reviewerId).toBeNull();
		});

		it("never assign a Viewer as Reviewer from attribution", () => {
			setPreferences({ autoAssignReviewerFromAttribution: true });
			accounts.update("b", checking, { attributedUserId: "vi" });
			expect(create()).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: null,
				attributedUserId: "vi",
			});
		});

		it("do not clear Needs Review on a plain field edit", () => {
			const row = create();
			const edited = transactions.update("b", row.id, {
				categoryId: "c",
				memo: "fixed",
			});
			expect(edited.reviewStatus).toBe("needs_review");
		});
	});

	describe("re-flagging a Reviewed row", () => {
		/** A Reviewed row whose reviewer has since lost the right to review. */
		function reviewedBy(userId: string) {
			const row = transactions.create("b", {
				accountId: checking,
				date: "2026-01-01",
				amount: -500,
				categoryId: "c",
			});
			db.update(schema.transaction)
				.set({ reviewerId: userId })
				.where(eq(schema.transaction.id, row.id))
				.run();
			return row.id;
		}

		it("drops a Reviewer demoted to Viewer when the Register toggle sets Needs Review", () => {
			const id = reviewedBy("vi");
			const flagged = transactions.update("b", id, {
				reviewStatus: "needs_review",
			});
			expect(flagged).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: null,
			});
		});

		it("keeps a current Owner or Editor Reviewer on re-flag", () => {
			const id = reviewedBy("bo");
			expect(
				transactions.update("b", id, { reviewStatus: "needs_review" })
					.reviewerId,
			).toBe("bo");
		});

		it("drops Viewer Reviewers in the bulk Needs Review action and keeps the others", () => {
			const stale = reviewedBy("vi");
			const current = reviewedBy("bo");
			transactions.bulkAction("b", {
				transactionIds: [stale, current],
				action: "set_review_status",
				reviewStatus: "needs_review",
			});
			expect(transactions.getById("b", stale)).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: null,
			});
			expect(transactions.getById("b", current)).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: "bo",
			});
		});
	});

	describe("imported rows", () => {
		it("start as Needs Review and inherit the account's attribution", () => {
			accounts.update("b", checking, { attributedUserId: "bo" });
			expect(importRow("x1")).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: null,
				attributedUserId: "bo",
			});
		});

		it("start Reviewed when autoFlagImported is off and a Category is not needed", () => {
			setPreferences({ autoFlagImported: false });
			const tracked = accounts.create("b", {
				name: "House",
				type: "real_estate",
			}).id;
			expect(importRow("x2", tracked)?.reviewStatus).toBe("reviewed");
		});

		it("are still flagged when uncategorized, unless that is off too", () => {
			setPreferences({ autoFlagImported: false });
			expect(importRow("x3")?.reviewStatus).toBe("needs_review");
			setPreferences({ autoFlagUncategorized: false });
			expect(importRow("x4")?.reviewStatus).toBe("reviewed");
		});

		it("take the attributed Reviewer when the Budget opts in, including after a Set Member Attribution rule", () => {
			accounts.update("b", checking, { attributedUserId: "ana" });
			setPreferences({ autoAssignReviewerFromAttribution: true });
			expect(importRow("x5")).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: "ana",
			});

			const rules = new TransactionRuleService(db);
			rules.create(
				"b",
				{
					name: "Bo's coffee",
					conditions: [
						{
							field: "originalStatement",
							operator: "contains",
							value: "COFFEE",
						},
					],
					actions: {
						setMemberAttribution: { userId: "bo" },
					},
				},
				"owner",
			);
			expect(importRow("x6")).toMatchObject({
				attributedUserId: "bo",
				reviewStatus: "needs_review",
				reviewerId: "bo",
			});
		});

		it("honors a rule's explicit Reviewed status even when autoFlagImported is off and the row stays uncategorized", () => {
			setPreferences({
				autoFlagImported: false,
				autoFlagUncategorized: true,
			});
			const rules = new TransactionRuleService(db);
			rules.create(
				"b",
				{
					name: "Auto-clear coffee",
					conditions: [
						{
							field: "originalStatement",
							operator: "contains",
							value: "COFFEE",
						},
					],
					actions: {
						setReviewStatus: { status: "reviewed" },
					},
				},
				"owner",
			);
			expect(importRow("x7")).toMatchObject({
				reviewStatus: "reviewed",
				reviewerId: null,
			});
		});
	});

	describe("auto-posted Scheduled Transactions", () => {
		function postDue() {
			const scheduled = new ScheduledTransactionService(db);
			scheduled.create("b", {
				accountId: checking,
				categoryId: "c",
				frequency: "monthly",
				nextDate: "2026-01-10",
				amount: -900,
			});
			scheduled.catchUp("b", new Date("2026-01-15T12:00:00Z"));
			return db
				.select()
				.from(schema.transaction)
				.where(eq(schema.transaction.accountId, checking))
				.all();
		}

		it("start as Needs Review and inherit attribution", () => {
			accounts.update("b", checking, { attributedUserId: "bo" });
			expect(postDue()).toMatchObject([
				{ reviewStatus: "needs_review", attributedUserId: "bo" },
			]);
		});

		it("start Reviewed when autoFlagScheduled is off", () => {
			setPreferences({ autoFlagScheduled: false });
			expect(postDue()).toMatchObject([{ reviewStatus: "reviewed" }]);
		});

		it("take the attributed Reviewer when the Budget opts in", () => {
			accounts.update("b", checking, { attributedUserId: "bo" });
			setPreferences({ autoAssignReviewerFromAttribution: true });
			expect(postDue()).toMatchObject([
				{ reviewStatus: "needs_review", reviewerId: "bo" },
			]);
		});
	});
});
