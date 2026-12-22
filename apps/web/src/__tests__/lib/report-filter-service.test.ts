import { eq, inArray } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import {
	type ReportFiltersInput,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

const MARCH = monthsReportPeriod("2026-03", "2026-03");

describe("ReportService filters", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let entryCount: number;

	beforeEach(() => {
		db = createTestDb();
		entryCount = 0;
		db.insert(schema.user)
			.values({ id: "user", name: "Ana", email: "ana@example.com" })
			.run();
		db.insert(schema.budget)
			.values(
				["budget", "other"].map((id) => ({
					id,
					name: id,
					currency: "USD",
					createdBy: "user",
				})),
			)
			.run();
		db.insert(schema.financialAccount)
			.values([
				account("checking", "checking"),
				{ ...account("old-savings", "savings"), closed: true },
				account("visa", "credit_card"),
				{ ...account("house", "real_estate"), onBudget: false },
				{
					...account("brokerage", "inv_brokerage"),
					onBudget: false,
					cashSettlementBalance: 70_000,
				},
				{ ...account("other-checking", "checking"), budgetId: "other" },
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{ id: "food", budgetId: "budget", name: "Food" },
				{ id: "home", budgetId: "budget", name: "Home" },
				{ id: "other-group", budgetId: "other", name: "Other" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "groceries", groupId: "food", name: "Groceries" },
				{ id: "dining", groupId: "food", name: "Dining", isHidden: true },
				{ id: "rent", groupId: "home", name: "Rent" },
				{ id: "other-category", groupId: "other-group", name: "Other" },
			])
			.run();
		db.insert(schema.payee)
			.values([
				{ id: "store-a", budgetId: "budget", name: "Store A" },
				{ id: "store-b", budgetId: "budget", name: "Store B", isHidden: true },
				{ id: "cafe", budgetId: "budget", name: "Cafe" },
				{ id: "other-payee", budgetId: "other", name: "Other" },
			])
			.run();
	});

	function account(
		id: string,
		type: (typeof schema.financialAccount.$inferInsert)["type"],
	) {
		return { id, budgetId: "budget", name: id, type };
	}

	function addEntry(
		amount: number,
		entry: Partial<typeof schema.transaction.$inferInsert> = {},
	): string {
		const id = `entry-${++entryCount}`;
		db.insert(schema.transaction)
			.values({
				id,
				accountId: "checking",
				date: "2026-03-10",
				amount,
				...entry,
			})
			.run();
		return id;
	}

	function split(
		transactionId: string,
		lines: Omit<
			typeof schema.transactionSplit.$inferInsert,
			"id" | "transactionId"
		>[],
	) {
		db.insert(schema.transactionSplit)
			.values(
				lines.map((line, index) => ({
					id: `${transactionId}-${index}`,
					transactionId,
					...line,
				})),
			)
			.run();
	}

	/** The ticket's March 2026 ledger. */
	function addWorkedExample() {
		addEntry(-10_000, { categoryId: "groceries", payeeId: "store-a" });
		addEntry(3_000, { categoryId: "groceries", payeeId: "store-a" });
		addEntry(-4_000, { categoryId: "groceries", payeeId: "store-b" });
		addEntry(-6_000, { categoryId: "dining", payeeId: "cafe" });
		addEntry(-100_000, { categoryId: "rent" });
		split(addEntry(-5_000, { payeeId: "store-a" }), [
			{ categoryId: "groceries", amount: -2_000 },
			{ categoryId: "rent", amount: -3_000 },
		]);
	}

	/** Ana (`user`) and Ben in the Budget, and Tags in both Budgets. */
	function addMembersAndTags() {
		db.insert(schema.user)
			.values([
				{ id: "ben", name: "Ben", email: "ben@example.com" },
				{ id: "stranger", name: "Sam", email: "sam@example.com" },
			])
			.run();
		db.insert(schema.budgetMember)
			.values([
				{ id: "m-ana", budgetId: "budget", userId: "user", role: "owner" },
				{ id: "m-ben", budgetId: "budget", userId: "ben", role: "viewer" },
				{ id: "m-sam", budgetId: "other", userId: "stranger", role: "owner" },
			])
			.run();
		db.insert(schema.tag)
			.values([
				{ id: "vacation", budgetId: "budget", name: "Vacation" },
				{ id: "reimbursable", budgetId: "budget", name: "Reimbursable" },
				{ id: "work", budgetId: "budget", name: "Work", isArchived: true },
				{ id: "other-tag", budgetId: "other", name: "Other" },
			])
			.run();
	}

	function tagEntry(transactionId: string, ...tagIds: string[]) {
		db.insert(schema.transactionTag)
			.values(tagIds.map((tagId) => ({ transactionId, tagId })))
			.run();
	}

	function tagSplit(splitId: string, ...tagIds: string[]) {
		db.insert(schema.transactionSplitTag)
			.values(tagIds.map((tagId) => ({ splitId, tagId })))
			.run();
	}

	/** Each Category's March spending under `filters`, by Category ID. */
	function spending(filters: ReportFiltersInput) {
		const { items } = new ReportService(db).getSpendingBreakdown(
			"budget",
			MARCH,
			reportFiltersInput.parse(filters),
		);
		return Object.fromEntries(
			items.map(({ categoryId, amount }) => [
				categoryId ?? "uncategorized",
				amount,
			]),
		);
	}

	function incomeExpense(filters: ReportFiltersInput) {
		const { rows } = new ReportService(db).getIncomeExpense(
			"budget",
			MARCH,
			reportFiltersInput.parse(filters),
		);
		return { income: rows[0].income, expenses: rows[0].expenses };
	}

	async function netWorth(filters: ReportFiltersInput) {
		const { points } = await new ReportService(db).getNetWorth(
			"budget",
			MARCH,
			reportFiltersInput.parse(filters),
		);
		return { assets: points[0].assets, liabilities: points[0].liabilities };
	}

	it("worked example: group Food without Dining or Store B is Groceries $90", () => {
		addWorkedExample();
		const filters = {
			include: { categoryGroupIds: ["food"] },
			exclude: { categoryIds: ["dining"], payeeIds: ["store-b"] },
		};

		expect(
			new ReportService(db).getSpendingBreakdown(
				"budget",
				MARCH,
				reportFiltersInput.parse(filters),
			),
		).toEqual({
			startDate: "2026-03-01",
			endDate: "2026-03-31",
			total: 9_000,
			items: [
				{ categoryId: "groceries", categoryName: "Groceries", amount: 9_000 },
			],
			positiveInflowCategories: [],
		});
		expect(incomeExpense(filters)).toEqual({ income: 0, expenses: 9_000 });
	});

	it("worked example: Ana's Vacation spending without Reimbursable is $85", () => {
		addMembersAndTags();
		const parent = addEntry(-10_000);
		tagEntry(parent, "vacation");
		split(parent, [
			{ categoryId: "groceries", amount: -6_000, attributedUserId: "user" },
			{ categoryId: "dining", amount: -3_000, attributedUserId: "user" },
			{ categoryId: "dining", amount: -1_000 },
		]);
		tagSplit(`${parent}-1`, "reimbursable");
		tagEntry(
			addEntry(-2_500, { categoryId: "dining", attributedUserId: "user" }),
			"vacation",
		);
		addEntry(-4_000, { categoryId: "dining", attributedUserId: "user" });
		const filters: ReportFiltersInput = {
			include: { attributedUserIds: ["user"], tagIds: ["vacation"] },
			exclude: { tagIds: ["reimbursable"] },
			tagMatch: "all",
		};

		expect(spending(filters)).toEqual({ groceries: 6_000, dining: 2_500 });
		expect(incomeExpense(filters)).toEqual({ income: 0, expenses: 8_500 });
	});

	it("matches any or all included Tags, counting a split line's and its parent's, and an excluded Tag removes the line", () => {
		addMembersAndTags();
		tagEntry(addEntry(-1, { categoryId: "rent" }), "vacation");
		tagEntry(addEntry(-10, { categoryId: "rent" }), "work");
		addEntry(-100, { categoryId: "rent" });
		const parent = addEntry(-3_000);
		tagEntry(parent, "vacation");
		split(parent, [
			{ categoryId: "groceries", amount: -1_000 },
			{ categoryId: "dining", amount: -2_000 },
		]);
		tagSplit(`${parent}-0`, "work");
		// A Tag on one split line stays off its siblings.
		tagSplit(`${parent}-1`, "reimbursable");

		const include = { tagIds: ["vacation", "work"] };
		expect(spending({ include })).toEqual({
			rent: 11,
			groceries: 1_000,
			dining: 2_000,
		});
		expect(spending({ include, tagMatch: "all" })).toEqual({
			groceries: 1_000,
		});
		expect(spending({ exclude: { tagIds: ["work", "reimbursable"] } })).toEqual(
			{ rent: 101 },
		);
		expect(spending({ include, exclude: { tagIds: ["vacation"] } })).toEqual({
			rent: 10,
		});
		// Tags and the other dimensions must all match.
		expect(
			spending({
				include: { ...include, categoryIds: ["rent"] },
				exclude: { tagIds: ["work"] },
			}),
		).toEqual({ rent: 1 });
	});

	it("matches each split line's own Member Attribution, with none as Shared", () => {
		addMembersAndTags();
		addEntry(-1, { categoryId: "rent" });
		addEntry(-10, { categoryId: "rent", attributedUserId: "ben" });
		split(addEntry(-1_100, { attributedUserId: "user" }), [
			{ categoryId: "groceries", amount: -100 },
			{ categoryId: "dining", amount: -1_000, attributedUserId: "user" },
		]);
		db.update(schema.financialAccount)
			.set({ attributedUserId: "ben" })
			.where(eq(schema.financialAccount.id, "checking"))
			.run();

		expect(spending({ include: { attributedUserIds: [null] } })).toEqual({
			rent: 1,
			groceries: 100,
		});
		expect(
			spending({ include: { attributedUserIds: ["user", "ben"] } }),
		).toEqual({ rent: 10, dining: 1_000 });
		expect(spending({ exclude: { attributedUserIds: ["ben"] } })).toEqual({
			rent: 1,
			groceries: 100,
			dining: 1_000,
		});
		expect(
			incomeExpense({ exclude: { attributedUserIds: [null, "ben"] } }),
		).toEqual({ income: 0, expenses: 1_000 });
		// Attribution combines with the account, Category and Payee filters.
		expect(
			spending({
				include: {
					accountIds: ["checking"],
					categoryGroupIds: ["food"],
					payeeIds: [null],
					attributedUserIds: ["user", null],
				},
				exclude: { categoryIds: ["dining"] },
			}),
		).toEqual({ groceries: 100 });
	});

	it("filters Net Worth by each account's Member Attribution, and ignores Tags", async () => {
		addMembersAndTags();
		db.update(schema.financialAccount)
			.set({ attributedUserId: "user" })
			.where(inArray(schema.financialAccount.id, ["checking", "brokerage"]))
			.run();
		addEntry(1_000, { attributedUserId: "ben" });
		addEntry(200, { accountId: "old-savings", attributedUserId: "user" });
		addEntry(-30, { accountId: "visa" });

		expect(
			await netWorth({ include: { attributedUserIds: ["user"] } }),
		).toEqual({ assets: 71_000, liabilities: 0 });
		expect(await netWorth({ include: { attributedUserIds: [null] } })).toEqual({
			assets: 200,
			liabilities: 30,
		});
		expect(
			await netWorth({
				include: { attributedUserIds: ["user"], tagIds: ["vacation"] },
				exclude: { accountFamilies: ["investments"], tagIds: ["work"] },
				tagMatch: "all",
			}),
		).toEqual({ assets: 1_000, liabilities: 0 });
	});

	it("matches Categories and Category Groups as alternatives, and an exclusion wins", () => {
		addWorkedExample();
		addEntry(-700);

		expect(spending({})).toEqual({
			groceries: 13_000,
			dining: 6_000,
			rent: 103_000,
			uncategorized: 700,
		});
		expect(spending({ include: { categoryIds: ["dining"] } })).toEqual({
			dining: 6_000,
		});
		expect(
			spending({
				include: { categoryGroupIds: ["food"], categoryIds: ["rent"] },
			}),
		).toEqual({ groceries: 13_000, dining: 6_000, rent: 103_000 });
		expect(spending({ exclude: { categoryGroupIds: ["food"] } })).toEqual({
			rent: 103_000,
			uncategorized: 700,
		});
		expect(
			spending({
				include: { categoryIds: ["dining", "rent"] },
				exclude: { categoryIds: ["dining"] },
			}),
		).toEqual({ rent: 103_000 });
		expect(
			spending({
				include: { categoryIds: ["groceries"] },
				exclude: { categoryGroupIds: ["food"] },
			}),
		).toEqual({});
	});

	it("includes and excludes Uncategorized lines, income as well as spending", () => {
		addEntry(-4_000, { categoryId: "groceries" });
		addEntry(-700);
		addEntry(50_000);
		split(addEntry(-900), [
			{ categoryId: "groceries", amount: -600 },
			{ categoryId: null, amount: -300 },
		]);

		const only = { include: { categoryIds: [null] } };
		expect(spending(only)).toEqual({ uncategorized: 1_000 });
		expect(incomeExpense(only)).toEqual({ income: 50_000, expenses: 1_000 });
		const without = { exclude: { categoryIds: [null] } };
		expect(spending(without)).toEqual({ groceries: 4_600 });
		expect(incomeExpense(without)).toEqual({ income: 0, expenses: 4_600 });
	});

	it("matches each split line's own Payee, then its parent's, and No Payee", () => {
		addEntry(-100, { categoryId: "rent" });
		split(addEntry(-1_000, { payeeId: "store-a" }), [
			{ categoryId: "groceries", amount: -600 },
			{ categoryId: "dining", payeeId: "cafe", amount: -400 },
		]);

		expect(spending({ include: { payeeIds: ["store-a"] } })).toEqual({
			groceries: 600,
		});
		expect(spending({ include: { payeeIds: ["cafe", null] } })).toEqual({
			dining: 400,
			rent: 100,
		});
		expect(spending({ exclude: { payeeIds: ["store-a"] } })).toEqual({
			dining: 400,
			rent: 100,
		});
		expect(spending({ exclude: { payeeIds: [null] } })).toEqual({
			groceries: 600,
			dining: 400,
		});
	});

	it("matches accounts and account families as alternatives, closed accounts included", () => {
		addEntry(-1, { categoryId: "rent" });
		addEntry(-10, { categoryId: "rent", accountId: "old-savings" });
		addEntry(-100, { categoryId: "rent", accountId: "visa" });
		addEntry(-1_000, { categoryId: "rent", accountId: "house" });

		expect(spending({ include: { accountFamilies: ["cash"] } })).toEqual({
			rent: 11,
		});
		expect(
			spending({
				include: {
					accountFamilies: ["credit_cards"],
					accountIds: ["checking"],
				},
			}),
		).toEqual({ rent: 101 });
		expect(
			spending({
				include: { accountFamilies: ["cash"] },
				exclude: { accountIds: ["checking"] },
			}),
		).toEqual({ rent: 10 });
		expect(spending({ exclude: { accountFamilies: ["cash"] } })).toEqual({
			rent: 100,
		});
		// Spending covers Budget Accounts only, whatever the filters name.
		expect(
			spending({
				include: { accountFamilies: ["tracking"], accountIds: ["house"] },
			}),
		).toEqual({});
	});

	it("needs every dimension to match", () => {
		addWorkedExample();
		addEntry(-25, {
			accountId: "visa",
			categoryId: "groceries",
			payeeId: "store-a",
		});

		const filters = {
			include: {
				accountIds: ["visa"],
				categoryGroupIds: ["food"],
				payeeIds: ["store-a"],
			},
		};
		expect(spending(filters)).toEqual({ groceries: 25 });
		expect(incomeExpense(filters)).toEqual({ income: 0, expenses: 25 });
		expect(
			spending({ ...filters, exclude: { accountFamilies: ["credit_cards"] } }),
		).toEqual({});
	});

	/**
	 * The ticket's Forecast ledger: Home budgets By Group as Fixed, over Rent's
	 * own dormant Flex; Lifestyle budgets By Category.
	 */
	function addFlexBucketExample() {
		db.update(schema.budget).set({ mode: "forecast" }).run();
		db.update(schema.categoryGroup)
			.set({ budgetingScope: "by_group", flexBucket: "fixed" })
			.where(eq(schema.categoryGroup.id, "home"))
			.run();
		db.insert(schema.categoryGroup)
			.values([
				// By Category, so the group's own dormant bucket counts for nothing.
				{
					id: "lifestyle",
					budgetId: "budget",
					name: "Lifestyle",
					flexBucket: "fixed",
				},
				{ id: "pay", budgetId: "budget", name: "Pay", kind: "income" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "eating-out", groupId: "lifestyle", name: "Dining" },
				{
					id: "travel",
					groupId: "lifestyle",
					name: "Travel",
					flexBucket: "non_monthly",
				},
				{ id: "salary", groupId: "pay", name: "Salary" },
			])
			.run();
		addEntry(-200_000, { categoryId: "rent" });
		addEntry(-30_000, { categoryId: "eating-out", payeeId: "cafe" });
		addEntry(-50_000, { categoryId: "travel" });
	}

	it("worked example: each Flex Bucket counts By Group spending in the group's bucket", () => {
		addFlexBucketExample();

		expect(spending({ include: { flexBuckets: ["flex"] } })).toEqual({
			"eating-out": 30_000,
		});
		expect(spending({ include: { flexBuckets: ["fixed"] } })).toEqual({
			rent: 200_000,
		});
		expect(spending({ include: { flexBuckets: ["non_monthly"] } })).toEqual({
			travel: 50_000,
		});
		expect(
			spending({
				include: { flexBuckets: ["fixed", "flex"] },
				exclude: { categoryGroupIds: ["lifestyle"] },
			}),
		).toEqual({ rent: 200_000 });
		expect(spending({ exclude: { flexBuckets: ["fixed"] } })).toEqual({
			"eating-out": 30_000,
			travel: 50_000,
		});
		expect(
			spending({
				include: { payeeIds: ["cafe"] },
				exclude: { flexBuckets: ["flex"] },
			}),
		).toEqual({});
		expect(incomeExpense({ include: { flexBuckets: ["flex"] } })).toEqual({
			income: 0,
			expenses: 30_000,
		});
	});

	it("an included Flex Bucket matches expense lines only, refunds included", () => {
		addFlexBucketExample();
		addEntry(900_000, { categoryId: "salary" });
		addEntry(5_000);
		addEntry(-700);
		addEntry(1_000, { categoryId: "eating-out" });
		split(addEntry(-600), [
			{ categoryId: "eating-out", amount: -400 },
			{ categoryId: "travel", amount: -200 },
		]);

		expect(
			incomeExpense({
				include: { flexBuckets: ["fixed", "non_monthly", "flex"] },
			}),
		).toEqual({ income: 0, expenses: 279_600 });
		expect(spending({ include: { flexBuckets: ["flex"] } })).toEqual({
			"eating-out": 29_400,
		});
		// Income and Uncategorized lines have no bucket to exclude.
		expect(incomeExpense({ exclude: { flexBuckets: ["flex"] } })).toEqual({
			income: 905_000,
			expenses: 250_900,
		});
	});

	it("rejects a Flex Bucket filter on a Zero-Based Budget", async () => {
		for (const filters of [
			{ include: { flexBuckets: ["flex" as const] } },
			{ exclude: { flexBuckets: ["fixed" as const] } },
		]) {
			const refusal = expect.objectContaining({
				status: 422,
				message: "The Flex Bucket filter is only available in Forecast Mode",
			});
			expect(() => spending(filters)).toThrow(refusal);
			expect(() => incomeExpense(filters)).toThrow(refusal);
			await expect(netWorth(filters)).rejects.toEqual(refusal);
		}
	});

	it("leaves Net Worth unfiltered by Flex Bucket", async () => {
		addFlexBucketExample();

		expect(await netWorth({ include: { flexBuckets: ["fixed"] } })).toEqual(
			await netWorth({}),
		);
	});

	it.each<BudgetMode>(["zero_based", "forecast"])(
		"never brings back transfers, Pending or hidden transactions (%s)",
		(mode) => {
			db.update(schema.budget).set({ mode }).run();
			addEntry(-100, { categoryId: "rent" });
			addEntry(-200, { categoryId: "rent", isHidden: true });
			const outflow = addEntry(-400, { categoryId: "rent" });
			const inflow = addEntry(400, {
				accountId: "old-savings",
				transferTransactionId: outflow,
			});
			db.update(schema.transaction)
				.set({ transferTransactionId: inflow })
				.where(eq(schema.transaction.id, outflow))
				.run();
			db.insert(schema.bankConnection)
				.values({
					id: "bank",
					budgetId: "budget",
					provider: "simplefin",
					displayName: "Bank",
					encryptedCredentials: "sealed",
				})
				.run();
			db.insert(schema.pendingTransaction)
				.values({
					id: "pending",
					accountId: "checking",
					bankConnectionId: "bank",
					externalTransactionId: "external",
					date: "2026-03-10",
					amount: -800,
					firstSeenAt: new Date(),
					expiresAt: new Date(),
				})
				.run();

			const filters = {
				include: {
					accountFamilies: ["cash" as const],
					categoryIds: ["rent", null],
					payeeIds: [null],
				},
			};
			expect(spending(filters)).toEqual({ rent: 100 });
			expect(incomeExpense(filters)).toEqual({ income: 0, expenses: 100 });
		},
	);

	it("filters Net Worth by account and family, and ignores other dimensions", async () => {
		addEntry(1_000);
		addEntry(200, { accountId: "old-savings" });
		addEntry(-30, { accountId: "visa" });
		addEntry(500_000, { accountId: "house" });

		expect(await netWorth({})).toEqual({ assets: 571_200, liabilities: 30 });
		expect(
			await netWorth({
				include: { accountFamilies: ["investments"], accountIds: ["house"] },
			}),
		).toEqual({ assets: 570_000, liabilities: 0 });
		expect(
			await netWorth({
				exclude: { accountFamilies: ["investments"], accountIds: ["house"] },
			}),
		).toEqual({ assets: 1_200, liabilities: 30 });
		expect(
			await netWorth({
				include: {
					accountFamilies: ["cash"],
					categoryIds: ["rent"],
					payeeIds: ["cafe"],
				},
				exclude: { accountIds: ["checking"], categoryGroupIds: ["home"] },
			}),
		).toEqual({ assets: 200, liabilities: 0 });
	});

	it("rejects unknown IDs and IDs from another Budget on every report", async () => {
		addMembersAndTags();
		const reports = new ReportService(db);
		for (const [field, foreignId, message] of [
			["accountIds", "other-checking", "Account not found"],
			["categoryGroupIds", "other-group", "Category Group not found"],
			["categoryIds", "other-category", "Category not found"],
			["payeeIds", "other-payee", "Payee not found"],
			["tagIds", "other-tag", "Tag not found"],
			["attributedUserIds", "stranger", "Member not found"],
		] as const) {
			for (const id of [foreignId, "unknown"]) {
				for (const side of ["include", "exclude"] as const) {
					const filters = reportFiltersInput.parse({
						[side]: { [field]: [id] },
					});
					const refusal = expect.objectContaining({ status: 404, message });
					expect(() =>
						reports.getSpendingBreakdown("budget", MARCH, filters),
					).toThrow(refusal);
					expect(() =>
						reports.getIncomeExpense("budget", MARCH, filters),
					).toThrow(refusal);
					await expect(
						reports.getNetWorth("budget", MARCH, filters),
					).rejects.toEqual(refusal);
				}
			}
		}
	});
});
