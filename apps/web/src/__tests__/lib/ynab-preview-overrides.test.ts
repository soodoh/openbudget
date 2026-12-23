import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type {
	MigrationPreviewInput,
	YnabImportOptions,
} from "@/lib/contracts/migration";
import { generateId } from "@/lib/id";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { YNAB_API_BASE_URL } from "@/lib/migration/ynab-api";
import { AccountService } from "@/lib/services/account-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb, rowCounts } from "../test-utils";
import { buildZipArchive } from "./zip-fixture";

type Db = BunSQLiteDatabase<typeof schema> & {
	$client: { query(sql: string): { all(): unknown[] } };
};

const PAT = "ynab_override_test_pat";
const PLAN_ID = "plan-overrides";

function insertUser(db: Db): string {
	const id = generateId();
	const now = new Date();
	db.insert(schema.user)
		.values({
			id,
			name: "Importer",
			email: `${id}@example.com`,
			emailVerified: false,
			createdAt: now,
			updatedAt: now,
		})
		.run();
	return id;
}

/**
 * The ticket's worked acceptance example as a YNAB Direct API plan: a
 * `lineOfCredit` "HELOC" (-$5,000), a `creditCard` "Chase" (-$300) whose
 * payment Category has $300 Assigned in 2026-03, "Groceries" ($600 in
 * 2026-03, $500 in 2026-02, monthly set-aside Target snoozed for 2026-03),
 * and "Travel" (-$50 in 2026-03, $200 in 2026-02).
 */
function workedExamplePlan() {
	return {
		id: PLAN_ID,
		name: "Worked Example",
		currency_format: { iso_code: "USD" },
		accounts: [
			{
				id: "acc-checking",
				name: "Checking",
				type: "checking",
				on_budget: true,
				balance: 5_900_000,
			},
			{
				id: "acc-chase",
				name: "Chase",
				type: "creditCard",
				on_budget: true,
				balance: -300_000,
			},
			{
				id: "acc-heloc",
				name: "HELOC",
				type: "lineOfCredit",
				on_budget: true,
				balance: -5_000_000,
			},
		],
		category_groups: [
			{
				id: "grp-internal",
				name: "Internal Master Category",
				categories: [
					{
						id: "cat-rta",
						category_group_id: "grp-internal",
						name: "Inflow: Ready to Assign",
					},
				],
			},
			{
				id: "grp-cc",
				name: "Credit Card Payments",
				categories: [
					{ id: "cat-pay-chase", category_group_id: "grp-cc", name: "Chase" },
					{ id: "cat-pay-heloc", category_group_id: "grp-cc", name: "HELOC" },
				],
			},
			{
				id: "grp-everyday",
				name: "Everyday",
				categories: [
					{
						id: "cat-groceries",
						category_group_id: "grp-everyday",
						name: "Groceries",
						goal_type: "NEED",
						goal_needs_whole_amount: true,
						goal_cadence: 1,
						goal_cadence_frequency: 1,
						goal_day: 31,
						goal_target: 600_000,
						goal_snoozed_at: "2026-03-04T10:00:00Z",
					},
					{
						id: "cat-travel",
						category_group_id: "grp-everyday",
						name: "Travel",
					},
				],
			},
		],
		payees: [
			{ id: "payee-employer", name: "Employer" },
			{ id: "payee-store", name: "Grocery Store" },
			{ id: "payee-contractor", name: "Contractor" },
			{
				id: "payee-to-chase",
				name: "Transfer : Chase",
				transfer_account_id: "acc-chase",
			},
			{
				id: "payee-to-checking",
				name: "Transfer : Checking",
				transfer_account_id: "acc-checking",
			},
		],
		transactions: [
			{
				id: "tx-paycheck",
				date: "2026-02-01",
				amount: 6_000_000,
				account_id: "acc-checking",
				payee_id: "payee-employer",
				category_id: "cat-rta",
				cleared: "cleared",
				approved: true,
			},
			{
				id: "tx-groceries",
				date: "2026-03-02",
				amount: -400_000,
				account_id: "acc-chase",
				payee_id: "payee-store",
				category_id: "cat-groceries",
				cleared: "cleared",
				approved: true,
			},
			{
				id: "tx-pay-out",
				date: "2026-03-10",
				amount: -100_000,
				account_id: "acc-checking",
				payee_id: "payee-to-chase",
				transfer_account_id: "acc-chase",
				transfer_transaction_id: "tx-pay-in",
				cleared: "cleared",
				approved: true,
			},
			{
				id: "tx-pay-in",
				date: "2026-03-10",
				amount: 100_000,
				account_id: "acc-chase",
				payee_id: "payee-to-checking",
				transfer_account_id: "acc-checking",
				transfer_transaction_id: "tx-pay-out",
				cleared: "cleared",
				approved: true,
			},
			{
				id: "tx-heloc-draw",
				date: "2026-03-05",
				amount: -5_000_000,
				account_id: "acc-heloc",
				payee_id: "payee-contractor",
				category_id: "cat-travel",
				cleared: "cleared",
				approved: true,
			},
		],
		months: [
			{
				month: "2026-02-01",
				categories: [
					{ id: "cat-groceries", budgeted: 500_000 },
					{ id: "cat-travel", budgeted: 200_000 },
				],
			},
			{
				month: "2026-03-01",
				categories: [
					{ id: "cat-pay-chase", budgeted: 300_000 },
					{ id: "cat-groceries", budgeted: 600_000 },
					{ id: "cat-travel", budgeted: -50_000 },
				],
			},
		],
	};
}

