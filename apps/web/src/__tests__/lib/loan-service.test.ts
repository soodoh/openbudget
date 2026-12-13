import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { LOAN_ACCOUNT_TYPES } from "@/lib/contracts/common";
import { createVault } from "@/lib/crypto/vault";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { LoanService } from "@/lib/services/loan-service";
import { TargetService } from "@/lib/services/target-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { testConfig } from "../test-config";
import { createTestDb } from "../test-utils";
import { fakeProvider, providerAccount } from "./bank-sync/fake-provider";

vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

type Db = ReturnType<typeof createTestDb>;

describe("LoanService, Sync-Aware Interest, Zero-Based Bridge, and Fresh Start", () => {
	let db: Db;
	let userId: string;
	let zbBudgetId: string;
	let forecastBudgetId: string;

	beforeEach(() => {
		db = createTestDb();
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Owner",
				email: "owner@example.com",
				emailVerified: true,
			})
			.run();

		const budgetService = new BudgetService(db);
		zbBudgetId = budgetService.create(userId, {
			name: "ZB Household",
			mode: "zero_based",
			currency: "USD",
			timezone: "UTC",
		}).id;
		forecastBudgetId = budgetService.create(userId, {
			name: "Forecast Household",
			mode: "forecast",
			currency: "USD",
			timezone: "UTC",
		}).id;
	});

	it("creates and updates all 6 off-budget Loan Account subtypes, enforces RBAC, and supports Credit Card APR/minimum metadata", () => {
		const loanService = new LoanService(db);
		const accountService = new AccountService(db);

		for (const [idx, subtype] of LOAN_ACCOUNT_TYPES.entries()) {
			const created = loanService.createLoanAccount(
				zbBudgetId,
				{
					name: `Loan ${subtype}`,
					type: subtype,
					principalBalance: 1_000_000 + idx * 100_000,
					openingDate: "2026-05-01",
					aprBasisPoints: 500 + idx * 50,
					minimumPayment: 25_000 + idx * 2_000,
					monthlyEscrowFees: subtype === "loan_mortgage" ? 40_000 : 0,
					paymentDueDay: (idx % 28) + 1,
				},
				"owner",
			);
			expect(created.type).toBe(subtype);
			expect(created.workingBalance).toBe(-(1_000_000 + idx * 100_000));
			expect(created.principalBalance).toBe(1_000_000 + idx * 100_000);
			expect(created.profile.autoInterestEnabled).toBe(true);
		}

		// AccountService refuses onBudget: true for Loan Account subtypes
		expect(() =>
			accountService.create(
				zbBudgetId,
				{
					name: "Invalid On-Budget Loan",
					type: "loan_auto",
					onBudget: true,
				},
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 422 }));

		// Editor can switch loan subtype and edit profile terms even with transaction history
		const overview = loanService.getOverview(zbBudgetId);
		expect(overview.loans).toHaveLength(6);
		const firstLoan = overview.loans[0];
		const updated = loanService.updateLoanAccount(
			zbBudgetId,
			firstLoan.accountId,
			{
				type: "loan_other_debt",
				aprBasisPoints: 725,
				minimumPayment: 32_000,
				monthlyEscrowFees: 5_000,
				paymentDueDay: 20,
			},
			"editor",
		);
		expect(updated.type).toBe("loan_other_debt");
		expect(updated.profile.aprBasisPoints).toBe(725);
		expect(updated.profile.minimumPayment).toBe(32_000);
		expect(updated.profile.monthlyEscrowFees).toBe(5_000);
		expect(updated.profile.paymentDueDay).toBe(20);

		// Viewer is strictly read-only on all mutations
		expect(() =>
			loanService.createLoanAccount(
				zbBudgetId,
				{
					name: "Blocked",
					type: "loan_personal",
					principalBalance: 100_000,
					aprBasisPoints: 800,
					minimumPayment: 5_000,
				},
				"viewer",
			),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			loanService.updateLoanAccount(
				zbBudgetId,
				firstLoan.accountId,
				{ autoInterestEnabled: false },
				"viewer",
			),
		).toThrow(expect.objectContaining({ status: 403 }));

		// Credit Card Budget Account stores optional APR and minimum payment metadata
		const card = accountService.create(
			zbBudgetId,
			{
				name: "Sapphire Preferred",
				type: "credit_card",
				openingBalance: -640_000,
				openingDate: "2026-05-01",
				aprBasisPoints: 2299,
				minimumPayment: 18_500,
				paymentDueDay: 25,
			},
			"owner",
		);
		expect(card.aprBasisPoints).toBe(2299);
		expect(card.minimumPayment).toBe(18_500);
		expect(card.paymentDueDay).toBe(25);

		const updatedCard = loanService.updateCreditCardTerms(
			zbBudgetId,
			card.id,
			{ aprBasisPoints: 1999, minimumPayment: 15_000 },
			"editor",
		);
		expect(updatedCard.aprBasisPoints).toBe(1999);
		expect(updatedCard.minimumPayment).toBe(15_000);
		expect(updatedCard.isCarryingBalance).toBe(true);
		expect(updatedCard.principalBalance).toBe(640_000);
	});

	it("auto-posts editable monthly interest and flat escrow on the billing cycle when autoInterestEnabled is true", () => {
		const loanService = new LoanService(db);
		const txService = new TransactionService(db);
		const acctService = new AccountService(db);
		const catService = new CategoryService(db);

		const checking = acctService.create(
			zbBudgetId,
			{
				name: "Checking",
				type: "checking",
				openingBalance: 1_000_000,
				openingDate: "2026-05-01",
			},
			"owner",
		);
		const group = catService.createGroup(zbBudgetId, { name: "Debt" });
		const mortgageCat = catService.createCategory(zbBudgetId, group.id, {
			name: "Mortgage Payment",
		});

		// $284,500 mortgage @ 6.25% APR, $2,180 min including $420 escrow, due day 15
		const mortgage = loanService.createLoanAccount(
			zbBudgetId,
			{
				name: "Home Mortgage",
				type: "loan_mortgage",
				principalBalance: 28_450_000,
				openingDate: "2026-05-01",
				aprBasisPoints: 625,
				minimumPayment: 218_000,
				monthlyEscrowFees: 42_000,
				paymentDueDay: 15,
				pairedCategoryId: mortgageCat.id,
			},
			"owner",
		);

		// Before due day (May 14, 2026): nothing posted yet
		loanService.catchUpMonthlyInterest(
			zbBudgetId,
			new Date("2026-05-14T12:00:00Z"),
		);
		expect(
			txService.list(zbBudgetId, { accountId: mortgage.accountId })
				.transactions,
		).toHaveLength(1); // opening balance only

		// On due day (May 15, 2026): posts -(148_177 interest + 42_000 escrow) = -190_177
		loanService.catchUpMonthlyInterest(
			zbBudgetId,
			new Date("2026-05-15T12:00:00Z"),
		);
		const mayTxs = txService.list(zbBudgetId, {
			accountId: mortgage.accountId,
		}).transactions;
		expect(mayTxs).toHaveLength(2);
		const interestTx = mayTxs.find((t) => t.entryKind === "normal");
		expect(interestTx).toBeDefined();
		expect(interestTx?.date).toBe("2026-05-15");
		expect(interestTx?.amount).toBe(-190_177);
		expect(interestTx?.reviewStatus).toBe("needs_review");

		// Re-running in May is idempotent
		loanService.catchUpMonthlyInterest(
			zbBudgetId,
			new Date("2026-05-28T12:00:00Z"),
		);
		expect(
			txService.list(zbBudgetId, { accountId: mortgage.accountId })
				.transactions,
		).toHaveLength(2);

		// Make $2,180.00 payment transfer from Checking to Mortgage categorized to paired Category
		txService.create(
			zbBudgetId,
			{
				accountId: checking.id,
				transferAccountId: mortgage.accountId,
				categoryId: mortgageCat.id,
				date: "2026-05-15",
				amount: -218_000,
			},
			"owner",
		);

		// Mortgage principal now tracks exact Month 1 amortization ending balance: -28,422,177!
		const refreshed = loanService.getOverview(
			zbBudgetId,
			new Date("2026-05-28T12:00:00Z"),
		).loans[0];
		expect(refreshed.workingBalance).toBe(-28_422_177);
		expect(refreshed.principalBalance).toBe(28_422_177);
		expect(refreshed.profile.lastInterestPostedMonth).toBe("2026-05");

		// User can edit the auto-posted interest transaction in the register freely
		if (!interestTx) throw new Error("Missing interestTx");
		const edited = txService.update(
			zbBudgetId,
			interestTx.id,
			{ amount: -190_200, reviewStatus: "reviewed" },
			"owner",
		);
		expect(edited.amount).toBe(-190_200);
	});

	it("defaults autoInterestEnabled = false for Balance Only synced loans and supports inline override toggle", async () => {
		const loanService = new LoanService(db);
		const vault = createVault({
			key: "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=",
		});
		const bank = fakeProvider({
			accounts: [
				providerAccount({
					externalAccountId: "ext-loan-1",
					name: "Rocket Mortgage",
					institution: "Rocket",
					currency: "USD",
					balance: -25_000_000,
					balanceDate: "2026-05-01",
				}),
			],
		});
		const connectionId = generateId();
		db.insert(schema.bankConnection)
			.values({
				id: connectionId,
				budgetId: zbBudgetId,
				provider: "simplefin",
				displayName: "SimpleFIN",
				encryptedCredentials: vault.seal("https://u:p@bridge.example.com/sf"),
				externalAccounts: bank.state.accounts.map((a) => ({
					externalAccountId: a.externalAccountId,
					name: a.name,
					institution: a.institution,
					currency: a.currency,
					balance: a.balance,
					balanceDate: a.balanceDate,
				})),
			})
			.run();
		const linkService = new BankAccountLinkService(db, {
			vault: () => vault,
			resolveProvider: () => bank.provider,
			now: () => new Date("2026-05-10T12:00:00Z"),
		});

		// Create manual loan (autoInterestEnabled defaults true)
		const loan = loanService.createLoanAccount(
			zbBudgetId,
			{
				name: "Rocket Mortgage",
				type: "loan_mortgage",
				principalBalance: 25_000_000,
				openingDate: "2026-05-01",
				aprBasisPoints: 650,
				minimumPayment: 180_000,
				paymentDueDay: 15,
			},
			"owner",
		);
		expect(loan.profile.autoInterestEnabled).toBe(true);

		// Link loan to Bank Connection in Balance Only mode -> autoInterestEnabled defaults to false!
		await linkService.link(zbBudgetId, connectionId, "owner", {
			links: [
				{
					externalAccountId: "ext-loan-1",
					target: { kind: "existing", accountId: loan.accountId },
					syncMode: "balance_only",
				},
			],
		});

		const afterLink = loanService.getOverview(
			zbBudgetId,
			new Date("2026-05-10T12:00:00Z"),
		).loans[0];
		expect(afterLink.syncMode).toBe("balance_only");
		expect(afterLink.profile.autoInterestEnabled).toBe(false);

		// Does not post interest on May 15 while false
		loanService.catchUpMonthlyInterest(
			zbBudgetId,
			new Date("2026-05-16T12:00:00Z"),
		);
		expect(
			db
				.select()
				.from(schema.transaction)
				.where(eq(schema.transaction.accountId, loan.accountId))
				.all()
				.filter((t) => t.entryKind === "normal"),
		).toHaveLength(0);

		// Inline override toggle enables autoInterestEnabled = true even on Balance Only
		const overridden = loanService.updateLoanAccount(
			zbBudgetId,
			loan.accountId,
			{ autoInterestEnabled: true },
			"owner",
		);
		expect(overridden.profile.autoInterestEnabled).toBe(true);
	});

	it("pairs a Loan Account 1:1 with an expense Category + synced Monthly Debt Payment Target in Zero-Based Mode and rejects pairing in Forecast Mode", () => {
		const loanService = new LoanService(db);
		const catService = new CategoryService(db);
		const targetService = new TargetService(db);
		const gridService = new BudgetGridService(db);

		const group = catService.createGroup(zbBudgetId, { name: "Debt Payments" });

		// Create loan and auto-create paired expense category + Monthly Debt Payment Target
		const loan = loanService.createLoanAccount(
			zbBudgetId,
			{
				name: "Honda Auto Loan",
				type: "loan_auto",
				principalBalance: 1_850_000,
				openingDate: "2026-05-01",
				aprBasisPoints: 610,
				minimumPayment: 44_000,
				paymentDueDay: 15,
				createPairedCategory: {
					groupId: group.id,
					name: "Honda Auto Payment",
				},
				targetAmount: 50_000, // >= 44_000 minimumPayment
			},
			"owner",
		);

		expect(loan.profile.pairedCategoryId).toEqual(expect.any(String));
		expect(loan.profile.pairedCategoryName).toBe("Honda Auto Payment");
		expect(loan.profile.pairedTargetAmount).toBe(50_000);

		// Grid reflects the synced Monthly Debt Payment Target ($500 needed in May)
		const grid = gridService.getGridData(zbBudgetId, "2026-05");
		const debtGroup = grid.groups.find((g) => g.id === group.id);
		const pairedCat = debtGroup?.categories.find(
			(c) => c.id === loan.profile.pairedCategoryId,
		);
		expect(pairedCat?.plan.needed).toBe(50_000);
		expect(pairedCat?.plan.target?.cadence).toBe("monthly");

		// TargetService guards against setting paired category Target below minimumPayment
		if (!loan.profile.pairedCategoryId) throw new Error("Expected paired id");
		expect(() =>
			targetService.upsert(
				zbBudgetId,
				loan.profile.pairedCategoryId as string,
				{
					cadence: "monthly",
					rolloverBehavior: "set_aside",
					amount: 30_000, // < 44_000 minimumPayment!
				},
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 422 }));

		// Raising loan minimumPayment above current Target automatically bumps synced Target
		const bumped = loanService.updateLoanAccount(
			zbBudgetId,
			loan.accountId,
			{ minimumPayment: 55_000 },
			"owner",
		);
		expect(bumped.profile.pairedTargetAmount).toBe(55_000);

		// Another loan cannot steal the same 1:1 paired category
		expect(() =>
			loanService.createLoanAccount(
				zbBudgetId,
				{
					name: "Second Loan",
					type: "loan_personal",
					principalBalance: 500_000,
					aprBasisPoints: 900,
					minimumPayment: 15_000,
					pairedCategoryId: loan.profile.pairedCategoryId,
				},
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 409 }));

		// Forecast Mode strictly rejects pairedCategoryId (422 per ADR-0005)
		const forecastGroup = catService.createGroup(forecastBudgetId, {
			name: "Bills",
		});
		const forecastCat = catService.createCategory(
			forecastBudgetId,
			forecastGroup.id,
			{ name: "Auto" },
		);
		expect(() =>
			loanService.createLoanAccount(
				forecastBudgetId,
				{
					name: "Forecast Loan",
					type: "loan_auto",
					principalBalance: 1_000_000,
					aprBasisPoints: 500,
					minimumPayment: 20_000,
					pairedCategoryId: forecastCat.id,
				},
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 422 }));
	});

	it("carries over open Loan Accounts in Fresh Start (preserving paired Category & Target in ZB->ZB and dropping paired Target in ZB->F)", () => {
		const loanService = new LoanService(db);
		const catService = new CategoryService(db);
		const acctService = new AccountService(db);
		const txService = new TransactionService(db);
		const budgetService = new BudgetService(db);

		const checking = acctService.create(
			zbBudgetId,
			{
				name: "Checking",
				type: "checking",
				openingBalance: 500_000,
				openingDate: "2026-05-01",
			},
			"owner",
		);
		acctService.create(
			zbBudgetId,
			{
				name: "Carrying Visa",
				type: "credit_card",
				openingBalance: -420_000,
				openingDate: "2026-05-01",
				aprBasisPoints: 2199,
				minimumPayment: 12_500,
				paymentDueDay: 18,
			},
			"owner",
		);
		const group = catService.createGroup(zbBudgetId, { name: "Debt" });

		const openLoan = loanService.createLoanAccount(
			zbBudgetId,
			{
				name: "Student Loan",
				type: "loan_student",
				principalBalance: 320_000,
				openingDate: "2026-05-01",
				aprBasisPoints: 450,
				minimumPayment: 11_000,
				monthlyEscrowFees: 0,
				paymentDueDay: 22,
				createPairedCategory: {
					groupId: group.id,
					name: "Student Loan Payment",
				},
				targetAmount: 15_000,
			},
			"owner",
		);

		const closedLoan = loanService.createLoanAccount(
			zbBudgetId,
			{
				name: "Paid Off Medical",
				type: "loan_medical",
				principalBalance: 0,
				openingDate: "2026-05-01",
				aprBasisPoints: 0,
				minimumPayment: 5_000,
			},
			"owner",
		);
		loanService.updateLoanAccount(
			zbBudgetId,
			closedLoan.accountId,
			{ closed: true },
			"owner",
		);

		// Pay down $200 on Student Loan so current principal is $3,000 (-300_000)
		txService.create(
			zbBudgetId,
			{
				accountId: checking.id,
				transferAccountId: openLoan.accountId,
				categoryId: openLoan.profile.pairedCategoryId,
				date: "2026-05-10",
				amount: -20_000,
			},
			"owner",
		);

		// 1. Same-mode ZB -> ZB Fresh Start preserves paired Category & Target
		const zbClone = budgetService.freshStart(userId, zbBudgetId, {
			name: "ZB Fresh Start",
			month: "2026-06",
			mode: "zero_based",
		});
		const zbCloneOverview = loanService.getOverview(zbClone.id);
		expect(zbCloneOverview.loans).toHaveLength(1);
		expect(zbCloneOverview.loans[0]).toMatchObject({
			name: "Student Loan",
			type: "loan_student",
			workingBalance: -300_000,
			principalBalance: 300_000,
			profile: {
				aprBasisPoints: 450,
				minimumPayment: 11_000,
				monthlyEscrowFees: 0,
				paymentDueDay: 22,
				pairedCategoryName: "Student Loan Payment",
				pairedTargetAmount: 15_000,
			},
		});
		expect(zbCloneOverview.creditCards[0]).toMatchObject({
			name: "Carrying Visa",
			principalBalance: 420_000,
			aprBasisPoints: 2199,
			minimumPayment: 12_500,
			paymentDueDay: 18,
		});

		// 2. Cross-mode ZB -> F Fresh Start carries Loan Account + profile, drops paired Target & pairedCategoryId
		const forecastClone = budgetService.freshStart(userId, zbBudgetId, {
			name: "Forecast Fresh Start",
			month: "2026-06",
			mode: "forecast",
		});
		const forecastCloneOverview = loanService.getOverview(forecastClone.id);
		expect(forecastCloneOverview.loans).toHaveLength(1);
		expect(forecastCloneOverview.loans[0]).toMatchObject({
			name: "Student Loan",
			type: "loan_student",
			workingBalance: -300_000,
			principalBalance: 300_000,
			profile: {
				aprBasisPoints: 450,
				minimumPayment: 11_000,
				paymentDueDay: 22,
				pairedCategoryId: null,
				pairedCategoryName: null,
				pairedTargetAmount: null,
			},
		});
		expect(new TargetService(db).list(forecastClone.id)).toEqual([]);
	});
});
