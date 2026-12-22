import { eq, inArray } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import {
	MigrationImportError,
	MigrationImportService,
} from "@/lib/migration/migration-import-service";
import {
	fetchYnabPlan,
	listYnabPlans,
	YNAB_API_BASE_URL,
	YnabApiError,
} from "@/lib/migration/ynab-api";
import { advanceScheduledDate } from "@/lib/planning/occurrences";
import { AccountService } from "@/lib/services/account-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TargetService } from "@/lib/services/target-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb, rowCounts } from "../test-utils";

type Db = BunSQLiteDatabase<typeof schema> & {
	$client: { query(sql: string): { all(): unknown[] } };
};

const SECRET_PAT = "ynab_pat_super_secret_token_9876543210";
const PLAN_ID = "550e8400-e29b-41d4-a716-446655440000";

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

/** Dumps every table in the in-memory SQLite DB to verify zero PAT persistence. */
function dumpAllSqliteText(db: Db): string {
	const tables = db.$client
		.query("SELECT name FROM sqlite_master WHERE type = 'table'")
		.all() as Array<{ name: string }>;
	const rows: Record<string, unknown[]> = {};
	for (const { name } of tables) {
		rows[name] = db.$client.query(`SELECT * FROM "${name}"`).all();
	}
	return JSON.stringify(rows);
}

function makeRichYnabPlanFixture() {
	return {
		id: PLAN_ID,
		name: "Household YNAB",
		last_modified_on: "2026-03-15T12:00:00+00:00",
		currency_format: {
			iso_code: "USD",
			decimal_digits: 2,
		},
		accounts: [
			{
				id: "acc-checking",
				name: "Checking",
				type: "checking",
				on_budget: true,
				closed: false,
				note: "Main bank",
				balance: 1_880_000, // $1,880.00 = 2000 - 100 - 20 (split: -10 groc, -10 card transfer) -> wait let's match exact tx sum!
				deleted: false,
			},
			{
				id: "acc-savings",
				name: "Savings",
				type: "savings",
				on_budget: true,
				closed: false,
				note: null,
				balance: 500_000, // $500.00
				deleted: false,
			},
			{
				id: "acc-cash",
				name: "Wallet Cash",
				type: "cash",
				on_budget: true,
				closed: true,
				note: "Old petty cash",
				balance: 0,
				deleted: false,
			},
			{
				id: "acc-visa",
				name: "Chase Sapphire",
				type: "creditCard",
				on_budget: true,
				closed: false,
				note: null,
				balance: -40_000, // -$40.00 = -50 purchase + 10 transfer from checking split
				deleted: false,
			},
			{
				id: "acc-amex",
				name: "Amex Gold",
				type: "creditCard",
				on_budget: true,
				closed: false,
				note: null,
				balance: 0,
				deleted: false,
			},
			{
				id: "acc-asset",
				name: "House Equity",
				type: "otherAsset",
				on_budget: false,
				closed: false,
				note: null,
				balance: 250_000_000, // $250,000.00
				deleted: false,
			},
			{
				id: "acc-liability",
				name: "Tax Owed",
				type: "otherLiability",
				on_budget: false,
				closed: false,
				note: null,
				balance: -1_000_000, // -$1,000.00
				deleted: false,
			},
			{
				id: "acc-loc",
				name: "HELOC",
				type: "lineOfCredit",
				on_budget: true,
				closed: false,
				note: "Home equity line",
				balance: -5_000_000, // -$5,000.00
				deleted: false,
			},
			{
				id: "acc-mortgage",
				name: "Home Mortgage",
				type: "mortgage",
				on_budget: false,
				closed: false,
				note: "30yr fixed",
				balance: -300_000_000, // -$300,000.00
				debt_interest_rates: {
					"2023-01-01": 6500,
					"2025-01-01": 6125,
				},
				debt_minimum_payments: {
					"2023-01-01": 1_800_000,
					"2025-01-01": 1_950_000,
				},
				deleted: false,
			},
			{
				id: "acc-auto",
				name: "Auto Loan",
				type: "autoLoan",
				on_budget: false,
				closed: false,
				note: null,
				balance: -12_000_000,
				debt_interest_rates: { "2024-06-01": 4900 },
				debt_minimum_payments: { "2024-06-01": 350_000 },
				deleted: false,
			},
			{
				id: "acc-deleted",
				name: "Deleted Checking",
				type: "checking",
				on_budget: true,
				closed: false,
				note: null,
				balance: 999_000,
				deleted: true,
			},
		],
		category_groups: [
			{
				id: "grp-internal",
				name: "Internal Master Category",
				hidden: false,
				deleted: false,
			},
			{
				id: "grp-cc",
				name: "Credit Card Payments",
				hidden: false,
				deleted: false,
			},
			{
				id: "grp-bills",
				name: "Bills",
				hidden: false,
				deleted: false,
			},
			{
				id: "grp-hidden",
				name: "Archived",
				hidden: true,
				deleted: false,
			},
			{
				id: "grp-deleted",
				name: "Deleted Group",
				hidden: false,
				deleted: true,
			},
		],
		categories: [
			{
				id: "cat-rta",
				category_group_id: "grp-internal",
				name: "Inflow: Ready to Assign",
				hidden: false,
				note: null,
				deleted: false,
			},
			{
				id: "cat-split",
				category_group_id: "grp-internal",
				name: "Split",
				hidden: false,
				note: null,
				deleted: false,
			},
			{
				id: "cat-cc-visa",
				category_group_id: "grp-cc",
				name: "Chase Sapphire",
				hidden: false,
				note: "Autopay statement balance",
				deleted: false,
			},
			{
				id: "cat-groceries",
				category_group_id: "grp-bills",
				name: "Groceries",
				hidden: false,
				note: "Food & pantry",
				deleted: false,
			},
			{
				id: "cat-dining",
				category_group_id: "grp-bills",
				name: "Dining Out",
				hidden: true,
				note: null,
				deleted: false,
			},
			{
				id: "cat-old",
				category_group_id: "grp-hidden",
				name: "Cable TV",
				hidden: false,
				note: null,
				deleted: false,
			},
			{
				id: "cat-deleted",
				category_group_id: "grp-bills",
				name: "Gone Category",
				hidden: false,
				note: null,
				deleted: true,
			},
		],
		payees: [
			{
				id: "payee-employer",
				name: "Employer Inc",
				transfer_account_id: null,
				deleted: false,
			},
			{
				id: "payee-market",
				name: "Fresh Market",
				transfer_account_id: null,
				deleted: false,
			},
			{
				id: "payee-transfer-savings",
				name: "Transfer : Savings",
				transfer_account_id: "acc-savings",
				deleted: false,
			},
			{
				id: "payee-deleted",
				name: "Old Vendor",
				transfer_account_id: null,
				deleted: true,
			},
		],
		transactions: [
			// Checking opening inflow -> Inflow: Ready to Assign (maps to categoryRef: null)
			{
				id: "tx-paycheck",
				date: "2026-01-05",
				amount: 2_500_000, // +$2,500.00
				memo: "Jan salary",
				cleared: "reconciled",
				approved: true,
				flag_color: "green",
				flag_name: "Income Check",
				account_id: "acc-checking",
				payee_id: "payee-employer",
				category_id: "cat-rta",
				transfer_account_id: null,
				transfer_transaction_id: null,
				import_id: "YNAB:2500000:2026-01-05:1",
				import_payee_name_original: "EMPLOYER DIRECT DEP",
				deleted: false,
			},
			// Regular transfer: Checking -> Savings (-$500 / +$500)
			{
				id: "tx-xfer-out",
				date: "2026-01-10",
				amount: -500_000,
				memo: "Monthly save",
				cleared: "cleared",
				approved: true,
				flag_color: null,
				flag_name: null,
				account_id: "acc-checking",
				payee_id: "payee-transfer-savings",
				category_id: null,
				transfer_account_id: "acc-savings",
				transfer_transaction_id: "tx-xfer-in",
				deleted: false,
			},
			{
				id: "tx-xfer-in",
				date: "2026-01-10",
				amount: 500_000,
				memo: "Monthly save",
				cleared: "cleared",
				approved: true,
				flag_color: null,
				flag_name: null,
				account_id: "acc-savings",
				payee_id: null,
				category_id: null,
				transfer_account_id: "acc-checking",
				transfer_transaction_id: "tx-xfer-out",
				deleted: false,
			},
			// Split transaction in Checking using top-level plan.subtransactions
			// -$120.00 = -$110.00 Groceries + -$10.00 transfer to Chase Sapphire
			{
				id: "tx-split-parent",
				date: "2026-01-15",
				amount: -120_000,
				memo: "Grocery run + card payment",
				cleared: "uncleared",
				approved: false,
				flag_color: "red",
				flag_name: "Tax Deductible",
				account_id: "acc-checking",
				payee_id: "payee-market",
				category_id: "cat-split",
				transfer_account_id: null,
				transfer_transaction_id: null,
				deleted: false,
			},
			// Counterpart in Chase Sapphire pointing to subtransaction ID (normalizes to parent!)
			{
				id: "tx-split-xfer-in",
				date: "2026-01-15",
				amount: 10_000,
				memo: "Card payment leg",
				cleared: "cleared",
				approved: true,
				flag_color: "red",
				flag_name: null, // shares "Tax Deductible" with tx-split-parent
				account_id: "acc-visa",
				payee_id: null,
				category_id: null,
				transfer_account_id: "acc-checking",
				transfer_transaction_id: "sub-2",
				deleted: false,
			},
			// Credit card spend using nested subtransactions with 3-way rounding (-$50.00)
			{
				id: "tx-visa-nested-split",
				date: "2026-01-18",
				amount: -50_000,
				memo: "Dinner split",
				cleared: "cleared",
				approved: false,
				flag_color: "orange",
				flag_name: "Tax Deductible", // collides with red -> "Tax Deductible (Orange)"
				account_id: "acc-visa",
				payee_id: "payee-market",
				category_id: "cat-split",
				transfer_account_id: null,
				transfer_transaction_id: null,
				deleted: false,
				subtransactions: [
					{
						id: "nested-sub-1",
						transaction_id: "tx-visa-nested-split",
						amount: -16_667,
						memo: "Part 1",
						payee_id: null,
						category_id: "cat-groceries",
						transfer_account_id: null,
						transfer_transaction_id: null,
						deleted: false,
					},
					{
						id: "nested-sub-2",
						transaction_id: "tx-visa-nested-split",
						amount: -16_667,
						memo: "Part 2",
						payee_id: null,
						category_id: "cat-dining",
						transfer_account_id: null,
						transfer_transaction_id: null,
						deleted: false,
					},
					{
						id: "nested-sub-3",
						transaction_id: "tx-visa-nested-split",
						amount: -16_666,
						memo: "Part 3",
						payee_id: null,
						category_id: "cat-dining",
						transfer_account_id: null,
						transfer_transaction_id: null,
						deleted: false,
					},
				],
			},
			// Tracking / Loan / LOC balances so sourceBalance reconciles
			{
				id: "tx-asset",
				date: "2026-01-01",
				amount: 250_000_000,
				memo: "Starting",
				cleared: "reconciled",
				approved: true,
				account_id: "acc-asset",
				payee_id: null,
				category_id: null,
				deleted: false,
			},
			{
				id: "tx-liability",
				date: "2026-01-01",
				amount: -1_000_000,
				memo: "Starting",
				cleared: "reconciled",
				approved: true,
				account_id: "acc-liability",
				payee_id: null,
				category_id: null,
				deleted: false,
			},
			{
				id: "tx-loc",
				date: "2026-01-01",
				amount: -5_000_000,
				memo: "Starting",
				cleared: "reconciled",
				approved: true,
				account_id: "acc-loc",
				payee_id: null,
				category_id: null,
				deleted: false,
			},
			{
				id: "tx-mortgage",
				date: "2026-01-01",
				amount: -300_000_000,
				memo: "Starting",
				cleared: "reconciled",
				approved: true,
				account_id: "acc-mortgage",
				payee_id: null,
				category_id: null,
				deleted: false,
			},
			{
				id: "tx-auto",
				date: "2026-01-01",
				amount: -12_000_000,
				memo: "Starting",
				cleared: "reconciled",
				approved: true,
				account_id: "acc-auto",
				payee_id: null,
				category_id: null,
				deleted: false,
			},
			// Deleted transaction & deleted-account transaction must be ignored
			{
				id: "tx-deleted",
				date: "2026-01-20",
				amount: -999_000,
				memo: "Deleted",
				cleared: "uncleared",
				approved: true,
				account_id: "acc-checking",
				payee_id: null,
				category_id: "cat-groceries",
				deleted: true,
			},
			{
				id: "tx-on-deleted-acc",
				date: "2026-01-20",
				amount: 999_000,
				memo: "On deleted account",
				cleared: "cleared",
				approved: true,
				account_id: "acc-deleted",
				payee_id: null,
				category_id: null,
				deleted: false,
			},
		],
		subtransactions: [
			{
				id: "sub-1",
				transaction_id: "tx-split-parent",
				amount: -110_000,
				memo: "Weekly food",
				payee_id: "payee-market",
				category_id: "cat-groceries",
				transfer_account_id: null,
				transfer_transaction_id: null,
				deleted: false,
			},
			{
				id: "sub-2",
				transaction_id: "tx-split-parent",
				amount: -10_000,
				memo: "Pay Visa",
				payee_id: null,
				category_id: null,
				transfer_account_id: "acc-visa",
				transfer_transaction_id: "tx-split-xfer-in",
				deleted: false,
			},
			{
				id: "sub-deleted",
				transaction_id: "tx-split-parent",
				amount: -50_000,
				memo: "Deleted split",
				payee_id: null,
				category_id: "cat-groceries",
				transfer_account_id: null,
				transfer_transaction_id: null,
				deleted: true,
			},
		],
		months: [
			{
				month: "2026-01-01",
				deleted: false,
				categories: [
					{ id: "cat-groceries", budgeted: 600_000, deleted: false },
					{ id: "cat-cc-visa", budgeted: 50_000, deleted: false },
					{ id: "cat-dining", budgeted: 0, deleted: false },
					{ id: "cat-rta", budgeted: 100_000, deleted: false },
					{ id: "cat-deleted", budgeted: 99_000, deleted: false },
				],
			},
			{
				month: "2026-02-01",
				deleted: false,
				categories: [
					{ id: "cat-groceries", budgeted: 650_000, deleted: false },
					{ id: "cat-dining", budgeted: -25_000, deleted: false },
				],
			},
			{
				month: "2026-03-01",
				deleted: true,
				categories: [
					{ id: "cat-groceries", budgeted: 999_000, deleted: false },
				],
			},
		],
	};
}

