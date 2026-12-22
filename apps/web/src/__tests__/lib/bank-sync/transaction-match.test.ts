import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { syncConnection } from "@/lib/bank-sync/sync-scheduler";
import { unmatchTransaction } from "@/lib/bank-sync/transaction-match";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { AccountService } from "@/lib/services/account-service";
import { CategoryService } from "@/lib/services/category-service";
import { MemberService } from "@/lib/services/member-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { testConfig } from "../../test-config";
import { createTestDb } from "../../test-utils";
import {
	fakeProvider,
	providerAccount,
	providerTransaction,
} from "./fake-provider";

// Syncs drain the Attachment deletion queue, which reads the instance config.
vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

const KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";
const NOW = new Date("2025-12-05T12:00:00Z");

describe("Transaction Match", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;
	let bank: ReturnType<typeof fakeProvider>;
	let links: BankAccountLinkService;
	let ledger: TransactionService;
	let categories: CategoryService;
	let accountId: string;

	beforeEach(async () => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		vault = createVault({ key: KEY });
		db.insert(schema.bankConnection)
			.values({
				id: "connection",
				budgetId: "budget",
				provider: "simplefin",
				displayName: "SimpleFIN (bridge.example.com)",
				encryptedCredentials: vault.seal("https://u:p@bridge.example.com/sf"),
				externalAccounts: [
					{
						externalAccountId: "ACT-1",
						name: "Everyday Checking",
						institution: "First Bank",
						currency: "USD",
						balance: 0,
						balanceDate: "2025-12-01",
					},
				],
			})
			.run();
		bank = fakeProvider({ accounts: [providerAccount()] });
		links = new BankAccountLinkService(db, {
			vault: () => vault,
			resolveProvider: () => bank.provider,
			now: () => NOW,
		});
		ledger = new TransactionService(db);
		categories = new CategoryService(db);
		accountId = new AccountService(db).create(
			"budget",
			{
				name: "Checking",
				type: "checking",
				openingBalance: 100_000,
				openingDate: "2025-11-01",
			},
			"owner",
		).id;
		await links.link("budget", "connection", "owner", {
			links: [
				{
					externalAccountId: "ACT-1",
					target: { kind: "existing", accountId },
					syncStartDate: "2025-11-15",
				},
			],
		});
	});

	const rows = () =>
		ledger
			.list("budget", { accountId })
			.transactions.filter((row) => row.entryKind === "normal");
	const sync = () =>
		syncConnection(db, "connection", {
			clock: () => NOW,
			deps: { vault: () => vault, resolveProvider: () => bank.provider },
		});
	const category = (name: string) => {
		const group = categories.createGroup("budget", { name: `${name} group` });
		return categories.createCategory("budget", group.id, { name });
	};
	const enter = (input: {
		date: string;
		amount: number;
		payeeName?: string;
		categoryId?: string;
		tagIds?: string[];
		cleared?: boolean;
	}) => ledger.create("budget", { accountId, ...input }, "owner");

	/** The ticket's worked example, up to the sync. */
	function starbucksExample() {
		const diningOut = category("Dining Out");
		const coffee = category("Coffee");
		const work = new TagService(db).create("budget", { name: "work" }, "owner");
		new TransactionRuleService(db).create(
			"budget",
			{
				name: "Starbucks",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "STARBUCKS",
					},
				],
				actions: {
					classification: { type: "setCategory", categoryId: diningOut.id },
				},
			},
			"owner",
		);
		const entered = enter({
			date: "2025-12-01",
			amount: -500,
			payeeName: "Starbucks",
			categoryId: coffee.id,
			tagIds: [work.id],
		});
		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRN-SB",
				date: "2025-12-02",
				amount: -500,
				originalStatement: "STARBUCKS #123",
			}),
		);
		return { diningOut, coffee, work, entered };
	}

	it("pairs a posted row with the user's entry, keeping their categorization and skipping Transaction Rules", async () => {
		const { coffee, work, entered } = starbucksExample();

		await sync();

		expect(rows()).toHaveLength(1);
		expect(rows()[0]).toMatchObject({
			id: entered.id,
			date: "2025-12-01",
			amount: -500,
			payeeName: "Starbucks",
			categoryId: coffee.id,
			tags: [expect.objectContaining({ id: work.id })],
			cleared: true,
			originalStatement: "STARBUCKS #123",
			reviewStatus: "needs_review",
			matchState: "matched",
			externalTransactionId: "TRN-SB",
			bankConnectionId: "connection",
		});
		expect(rows()[0]).not.toHaveProperty("matchedPreviousSnapshot");
	});

	it("keeps the user's own review status when autoFlagImported is off", async () => {
		db.update(schema.budget)
			.set({ autoFlagImported: false })
			.where(eq(schema.budget.id, "budget"))
			.run();
		const { entered } = starbucksExample();
		expect(entered.reviewStatus).toBe("reviewed");

		await sync();

		expect(rows()).toHaveLength(1);
		expect(rows()[0]).toMatchObject({
			id: entered.id,
			matchState: "matched",
			cleared: true,
			reviewStatus: "reviewed",
		});
	});

	const posted = (overrides: Parameters<typeof providerTransaction>[0]) =>
		bank.state.transactions.push(providerTransaction(overrides));
	const byId = (id: string) => rows().find((row) => row.id === id);

	it("Unmatch restores the entry exactly and turns the import into its own row that later syncs leave alone", async () => {
		const { diningOut, entered } = starbucksExample();
		const before = ledger.getById("budget", entered.id);
		await sync();

		const result = unmatchTransaction(db, "budget", entered.id, "editor");

		expect(result.restoredId).toBe(entered.id);
		expect(byId(entered.id)).toEqual(before);
		expect(byId(result.importedId)).toMatchObject({
			date: "2025-12-02",
			amount: -500,
			categoryId: diningOut.id,
			originalStatement: "STARBUCKS #123",
			cleared: true,
			reviewStatus: "needs_review",
			matchState: "none",
			externalTransactionId: "TRN-SB",
			bankConnectionId: "connection",
		});
		expect(rows()).toHaveLength(2);

		await sync();

		expect(byId(entered.id)).toEqual(before);
		expect(rows()).toHaveLength(2);
		expect(
			rows().filter((row) => row.externalTransactionId === "TRN-SB"),
		).toHaveLength(1);
	});

	it("lets Owner and Editor Unmatch but not Viewers, and only matched, unreconciled rows", async () => {
		const { entered } = starbucksExample();
		const plain = enter({ date: "2025-11-20", amount: -999 });
		await sync();

		expect(() =>
			unmatchTransaction(db, "budget", entered.id, "viewer"),
		).toThrowError(expect.objectContaining({ status: 403 }));
		expect(() =>
			unmatchTransaction(db, "budget", plain.id, "owner"),
		).toThrowError(expect.objectContaining({ status: 409 }));
		expect(() =>
			unmatchTransaction(db, "other-budget", entered.id, "owner"),
		).toThrowError(expect.objectContaining({ status: 404 }));
		expect(byId(entered.id)).toMatchObject({ matchState: "matched" });

		new AccountService(db).reconcile("budget", {
			accountId,
			date: "2025-12-05",
			statementBalance: 100_000 - 500,
		});
		expect(() =>
			unmatchTransaction(db, "budget", entered.id, "owner"),
		).toThrowError(expect.objectContaining({ status: 409 }));
		expect(byId(entered.id)).toMatchObject({
			matchState: "matched",
			reconciled: true,
		});
	});

	it("matches the closest of several candidates within ±10 days and nothing at 11 days", async () => {
		const threeBefore = enter({ date: "2025-11-29", amount: -2_000 });
		const oneAfter = enter({ date: "2025-12-03", amount: -2_000 });
		const elevenBefore = enter({ date: "2025-11-21", amount: -3_000 });
		const tenAfter = enter({ date: "2025-12-04", amount: -4_000 });
		posted({ externalTransactionId: "A", date: "2025-12-02", amount: -2_000 });
		posted({ externalTransactionId: "B", date: "2025-12-02", amount: -3_000 });
		posted({ externalTransactionId: "C", date: "2025-11-24", amount: -4_000 });

		await sync();

		expect(byId(oneAfter.id)).toMatchObject({
			matchState: "matched",
			externalTransactionId: "A",
		});
		expect(byId(threeBefore.id)).toMatchObject({
			matchState: "none",
			cleared: false,
		});
		expect(byId(elevenBefore.id)).toMatchObject({
			matchState: "none",
			cleared: false,
		});
		expect(byId(tenAfter.id)).toMatchObject({
			matchState: "matched",
			externalTransactionId: "C",
		});
		expect(
			rows().find((row) => row.externalTransactionId === "B"),
		).toMatchObject({ matchState: "none", cleared: true });
		expect(rows()).toHaveLength(5);
	});

	it("never matches reconciled, cleared, already-imported or different-amount rows", async () => {
		const reconciled = enter({
			date: "2025-12-01",
			amount: -1_100,
			cleared: true,
		});
		new AccountService(db).reconcile("budget", {
			accountId,
			date: "2025-12-01",
			statementBalance: 100_000 - 1_100,
		});
		const cleared = enter({
			date: "2025-12-01",
			amount: -1_200,
			cleared: true,
		});
		posted({
			externalTransactionId: "OLD",
			date: "2025-12-01",
			amount: -1_300,
		});
		await sync();
		const imported = rows().find((row) => row.externalTransactionId === "OLD");
		const otherAmount = enter({ date: "2025-12-01", amount: -1_401 });
		bank.state.transactions.length = 0;
		posted({ externalTransactionId: "R", date: "2025-12-01", amount: -1_100 });
		posted({ externalTransactionId: "C", date: "2025-12-01", amount: -1_200 });
		posted({ externalTransactionId: "I", date: "2025-12-02", amount: -1_300 });
		posted({ externalTransactionId: "D", date: "2025-12-01", amount: -1_400 });

		await sync();

		for (const { id } of [reconciled, cleared, otherAmount]) {
			expect(byId(id)).toMatchObject({
				matchState: "none",
				externalTransactionId: null,
			});
		}
		expect(byId(imported?.id ?? "")).toMatchObject({
			matchState: "none",
			externalTransactionId: "OLD",
		});
		expect(
			rows()
				.filter((row) =>
					["R", "C", "I", "D"].includes(row.externalTransactionId ?? ""),
				)
				.map((row) => row.matchState),
		).toEqual(["none", "none", "none", "none"]);
		expect(rows()).toHaveLength(8);
	});

	it("keeps a matched split transaction's split lines and their Tags", async () => {
		const groceries = category("Groceries");
		const household = category("Household");
		const gift = new TagService(db).create("budget", { name: "gift" }, "owner");
		const entered = ledger.create(
			"budget",
			{
				accountId,
				date: "2025-12-01",
				amount: -6_000,
				payeeName: "Target",
				splits: [
					{ categoryId: groceries.id, amount: -4_000, memo: "food" },
					{ categoryId: household.id, amount: -2_000, tagIds: [gift.id] },
				],
			},
			"owner",
		);
		posted({
			externalTransactionId: "T",
			date: "2025-12-01",
			amount: -6_000,
			originalStatement: "TARGET 0042",
		});

		await sync();

		expect(rows()).toHaveLength(1);
		expect(byId(entered.id)).toMatchObject({
			matchState: "matched",
			categoryId: null,
			payeeName: "Target",
			originalStatement: "TARGET 0042",
			splits: entered.splits,
		});
	});

	it("matches an auto-posted Scheduled Transaction", async () => {
		const schedules = new ScheduledTransactionService(db);
		const rent = schedules.create(
			"budget",
			{
				accountId,
				memo: "December rent",
				frequency: "monthly",
				nextDate: "2025-12-01",
				autoPost: false,
				amount: -150_000,
			},
			"owner",
		);
		const { transactionId } = schedules.postOccurrence(
			"budget",
			rent.id,
			"2025-12-01",
			"owner",
		);
		posted({
			externalTransactionId: "RENT",
			date: "2025-12-03",
			amount: -150_000,
		});

		await sync();

		expect(rows()).toHaveLength(1);
		expect(byId(transactionId)).toMatchObject({
			matchState: "matched",
			memo: "December rent",
			scheduledTransactionId: rent.id,
			cleared: true,
		});
	});

	it("does not keep a Reviewer who is no longer a member when a Reviewed entry is matched", async () => {
		db.insert(schema.user)
			.values({ id: "gone", name: "Gone", email: "gone@example.com" })
			.run();
		const groceries = category("Groceries");
		const manual = ledger.create(
			"budget",
			{
				accountId,
				date: "2025-12-01",
				amount: -2_500,
				categoryId: groceries.id,
			},
			"owner",
		);
		db.update(schema.transaction)
			.set({ reviewerId: "gone" })
			.where(eq(schema.transaction.id, manual.id))
			.run();
		posted({
			externalTransactionId: "M-GONE",
			date: "2025-12-02",
			amount: -2_500,
		});

		await sync();

		expect(byId(manual.id)).toMatchObject({
			matchState: "matched",
			reviewStatus: "needs_review",
			reviewerId: null,
		});
	});

	it("assigns the attributed Reviewer on a Transaction Match when autoAssignReviewerFromAttribution is on", async () => {
		db.insert(schema.user)
			.values({ id: "bo", name: "Bo", email: "bo@example.com" })
			.run();
		db.insert(schema.budgetMember)
			.values([
				{ id: "m-owner", budgetId: "budget", userId: "owner", role: "owner" },
				{ id: "m-bo", budgetId: "budget", userId: "bo", role: "editor" },
			])
			.run();
		db.update(schema.budget)
			.set({ autoAssignReviewerFromAttribution: true })
			.where(eq(schema.budget.id, "budget"))
			.run();
		const groceries = category("Groceries");
		const manual = ledger.create(
			"budget",
			{
				accountId,
				date: "2025-12-01",
				amount: -2_500,
				categoryId: groceries.id,
				attributedUserId: "bo",
			},
			"owner",
		);
		expect(manual).toMatchObject({
			reviewStatus: "reviewed",
			reviewerId: null,
			attributedUserId: "bo",
		});
		posted({
			externalTransactionId: "M-ATTR",
			date: "2025-12-02",
			amount: -2_500,
		});

		await sync();

		expect(byId(manual.id)).toMatchObject({
			matchState: "matched",
			reviewStatus: "needs_review",
			reviewerId: "bo",
		});
		unmatchTransaction(db, "budget", manual.id, "owner");
		expect(byId(manual.id)).toMatchObject({
			matchState: "none",
			reviewStatus: "reviewed",
			reviewerId: null,
		});
	});

	describe("Reviewers on shared Budgets", () => {
		beforeEach(() => {
			db.insert(schema.user)
				.values({ id: "bo", name: "Bo", email: "bo@example.com" })
				.run();
			db.insert(schema.budgetMember)
				.values([
					{ id: "m-owner", budgetId: "budget", userId: "owner", role: "owner" },
					{ id: "m-bo", budgetId: "budget", userId: "bo", role: "editor" },
				])
				.run();
		});

		const change = {
			demoted: () =>
				new MemberService(db).updateRole("budget", "m-bo", "viewer"),
			removed: () => new MemberService(db).remove("budget", "m-bo"),
		};
		const markReviewed = (id: string) =>
			ledger.bulkAction(
				"budget",
				{
					transactionIds: [id],
					action: "set_review_status",
					reviewStatus: "reviewed",
				},
				"owner",
			);

		it.each(["demoted", "removed"] as const)(
			"Unmatch returns an entry to Anyone when its Reviewer was %s",
			async (kind) => {
				const { id } = ledger.create(
					"budget",
					{
						accountId,
						date: "2025-12-01",
						amount: -2_500,
						reviewStatus: "needs_review",
						reviewerId: "bo",
					},
					"owner",
				);
				posted({
					externalTransactionId: "M-1",
					date: "2025-12-02",
					amount: -2_500,
				});
				await sync();
				markReviewed(id);
				change[kind]();
				expect(byId(id)).toMatchObject({
					matchState: "matched",
					reviewStatus: "reviewed",
					reviewerId: "bo",
				});

				unmatchTransaction(db, "budget", id, "owner");

				expect(byId(id)).toMatchObject({
					matchState: "none",
					reviewStatus: "needs_review",
					reviewerId: null,
				});
			},
		);

		it("Unmatch undoes the Reviewer the match assigned from attribution", async () => {
			db.update(schema.budget)
				.set({ autoAssignReviewerFromAttribution: true })
				.where(eq(schema.budget.id, "budget"))
				.run();
			const { id } = ledger.create(
				"budget",
				{
					accountId,
					date: "2025-12-01",
					amount: -2_500,
					attributedUserId: "bo",
					reviewStatus: "needs_review",
					reviewerId: null,
				},
				"owner",
			);
			posted({
				externalTransactionId: "M-1",
				date: "2025-12-02",
				amount: -2_500,
			});
			await sync();
			expect(byId(id)?.reviewerId).toBe("bo");

			unmatchTransaction(db, "budget", id, "owner");

			expect(byId(id)).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: null,
			});
		});

		it("Unmatch gives a Reviewed entry back the reviewer it recorded", async () => {
			const { id } = ledger.create(
				"budget",
				{
					accountId,
					date: "2025-12-01",
					amount: -2_500,
					reviewStatus: "reviewed",
					reviewerId: "bo",
				},
				"owner",
			);
			posted({
				externalTransactionId: "M-1",
				date: "2025-12-02",
				amount: -2_500,
			});
			await sync();
			unmatchTransaction(db, "budget", id, "owner");
			expect(byId(id)).toMatchObject({
				reviewStatus: "reviewed",
				reviewerId: "bo",
			});
		});

		/** A synced row Bo reviewed, which the bank then changes. */
		async function reviewedThenModified(before: () => void) {
			posted({
				externalTransactionId: "S-1",
				date: "2025-12-02",
				amount: -2_500,
			});
			await sync();
			const { id } = rows()[0];
			ledger.update("budget", id, { reviewerId: "bo" }, "owner");
			markReviewed(id);
			before();
			bank.state.transactions = [
				providerTransaction({
					externalTransactionId: "S-1",
					date: "2025-12-03",
					amount: -2_600,
					modified: true,
				}),
			];
			await sync();
			return byId(id);
		}

		it.each([
			["is still an Editor", () => {}, "bo"],
			["was demoted", change.demoted, null],
			["was removed", change.removed, null],
		] as const)(
			"re-flags a row the bank changed when its Reviewer %s",
			async (_, before, reviewerId) => {
				expect(await reviewedThenModified(before)).toMatchObject({
					date: "2025-12-03",
					amount: -2_600,
					reviewStatus: "needs_review",
					reviewerId,
				});
			},
		);

		it("does not re-flag a row the bank changed when autoFlagImported is off", async () => {
			const row = await reviewedThenModified(() =>
				db
					.update(schema.budget)
					.set({ autoFlagImported: false })
					.where(eq(schema.budget.id, "budget"))
					.run(),
			);
			expect(row).toMatchObject({
				date: "2025-12-03",
				amount: -2_600,
				reviewStatus: "reviewed",
				reviewerId: "bo",
			});
		});
	});
});