/** The same worked example as a YNAB Export ZIP (Plan.csv + Register.tsv). */
function workedExampleZip(): string {
	const planCsv = [
		"Month,Category Group/Category,Category Group,Category,Assigned,Activity,Available",
		'Feb 2026,"Everyday: Groceries",Everyday,Groceries,"$500.00","$0.00","$500.00"',
		'Feb 2026,"Everyday: Travel",Everyday,Travel,"$200.00","$0.00","$200.00"',
		'Mar 2026,"Credit Card Payments: Chase",Credit Card Payments,Chase,"$300.00","$0.00","$300.00"',
		'Mar 2026,"Everyday: Groceries",Everyday,Groceries,"$600.00","-$400.00","$700.00"',
		'Mar 2026,"Everyday: Travel",Everyday,Travel,"-$50.00","$0.00","$150.00"',
	].join("\n");
	const registerTsv = [
		"Account\tFlag\tDate\tPayee\tCategory\tMemo\tOutflow\tInflow\tCleared",
		"Checking\t\t2026-02-01\tEmployer\tInflow: Ready to Assign\t\t$0.00\t$6,000.00\tCleared",
		"Chase\t\t2026-03-02\tGrocery Store\tEveryday: Groceries\t\t$400.00\t$0.00\tCleared",
		"Checking\t\t2026-03-10\tTransfer : Chase\t\t\t$100.00\t$0.00\tCleared",
		"Chase\t\t2026-03-10\tTransfer : Checking\t\t\t$0.00\t$100.00\tCleared",
	].join("\n");
	return buildZipArchive([
		{ name: "Worked Example as of 2026-03-15 - Plan.csv", content: planCsv },
		{
			name: "Worked Example as of 2026-03-15 - Register.tsv",
			content: registerTsv,
		},
	]).toString("base64");
}