describe("YNAB Direct API client & security", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("pins outbound requests strictly to https://api.ynab.com/v1 and returns sanitized plan summaries", async () => {
		const fetchMock = vi.fn(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				expect(String(input)).toBe(`${YNAB_API_BASE_URL}/plans`);
				expect(init?.redirect).toBe("manual");
				const headers = new Headers(init?.headers);
				expect(headers.get("Authorization")).toBe(`Bearer ${SECRET_PAT}`);
				return Response.json({
					data: {
						plans: [
							{
								id: PLAN_ID,
								name: "My Budget",
								last_modified_on: "2026-03-01T00:00:00Z",
								currency_format: { iso_code: "USD" },
								extra_secret_field: "should-be-stripped",
							},
						],
					},
				});
			},
		);
		vi.stubGlobal("fetch", fetchMock);

		const plans = await listYnabPlans(SECRET_PAT);
		expect(plans).toEqual([
			{
				id: PLAN_ID,
				name: "My Budget",
				lastModifiedOn: "2026-03-01T00:00:00Z",
				currencyCode: "USD",
			},
		]);
		expect(JSON.stringify(plans)).not.toContain(SECRET_PAT);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("rejects path-traversal and malformed planId values without issuing a network request", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		for (const badPlanId of [
			"",
			"../users",
			"../../etc/passwd",
			"plan/transactions",
			"plan%2f..%2fsecret",
			"plan?access_token=abc",
			"plan#fragment",
			"https://evil.example/v1/plans/1",
		]) {
			await expect(fetchYnabPlan(SECRET_PAT, badPlanId)).rejects.toMatchObject({
				name: "YnabApiError",
				status: 400,
			});
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("refuses 3xx redirects without following them and never leaks the PAT", async () => {
		const fetchMock = vi.fn(
			async (_url: RequestInfo | URL, init?: RequestInit) => {
				expect(init?.redirect).toBe("manual");
				return new Response(null, {
					status: 302,
					headers: {
						Location: `https://evil.example/steal?token=${SECRET_PAT}`,
					},
				});
			},
		);
		vi.stubGlobal("fetch", fetchMock);

		let caught: unknown;
		try {
			await fetchYnabPlan(SECRET_PAT, PLAN_ID);
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(YnabApiError);
		expect((caught as YnabApiError).status).toBe(502);
		expect((caught as YnabApiError).message).not.toContain(SECRET_PAT);
		expect((caught as YnabApiError).message).not.toContain("evil.example");
	});

	it("enforces request timeout and never leaks PAT in error messages or console output", async () => {
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		vi.stubGlobal(
			"fetch",
			vi.fn(
				(_url: RequestInfo | URL, init?: RequestInit) =>
					new Promise<Response>((_resolve, reject) => {
						init?.signal?.addEventListener("abort", () => {
							reject(
								new DOMException(`Aborted with ${SECRET_PAT}`, "AbortError"),
							);
						});
					}),
			),
		);

		let caught: unknown;
		try {
			await listYnabPlans(SECRET_PAT, { timeoutMs: 10 });
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(YnabApiError);
		expect((caught as YnabApiError).status).toBe(504);
		expect((caught as YnabApiError).message).not.toContain(SECRET_PAT);
		expect(logSpy).not.toHaveBeenCalled();
		expect(warnSpy).not.toHaveBeenCalled();
		expect(errSpy).not.toHaveBeenCalled();
	});

	it("keeps timeout active while reading a stalled response body", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
				return {
					ok: true,
					status: 200,
					type: "basic",
					json: () =>
						new Promise((_resolve, reject) => {
							init?.signal?.addEventListener("abort", () => {
								reject(new DOMException("Body timeout", "AbortError"));
							});
						}),
				} as unknown as Response;
			}),
		);

		await expect(
			fetchYnabPlan(SECRET_PAT, PLAN_ID, { timeoutMs: 10 }),
		).rejects.toMatchObject({
			name: "YnabApiError",
			status: 504,
		});
	});

	it("sanitizes upstream HTTP and network errors so the PAT never appears in error text", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json(
					{ error: { detail: `Unauthorized token ${SECRET_PAT}` } },
					{ status: 401 },
				),
			),
		);
		await expect(listYnabPlans(SECRET_PAT)).rejects.toSatisfy(
			(err: unknown) => {
				return (
					err instanceof YnabApiError &&
					err.status === 401 &&
					!err.message.includes(SECRET_PAT)
				);
			},
		);

		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				throw new Error(`ECONNREFUSED Bearer ${SECRET_PAT}`);
			}),
		);
		await expect(fetchYnabPlan(SECRET_PAT, PLAN_ID)).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof YnabApiError &&
				err.status === 502 &&
				!err.message.includes(SECRET_PAT),
		);
	});
});

