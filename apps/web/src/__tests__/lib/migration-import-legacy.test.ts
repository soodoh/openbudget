import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { AccountService } from "@/lib/services/account-service";
import { createTestDb, rowCounts } from "../test-utils";

type Db = BunSQLiteDatabase<typeof schema> & {
	$client: { query(sql: string): { all(): unknown[] } };
};

const SOURCE = "openbudget_json" as const;

/**
 * Raw exports as the old builds wrote them: v0.2.0 (no `budget.mode`) and
 * v0.3.0 (Forecast Mode). Neither carries a `formatVersion`.
 */
function fixture(name: string): string {
	return readFileSync(
		join(__dirname, "..", "fixtures", "legacy-backups", name),
		"utf8",
	);
}

function insertUser(db: Db): string {
	const id = generateId();
	const now = new Date();
	db.insert(schema.user)
		.values({
			id,
			name: "Restorer",
			email: `${id}@example.com`,
			emailVerified: false,
			createdAt: now,
			updatedAt: now,
		})
		.run();
	return id;
}

interface LegacyBackup {
	transactions: { id: string; accountId: string; flagColor: string | null }[];
	targets: unknown[];
}

describe("Migration Import: legacy unversioned OpenBudget exports", () => {
	let db: Db;
	let restorerId: string;
	let service: MigrationImportService;

	beforeEach(() => {
		db = createTestDb() as Db;
		restorerId = insertUser(db);
		service = new MigrationImportService(db);
	});

	function restore(contents: string) {
		return service.commit(restorerId, {
			source: SOURCE,
			contents,
			name: "Restored",
		});
	}

	function txByMemo(budgetId: string, memo: string) {
		const rows = db
			.select({ tx: schema.transaction })
			.from(schema.transaction)
			.innerJoin(
				schema.financialAccount,
				eq(schema.transaction.accountId, schema.financialAccount.id),
			)
			.where(eq(schema.financialAccount.budgetId, budgetId))
			.all()
			.map(({ tx }) => tx)
			.filter((tx) => tx.memo === memo);
		expect(rows).toHaveLength(1);
		return rows[0];
	}

	function targetsOf(budgetId: string) {
		return db
			.select({
				category: schema.category.name,
				cadence: schema.target.cadence,
				rolloverBehavior: schema.target.rolloverBehavior,
				legacyType: schema.target.legacyType,
				targetDate: schema.target.targetDate,
			})
			.from(schema.target)
			.innerJoin(
				schema.category,
				eq(schema.target.categoryId, schema.category.id),
			)
			.innerJoin(
				schema.categoryGroup,
				eq(schema.category.groupId, schema.categoryGroup.id),
			)
			.where(eq(schema.categoryGroup.budgetId, budgetId))
			.all()
			.sort((a, b) => a.category.localeCompare(b.category));
	}

	function tagNamesOf(transactionId: string) {
		return db
			.select({ name: schema.tag.name, color: schema.tag.color })
			.from(schema.transactionTag)
			.innerJoin(schema.tag, eq(schema.transactionTag.tagId, schema.tag.id))
			.where(eq(schema.transactionTag.transactionId, transactionId))
			.all();
	}

	describe("without budget.mode (OpenBudget v0.2.0)", () => {
		it("previews as a Zero-Based Mode Legacy backup (v0.2.0)", async () => {
			const preview = await service.preview({
				source: SOURCE,
				contents: fixture("v0.2.0-export.json"),
			});

			expect(preview.errors).toEqual([]);
			expect(preview.canCommit).toBe(true);
			expect(preview.sourceFormat).toBe("Legacy backup (v0.2.0)");
			expect(preview.budget).toMatchObject({
				name: "Old Household",
				mode: "zero_based",
				currency: "USD",
				timezone: "UTC",
			});
			expect(preview.counts).toMatchObject({
				accounts: 4,
				budgetAccounts: 2,
				trackingAccounts: 2,
				investmentAccounts: 0,
				tags: 2,
				transactions: 7,
				splits: 2,
				transfers: 1,
				targets: 2,
				scheduledTransactions: 1,
			});
			expect(
				preview.accounts.map(({ name, type, balance }) => ({
					name,
					type,
					balance,
				})),
			).toEqual([
				{
					name: "Checking",
					type: "checking",
					balance: 500_000 - 7_500 - 2_000 - 90_000,
				},
				{ name: "Visa", type: "credit_card", balance: 2_000 },
				{ name: "House", type: "other_asset", balance: 30_000_000 },
				{ name: "Car", type: "other_liability", balance: -1_200_000 },
			]);
			expect(preview.warnings.map(({ code }) => code)).toEqual([
				"scheduledTransactionOccurrences_missing",
			]);
		});

		it("restores tracking accounts as typed, off-budget Tracking Accounts", async () => {
			const { id } = await restore(fixture("v0.2.0-export.json"));

			const accounts = new AccountService(db).list(id);
			const byName = Object.fromEntries(accounts.map((a) => [a.name, a]));
			expect(byName.House).toMatchObject({
				type: "other_asset",
				onBudget: false,
				workingBalance: 30_000_000,
			});
			expect(byName.Car).toMatchObject({
				type: "other_liability",
				onBudget: false,
				workingBalance: -1_200_000,
			});
			expect(byName.Checking).toMatchObject({ onBudget: true });
		});

		it("turns a flagColor into a Tag and approved into reviewStatus", async () => {
			const { id } = await restore(fixture("v0.2.0-export.json"));

			const tags = db
				.select()
				.from(schema.tag)
				.where(eq(schema.tag.budgetId, id))
				.all()
				.sort((a, b) => a.sortOrder - b.sortOrder);
			expect(
				tags.map(({ name, color, isArchived }) => ({
					name,
					color,
					isArchived,
				})),
			).toEqual([
				{ name: "Red", color: "red", isArchived: false },
				{ name: "Green", color: "green", isArchived: false },
			]);

			const flagged = txByMemo(id, "Weekly shop");
			expect(flagged.reviewStatus).toBe("needs_review");
			expect(tagNamesOf(flagged.id)).toEqual([{ name: "Red", color: "red" }]);

			// An unapproved starting balance is not something to review.
			const opening = db
				.select()
				.from(schema.transaction)
				.where(eq(schema.transaction.entryKind, "opening"))
				.all()
				.filter((tx) => tx.amount === 30_000_000);
			expect(opening).toHaveLength(1);
			expect(opening[0].reviewStatus).toBe("reviewed");

			// Approved and unflagged rows get neither.
			expect(
				txByMemo(id, "Rent, split with the cleaning fee").reviewStatus,
			).toBe("reviewed");
		});

		it("restores the Credit Card Payment group, Targets, schedules and Assigned", async () => {
			const { id } = await restore(fixture("v0.2.0-export.json"));

			const groups = db
				.select()
				.from(schema.categoryGroup)
				.where(eq(schema.categoryGroup.budgetId, id))
				.all();
			expect(
				Object.fromEntries(groups.map(({ name, kind }) => [name, kind])),
			).toEqual({ Bills: "expense", "Card Payments": "cc_payment" });

			const targets = targetsOf(id);
			expect(targets).toEqual([
				{
					category: "Groceries",
					cadence: "monthly",
					rolloverBehavior: "set_aside",
					legacyType: null,
					targetDate: null,
				},
				{
					category: "Rent",
					cadence: "custom",
					rolloverBehavior: "have_balance",
					legacyType: "balance_by_date",
					targetDate: "2027-06-30",
				},
			]);

			const [schedule] = db
				.select({
					nextDate: schema.scheduledTransaction.nextDate,
					anchorDay: schema.scheduledTransaction.anchorDay,
					status: schema.scheduledTransaction.status,
					autoPost: schema.scheduledTransaction.autoPost,
				})
				.from(schema.scheduledTransaction)
				.innerJoin(
					schema.financialAccount,
					eq(schema.scheduledTransaction.accountId, schema.financialAccount.id),
				)
				.where(eq(schema.financialAccount.budgetId, id))
				.all();
			expect(schedule).toEqual({
				nextDate: "2025-02-15",
				anchorDay: 15,
				status: "active",
				autoPost: true,
			});

			expect(
				db
					.select()
					.from(schema.monthlyBudget)
					.all()
					.map((m) => m.assigned),
			).toEqual([40_000]);
		});
	});

	describe("v0.2.0 edge cases", () => {
		function legacy(mutate: (backup: LegacyBackup) => void): string {
			const backup = JSON.parse(fixture("v0.2.0-export.json"));
			mutate(backup);
			return JSON.stringify(backup);
		}

		it("makes a tracking account with no balance an Other Asset", async () => {
			const contents = legacy((backup) => {
				backup.transactions = backup.transactions.filter(
					(tx: { accountId: string }) => tx.accountId !== "a-car",
				);
			});
			const { id } = await restore(contents);
			const car = new AccountService(db).list(id).find((a) => a.name === "Car");
			expect(car).toMatchObject({ type: "other_asset", onBudget: false });
		});

		it("reads a padded, mixed-case flagColor and ignores one that isn't a flag", async () => {
			const contents = legacy((backup) => {
				for (const tx of backup.transactions) {
					if (tx.id === "x-groceries") tx.flagColor = "  rEd ";
					if (tx.id === "x-rent") tx.flagColor = "pink";
				}
			});
			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.errors).toEqual([]);
			expect(preview.counts?.tags).toBe(1);
			const { id } = await restore(contents);
			expect(
				db
					.select({ name: schema.tag.name })
					.from(schema.tag)
					.where(eq(schema.tag.budgetId, id))
					.all(),
			).toEqual([{ name: "Red" }]);
		});

		it("maps every v0.2.0 Target type to its cadence and rollover behavior", async () => {
			const contents = legacy((backup) => {
				backup.targets = [
					["c-groceries", "refill_up_to", null],
					["c-rent", "balance", null],
					["c-visa", "debt_payoff", "2027-06-30"],
				].map(([categoryId, type, targetDate], index) => ({
					id: `t${index}`,
					categoryId,
					type,
					amount: 10_000,
					targetDate,
					monthlyContribution: null,
				}));
			});
			const preview = await service.preview({ source: SOURCE, contents });
			// A debt_payoff Target on a Credit Card Payment Category is one the app
			// itself accepts; the other two are plain monthly Targets.
			expect(preview.errors).toEqual([]);
			const { id } = await restore(contents);
			const targets = targetsOf(id);
			expect(targets).toEqual([
				{
					category: "Groceries",
					cadence: "monthly",
					rolloverBehavior: "refill_up_to",
					legacyType: null,
					targetDate: null,
				},
				{
					category: "Rent",
					cadence: "monthly",
					rolloverBehavior: "have_balance",
					legacyType: null,
					targetDate: null,
				},
				{
					category: "Visa",
					cadence: "custom",
					rolloverBehavior: "set_aside",
					legacyType: "debt_payoff",
					targetDate: "2027-06-30",
				},
			]);
		});

		it("reports a Target type no build had as a damaged file", async () => {
			const contents = legacy((backup) => {
				backup.targets = [
					{
						id: "t0",
						categoryId: "c-groceries",
						type: "piggy_bank",
						amount: 10_000,
						targetDate: null,
						monthlyContribution: null,
					},
				];
			});
			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.canCommit).toBe(false);
			expect(preview.errors[0]).toMatch(
				/^This backup is damaged: targets\.0\.cadence/,
			);
		});
	});

	describe("with budget.mode (OpenBudget v0.3.0 and later, before formatVersion)", () => {
		it("previews a Forecast Mode budget as a Legacy backup", async () => {
			const preview = await service.preview({
				source: SOURCE,
				contents: fixture("v0.3.0-forecast-export.json"),
			});

			expect(preview.errors).toEqual([]);
			expect(preview.canCommit).toBe(true);
			expect(preview.sourceFormat).toBe("Legacy backup");
			expect(preview.budget).toMatchObject({
				name: "Forecast Household",
				mode: "forecast",
				timezone: "America/Denver",
				forecastLayout: "category",
			});
			expect(preview.warnings.map(({ code }) => code)).toEqual([
				"forecast_planning_not_restored",
				"scheduledTransactionOccurrences_missing",
			]);
		});

		it("restores as Forecast Mode with the balances the fixture holds", async () => {
			const { id, mode } = await restore(
				fixture("v0.3.0-forecast-export.json"),
			);
			expect(mode).toBe("forecast");

			const balances = Object.fromEntries(
				new AccountService(db).list(id).map((a) => [a.name, a.workingBalance]),
			);
			expect(balances).toEqual({
				Checking: 400_000 + 300_000 - 45_000 - 12_000 - 100_000,
				Savings: 1_000_000 + 100_000,
				Home: 25_000_000,
			});
		});

		it("keeps the Tags and reviewStatus the file already carries", async () => {
			const { id } = await restore(fixture("v0.3.0-forecast-export.json"));

			const groceries = txByMemo(id, "Bulk shop");
			expect(groceries).toMatchObject({
				reviewStatus: "needs_review",
				reviewNote: "Check the receipt",
			});
			expect(tagNamesOf(groceries.id)).toEqual([
				{ name: "Reimbursable", color: "teal" },
			]);
		});

		it("restores the Scheduled Transaction and the transaction it posted", async () => {
			const { id } = await restore(fixture("v0.3.0-forecast-export.json"));

			const [schedule] = db
				.select()
				.from(schema.scheduledTransaction)
				.innerJoin(
					schema.financialAccount,
					eq(schema.scheduledTransaction.accountId, schema.financialAccount.id),
				)
				.where(eq(schema.financialAccount.budgetId, id))
				.all()
				.map(({ scheduled_transaction }) => scheduled_transaction);
			expect(schedule).toMatchObject({
				nextDate: "2025-04-06",
				anchorDay: 6,
				amount: -45_000,
				status: "active",
			});
			const posted = db
				.select()
				.from(schema.transaction)
				.where(eq(schema.transaction.scheduledTransactionId, schedule.id))
				.all();
			expect(posted.map(({ amount }) => amount)).toEqual([-45_000]);
		});

		it("keeps the rollover settings and match state the file carries", async () => {
			const { id } = await restore(fixture("v0.3.0-forecast-export.json"));

			expect(
				db.select().from(schema.budget).where(eq(schema.budget.id, id)).get(),
			).toMatchObject({
				rolloverEnabled: true,
				rolloverConfigured: true,
				rolloverStartMonth: "2025-03",
				rolloverStartBalance: 5_000,
			});
			const matched = db
				.select()
				.from(schema.transaction)
				.where(eq(schema.transaction.externalTransactionId, "ext-pay-1"))
				.get();
			expect(matched).toMatchObject({
				matchState: "matched",
				matchedPreviousSnapshot: {
					previous: { reviewStatus: "reviewed" },
					imported: { amount: 300_000 },
				},
			});
		});
	});

	describe("v0.3.0 Targets", () => {
		// The v0.3.0 exporter wrote a Target's stored columns plus a derived `type`.
		// A Forecast Budget can't hold Targets, so this is a Zero-Based v0.3.0 file.
		it("restores a Target by its stored cadence and ignores the derived type", async () => {
			const backup = JSON.parse(fixture("v0.2.0-export.json"));
			backup.budget.mode = "zero_based";
			backup.budget.timezone = "UTC";
			Object.assign(backup, {
				tags: [],
				transactionTags: [],
				transactionSplitTags: [],
				scheduledTransactionTags: [],
				scheduledTransactionSplits: [],
				scheduledTransactionSplitTags: [],
			});
			for (const account of backup.accounts)
				if (account.type === "tracking") account.type = "other_asset";
			backup.targets = [
				{
					categoryId: "c-groceries",
					cadence: "weekly",
					dayOfWeek: 1,
					rolloverBehavior: "refill_up_to",
					amount: 5_000,
					type: null,
				},
				{
					categoryId: "c-rent",
					cadence: "monthly",
					rolloverBehavior: "have_balance",
					amount: 90_000,
					type: "monthly_funding",
				},
			];
			const contents = JSON.stringify(backup);

			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.errors).toEqual([]);
			expect(preview.sourceFormat).toBe("Legacy backup");
			const { id } = await restore(contents);
			expect(targetsOf(id)).toEqual([
				{
					category: "Groceries",
					cadence: "weekly",
					rolloverBehavior: "refill_up_to",
					legacyType: null,
					targetDate: null,
				},
				{
					category: "Rent",
					cadence: "monthly",
					rolloverBehavior: "have_balance",
					legacyType: null,
					targetDate: null,
				},
			]);
		});
	});

	describe("files that aren't legacy exports", () => {
		async function refused(contents: string, message: string) {
			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([message]);
			const before = rowCounts(db);
			await expect(restore(contents)).rejects.toMatchObject({
				status: 422,
				message,
			});
			expect(rowCounts(db)).toEqual(before);
		}

		it("refuses an unversioned object that is not a Budget export", async () => {
			await refused(
				JSON.stringify({ hello: "world" }),
				"This file isn't an OpenBudget backup.",
			);
		});

		it("refuses an unversioned file with a section no legacy build wrote", async () => {
			const backup = JSON.parse(fixture("v0.2.0-export.json"));
			backup.forecastPlanEntries = [];
			await refused(
				JSON.stringify(backup),
				"This file isn't an OpenBudget backup.",
			);
		});

		it("reports a damaged legacy file instead of dropping rows", async () => {
			const backup = JSON.parse(fixture("v0.2.0-export.json"));
			backup.accounts[0].type = "piggy_bank";
			const contents = JSON.stringify(backup);
			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.canCommit).toBe(false);
			expect(preview.errors[0]).toMatch(
				/^This backup is damaged: accounts\.0\.type/,
			);
			const before = rowCounts(db);
			await expect(restore(contents)).rejects.toMatchObject({
				status: 422,
				message: preview.errors[0],
			});
			expect(rowCounts(db)).toEqual(before);
		});
	});
});