describe("YNAB Preview overrides", () => {
	let db: Db;
	let userId: string;
	let service: MigrationImportService;

	beforeEach(() => {
		db = createTestDb() as Db;
		userId = insertUser(db);
		service = new MigrationImportService(db);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	function stubPlan(plan: ReturnType<typeof workedExamplePlan>) {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: RequestInfo | URL) => {
				expect(String(url)).toBe(`${YNAB_API_BASE_URL}/plans/${plan.id}`);
				return Response.json({ data: { plan } });
			}),
		);
	}

	function apiInput(ynabOptions?: YnabImportOptions): MigrationPreviewInput {
		return {
			source: "ynab",
			ynabApi: { accessToken: PAT, planId: PLAN_ID },
			...(ynabOptions ? { ynabOptions } : {}),
		};
	}

	function zipInput(ynabOptions?: YnabImportOptions): MigrationPreviewInput {
		return {
			source: "ynab",
			ynabZip: {
				fileName: "Worked Example.zip",
				zipBase64: workedExampleZip(),
			},
			...(ynabOptions ? { ynabOptions } : {}),
		};
	}

	function budgetCategories(budgetId: string) {
		const groups = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.budgetId, budgetId))
			.all();
		const categories = db.select().from(schema.category).all();
		return { groups, categories };
	}

	function plannedEntries(budgetId: string) {
		const { categories } = budgetCategories(budgetId);
		const names = new Map(categories.map((c) => [c.id, c.name]));
		return db
			.select()
			.from(schema.forecastPlanEntry)
			.where(eq(schema.forecastPlanEntry.budgetId, budgetId))
			.all()
			.map((entry) => ({
				category: entry.categoryId ? names.get(entry.categoryId) : null,
				entryKind: entry.entryKind,
				month: entry.month,
				amount: entry.amount,
			}));
	}

	it("satisfies the worked acceptance example through the YNAB Direct API", async () => {
		stubPlan(workedExamplePlan());
		const options: YnabImportOptions = {
			lineOfCreditAsCreditCard: ["acc-heloc"],
			targetMode: "forecast",
			seedForecastPlanned: true,
		};

		const preview = await service.preview(apiInput(options));

		expect(preview.errors).toEqual([]);
		expect(preview.canCommit).toBe(true);
		expect(preview.budget?.mode).toBe("forecast");
		expect(preview.warnings).toContainEqual(
			expect.objectContaining({
				code: "ynab_forecast_mode_omissions",
				message: expect.stringMatching(
					/Targets.*Credit Card Payment Categories.*Forecast Mode/,
				),
			}),
		);
		expect(preview.accounts).toContainEqual(
			expect.objectContaining({
				ref: "acc-heloc",
				name: "HELOC",
				type: "credit_card",
				family: "budget",
				onBudget: true,
				sourceAccountType: "lineOfCredit",
				canOverrideAsCreditCard: true,
			}),
		);
		expect(preview.categoryGroups.map((g) => g.kind)).not.toContain(
			"cc_payment",
		);
		expect(preview.counts).toMatchObject({
			budgetAccounts: 3,
			trackingAccounts: 0,
			targets: 0,
			targetSnoozes: 0,
			assignedMonths: 0,
		});

		const committed = await service.commit(userId, {
			...apiInput(options),
			name: "Forecast YNAB",
		} as Parameters<MigrationImportService["commit"]>[1]);
		expect(committed.mode).toBe("forecast");

		const accounts = new AccountService(db).list(committed.id);
		expect(accounts.find((a) => a.name === "HELOC")).toMatchObject({
			type: "credit_card",
			onBudget: true,
			workingBalance: -500_000,
		});
		const { groups, categories } = budgetCategories(committed.id);
		expect(groups.map((g) => g.kind)).not.toContain("cc_payment");
		expect(categories.filter((c) => c.linkedAccountId !== null)).toEqual([]);
		expect(categories.map((c) => c.name).sort()).toEqual([
			"Groceries",
			"Travel",
		]);
		const counts = rowCounts(db);
		expect(counts.target).toBe(0);
		expect(counts.target_snooze).toBe(0);
		expect(counts.monthly_budget).toBe(0);
		expect(plannedEntries(committed.id)).toEqual([
			{
				category: "Groceries",
				entryKind: "from",
				month: "2026-03",
				amount: 60_000,
			},
		]);

		// The card payment stays a plain, uncategorized transfer.
		const chase = accounts.find((a) => a.name === "Chase");
		if (!chase) throw new Error("Expected Chase");
		const payment = new TransactionService(db)
			.list(committed.id, { accountId: chase.id })
			.transactions.find((tx) => tx.amount === 10_000);
		expect(payment).toMatchObject({ categoryId: null });
		expect(payment?.transferTransactionId).not.toBeNull();
	});
	it("imports lineOfCredit accounts as Other Liability Tracking Accounts by default", async () => {
		stubPlan(workedExamplePlan());

		const preview = await service.preview(apiInput());

		expect(preview.errors).toEqual([]);
		expect(preview.budget?.mode).toBe("zero_based");
		expect(preview.accounts).toContainEqual(
			expect.objectContaining({
				ref: "acc-heloc",
				type: "other_liability",
				family: "tracking",
				onBudget: false,
				canOverrideAsCreditCard: true,
			}),
		);
		expect(preview.counts).toMatchObject({
			budgetAccounts: 2,
			trackingAccounts: 1,
		});
		expect(
			preview.categoryGroups.find(({ kind }) => kind === "cc_payment"),
		).toMatchObject({
			name: "Credit Card Payments",
			kind: "cc_payment",
			categories: [{ name: "Chase", flexBucket: "flex" }],
		});
		expect(preview.warnings.map(({ code }) => code)).not.toContain(
			"ynab_forecast_mode_omissions",
		);
	});

	it("imports a toggled lineOfCredit as a Credit Card Budget Account with its own Credit Card Payment Category in Zero-Based Mode", async () => {
		stubPlan(workedExamplePlan());
		const options: YnabImportOptions = {
			lineOfCreditAsCreditCard: ["acc-heloc"],
			targetMode: "zero_based",
		};

		const preview = await service.preview(apiInput(options));

		expect(preview.errors).toEqual([]);
		expect(preview.accounts).toContainEqual(
			expect.objectContaining({
				ref: "acc-heloc",
				type: "credit_card",
				family: "budget",
				onBudget: true,
			}),
		);
		expect(preview.counts).toMatchObject({
			budgetAccounts: 3,
			trackingAccounts: 0,
			targets: 1,
			targetSnoozes: 1,
		});
		expect(
			preview.categoryGroups.find(({ kind }) => kind === "cc_payment")
				?.categories,
		).toMatchObject([
			{ name: "Chase", flexBucket: "flex" },
			{ name: "HELOC", flexBucket: "flex" },
		]);

		const committed = await service.commit(userId, {
			...apiInput(options),
			name: "Zero-Based YNAB",
		} as Parameters<MigrationImportService["commit"]>[1]);
		expect(committed.mode).toBe("zero_based");
		const accounts = new AccountService(db).list(committed.id);
		const heloc = accounts.find((a) => a.name === "HELOC");
		expect(heloc).toMatchObject({ type: "credit_card", onBudget: true });
		const { categories } = budgetCategories(committed.id);
		expect(categories.filter((c) => c.linkedAccountId === heloc?.id)).toEqual([
			expect.objectContaining({ name: "HELOC" }),
		]);
		expect(rowCounts(db).forecast_plan_entry).toBe(0);
	});

	it("converts to Forecast Mode without seeding Planned when the checkbox is off", async () => {
		stubPlan(workedExamplePlan());
		const options: YnabImportOptions = { targetMode: "forecast" };

		const preview = await service.preview(apiInput(options));

		expect(preview.errors).toEqual([]);
		expect(preview.budget).toMatchObject({
			mode: "forecast",
			forecastLayout: "category",
		});
		expect(preview.modeSummary).toBe(
			"Forecast Mode (Category Layout) (chosen in this Preview). To switch modes later, use Fresh Start.",
		);
		expect(preview.accounts).toContainEqual(
			expect.objectContaining({ ref: "acc-heloc", type: "other_liability" }),
		);
		expect(preview.categoryGroups.map(({ kind }) => kind)).toEqual(["expense"]);
		const omission = preview.warnings.find(
			({ code }) => code === "ynab_forecast_mode_omissions",
		);
		expect(omission?.message).toContain(
			"Targets and Credit Card Payment Categories are omitted in Forecast Mode",
		);
		expect(omission?.message).not.toContain("Planned");
		expect(preview.warnings.map(({ code }) => code)).not.toContain(
			"ynab_targets_skipped",
		);

		const committed = await service.commit(userId, {
			...apiInput(options),
			name: "Forecast without Planned",
		} as Parameters<MigrationImportService["commit"]>[1]);
		expect(committed.mode).toBe("forecast");
		const counts = rowCounts(db);
		expect(counts.forecast_plan_entry).toBe(0);
		expect(counts.monthly_budget).toBe(0);
		expect(counts.target).toBe(0);
	});

	it("seeds Planned from the latest month with expense Assigned, ignoring a later Credit Card Payment-only month", async () => {
		const plan = workedExamplePlan();
		plan.months.push({
			month: "2026-04-01",
			categories: [{ id: "cat-pay-chase", budgeted: 150_000 }],
		});
		stubPlan(plan);
		const options: YnabImportOptions = {
			targetMode: "forecast",
			seedForecastPlanned: true,
		};

		const committed = await service.commit(userId, {
			...apiInput(options),
			name: "Seeded",
		} as Parameters<MigrationImportService["commit"]>[1]);

		expect(plannedEntries(committed.id)).toEqual([
			{
				category: "Groceries",
				entryKind: "from",
				month: "2026-03",
				amount: 60_000,
			},
		]);
	});

	it("honors the Forecast Mode override and Planned seeding for a YNAB Export ZIP", async () => {
		const options: YnabImportOptions = {
			targetMode: "forecast",
			seedForecastPlanned: true,
		};

		const preview = await service.preview(zipInput(options));

		expect(preview.errors).toEqual([]);
		expect(preview.canCommit).toBe(true);
		expect(preview.budget?.mode).toBe("forecast");
		expect(preview.warnings).toContainEqual(
			expect.objectContaining({
				code: "ynab_forecast_mode_omissions",
				message: expect.stringContaining(
					"Targets and Credit Card Payment Categories are omitted in Forecast Mode",
				),
			}),
		);
		expect(preview.accounts).toContainEqual(
			expect.objectContaining({ name: "Chase", type: "credit_card" }),
		);
		expect(preview.categoryGroups.map(({ kind }) => kind)).not.toContain(
			"cc_payment",
		);
		expect(preview.counts).toMatchObject({ assignedMonths: 0, targets: 0 });

		const committed = await service.commit(userId, {
			...zipInput(options),
			name: "Forecast ZIP",
		} as Parameters<MigrationImportService["commit"]>[1]);
		expect(committed.mode).toBe("forecast");
		const { groups, categories } = budgetCategories(committed.id);
		expect(groups.map((g) => g.kind)).not.toContain("cc_payment");
		expect(categories.filter((c) => c.linkedAccountId !== null)).toEqual([]);
		expect(rowCounts(db).monthly_budget).toBe(0);
		expect(plannedEntries(committed.id)).toEqual([
			{
				category: "Groceries",
				entryKind: "from",
				month: "2026-03",
				amount: 60_000,
			},
		]);
	});

	it("keeps a YNAB Export ZIP in Zero-Based Mode with Credit Card Payment Categories by default and without seeding in Forecast Mode", async () => {
		const zeroBased = await service.preview(zipInput());
		expect(zeroBased.errors).toEqual([]);
		expect(zeroBased.budget?.mode).toBe("zero_based");
		expect(
			zeroBased.categoryGroups.find(({ kind }) => kind === "cc_payment")
				?.categories,
		).toMatchObject([{ name: "Chase", flexBucket: "flex" }]);
		expect(zeroBased.counts?.assignedMonths).toBe(2);

		const committed = await service.commit(userId, {
			...zipInput({ targetMode: "forecast" }),
			name: "Forecast ZIP unseeded",
		} as Parameters<MigrationImportService["commit"]>[1]);
		expect(committed.mode).toBe("forecast");
		expect(rowCounts(db).forecast_plan_entry).toBe(0);
	});
});