describe("Migration Import: YNAB Direct API end-to-end", () => {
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

	function stubYnabPlan(plan: Record<string, unknown>) {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: RequestInfo | URL) => {
				expect(String(url)).toBe(`${YNAB_API_BASE_URL}/plans/${plan.id}`);
				return Response.json({ data: { plan } });
			}),
		);
	}

	it("previews and commits a rich Zero-Based YNAB plan with zero PAT leakage in SQLite", async () => {
		const plan = makeRichYnabPlanFixture();
		stubYnabPlan(plan);

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.budget).toMatchObject({
			name: "Household YNAB",
			currency: "USD",
			mode: "zero_based",
		});
		expect(preview.warnings).toContainEqual(
			expect.objectContaining({
				code: "ynab_loan_accounts_mapped_to_tracking",
				message: expect.stringContaining("Home Mortgage"),
			}),
		);
		expect(preview.counts).toMatchObject({
			accounts: 10,
			budgetAccounts: 5,
			trackingAccounts: 5,
			investmentAccounts: 0,
			closedAccounts: 1,
			transfers: 2, // 1 plain transfer + 1 split transfer
			assignedMonths: 2,
			tags: 3,
		});

		// Account preview metadata & balance reconciliation
		const byName = Object.fromEntries(preview.accounts.map((a) => [a.name, a]));
		expect(byName.Checking).toMatchObject({
			ref: "acc-checking",
			type: "checking",
			sourceAccountType: "checking",
			canOverrideAsCreditCard: false,
			balance: 188_000,
			sourceBalance: 188_000,
			matches: true,
		});
		expect(byName.HELOC).toMatchObject({
			ref: "acc-loc",
			type: "other_liability",
			family: "tracking",
			onBudget: false,
			sourceAccountType: "lineOfCredit",
			canOverrideAsCreditCard: true,
			balance: -500_000,
			sourceBalance: -500_000,
			matches: true,
		});
		expect(byName["Home Mortgage"]).toMatchObject({
			type: "other_liability",
			family: "tracking",
			onBudget: false,
			sourceAccountType: "mortgage",
			canOverrideAsCreditCard: false,
			balance: -30_000_000,
			sourceBalance: -30_000_000,
			matches: true,
		});
		expect(byName["Wallet Cash"]).toMatchObject({
			closed: true,
			matches: true,
		});
		expect(preview.accounts.every((a) => a.matches)).toBe(true);

		// Flag -> Tag mapping preview
		expect(preview.flagTagMappings).toEqual([
			{
				flagColor: "red",
				flagName: "Tax Deductible",
				tagName: "Tax Deductible",
				tagColor: "red",
				transactionCount: 2,
			},
			{
				flagColor: "orange",
				flagName: "Tax Deductible",
				tagName: "Tax Deductible (Orange)",
				tagColor: "orange",
				transactionCount: 1,
			},
			{
				flagColor: "green",
				flagName: "Income Check",
				tagName: "Income Check",
				tagColor: "green",
				transactionCount: 1,
			},
		]);

		// Commit atomically
		const committed = await service.commit(userId, {
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
			name: "Migrated YNAB",
		});

		expect(committed.name).toBe("Migrated YNAB");
		expect(committed.mode).toBe("zero_based");

		// Verify zero PAT leakage anywhere in SQLite
		expect(dumpAllSqliteText(db)).not.toContain(SECRET_PAT);

		// Verify accounts & loan metadata notes
		const accounts = new AccountService(db).list(committed.id);
		const accByName = Object.fromEntries(accounts.map((a) => [a.name, a]));
		expect(accByName["Home Mortgage"].notes).toContain("30yr fixed");
		expect(accByName["Home Mortgage"].notes).toContain(
			"YNAB Loan Type: Mortgage",
		);
		expect(accByName["Home Mortgage"].notes).toContain("APR: 6.125%");
		expect(accByName["Home Mortgage"].notes).toContain(
			"Minimum Monthly Payment: $1,950.00",
		);
		expect(accByName["Auto Loan"].notes).toContain("YNAB Loan Type: Auto Loan");
		expect(accByName["Auto Loan"].notes).toContain("APR: 4.9%");
		expect(accByName["Auto Loan"].notes).toContain(
			"Minimum Monthly Payment: $350.00",
		);
		expect(accByName["Wallet Cash"].closed).toBe(true);
		expect(accByName.HELOC).toMatchObject({
			type: "other_liability",
			onBudget: false,
		});

		// Verify 1:1 Credit Card Payment Categories in cc_payment group (both existing & synthesized)
		const groups = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.budgetId, committed.id))
			.all();
		expect(groups.map((g) => g.name)).not.toContain("Internal Master Category");
		const ccGroup = groups.find((g) => g.kind === "cc_payment");
		expect(ccGroup?.name).toBe("Credit Card Payments");

		const categories = db
			.select()
			.from(schema.category)
			.where(
				inArray(
					schema.category.groupId,
					groups.map((g) => g.id),
				),
			)
			.all();
		const linkedByAccId = new Map(
			categories
				.filter((c) => c.linkedAccountId !== null)
				.map((c) => [c.linkedAccountId, c]),
		);
		expect(linkedByAccId.get(accByName["Chase Sapphire"].id)).toMatchObject({
			name: "Chase Sapphire",
			groupId: ccGroup?.id,
			notes: "Autopay statement balance",
		});
		expect(linkedByAccId.get(accByName["Amex Gold"].id)).toMatchObject({
			name: "Amex Gold",
			groupId: ccGroup?.id,
		});

		// Verify payees exclude deleted & synthetic transfer payees
		const payees = db
			.select()
			.from(schema.payee)
			.where(eq(schema.payee.budgetId, committed.id))
			.all();
		expect(payees.map((p) => p.name).sort()).toEqual([
			"Employer Inc",
			"Fresh Market",
		]);

		// Verify transactions, cleared/reconciled, reviewStatus, split transfer reciprocity, and nested splits
		const checkingTxs = new TransactionService(db).list(committed.id, {
			accountId: accByName.Checking.id,
		}).transactions;
		const paycheck = checkingTxs.find((t) => t.memo === "Jan salary");
		expect(paycheck).toMatchObject({
			amount: 250_000,
			categoryId: null,
			cleared: true,
			reconciled: true,
			reviewStatus: "reviewed",
			originalStatement: "EMPLOYER DIRECT DEP",
		});

		const splitParent = checkingTxs.find(
			(t) => t.memo === "Grocery run + card payment",
		);
		expect(splitParent).toMatchObject({
			amount: -12_000,
			cleared: false,
			reconciled: false,
			reviewStatus: "needs_review",
		});
		expect(splitParent?.splits).toHaveLength(2);
		const visaTxs = new TransactionService(db).list(committed.id, {
			accountId: accByName["Chase Sapphire"].id,
		}).transactions;
		const splitCounterpart = visaTxs.find((t) => t.memo === "Card payment leg");
		const transferSplitLine = splitParent?.splits.find(
			(s) => s.transferTransactionId !== null,
		);
		expect(transferSplitLine?.transferTransactionId).toBe(splitCounterpart?.id);
		expect(splitCounterpart?.transferTransactionId).toBe(splitParent?.id);

		const nestedSplit = visaTxs.find((t) => t.memo === "Dinner split");
		expect(nestedSplit?.reviewStatus).toBe("needs_review");
		expect(nestedSplit?.splits).toHaveLength(3);
		expect(nestedSplit?.splits.reduce((s, l) => s + l.amount, 0)).toBe(-5_000);

		// Verify monthly Assigned history
		const catNameById = new Map(categories.map((c) => [c.id, c.name]));
		const assignments = db
			.select()
			.from(schema.monthlyBudget)
			.where(
				inArray(
					schema.monthlyBudget.categoryId,
					categories.map((c) => c.id),
				),
			)
			.all()
			.map((row) => ({
				category: catNameById.get(row.categoryId),
				month: row.month,
				assigned: row.assigned,
			}))
			.sort((a, b) =>
				`${a.month}|${a.category}`.localeCompare(`${b.month}|${b.category}`),
			);
		expect(assignments).toEqual([
			{ category: "Chase Sapphire", month: "2026-01", assigned: 5_000 },
			{ category: "Groceries", month: "2026-01", assigned: 60_000 },
			{ category: "Dining Out", month: "2026-02", assigned: -2_500 },
			{ category: "Groceries", month: "2026-02", assigned: 65_000 },
		]);
	});

	it.each([
		["JPY", 150_000, 150, 50_000, 50],
		["KWD", 12_345, 12_345, 5_000, 5_000],
	] as const)(
		"handles %s milliunit conversion and exact balance reconciliation",
		async (currency, txMilliunits, expectedMinor, assignedMilliunits, expectedAssigned) => {
			stubYnabPlan({
				id: PLAN_ID,
				name: `${currency} Plan`,
				currency_format: { iso_code: currency },
				accounts: [
					{
						id: "acc-1",
						name: "Checking",
						type: "checking",
						on_budget: true,
						closed: false,
						balance: txMilliunits,
						deleted: false,
					},
				],
				category_groups: [
					{ id: "grp-1", name: "Bills", hidden: false, deleted: false },
				],
				categories: [
					{
						id: "cat-1",
						category_group_id: "grp-1",
						name: "Rent",
						hidden: false,
						deleted: false,
					},
				],
				payees: [],
				transactions: [
					{
						id: "tx-1",
						date: "2026-01-01",
						amount: txMilliunits,
						cleared: "cleared",
						approved: true,
						account_id: "acc-1",
						deleted: false,
					},
				],
				subtransactions: [],
				months: [
					{
						month: "2026-01-01",
						deleted: false,
						categories: [
							{ id: "cat-1", budgeted: assignedMilliunits, deleted: false },
						],
					},
				],
			});

			const preview = await service.preview({
				source: "ynab",
				ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
			});
			expect(preview.canCommit).toBe(true);
			expect(preview.accounts[0]).toMatchObject({
				balance: expectedMinor,
				sourceBalance: expectedMinor,
				matches: true,
			});

			const committed = await service.commit(userId, {
				source: "ynab",
				ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
				name: `${currency} Budget`,
			});
			const [account] = new AccountService(db).list(committed.id);
			expect(account.workingBalance).toBe(expectedMinor);
			const [assigned] = db.select().from(schema.monthlyBudget).all();
			expect(assigned.assigned).toBe(expectedAssigned);
		},
	);

	it("blocks commit and leaves zero new rows on validation failure (including loan accounts with malformed currency)", async () => {
		stubYnabPlan({
			id: PLAN_ID,
			name: "Bad Currency Plan",
			currency_format: { iso_code: "NOT_ISO" },
			accounts: [
				{
					id: "acc-1",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-loan",
					name: "Home Loan",
					type: "mortgage",
					on_budget: false,
					closed: false,
					balance: -100_000,
					debt_interest_rates: { "2026-01-01": 6000 },
					debt_minimum_payments: { "2026-01-01": 50_000 },
					deleted: false,
				},
			],
			category_groups: [],
			categories: [],
			payees: [],
			transactions: [],
			subtransactions: [],
			months: [],
		});

		const before = rowCounts(db);
		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});
		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual(["The currency NOT_ISO isn't supported."]);

		await expect(
			service.commit(userId, {
				source: "ynab",
				ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
				name: "Should Fail",
			}),
		).rejects.toThrow(MigrationImportError);
		expect(rowCounts(db)).toEqual(before);
	});

	it("omits Credit Card Payments group when there are no creditCard accounts (e.g. only lineOfCredit)", async () => {
		stubYnabPlan({
			id: PLAN_ID,
			name: "LOC Only Plan",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-loc",
					name: "HELOC",
					type: "lineOfCredit",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
			],
			category_groups: [
				{
					id: "grp-cc",
					name: "Credit Card Payments",
					hidden: false,
					deleted: false,
				},
			],
			categories: [
				{
					id: "cat-loc-payment",
					category_group_id: "grp-cc",
					name: "HELOC",
					hidden: false,
					deleted: false,
				},
			],
			payees: [],
			transactions: [],
			subtransactions: [],
			months: [],
		});

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});
		expect(preview.canCommit).toBe(true);
		expect(preview.counts?.categoryGroups).toBe(0);
		expect(preview.counts?.categories).toBe(0);
	});

	it("handles parent-referenced split transfers, cross-boundary transfers, orphaned transfers, and duplicate import_ids", async () => {
		stubYnabPlan({
			id: PLAN_ID,
			name: "Edge Cases Plan",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-checking",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: 400_000, // 1000 - 400 (split: -300 mortgage + -100 dining) - 200 orphaned transfer
					deleted: false,
				},
				{
					id: "acc-mortgage",
					name: "Mortgage",
					type: "mortgage",
					on_budget: false,
					closed: false,
					balance: -9_700_000, // -10,000 + 300 payment
					debt_interest_rates: { "2026-01-01": 6000 },
					debt_minimum_payments: { "2026-01-01": 300_000 },
					deleted: false,
				},
			],
			category_groups: [
				{ id: "grp-1", name: "Housing", hidden: false, deleted: false },
			],
			categories: [
				{
					id: "cat-mortgage",
					category_group_id: "grp-1",
					name: "Mortgage Payment",
					hidden: false,
					deleted: false,
				},
				{
					id: "cat-dining",
					category_group_id: "grp-1",
					name: "Dining",
					hidden: false,
					deleted: false,
				},
			],
			payees: [],
			transactions: [
				{
					id: "tx-open",
					date: "2026-01-01",
					amount: 1_000_000,
					cleared: "reconciled",
					approved: true,
					account_id: "acc-checking",
					import_id: "dup-import-id",
					deleted: false,
				},
				{
					id: "tx-split-parent",
					date: "2026-01-05",
					amount: -400_000,
					memo: "Mortgage + dining",
					cleared: "cleared",
					approved: true,
					account_id: "acc-checking",
					import_id: "dup-import-id", // duplicate import_id in same account
					deleted: false,
				},
				{
					id: "tx-mortgage-open",
					date: "2026-01-01",
					amount: -10_000_000,
					cleared: "reconciled",
					approved: true,
					account_id: "acc-mortgage",
					deleted: false,
				},
				{
					id: "tx-mortgage-payment",
					date: "2026-01-05",
					amount: 300_000,
					memo: "Principal",
					cleared: "cleared",
					approved: true,
					account_id: "acc-mortgage",
					transfer_account_id: "acc-checking",
					// Standard YNAB format: counterpart points to parent transaction ID
					transfer_transaction_id: "tx-split-parent",
					category_id: "cat-mortgage", // tracking side should clear categoryRef
					deleted: false,
				},
				{
					id: "tx-orphan-transfer",
					date: "2026-01-10",
					amount: -200_000,
					memo: "Orphaned transfer",
					cleared: "cleared",
					approved: true,
					account_id: "acc-checking",
					transfer_account_id: "acc-gone",
					transfer_transaction_id: "tx-gone",
					category_id: "cat-dining",
					deleted: false,
				},
			],
			subtransactions: [
				{
					id: "sub-mortgage",
					transaction_id: "tx-split-parent",
					amount: -300_000,
					memo: "Mortgage leg",
					category_id: "cat-mortgage",
					transfer_account_id: "acc-mortgage",
					transfer_transaction_id: "tx-mortgage-payment",
					deleted: false,
				},
				{
					id: "sub-dining",
					transaction_id: "tx-split-parent",
					amount: -100_000,
					memo: "Dining leg",
					category_id: "cat-dining",
					deleted: false,
				},
			],
			months: [],
		});

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});
		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.warnings.map((w) => w.code)).toContain(
			"ynab_orphaned_transfers_unlinked",
		);
		expect(preview.accounts.every((a) => a.matches)).toBe(true);

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
			name: "Edge Cases",
		});

		const accounts = new AccountService(db).list(committed.id);
		const checking = accounts.find((a) => a.name === "Checking");
		const mortgage = accounts.find((a) => a.name === "Mortgage");
		const checkingTxs = new TransactionService(db).list(committed.id, {
			accountId: checking?.id,
		}).transactions;
		const mortgageTxs = new TransactionService(db).list(committed.id, {
			accountId: mortgage?.id,
		}).transactions;

		const parent = checkingTxs.find((t) => t.memo === "Mortgage + dining");
		const mortgageLeg = parent?.splits.find((s) => s.memo === "Mortgage leg");
		const counterpart = mortgageTxs.find((t) => t.memo === "Principal");
		// Cross-boundary transfer preserves category on budget side, null on tracking side
		expect(mortgageLeg?.categoryId).not.toBeNull();
		expect(mortgageLeg?.transferTransactionId).toBe(counterpart?.id);
		expect(counterpart?.transferTransactionId).toBe(parent?.id);
		expect(counterpart?.categoryId).toBeNull();
	});

	it("blocks unbalanced corrupt split sums and pairs split transfers when only counterpart points at subtransaction ID", async () => {
		// Case 1: Corrupt split total must be rejected by validation (not masked).
		stubYnabPlan({
			id: PLAN_ID,
			name: "Corrupt Split Plan",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-1",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: -100_000,
					deleted: false,
				},
			],
			category_groups: [],
			categories: [],
			payees: [],
			transactions: [
				{
					id: "tx-corrupt",
					date: "2026-01-01",
					amount: -100_000,
					cleared: "cleared",
					approved: true,
					account_id: "acc-1",
					deleted: false,
				},
			],
			subtransactions: [
				{
					id: "sub-a",
					transaction_id: "tx-corrupt",
					amount: -20_000,
					deleted: false,
				},
				{
					id: "sub-b",
					transaction_id: "tx-corrupt",
					amount: -30_000,
					deleted: false,
				},
			],
			months: [],
		});

		const before = rowCounts(db);
		const corruptPreview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});
		expect(corruptPreview.canCommit).toBe(false);
		expect(corruptPreview.errors).toEqual([
			"Transaction tx-corrupt's split lines don't add up to its amount.",
		]);
		await expect(
			service.commit(userId, {
				source: "ynab",
				ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
				name: "Corrupt",
			}),
		).rejects.toThrow(MigrationImportError);
		expect(rowCounts(db)).toEqual(before);

		// Case 2: Split line omits transfer_transaction_id while counterpart points at sub.id.
		stubYnabPlan({
			id: PLAN_ID,
			name: "Asymmetric Split Transfer Plan",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-checking",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: -100_000,
					deleted: false,
				},
				{
					id: "acc-savings",
					name: "Savings",
					type: "savings",
					on_budget: true,
					closed: false,
					balance: 40_000,
					deleted: false,
				},
			],
			category_groups: [],
			categories: [],
			payees: [],
			transactions: [
				{
					id: "tx-parent",
					date: "2026-01-05",
					amount: -100_000,
					cleared: "cleared",
					approved: true,
					account_id: "acc-checking",
					deleted: false,
				},
				{
					id: "tx-savings-in",
					date: "2026-01-05",
					amount: 40_000,
					cleared: "cleared",
					approved: true,
					account_id: "acc-savings",
					transfer_account_id: "acc-checking",
					transfer_transaction_id: "sub-xfer",
					deleted: false,
				},
			],
			subtransactions: [
				{
					id: "sub-other",
					transaction_id: "tx-parent",
					amount: -60_000,
					deleted: false,
				},
				{
					id: "sub-xfer",
					transaction_id: "tx-parent",
					amount: -40_000,
					transfer_account_id: "acc-savings",
					transfer_transaction_id: null,
					deleted: false,
				},
			],
			months: [],
		});

		const asymPreview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});
		expect(asymPreview.canCommit).toBe(true);
		expect(asymPreview.errors).toEqual([]);
		expect(asymPreview.counts?.transfers).toBe(1);
		expect(asymPreview.warnings).toEqual([]);
	});

	it("matches hidden closed credit card payment categories via original_category_group_id without duplication", async () => {
		stubYnabPlan({
			id: PLAN_ID,
			name: "Closed Card Plan",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-closed-card",
					name: "Old Visa",
					type: "creditCard",
					on_budget: true,
					closed: true,
					balance: 0,
					deleted: false,
				},
			],
			category_groups: [
				{
					id: "grp-cc",
					name: "Credit Card Payments",
					hidden: false,
					deleted: false,
				},
				{
					id: "grp-hidden",
					name: "Hidden Categories",
					hidden: true,
					deleted: false,
				},
			],
			categories: [
				{
					id: "cat-old-visa",
					category_group_id: "grp-hidden",
					original_category_group_id: "grp-cc",
					name: "Old Visa",
					hidden: true,
					note: "Paid off and closed in 2025",
					deleted: false,
				},
			],
			payees: [],
			transactions: [],
			subtransactions: [],
			months: [
				{
					month: "2026-01-01",
					deleted: false,
					categories: [
						{ id: "cat-old-visa", budgeted: 25_000, deleted: false },
					],
				},
			],
		});

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});
		expect(preview.canCommit).toBe(true);
		expect(preview.counts).toMatchObject({
			categoryGroups: 1,
			categories: 1,
			assignedMonths: 1,
		});

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
			name: "Closed Card Migrated",
		});

		const groups = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.budgetId, committed.id))
			.all();
		expect(groups.map((g) => ({ name: g.name, kind: g.kind }))).toEqual([
			{ name: "Credit Card Payments", kind: "cc_payment" },
		]);

		const [card] = new AccountService(db).list(committed.id);
		const categories = db
			.select()
			.from(schema.category)
			.where(eq(schema.category.groupId, groups[0].id))
			.all();
		expect(categories).toHaveLength(1);
		expect(categories[0]).toMatchObject({
			name: "Old Visa",
			linkedAccountId: card.id,
			isHidden: true,
			notes: "Paid off and closed in 2025",
		});

		const assigned = db
			.select()
			.from(schema.monthlyBudget)
			.where(eq(schema.monthlyBudget.categoryId, categories[0].id))
			.all();
		expect(
			assigned.map((a) => ({ month: a.month, assigned: a.assigned })),
		).toEqual([{ month: "2026-01", assigned: 2_500 }]);
	});

	it("pairs split lines with null transfer_transaction_id against parent-pointing counterparts and warns on unmatched transfer splits", async () => {
		stubYnabPlan({
			id: PLAN_ID,
			name: "Split Transfer Null Link Plan",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-checking",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: -100_000,
					deleted: false,
				},
				{
					id: "acc-savings",
					name: "Savings",
					type: "savings",
					on_budget: true,
					closed: false,
					balance: 40_000,
					deleted: false,
				},
			],
			category_groups: [],
			categories: [],
			payees: [],
			transactions: [
				{
					id: "tx-parent",
					date: "2026-01-05",
					amount: -100_000,
					cleared: "cleared",
					approved: true,
					account_id: "acc-checking",
					deleted: false,
				},
				{
					id: "tx-savings-in",
					date: "2026-01-05",
					amount: 40_000,
					cleared: "cleared",
					approved: true,
					account_id: "acc-savings",
					transfer_account_id: "acc-checking",
					transfer_transaction_id: "tx-parent",
					deleted: false,
				},
			],
			subtransactions: [
				{
					id: "sub-matched-via-parent",
					transaction_id: "tx-parent",
					amount: -40_000,
					transfer_account_id: "acc-savings",
					transfer_transaction_id: null,
					deleted: false,
				},
				{
					id: "sub-orphaned-null-link",
					transaction_id: "tx-parent",
					amount: -60_000,
					transfer_account_id: "acc-deleted",
					transfer_transaction_id: null,
					deleted: false,
				},
			],
			months: [],
		});

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});
		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.counts?.transfers).toBe(1);
		expect(preview.warnings).toContainEqual(
			expect.objectContaining({
				code: "ynab_orphaned_transfers_unlinked",
				message: expect.stringContaining("1 transfer link"),
			}),
		);
	});

	it("migrates YNAB Targets and Target Snoozes across all goal types and cadences, warning on skipped targets and CC snoozes", async () => {
		stubYnabPlan({
			id: PLAN_ID,
			name: "Targets Plan",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-checking",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-visa",
					name: "Visa",
					type: "creditCard",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
			],
			category_groups: [
				{
					id: "grp-cc",
					name: "Credit Card Payments",
					hidden: false,
					deleted: false,
				},
				{
					id: "grp-plan",
					name: "Planning",
					hidden: false,
					deleted: false,
				},
			],
			categories: [
				{
					id: "cat-cc-visa",
					category_group_id: "grp-cc",
					name: "Visa",
					hidden: false,
					deleted: false,
					goal_type: "TBD",
					goal_target: 0,
					goal_target_month: "2026-09-01",
					goal_snoozed_at: "2026-04-02T10:00:00Z",
				},
				{
					id: "cat-mf",
					category_group_id: "grp-plan",
					name: "Rent",
					hidden: false,
					deleted: false,
					goal_type: "MF",
					goal_cadence: 1,
					goal_cadence_frequency: 1,
					goal_day: 1,
					goal_target: 1_500_000,
					goal_snoozed_at: "2026-04-03T12:00:00Z",
				},
				{
					id: "cat-weekly",
					category_group_id: "grp-plan",
					name: "Groceries",
					hidden: false,
					deleted: false,
					goal_type: "NEED",
					goal_cadence: 2,
					goal_cadence_frequency: 1,
					goal_day: 5,
					goal_target: 150_000,
					goal_needs_whole_amount: false,
				},
				{
					id: "cat-yearly",
					category_group_id: "grp-plan",
					name: "Amazon Prime",
					hidden: false,
					deleted: false,
					goal_type: "NEED",
					goal_cadence: 13,
					goal_cadence_frequency: 1,
					goal_day: 15,
					goal_target: 139_000,
					goal_target_month: "2026-11-01",
					goal_creation_month: "2026-01-01",
					goal_needs_whole_amount: true,
				},
				{
					id: "cat-custom",
					category_group_id: "grp-plan",
					name: "Car Registration",
					hidden: false,
					deleted: false,
					goal_type: "NEED",
					goal_cadence: 14,
					goal_target: 240_000,
					goal_target_month: "2027-06-01",
					goal_creation_month: "2026-04-01",
				},
				{
					id: "cat-tb",
					category_group_id: "grp-plan",
					name: "Emergency Fund",
					hidden: false,
					deleted: false,
					goal_type: "TB",
					goal_target: 5_000_000,
				},
				{
					id: "cat-tbd",
					category_group_id: "grp-plan",
					name: "Vacation",
					hidden: false,
					deleted: false,
					goal_type: "TBD",
					goal_target: 1_200_000,
					goal_target_month: "2026-05-01",
					goal_creation_month: "2026-07-01",
					goal_snoozed_at: "2026-04-01T00:00:00Z",
				},
				{
					id: "cat-debt",
					category_group_id: "grp-plan",
					name: "Auto Loan Payment",
					hidden: false,
					deleted: false,
					goal_type: "DEBT",
					goal_cadence: 1,
					goal_day: 10,
					goal_target: 350_000,
					goal_target_month: "2031-05-01",
				},
				{
					id: "cat-incomplete",
					category_group_id: "grp-plan",
					name: "Broken Goal",
					hidden: false,
					deleted: false,
					goal_type: "TBD",
					goal_target: 100_000,
					goal_target_month: null,
					goal_snoozed_at: "2026-04-05T00:00:00Z",
				},
			],
			payees: [],
			transactions: [],
			subtransactions: [],
			months: [{ month: "2026-04-01", deleted: false, categories: [] }],
		});

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.counts).toMatchObject({
			targets: 8,
			targetSnoozes: 2,
		});
		expect(preview.warnings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					code: "ynab_targets_skipped",
					message: expect.stringContaining("Broken Goal"),
				}),
				expect.objectContaining({
					code: "ynab_cc_target_snoozes_skipped",
					message: expect.stringContaining("Visa"),
				}),
				expect.objectContaining({
					code: "ynab_target_snoozes_skipped",
					message: expect.stringContaining("Broken Goal"),
				}),
			]),
		);

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
			name: "Targets Migrated",
		});

		const groups = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.budgetId, committed.id))
			.all();
		const categories = db
			.select()
			.from(schema.category)
			.where(
				inArray(
					schema.category.groupId,
					groups.map((g) => g.id),
				),
			)
			.all();
		const catNameById = new Map(categories.map((c) => [c.id, c.name]));

		const targets = new TargetService(db).list(committed.id);
		const targetByName = Object.fromEntries(
			targets.map((t) => [catNameById.get(t.categoryId) ?? "", t]),
		);

		expect(targetByName.Visa).toMatchObject({
			cadence: "custom",
			rolloverBehavior: "cc_payoff_by_date",
			amount: 0,
			targetDate: "2026-09-30",
		});
		expect(targetByName.Rent).toMatchObject({
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 150_000,
			dayOfMonth: 1,
		});
		expect(targetByName.Groceries).toMatchObject({
			cadence: "weekly",
			rolloverBehavior: "refill_up_to",
			amount: 15_000,
			dayOfWeek: 5,
		});
		expect(targetByName["Amazon Prime"]).toMatchObject({
			cadence: "yearly",
			rolloverBehavior: "set_aside",
			amount: 13_900,
			targetDate: "2026-11-15",
			startMonth: "2026-01",
		});
		expect(targetByName["Car Registration"]).toMatchObject({
			cadence: "custom",
			rolloverBehavior: "refill_up_to",
			amount: 24_000,
			intervalCount: 2,
			intervalUnit: "years",
			targetDate: "2027-06-30",
		});
		expect(targetByName["Emergency Fund"]).toMatchObject({
			cadence: "monthly",
			rolloverBehavior: "have_balance",
			amount: 500_000,
		});
		expect(targetByName.Vacation).toMatchObject({
			cadence: "custom",
			rolloverBehavior: "have_balance",
			amount: 120_000,
			targetDate: "2026-05-31",
			startMonth: "2026-05",
		});
		expect(targetByName["Auto Loan Payment"]).toMatchObject({
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 35_000,
			dayOfMonth: 10,
		});
		expect(targetByName["Broken Goal"]).toBeUndefined();

		const snoozes = db
			.select()
			.from(schema.targetSnooze)
			.where(
				inArray(
					schema.targetSnooze.categoryId,
					categories.map((c) => c.id),
				),
			)
			.all()
			.map((row) => ({
				category: catNameById.get(row.categoryId),
				month: row.month,
			}))
			.sort((a, b) => (a.category ?? "").localeCompare(b.category ?? ""));
		expect(snoozes).toEqual([
			{ category: "Rent", month: "2026-04" },
			{ category: "Vacation", month: "2026-04" },
		]);
	});

	it("migrates YNAB Scheduled Transactions across all 13 frequencies, splits, transfers, flags, and skips deleted/invalid rows", async () => {
		const frequencyPairs = [
			["never", "once", "2026-05-01"],
			["daily", "daily", "2026-05-02"],
			["weekly", "weekly", "2026-05-03"],
			["everyOtherWeek", "biweekly", "2026-05-04"],
			["twiceAMonth", "twice_a_month", "2026-05-05"],
			["every4Weeks", "every_4_weeks", "2026-05-06"],
			["monthly", "monthly", "2026-05-07"],
			["everyOtherMonth", "every_other_month", "2026-05-08"],
			["every3Months", "every_3_months", "2026-05-09"],
			["every4Months", "every_4_months", "2026-05-10"],
			["twiceAYear", "twice_a_year", "2026-05-11"],
			["yearly", "yearly", "2026-05-12"],
			["everyOtherYear", "every_other_year", "2026-05-13"],
		] as const;

		stubYnabPlan({
			id: PLAN_ID,
			name: "Scheduled Plan",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-checking",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-savings",
					name: "Savings",
					type: "savings",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-mortgage",
					name: "Mortgage",
					type: "mortgage",
					on_budget: false,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-deleted",
					name: "Deleted",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: true,
				},
			],
			category_groups: [
				{ id: "grp-bills", name: "Bills", hidden: false, deleted: false },
			],
			categories: [
				{
					id: "cat-utilities",
					category_group_id: "grp-bills",
					name: "Utilities",
					hidden: false,
					deleted: false,
				},
				{
					id: "cat-housing",
					category_group_id: "grp-bills",
					name: "Mortgage Payment",
					hidden: false,
					deleted: false,
				},
			],
			payees: [
				{
					id: "payee-power",
					name: "Power Co",
					transfer_account_id: null,
					deleted: false,
				},
				{
					id: "payee-xfer-savings",
					name: "Transfer : Savings",
					transfer_account_id: "acc-savings",
					deleted: false,
				},
			],
			transactions: [],
			subtransactions: [],
			scheduled_transactions: [
				// 13 frequency schedules
				...frequencyPairs.map(([ynabFreq, , date], index) => ({
					id: `sched-freq-${index}`,
					date_first: date,
					date_next: date,
					frequency: ynabFreq,
					amount: -(index + 1) * 10_000,
					memo: `Freq ${ynabFreq}`,
					flag_color: null,
					flag_name: null,
					account_id: "acc-checking",
					payee_id: "payee-power",
					category_id: "cat-utilities",
					transfer_account_id: null,
					deleted: false,
				})),
				// Top-level transfer resolved via transfer payee (budget -> budget, category cleared)
				{
					id: "sched-xfer",
					date_first: "2026-05-15",
					date_next: "2026-05-15",
					frequency: "monthly",
					amount: -250_000,
					memo: "Monthly savings transfer",
					flag_color: "green",
					flag_name: "Savings",
					account_id: "acc-checking",
					payee_id: "payee-xfer-savings",
					category_id: "cat-utilities",
					transfer_account_id: null,
					deleted: false,
				},
				// Split schedule using top-level scheduled_subtransactions (including cross-boundary transfer)
				{
					id: "sched-split-top",
					date_first: "2026-05-20",
					date_next: "2026-05-20",
					frequency: "monthly",
					amount: -300_000,
					memo: "Split bills + mortgage",
					flag_color: "purple",
					flag_name: "Fixed",
					account_id: "acc-checking",
					payee_id: "payee-power",
					category_id: null,
					transfer_account_id: null,
					deleted: false,
				},
				// Split schedule using nested subtransactions with 3-way sub-cent rounding
				{
					id: "sched-split-nested",
					date_first: "2026-05-25",
					date_next: "2026-05-25",
					frequency: "monthly",
					amount: -10_000,
					memo: "Nested thirds",
					flag_color: null,
					flag_name: null,
					account_id: "acc-checking",
					payee_id: "payee-power",
					category_id: null,
					transfer_account_id: null,
					deleted: false,
					subtransactions: [
						{
							id: "sched-nested-1",
							scheduled_transaction_id: "sched-split-nested",
							amount: -3_333,
							category_id: "cat-utilities",
							memo: "A",
							deleted: false,
						},
						{
							id: "sched-nested-2",
							scheduled_transaction_id: "sched-split-nested",
							amount: -3_334,
							category_id: "cat-utilities",
							memo: "B",
							deleted: false,
						},
						{
							id: "sched-nested-3",
							scheduled_transaction_id: "sched-split-nested",
							amount: -3_333,
							category_id: "cat-utilities",
							memo: "C",
							deleted: false,
						},
					],
				},
				// Orphaned transfer target (deleted account) -> unlinked with warning
				{
					id: "sched-orphan-xfer",
					date_first: "2026-05-28",
					date_next: "2026-05-28",
					frequency: "monthly",
					amount: -50_000,
					memo: "Orphaned transfer",
					account_id: "acc-checking",
					transfer_account_id: "acc-deleted",
					deleted: false,
				},
				// Tracking -> Budget cross-boundary scheduled transfer must preserve categoryId
				{
					id: "sched-tracking-to-budget",
					date_first: "2026-05-29",
					date_next: "2026-05-29",
					frequency: "monthly",
					amount: -120_000,
					memo: "Tracking refund to checking",
					account_id: "acc-mortgage",
					category_id: "cat-housing",
					transfer_account_id: "acc-checking",
					deleted: false,
				},
				// Deleted schedule, deleted-account schedule, and unknown frequency (all skipped)
				{
					id: "sched-deleted",
					date_next: "2026-05-01",
					frequency: "monthly",
					amount: -10_000,
					account_id: "acc-checking",
					deleted: true,
				},
				{
					id: "sched-deleted-acc",
					date_next: "2026-05-01",
					frequency: "monthly",
					amount: -10_000,
					account_id: "acc-deleted",
					deleted: false,
				},
				{
					id: "sched-bad-freq",
					date_next: "2026-05-01",
					frequency: "everyLeapYear",
					amount: -10_000,
					memo: "Unsupported freq",
					account_id: "acc-checking",
					deleted: false,
				},
			],
			scheduled_subtransactions: [
				{
					id: "sched-sub-1",
					scheduled_transaction_id: "sched-split-top",
					amount: -100_000,
					memo: "Electric",
					category_id: "cat-utilities",
					transfer_account_id: null,
					deleted: false,
				},
				{
					id: "sched-sub-2",
					scheduled_transaction_id: "sched-split-top",
					amount: -200_000,
					memo: "Mortgage leg",
					category_id: "cat-housing",
					transfer_account_id: "acc-mortgage",
					deleted: false,
				},
				{
					id: "sched-sub-deleted",
					scheduled_transaction_id: "sched-split-top",
					amount: -999_000,
					category_id: "cat-utilities",
					deleted: true,
				},
			],
			months: [],
		});

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.counts).toMatchObject({
			scheduledTransactions: 18, // 13 freq + xfer + split-top + split-nested + orphan-xfer + tracking->budget
			tags: 2, // Savings (green) + Fixed (purple)
		});
		expect(preview.warnings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					code: "ynab_scheduled_transactions_skipped",
				}),
				expect.objectContaining({
					code: "ynab_scheduled_orphaned_transfers_unlinked",
				}),
			]),
		);

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
			name: "Scheduled Migrated",
		});

		const accounts = new AccountService(db).list(committed.id);
		const accByName = Object.fromEntries(accounts.map((a) => [a.name, a]));
		const schedules = new ScheduledTransactionService(db).list(committed.id);
		expect(schedules).toHaveLength(18);

		const byMemo = Object.fromEntries(schedules.map((s) => [s.memo ?? "", s]));
		for (const [ynabFreq, expectedFreq, date] of frequencyPairs) {
			expect(byMemo[`Freq ${ynabFreq}`]).toMatchObject({
				frequency: expectedFreq,
				nextDate: date,
				anchorDay: Number(date.slice(8)),
				autoPost: true,
				status: "active",
			});
		}

		expect(byMemo["Monthly savings transfer"]).toMatchObject({
			amount: -25_000,
			transferAccountId: accByName.Savings.id,
			payeeId: null,
			categoryId: null,
			anchorDay: 15,
			autoPost: true,
			status: "active",
		});
		expect(byMemo["Monthly savings transfer"].tags.map((t) => t.name)).toEqual([
			"Savings",
		]);

		const splitTop = byMemo["Split bills + mortgage"];
		expect(splitTop).toMatchObject({
			amount: -30_000,
			categoryId: null,
			transferAccountId: null,
			anchorDay: 20,
		});
		expect(splitTop.tags.map((t) => t.name)).toEqual(["Fixed"]);
		expect(splitTop.splits).toHaveLength(2);
		const mortgageSplit = splitTop.splits.find(
			(s) => s.memo === "Mortgage leg",
		);
		expect(mortgageSplit).toMatchObject({
			amount: -20_000,
			transferAccountId: accByName.Mortgage.id,
			payeeId: null,
		});
		// Cross-boundary transfer preserves category on budget side
		expect(mortgageSplit?.categoryId).not.toBeNull();

		const splitNested = byMemo["Nested thirds"];
		expect(splitNested.splits).toHaveLength(3);
		expect(splitNested.splits.reduce((sum, l) => sum + l.amount, 0)).toBe(
			-1_000,
		);

		expect(byMemo["Orphaned transfer"]).toMatchObject({
			amount: -5_000,
			transferAccountId: null,
			payeeId: null,
		});

		const trackingToBudget = byMemo["Tracking refund to checking"];
		expect(trackingToBudget).toMatchObject({
			accountId: accByName.Mortgage.id,
			transferAccountId: accByName.Checking.id,
			amount: -12_000,
			payeeId: null,
		});
		expect(trackingToBudget.categoryId).not.toBeNull();
		// Confirm ScheduledTransactionService accepts posting this cross-boundary schedule
		expect(() =>
			new ScheduledTransactionService(db).postOccurrence(
				committed.id,
				trackingToBudget.id,
				"2026-05-29",
				"owner",
			),
		).not.toThrow();
	});

	it("satisfies the worked acceptance example end-to-end (CC payoff Target + omitted snooze, clamped TBD Target + snooze, split scheduled transfer, and deduplicated Flag -> Tag)", async () => {
		stubYnabPlan({
			id: PLAN_ID,
			name: "Worked Acceptance Example",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-checking",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: 500_000,
					deleted: false,
				},
				{
					id: "acc-visa",
					name: "Visa",
					type: "creditCard",
					on_budget: true,
					closed: false,
					balance: -200_000,
					deleted: false,
				},
			],
			category_groups: [
				{
					id: "grp-cc",
					name: "Credit Card Payments",
					hidden: false,
					deleted: false,
				},
				{
					id: "grp-bills",
					name: "Bills",
					hidden: false,
					deleted: false,
				},
			],
			categories: [
				{
					id: "cat-cc-visa",
					category_group_id: "grp-cc",
					name: "Visa",
					hidden: false,
					deleted: false,
					goal_type: "TBD",
					goal_target_month: "2026-09-01",
					goal_snoozed_at: "2026-04-02T10:00:00Z",
				},
				{
					id: "cat-insurance",
					category_group_id: "grp-bills",
					name: "Insurance",
					hidden: false,
					deleted: false,
					goal_type: "TBD",
					goal_target: 600_000,
					goal_creation_month: "2026-07-01",
					goal_target_month: "2026-05-01",
					goal_snoozed_at: "2026-04-01T00:00:00Z",
				},
			],
			payees: [
				{
					id: "payee-insurer",
					name: "Acme Insurance",
					transfer_account_id: null,
					deleted: false,
				},
			],
			transactions: [
				{
					id: "tx-checking-open",
					date: "2026-04-01",
					amount: 500_000,
					memo: "Starting cash",
					cleared: "reconciled",
					approved: true,
					flag_color: "blue",
					flag_name: null,
					account_id: "acc-checking",
					payee_id: "payee-insurer",
					category_id: null,
					deleted: false,
				},
				{
					id: "tx-visa-open",
					date: "2026-04-01",
					amount: -200_000,
					memo: "Starting card balance",
					cleared: "reconciled",
					approved: true,
					flag_color: null,
					flag_name: null,
					account_id: "acc-visa",
					payee_id: null,
					category_id: null,
					deleted: false,
				},
			],
			subtransactions: [],
			scheduled_transactions: [
				{
					id: "sched-autopay",
					date_first: "2026-04-15",
					date_next: "2026-04-15",
					frequency: "monthly",
					amount: -150_000,
					memo: "Monthly AutoPay",
					flag_color: "blue",
					flag_name: "AutoPay",
					account_id: "acc-checking",
					payee_id: "payee-insurer",
					category_id: null,
					transfer_account_id: null,
					deleted: false,
				},
			],
			scheduled_subtransactions: [
				{
					id: "sched-sub-insurance",
					scheduled_transaction_id: "sched-autopay",
					amount: -100_000,
					memo: "Policy",
					category_id: "cat-insurance",
					transfer_account_id: null,
					deleted: false,
				},
				{
					id: "sched-sub-visa",
					scheduled_transaction_id: "sched-autopay",
					amount: -50_000,
					memo: "Card payment",
					category_id: null,
					transfer_account_id: "acc-visa",
					deleted: false,
				},
			],
			months: [{ month: "2026-04-01", deleted: false, categories: [] }],
		});

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.counts).toMatchObject({
			targets: 2,
			targetSnoozes: 1,
			scheduledTransactions: 1,
			tags: 1,
		});
		expect(preview.warnings).toEqual([
			expect.objectContaining({
				code: "ynab_cc_target_snoozes_skipped",
				message: expect.stringContaining("Visa"),
			}),
		]);
		expect(preview.flagTagMappings).toEqual([
			{
				flagColor: "blue",
				flagName: "AutoPay",
				tagName: "AutoPay",
				tagColor: "blue",
				transactionCount: 1,
			},
		]);

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
			name: "Worked Acceptance Committed",
		});

		const accounts = new AccountService(db).list(committed.id);
		const accByName = Object.fromEntries(accounts.map((a) => [a.name, a]));

		const groups = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.budgetId, committed.id))
			.all();
		const categories = db
			.select()
			.from(schema.category)
			.where(
				inArray(
					schema.category.groupId,
					groups.map((g) => g.id),
				),
			)
			.all();
		const catByName = Object.fromEntries(categories.map((c) => [c.name, c]));
		const catNameById = new Map(categories.map((c) => [c.id, c.name]));

		// 1. Visa has cc_payoff_by_date Target; Insurance has valid dated Target with startMonth <= 2026-05
		const targets = new TargetService(db).list(committed.id);
		const targetByName = Object.fromEntries(
			targets.map((t) => [catNameById.get(t.categoryId) ?? "", t]),
		);
		expect(targetByName.Visa).toMatchObject({
			cadence: "custom",
			rolloverBehavior: "cc_payoff_by_date",
			amount: 0,
			targetDate: "2026-09-30",
		});
		expect(targetByName.Insurance).toMatchObject({
			cadence: "custom",
			rolloverBehavior: "have_balance",
			amount: 60_000,
			targetDate: "2026-05-31",
		});
		expect(targetByName.Insurance.startMonth).not.toBeNull();
		expect((targetByName.Insurance.startMonth ?? "") <= "2026-05").toBe(true);

		// 2. Only Insurance is snoozed for 2026-04; Visa's snooze is omitted
		const snoozes = db
			.select()
			.from(schema.targetSnooze)
			.where(
				inArray(
					schema.targetSnooze.categoryId,
					categories.map((c) => c.id),
				),
			)
			.all();
		expect(
			snoozes.map((s) => ({
				category: catNameById.get(s.categoryId),
				month: s.month,
			})),
		).toEqual([{ category: "Insurance", month: "2026-04" }]);

		// 3. One active monthly split Scheduled Transaction (anchorDay: 15) with split transfer to Visa
		const schedules = new ScheduledTransactionService(db).list(committed.id);
		expect(schedules).toHaveLength(1);
		const [sched] = schedules;
		expect(sched).toMatchObject({
			accountId: accByName.Checking.id,
			frequency: "monthly",
			nextDate: "2026-04-15",
			anchorDay: 15,
			autoPost: true,
			status: "active",
			amount: -15_000,
			categoryId: null,
			transferAccountId: null,
		});
		expect(sched.splits).toHaveLength(2);
		expect(
			sched.splits.find((s) => s.categoryId === catByName.Insurance.id),
		).toMatchObject({
			amount: -10_000,
			transferAccountId: null,
		});
		expect(
			sched.splits.find((s) => s.transferAccountId === accByName.Visa.id),
		).toMatchObject({
			amount: -5_000,
			categoryId: null,
			payeeId: null,
		});

		// 4. Single deduplicated blue Tag named "AutoPay" attached to both the regular tx and the scheduled tx
		const tags = db
			.select()
			.from(schema.tag)
			.where(eq(schema.tag.budgetId, committed.id))
			.all();
		expect(tags).toHaveLength(1);
		expect(tags[0]).toMatchObject({ name: "AutoPay", color: "blue" });

		const checkingTxs = new TransactionService(db).list(committed.id, {
			accountId: accByName.Checking.id,
		}).transactions;
		expect(checkingTxs).toHaveLength(1);
		expect(checkingTxs[0].tags.map((t) => t.id)).toEqual([tags[0].id]);
		expect(sched.tags.map((t) => t.id)).toEqual([tags[0].id]);
	});

	it("preserves anchorDay from date_first for end-of-month clamping and twiceAMonth, flags deleted transfer payees as orphaned, and pluralizes CC snooze warnings", async () => {
		stubYnabPlan({
			id: PLAN_ID,
			name: "Schedule Anchor & Deleted Transfer Payee Plan",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-checking",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-visa",
					name: "Visa",
					type: "creditCard",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-amex",
					name: "Amex",
					type: "creditCard",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-deleted",
					name: "Closed Old Savings",
					type: "savings",
					on_budget: true,
					closed: true,
					balance: 0,
					deleted: true,
				},
			],
			category_groups: [
				{
					id: "grp-cc",
					name: "Credit Card Payments",
					hidden: false,
					deleted: false,
				},
			],
			categories: [
				{
					id: "cat-cc-visa",
					category_group_id: "grp-cc",
					name: "Visa",
					hidden: false,
					deleted: false,
					goal_type: "TBD",
					goal_target_month: "2026-09-01",
					goal_snoozed_at: "2026-04-02T10:00:00Z",
				},
				{
					id: "cat-cc-amex",
					category_group_id: "grp-cc",
					name: "Amex",
					hidden: false,
					deleted: false,
					goal_type: "TBD",
					goal_target_month: "2026-10-01",
					goal_snoozed_at: "2026-04-03T10:00:00Z",
				},
			],
			payees: [
				{
					id: "payee-xfer-deleted",
					name: "Old Savings Account",
					transfer_account_id: "acc-deleted",
					deleted: true,
				},
			],
			transactions: [],
			subtransactions: [],
			scheduled_transactions: [
				// End-of-month clamping: created on Jan 31, next occurrence clamped to Feb 28
				{
					id: "sched-eom",
					date_first: "2026-01-31",
					date_next: "2026-02-28",
					frequency: "monthly",
					amount: -100_000,
					memo: "End of month rent",
					account_id: "acc-checking",
					deleted: false,
				},
				// twiceAMonth created on 1st, next occurrence is the 15th -> must stay anchorDay 1 (1st/15th)
				{
					id: "sched-twice-month",
					date_first: "2026-01-01",
					date_next: "2026-04-15",
					frequency: "twiceAMonth",
					amount: 250_000,
					memo: "Semi-monthly paycheck",
					account_id: "acc-checking",
					deleted: false,
				},
				// Drifted monthly schedule: date_next no longer matches date_first day -> falls back to nextDate day
				{
					id: "sched-drifted",
					date_first: "2026-01-10",
					date_next: "2026-04-20",
					frequency: "monthly",
					amount: -50_000,
					memo: "Moved due date",
					account_id: "acc-checking",
					deleted: false,
				},
				// Transfer referenced ONLY via deleted transfer payee (transfer_account_id: null)
				{
					id: "sched-deleted-payee-xfer",
					date_first: "2026-04-10",
					date_next: "2026-04-10",
					frequency: "monthly",
					amount: -75_000,
					memo: "Transfer to deleted savings",
					account_id: "acc-checking",
					payee_id: "payee-xfer-deleted",
					payee_name: "Old Savings Account",
					transfer_account_id: null,
					deleted: false,
				},
			],
			scheduled_subtransactions: [],
			months: [],
		});

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.warnings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					code: "ynab_scheduled_orphaned_transfers_unlinked",
					message: expect.stringContaining(
						"1 Scheduled Transaction transfer target",
					),
				}),
				expect.objectContaining({
					code: "ynab_cc_target_snoozes_skipped",
					message: expect.stringContaining(
						"Omitted Target Snoozes on Credit Card Payment Categories (Visa, Amex)",
					),
				}),
			]),
		);

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
			name: "Anchor & Deleted Payee Committed",
		});

		const schedules = new ScheduledTransactionService(db).list(committed.id);
		const byMemo = Object.fromEntries(schedules.map((s) => [s.memo ?? "", s]));

		expect(byMemo["End of month rent"]).toMatchObject({
			frequency: "monthly",
			nextDate: "2026-02-28",
			anchorDay: 31,
		});
		expect(
			advanceScheduledDate(
				byMemo["End of month rent"].nextDate,
				byMemo["End of month rent"].frequency,
				byMemo["End of month rent"].intervalDays,
				byMemo["End of month rent"].anchorDay,
			),
		).toBe("2026-03-31");

		expect(byMemo["Semi-monthly paycheck"]).toMatchObject({
			frequency: "twice_a_month",
			nextDate: "2026-04-15",
			anchorDay: 1,
		});
		expect(
			advanceScheduledDate(
				byMemo["Semi-monthly paycheck"].nextDate,
				byMemo["Semi-monthly paycheck"].frequency,
				byMemo["Semi-monthly paycheck"].intervalDays,
				byMemo["Semi-monthly paycheck"].anchorDay,
			),
		).toBe("2026-05-01");

		expect(byMemo["Moved due date"]).toMatchObject({
			frequency: "monthly",
			nextDate: "2026-04-20",
			anchorDay: 20,
		});

		expect(byMemo["Transfer to deleted savings"]).toMatchObject({
			transferAccountId: null,
			payeeId: null,
		});
		// Ensure no bogus Payee was synthesized from the deleted transfer payee's name
		const payees = db
			.select()
			.from(schema.payee)
			.where(eq(schema.payee.budgetId, committed.id))
			.all();
		expect(payees).toEqual([]);
	});

	it("imports cross-boundary scheduled transfers without a keepable Category with auto-post off and a warning", async () => {
		stubYnabPlan({
			id: PLAN_ID,
			name: "Cross-boundary Scheduled Transfers",
			currency_format: { iso_code: "USD" },
			accounts: [
				{
					id: "acc-checking",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-savings",
					name: "Savings",
					type: "savings",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-brokerage",
					name: "Brokerage",
					type: "otherAsset",
					on_budget: false,
					closed: false,
					balance: 0,
					deleted: false,
				},
			],
			category_groups: [
				{
					id: "grp-internal",
					name: "Internal Master Category",
					hidden: false,
					deleted: false,
				},
				{ id: "grp-bills", name: "Bills", hidden: false, deleted: false },
			],
			categories: [
				{
					id: "cat-inflow",
					category_group_id: "grp-internal",
					name: "Inflow: Ready to Assign",
					hidden: false,
					deleted: false,
				},
				{
					id: "cat-invest",
					category_group_id: "grp-bills",
					name: "Investing",
					hidden: false,
					deleted: false,
				},
			],
			payees: [],
			transactions: [],
			subtransactions: [],
			scheduled_transactions: [
				{
					id: "sched-inflow-category",
					date_first: "2026-04-10",
					date_next: "2026-04-10",
					frequency: "monthly",
					amount: 100_000,
					memo: "Brokerage in (Inflow category)",
					account_id: "acc-checking",
					category_id: "cat-inflow",
					transfer_account_id: "acc-brokerage",
					deleted: false,
				},
				{
					id: "sched-null-category",
					date_first: "2026-04-11",
					date_next: "2026-04-11",
					frequency: "monthly",
					amount: -100_000,
					memo: "Brokerage out (no category)",
					account_id: "acc-checking",
					category_id: null,
					transfer_account_id: "acc-brokerage",
					deleted: false,
				},
				{
					id: "sched-split",
					date_first: "2026-04-12",
					date_next: "2026-04-12",
					frequency: "monthly",
					amount: -150_000,
					memo: "Split with uncategorized cross-boundary line",
					account_id: "acc-checking",
					category_id: null,
					transfer_account_id: null,
					deleted: false,
				},
				{
					id: "sched-categorized",
					date_first: "2026-04-13",
					date_next: "2026-04-13",
					frequency: "monthly",
					amount: -100_000,
					memo: "Brokerage out (categorized)",
					account_id: "acc-checking",
					category_id: "cat-invest",
					transfer_account_id: "acc-brokerage",
					deleted: false,
				},
				{
					id: "sched-same-side",
					date_first: "2026-04-14",
					date_next: "2026-04-14",
					frequency: "monthly",
					amount: -100_000,
					memo: "Savings transfer",
					account_id: "acc-checking",
					category_id: null,
					transfer_account_id: "acc-savings",
					deleted: false,
				},
			],
			scheduled_subtransactions: [
				{
					id: "sched-split-sub-cross",
					scheduled_transaction_id: "sched-split",
					amount: -100_000,
					memo: "Brokerage line",
					category_id: "cat-inflow",
					transfer_account_id: "acc-brokerage",
					deleted: false,
				},
				{
					id: "sched-split-sub-plain",
					scheduled_transaction_id: "sched-split",
					amount: -50_000,
					memo: "Plain line",
					category_id: "cat-invest",
					transfer_account_id: null,
					deleted: false,
				},
			],
			months: [{ month: "2026-04-01", deleted: false, categories: [] }],
		});

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});
		expect(preview.canCommit).toBe(true);
		const warning = preview.warnings.find(
			(w) => w.code === "ynab_scheduled_transfers_need_category",
		);
		expect(warning?.message).toContain("3 Scheduled Transactions");
		expect(warning?.message).toContain("Brokerage in (Inflow category)");
		expect(warning?.message).toContain("Brokerage out (no category)");
		expect(warning?.message).toContain(
			"Split with uncategorized cross-boundary line",
		);
		expect(warning?.message).not.toContain("(categorized)");
		expect(warning?.message).not.toContain("Savings transfer");

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
			name: "Cross-boundary Scheduled Transfers Committed",
		});
		const schedules = new ScheduledTransactionService(db).list(committed.id);
		const autoPostByMemo = Object.fromEntries(
			schedules.map((s) => [s.memo ?? "", s.autoPost]),
		);
		expect(autoPostByMemo).toEqual({
			"Brokerage in (Inflow category)": false,
			"Brokerage out (no category)": false,
			"Split with uncategorized cross-boundary line": false,
			"Brokerage out (categorized)": true,
			"Savings transfer": true,
		});
	});

	it("warns when unlinked YNAB Credit Card Payment categories (e.g. lineOfCredit) drop goals or snoozes, and converts 0-/3-decimal currencies for targets and scheduled splits", async () => {
		stubYnabPlan({
			id: PLAN_ID,
			name: "Unlinked CC Goal & JPY Plan",
			currency_format: { iso_code: "JPY" },
			accounts: [
				{
					id: "acc-checking",
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
				{
					id: "acc-loc",
					name: "HELOC",
					type: "lineOfCredit",
					on_budget: true,
					closed: false,
					balance: 0,
					deleted: false,
				},
			],
			category_groups: [
				{
					id: "grp-cc",
					name: "Credit Card Payments",
					hidden: false,
					deleted: false,
				},
				{
					id: "grp-bills",
					name: "Bills",
					hidden: false,
					deleted: false,
				},
			],
			categories: [
				{
					id: "cat-loc-cc",
					category_group_id: "grp-cc",
					name: "HELOC",
					hidden: false,
					deleted: false,
					goal_type: "TBD",
					goal_target: 500_000,
					goal_target_month: "2026-10-01",
					goal_snoozed_at: "2026-04-02T10:00:00Z",
				},
				{
					id: "cat-rent",
					category_group_id: "grp-bills",
					name: "Rent",
					hidden: false,
					deleted: false,
					goal_type: "NEED",
					goal_cadence: 13,
					goal_cadence_frequency: 1,
					goal_target: 120_000_000, // 120,000 JPY
					goal_creation_month: "2023-01-01",
					goal_target_month: "2026-12-01",
				},
			],
			payees: [],
			transactions: [],
			subtransactions: [],
			scheduled_transactions: [
				{
					id: "sched-jpy-split",
					date_first: "2026-05-01",
					date_next: "2026-05-01",
					frequency: "monthly",
					amount: -10_000_000, // -10,000 JPY
					memo: "JPY split",
					account_id: "acc-checking",
					deleted: false,
					subtransactions: [
						{
							id: "sched-jpy-sub-1",
							scheduled_transaction_id: "sched-jpy-split",
							amount: -3_333_333,
							category_id: "cat-rent",
							deleted: false,
						},
						{
							id: "sched-jpy-sub-2",
							scheduled_transaction_id: "sched-jpy-split",
							amount: -3_333_334,
							category_id: "cat-rent",
							deleted: false,
						},
						{
							id: "sched-jpy-sub-3",
							scheduled_transaction_id: "sched-jpy-split",
							amount: -3_333_333,
							category_id: "cat-rent",
							deleted: false,
						},
					],
				},
			],
			scheduled_subtransactions: [],
			months: [],
		});

		const preview = await service.preview({
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.counts).toMatchObject({
			targets: 1,
			targetSnoozes: 0,
			scheduledTransactions: 1,
		});
		expect(preview.warnings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					code: "ynab_targets_skipped",
					message: expect.stringContaining("HELOC"),
				}),
				expect.objectContaining({
					code: "ynab_cc_target_snoozes_skipped",
					message: expect.stringContaining("HELOC"),
				}),
			]),
		);

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabApi: { accessToken: SECRET_PAT, planId: PLAN_ID },
			name: "JPY Targets & Schedules",
		});

		const [target] = new TargetService(db).list(committed.id);
		expect(target).toMatchObject({
			cadence: "yearly",
			amount: 120_000,
			startMonth: "2026-01",
			targetDate: "2026-12-31",
		});

		const [schedule] = new ScheduledTransactionService(db).list(committed.id);
		expect(schedule.amount).toBe(-10_000);
		expect(schedule.splits.reduce((sum, s) => sum + s.amount, 0)).toBe(-10_000);
	});
});
