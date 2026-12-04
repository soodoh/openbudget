/**
 * THROWAWAY PROTOTYPE DATA & SIMULATION ENGINE — do not merge to main.
 * Models Forecast Mode Goals (Save Up many-to-many Fund Allocations, Spend from Goal,
 * Pay Down Goals & Double-Count Guard) plus the shared Loan Planner (single-loan
 * amortization + extra monthly / lump-sum / target-date solver and multi-debt
 * Avalanche vs. Snowball payoff simulator).
 */
import { useCallback, useMemo, useState } from "react";

export type BudgetMode = "forecast" | "zero-based";
export type MemberRole = "owner" | "viewer";
export type GoalStatus = "ahead" | "on-track" | "at-risk";
export type SyncMode = "balance-only" | "transactions-and-balance" | "manual";
export type DebtKind =
	| "Mortgage"
	| "Auto Loan"
	| "Student Loan"
	| "Personal Loan"
	| "Credit Card";
export type LiabilityTrackingMode =
	| "pay-down-goal"
	| "expense-category"
	| "both-conflict"
	| "unplanned";

export interface FundingAccount {
	id: string;
	name: string;
	kind: "Checking" | "Savings" | "Investment (Holdings)";
	institution: string;
	balanceMinor: number;
	apyLabel?: string;
}

export interface FundAllocation {
	accountId: string;
	amountMinor: number;
	fullBalance: boolean;
}

export interface SaveUpGoal {
	id: string;
	name: string;
	icon: "shield" | "plane" | "home";
	accentColor: "emerald" | "sky" | "violet";
	targetMinor: number;
	targetMonthOffset: number; // months from May 2026
	monthlyPlannedMinor: number;
	annualGrowthRateBps: number; // e.g. 420 = 4.20%
	allocations: FundAllocation[];
}

export interface PayDownGoal {
	id: string;
	name: string;
	accentColor: "amber" | "rose" | "indigo";
	debtIds: string[];
	monthlyPlannedMinor: number;
}

export interface GoalTransaction {
	id: string;
	date: string;
	payee: string;
	accountName: string;
	isCreditCard: boolean;
	categoryName: string;
	amountMinor: number; // negative = outflow, positive = inflow
	linkedGoalId: string | null;
	linkType: "spend-from-goal" | "contribution" | "none";
	memo?: string;
}

export interface DebtAccount {
	id: string;
	name: string;
	kind: DebtKind;
	isCreditCard: boolean;
	institution: string;
	balanceMinor: number;
	aprBps: number; // e.g., 625 = 6.25%
	minPaymentMinor: number;
	escrowMinor: number; // deducted before principal/interest math
	dueDay: number;
	syncMode: SyncMode;
	autoPostInterest: boolean;
	trackingMode: LiabilityTrackingMode;
	expenseCategoryName?: string;
	expenseCategoryPlannedMinor: number;
	pairedZeroBasedCategory: string;
	color: string;
}

export interface SingleLoanSimParams {
	debtId: string;
	mode: "extra-payment" | "target-date";
	extraMonthlyMinor: number;
	lumpSumMinor: number;
	lumpSumMonth: number; // 1 = next month
	targetMonths: number;
}

export interface MultiDebtSimParams {
	includedDebtIds: string[];
	extraMonthlyBudgetMinor: number;
	lumpSumMinor: number;
	highlightedStrategy: "avalanche" | "snowball";
}

export interface GoalsPrototypeState {
	currency: string;
	budgetMode: BudgetMode;
	role: MemberRole;
	hideAmounts: boolean;
	expectedIncomeMinor: number;
	basePlannedExpensesMinor: number; // excluding liabilities tracked via expense category
	baseMonthlyActualSpendingMinor: number; // before Spend-from-Goal exclusions
	fundingAccounts: FundingAccount[];
	saveUpGoals: SaveUpGoal[];
	payDownGoals: PayDownGoal[];
	transactions: GoalTransaction[];
	debts: DebtAccount[];
	singleLoanSim: SingleLoanSimParams;
	multiDebtSim: MultiDebtSimParams;
	lastActionNote: string;
}

export const BASE_YEAR = 2026;
export const BASE_MONTH_INDEX = 4; // May 2026 (0-indexed)

export function formatMonthOffset(offsetMonths: number): string {
	const totalMonths =
		BASE_YEAR * 12 + BASE_MONTH_INDEX + Math.max(0, offsetMonths);
	const year = Math.floor(totalMonths / 12);
	const month = totalMonths % 12;
	const names = [
		"Jan",
		"Feb",
		"Mar",
		"Apr",
		"May",
		"Jun",
		"Jul",
		"Aug",
		"Sep",
		"Oct",
		"Nov",
		"Dec",
	];
	return `${names[month]} ${year}`;
}

export function formatDurationMonths(months: number): string {
	if (months <= 0) return "Paid off";
	const years = Math.floor(months / 12);
	const rem = months % 12;
	if (years === 0) return `${rem} mo`;
	if (rem === 0) return `${years} yr`;
	return `${years} yr ${rem} mo`;
}

export function formatApr(bps: number): string {
	return `${(bps / 100).toFixed(2)}%`;
}

export function createInitialGoalsPrototypeState(): GoalsPrototypeState {
	return {
		currency: "USD",
		budgetMode: "forecast",
		role: "owner",
		hideAmounts: false,
		expectedIncomeMinor: 1020000, // $10,200/mo
		basePlannedExpensesMinor: 467000, // $4,670/mo non-debt categories
		baseMonthlyActualSpendingMinor: 589000, // $5,890/mo gross spending before Spend from Goal exclusion
		fundingAccounts: [
			{
				id: "acct-hys",
				name: "High-Yield Savings",
				kind: "Savings",
				institution: "Ally Bank",
				balanceMinor: 1850000, // $18,500
				apyLabel: "4.20% APY",
			},
			{
				id: "acct-chk",
				name: "Joint Checking",
				kind: "Checking",
				institution: "Chase",
				balanceMinor: 640000, // $6,400
			},
			{
				id: "acct-brk",
				name: "Vanguard Brokerage",
				kind: "Investment (Holdings)",
				institution: "Vanguard",
				balanceMinor: 1420000, // $14,200
				apyLabel: "Est. 6.5% growth",
			},
		],
		saveUpGoals: [
			{
				id: "goal-ef",
				name: "Emergency Fund",
				icon: "shield",
				accentColor: "emerald",
				targetMinor: 2000000, // $20,000
				targetMonthOffset: 7, // Dec 2026
				monthlyPlannedMinor: 65000, // $650/mo
				annualGrowthRateBps: 420,
				allocations: [
					{ accountId: "acct-hys", amountMinor: 1200000, fullBalance: false },
					{ accountId: "acct-chk", amountMinor: 240000, fullBalance: false },
				],
			},
			{
				id: "goal-japan",
				name: "Japan Trip 2027",
				icon: "plane",
				accentColor: "sky",
				targetMinor: 800000, // $8,000
				targetMonthOffset: 11, // Apr 2027
				monthlyPlannedMinor: 35000, // $350/mo (slightly At Risk after $1,420 flight spend!)
				annualGrowthRateBps: 0,
				allocations: [
					{ accountId: "acct-hys", amountMinor: 450000, fullBalance: false },
				],
			},
			{
				id: "goal-remodel",
				name: "Home Remodel Reserve",
				icon: "home",
				accentColor: "violet",
				targetMinor: 3500000, // $35,000
				targetMonthOffset: 29, // Oct 2028
				monthlyPlannedMinor: 50000, // $500/mo
				annualGrowthRateBps: 650,
				allocations: [
					// Intentionally $2,800 on HYS: 12,000 + 4,500 + 2,800 = $19,300 vs $18,500 ($800 over-allocated!)
					{ accountId: "acct-hys", amountMinor: 280000, fullBalance: false },
					{ accountId: "acct-brk", amountMinor: 1420000, fullBalance: true },
				],
			},
		],
		payDownGoals: [
			{
				id: "goal-cc-freedom",
				name: "Credit Card Freedom",
				accentColor: "rose",
				debtIds: ["debt-sapphire"],
				monthlyPlannedMinor: 45000, // $450/mo (min $185)
			},
			{
				id: "goal-auto",
				name: "CR-V Auto Payoff",
				accentColor: "amber",
				debtIds: ["debt-auto"],
				monthlyPlannedMinor: 54000, // $540/mo (min $440)
			},
		],
		transactions: [
			{
				id: "tx-1",
				date: "May 14, 2026",
				payee: "ANA Airlines — Tokyo Flights",
				accountName: "Sapphire Preferred",
				isCreditCard: true,
				categoryName: "Travel",
				amountMinor: -142000,
				linkedGoalId: "goal-japan",
				linkType: "spend-from-goal",
				memo: "Booked round-trip seats; reimburse card from High-Yield Savings",
			},
			{
				id: "tx-2",
				date: "May 16, 2026",
				payee: "Kyoto Ryokan Deposit",
				accountName: "Sapphire Preferred",
				isCreditCard: true,
				categoryName: "Travel",
				amountMinor: -68000,
				linkedGoalId: null,
				linkType: "none",
				memo: "Currently inflating May Actual Travel spend — link as Spend from Goal",
			},
			{
				id: "tx-3",
				date: "May 12, 2026",
				payee: "Home Depot — Kitchen Samples",
				accountName: "Joint Checking",
				isCreditCard: false,
				categoryName: "Home Improvement",
				amountMinor: -34000,
				linkedGoalId: null,
				linkType: "none",
				memo: "Optional Spend from Goal candidate for Home Remodel Reserve",
			},
			{
				id: "tx-4",
				date: "May 10, 2026",
				payee: "Auto-Transfer to High-Yield Savings",
				accountName: "High-Yield Savings",
				isCreditCard: false,
				categoryName: "Transfer",
				amountMinor: 65000,
				linkedGoalId: "goal-ef",
				linkType: "contribution",
				memo: "Monthly Emergency Fund contribution",
			},
			{
				id: "tx-5",
				date: "May 08, 2026",
				payee: "Tax Refund Bonus Deposit",
				accountName: "High-Yield Savings",
				isCreditCard: false,
				categoryName: "Income",
				amountMinor: 50000,
				linkedGoalId: null,
				linkType: "none",
				memo: "Unlinked inflow — can credit toward Japan Trip 2027",
			},
		],
		debts: [
			{
				id: "debt-sapphire",
				name: "Sapphire Preferred",
				kind: "Credit Card",
				isCreditCard: true,
				institution: "Chase",
				balanceMinor: 640000, // $6,400 @ 22.99% — Avalanche #1
				aprBps: 2299,
				minPaymentMinor: 18500, // $185/mo
				escrowMinor: 0,
				dueDay: 25,
				syncMode: "transactions-and-balance",
				autoPostInterest: false,
				trackingMode: "pay-down-goal",
				expenseCategoryName: "Credit Card Paydown",
				expenseCategoryPlannedMinor: 0,
				pairedZeroBasedCategory: "Sapphire Preferred Payment",
				color: "#e11d48",
			},
			{
				id: "debt-personal",
				name: "SoFi Personal Loan",
				kind: "Personal Loan",
				isCreditCard: false,
				institution: "SoFi",
				balanceMinor: 980000, // $9,800 @ 13.40% — Avalanche #2
				aprBps: 1340,
				minPaymentMinor: 26500, // $265/mo
				escrowMinor: 0,
				dueDay: 18,
				syncMode: "manual",
				autoPostInterest: true,
				trackingMode: "unplanned",
				expenseCategoryName: "Personal Loan Payment",
				expenseCategoryPlannedMinor: 0,
				pairedZeroBasedCategory: "SoFi Personal Loan",
				color: "#7c3aed",
			},
			{
				id: "debt-auto",
				name: "Honda CR-V Auto Loan",
				kind: "Auto Loan",
				isCreditCard: false,
				institution: "Honda Financial",
				balanceMinor: 1850000, // $18,500 @ 6.10% — Avalanche #3
				aprBps: 610,
				minPaymentMinor: 44000, // $440/mo
				escrowMinor: 0,
				dueDay: 15,
				syncMode: "manual",
				autoPostInterest: true,
				trackingMode: "pay-down-goal",
				expenseCategoryName: "Auto Loan Payment",
				expenseCategoryPlannedMinor: 0,
				pairedZeroBasedCategory: "Auto Loan (Honda CR-V)",
				color: "#d97706",
			},
			{
				id: "debt-student",
				name: "Federal Student Loan",
				kind: "Student Loan",
				isCreditCard: false,
				institution: "Aidvantage",
				balanceMinor: 320000, // $3,200 @ 4.50% — Snowball #1, Avalanche #4!
				aprBps: 450,
				minPaymentMinor: 11000, // $110/mo
				escrowMinor: 0,
				dueDay: 22,
				syncMode: "transactions-and-balance",
				autoPostInterest: true,
				trackingMode: "unplanned",
				expenseCategoryName: "Student Loan Payment",
				expenseCategoryPlannedMinor: 0,
				pairedZeroBasedCategory: "Federal Student Loan",
				color: "#0284c7",
			},
			{
				id: "debt-mortgage",
				name: "Home Mortgage",
				kind: "Mortgage",
				isCreditCard: false,
				institution: "Rocket Mortgage",
				balanceMinor: 28450000, // $284,500 @ 6.25%
				aprBps: 625,
				minPaymentMinor: 218000, // $2,180/mo including $420 escrow
				escrowMinor: 42000, // $420/mo flat escrow/fees
				dueDay: 1,
				syncMode: "balance-only",
				autoPostInterest: false, // Balance Only default: OFF so it never fights synced principal
				trackingMode: "expense-category",
				expenseCategoryName: "Mortgage & Housing",
				expenseCategoryPlannedMinor: 218000,
				pairedZeroBasedCategory: "Mortgage Payment",
				color: "#059669",
			},
		],
		singleLoanSim: {
			debtId: "debt-auto",
			mode: "extra-payment",
			extraMonthlyMinor: 15000, // +$150/mo
			lumpSumMinor: 100000, // $1,000 one-time
			lumpSumMonth: 1,
			targetMonths: 30,
		},
		multiDebtSim: {
			// Default consumer debts (Mortgage excluded by default so payoff curve scale is crisp; 1-click toggle adds it)
			includedDebtIds: [
				"debt-sapphire",
				"debt-personal",
				"debt-auto",
				"debt-student",
			],
			extraMonthlyBudgetMinor: 40000, // +$400/mo above minimums
			lumpSumMinor: 0,
			highlightedStrategy: "avalanche",
		},
		lastActionNote:
			"Loaded demo household: High-Yield Savings starts $800 over-allocated and Kyoto Ryokan ($680) is unlinked.",
	};
}

// ---------------------------------------------------------------------------
// Goals & Allocation Computation
// ---------------------------------------------------------------------------

export interface ComputedAccountAllocation {
	account: FundingAccount;
	allocatedTotalMinor: number;
	unallocatedMinor: number; // negative if over-allocated
	overAllocatedMinor: number; // positive overflow if over-allocated
	slices: Array<{
		goalId: string;
		goalName: string;
		accentColor: SaveUpGoal["accentColor"];
		amountMinor: number;
		fullBalance: boolean;
		sharePct: number;
	}>;
}

export interface ComputedSaveUpGoal {
	goal: SaveUpGoal;
	allocatedMinor: number;
	spendFromGoalMinor: number;
	contributionsLinkedMinor: number;
	netFundedMinor: number;
	remainingToTargetMinor: number;
	progressPct: number;
	projectedAtTargetMinor: number;
	status: GoalStatus;
	monthsRemaining: number;
	requiredMonthlyToHitTargetMinor: number;
	hasOverAllocatedAccount: boolean;
	projectionCurve: Array<{
		monthOffset: number;
		label: string;
		balanceMinor: number;
	}>;
}

export interface ComputedPayDownGoal {
	goal: PayDownGoal;
	debts: DebtAccount[];
	totalBalanceMinor: number;
	totalMinPaymentMinor: number;
	isBelowMinimum: boolean;
	projectedMonths: number;
	projectedPayoffLabel: string;
	projectedTotalInterestMinor: number;
	hasDoubleCountConflict: boolean;
	conflictingDebtNames: string[];
}

export interface ComputedGoalsView {
	accountAllocations: ComputedAccountAllocation[];
	overAllocatedAccounts: ComputedAccountAllocation[];
	saveUpGoals: ComputedSaveUpGoal[];
	payDownGoals: ComputedPayDownGoal[];
	doubleCountConflicts: DebtAccount[];
	totalSpendFromGoalExcludedMinor: number;
	adjustedMonthlyActualSpendingMinor: number;
	expenseTrackedDebtPlannedMinor: number;
	totalPlannedExpensesMinor: number;
	totalPlannedGoalsMinor: number;
	leftToBudgetMinor: number;
}

function projectFutureValueMinor(
	startingMinor: number,
	monthlyMinor: number,
	months: number,
	annualRateBps: number,
): number {
	const r = annualRateBps / 10000 / 12;
	let balance = Math.max(0, startingMinor);
	for (let m = 0; m < months; m++) {
		balance = Math.round(balance * (1 + r)) + monthlyMinor;
	}
	return balance;
}

function solveMonthlyForTargetMinor(
	startingMinor: number,
	targetMinor: number,
	months: number,
	annualRateBps: number,
): number {
	if (months <= 0) return Math.max(0, targetMinor - startingMinor);
	if (
		projectFutureValueMinor(startingMinor, 0, months, annualRateBps) >=
		targetMinor
	) {
		return 0;
	}
	let lo = 0;
	let hi = Math.max(targetMinor, 1000000);
	for (let i = 0; i < 28; i++) {
		const mid = Math.floor((lo + hi) / 2);
		if (
			projectFutureValueMinor(startingMinor, mid, months, annualRateBps) >=
			targetMinor
		) {
			hi = mid;
		} else {
			lo = mid + 1;
		}
	}
	return hi;
}

export function computeGoalsView(
	state: GoalsPrototypeState,
): ComputedGoalsView {
	const accountById = new Map(state.fundingAccounts.map((a) => [a.id, a]));

	const accountAllocations: ComputedAccountAllocation[] =
		state.fundingAccounts.map((account) => {
			const slices: ComputedAccountAllocation["slices"] = [];
			let allocatedTotalMinor = 0;
			for (const goal of state.saveUpGoals) {
				const alloc = goal.allocations.find((a) => a.accountId === account.id);
				if (!alloc) continue;
				const effective = alloc.fullBalance
					? account.balanceMinor
					: alloc.amountMinor;
				if (effective <= 0 && !alloc.fullBalance) continue;
				allocatedTotalMinor += effective;
				slices.push({
					goalId: goal.id,
					goalName: goal.name,
					accentColor: goal.accentColor,
					amountMinor: effective,
					fullBalance: alloc.fullBalance,
					sharePct:
						account.balanceMinor > 0
							? (effective / account.balanceMinor) * 100
							: 0,
				});
			}
			const unallocatedMinor = account.balanceMinor - allocatedTotalMinor;
			const overAllocatedMinor = Math.max(0, -unallocatedMinor);
			return {
				account,
				allocatedTotalMinor,
				unallocatedMinor,
				overAllocatedMinor,
				slices,
			};
		});

	const overAllocatedIds = new Set(
		accountAllocations
			.filter((a) => a.overAllocatedMinor > 0)
			.map((a) => a.account.id),
	);

	const saveUpGoals: ComputedSaveUpGoal[] = state.saveUpGoals.map((goal) => {
		const allocatedMinor = goal.allocations.reduce((sum, alloc) => {
			const acct = accountById.get(alloc.accountId);
			if (!acct) return sum;
			return sum + (alloc.fullBalance ? acct.balanceMinor : alloc.amountMinor);
		}, 0);

		const linkedTxs = state.transactions.filter(
			(tx) => tx.linkedGoalId === goal.id,
		);
		const spendFromGoalMinor = linkedTxs
			.filter((tx) => tx.linkType === "spend-from-goal")
			.reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
		const contributionsLinkedMinor = linkedTxs
			.filter((tx) => tx.linkType === "contribution")
			.reduce((sum, tx) => sum + Math.max(0, tx.amountMinor), 0);

		// Spend from Goal reduces funded balance; unallocated linked contributions credit it
		const netFundedMinor = Math.max(
			0,
			allocatedMinor + contributionsLinkedMinor - spendFromGoalMinor,
		);
		const remainingToTargetMinor = Math.max(
			0,
			goal.targetMinor - netFundedMinor,
		);
		const progressPct =
			goal.targetMinor > 0
				? Math.min(100, Math.round((netFundedMinor / goal.targetMinor) * 100))
				: 100;

		const monthsRemaining = Math.max(1, goal.targetMonthOffset);
		const projectedAtTargetMinor = projectFutureValueMinor(
			netFundedMinor,
			goal.monthlyPlannedMinor,
			monthsRemaining,
			goal.annualGrowthRateBps,
		);
		const requiredMonthlyToHitTargetMinor = solveMonthlyForTargetMinor(
			netFundedMinor,
			goal.targetMinor,
			monthsRemaining,
			goal.annualGrowthRateBps,
		);

		let status: GoalStatus = "on-track";
		if (projectedAtTargetMinor >= Math.round(goal.targetMinor * 1.05)) {
			status = "ahead";
		} else if (projectedAtTargetMinor < Math.round(goal.targetMinor * 0.97)) {
			status = "at-risk";
		}

		const hasOverAllocatedAccount = goal.allocations.some((a) =>
			overAllocatedIds.has(a.accountId),
		);

		// Build 7-point projection curve from month 0 to targetMonthOffset
		const points = 7;
		const projectionCurve: ComputedSaveUpGoal["projectionCurve"] = [];
		for (let i = 0; i < points; i++) {
			const m = Math.round((monthsRemaining * i) / (points - 1));
			projectionCurve.push({
				monthOffset: m,
				label: formatMonthOffset(m),
				balanceMinor: projectFutureValueMinor(
					netFundedMinor,
					goal.monthlyPlannedMinor,
					m,
					goal.annualGrowthRateBps,
				),
			});
		}

		return {
			goal,
			allocatedMinor,
			spendFromGoalMinor,
			contributionsLinkedMinor,
			netFundedMinor,
			remainingToTargetMinor,
			progressPct,
			projectedAtTargetMinor,
			status,
			monthsRemaining,
			requiredMonthlyToHitTargetMinor,
			hasOverAllocatedAccount,
			projectionCurve,
		};
	});

	const debtById = new Map(state.debts.map((d) => [d.id, d]));

	const payDownGoals: ComputedPayDownGoal[] = state.payDownGoals.map((goal) => {
		const debts = goal.debtIds
			.map((id) => debtById.get(id))
			.filter((d): d is DebtAccount => Boolean(d));
		const totalBalanceMinor = debts.reduce((sum, d) => sum + d.balanceMinor, 0);
		const totalMinPaymentMinor = debts.reduce(
			(sum, d) => sum + d.minPaymentMinor,
			0,
		);
		const isBelowMinimum = goal.monthlyPlannedMinor < totalMinPaymentMinor;
		const extraMinor = Math.max(
			0,
			goal.monthlyPlannedMinor - totalMinPaymentMinor,
		);
		const multi = simulateStrategy(debts, extraMinor, 0, "avalanche");
		const conflictingDebtNames = debts
			.filter((d) => d.trackingMode === "both-conflict")
			.map((d) => d.name);

		return {
			goal,
			debts,
			totalBalanceMinor,
			totalMinPaymentMinor,
			isBelowMinimum,
			projectedMonths: multi.totalMonths,
			projectedPayoffLabel:
				debts.length === 0
					? "No linked debts"
					: formatMonthOffset(multi.totalMonths),
			projectedTotalInterestMinor: multi.totalInterestMinor,
			hasDoubleCountConflict: conflictingDebtNames.length > 0,
			conflictingDebtNames,
		};
	});

	const doubleCountConflicts = state.debts.filter(
		(d) => d.trackingMode === "both-conflict",
	);

	const totalSpendFromGoalExcludedMinor = state.transactions
		.filter((tx) => tx.linkType === "spend-from-goal" && tx.linkedGoalId)
		.reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);

	const adjustedMonthlyActualSpendingMinor = Math.max(
		0,
		state.baseMonthlyActualSpendingMinor - totalSpendFromGoalExcludedMinor,
	);

	const expenseTrackedDebtPlannedMinor = state.debts
		.filter(
			(d) =>
				d.trackingMode === "expense-category" ||
				d.trackingMode === "both-conflict",
		)
		.reduce((sum, d) => sum + d.expenseCategoryPlannedMinor, 0);

	const totalPlannedExpensesMinor =
		state.basePlannedExpensesMinor + expenseTrackedDebtPlannedMinor;

	const totalPlannedGoalsMinor =
		state.saveUpGoals.reduce((sum, g) => sum + g.monthlyPlannedMinor, 0) +
		state.payDownGoals.reduce((sum, g) => sum + g.monthlyPlannedMinor, 0);

	const leftToBudgetMinor =
		state.expectedIncomeMinor -
		totalPlannedExpensesMinor -
		totalPlannedGoalsMinor;

	return {
		accountAllocations,
		overAllocatedAccounts: accountAllocations.filter(
			(a) => a.overAllocatedMinor > 0,
		),
		saveUpGoals,
		payDownGoals,
		doubleCountConflicts,
		totalSpendFromGoalExcludedMinor,
		adjustedMonthlyActualSpendingMinor,
		expenseTrackedDebtPlannedMinor,
		totalPlannedExpensesMinor,
		totalPlannedGoalsMinor,
		leftToBudgetMinor,
	};
}

// ---------------------------------------------------------------------------
// Single-Loan Amortization & Target-Date Solver
// ---------------------------------------------------------------------------

export interface AmortizationRow {
	month: number;
	dateLabel: string;
	paymentMinor: number;
	principalMinor: number;
	interestMinor: number;
	escrowMinor: number;
	endingBalanceMinor: number;
	cumulativeInterestMinor: number;
}

export interface AmortizationRun {
	months: number;
	payoffLabel: string;
	totalInterestMinor: number;
	totalEscrowMinor: number;
	totalPaidMinor: number;
	negativeAmortization: boolean;
	rows: AmortizationRow[];
}

export function runSingleAmortization(
	debt: DebtAccount,
	extraMonthlyMinor: number,
	lumpSumMinor: number,
	lumpSumMonth = 1,
): AmortizationRun {
	const monthlyRate = debt.aprBps / 10000 / 12;
	let balance = debt.balanceMinor;
	let cumulativeInterest = 0;
	let totalEscrow = 0;
	let totalPaid = 0;
	const rows: AmortizationRow[] = [];
	const maxMonths = 480; // 40-year safety cap

	const baseNetToDebt =
		debt.minPaymentMinor + Math.max(0, extraMonthlyMinor) - debt.escrowMinor;
	const firstMonthInterest = Math.round(balance * monthlyRate);
	if (
		balance > 0 &&
		baseNetToDebt <= firstMonthInterest &&
		lumpSumMinor === 0
	) {
		return {
			months: maxMonths,
			payoffLabel: "Never (payment ≤ interest)",
			totalInterestMinor: firstMonthInterest * maxMonths,
			totalEscrowMinor: debt.escrowMinor * maxMonths,
			totalPaidMinor: (debt.minPaymentMinor + extraMonthlyMinor) * maxMonths,
			negativeAmortization: true,
			rows: [],
		};
	}

	let month = 0;
	while (balance > 0 && month < maxMonths) {
		month += 1;
		const interestMinor = Math.round(balance * monthlyRate);
		const scheduledEscrow = debt.escrowMinor;
		const lumpThisMonth =
			month === lumpSumMonth ? Math.max(0, lumpSumMinor) : 0;
		const intendedDebtPayment =
			debt.minPaymentMinor +
			Math.max(0, extraMonthlyMinor) -
			scheduledEscrow +
			lumpThisMonth;

		const maxNeededForDebt = balance + interestMinor;
		const actualDebtPayment = Math.min(
			Math.max(0, intendedDebtPayment),
			maxNeededForDebt,
		);
		const principalMinor = Math.max(0, actualDebtPayment - interestMinor);
		balance = Math.max(0, balance - principalMinor);
		cumulativeInterest += interestMinor;
		totalEscrow += scheduledEscrow;
		const paymentMinor = actualDebtPayment + scheduledEscrow;
		totalPaid += paymentMinor;

		rows.push({
			month,
			dateLabel: formatMonthOffset(month),
			paymentMinor,
			principalMinor,
			interestMinor,
			escrowMinor: scheduledEscrow,
			endingBalanceMinor: balance,
			cumulativeInterestMinor: cumulativeInterest,
		});
	}

	return {
		months: month,
		payoffLabel: month >= maxMonths ? "40+ years" : formatMonthOffset(month),
		totalInterestMinor: cumulativeInterest,
		totalEscrowMinor: totalEscrow,
		totalPaidMinor: totalPaid,
		negativeAmortization: false,
		rows,
	};
}

export function solveExtraMonthlyForTargetMonths(
	debt: DebtAccount,
	targetMonths: number,
	lumpSumMinor: number,
	lumpSumMonth = 1,
): number {
	const clampedTarget = Math.max(1, targetMonths);
	const baseline = runSingleAmortization(debt, 0, lumpSumMinor, lumpSumMonth);
	if (!baseline.negativeAmortization && baseline.months <= clampedTarget) {
		return 0;
	}
	let lo = 0;
	let hi = Math.max(debt.balanceMinor, 5000000);
	for (let i = 0; i < 28; i++) {
		const mid = Math.floor((lo + hi) / 2);
		const run = runSingleAmortization(debt, mid, lumpSumMinor, lumpSumMonth);
		if (!run.negativeAmortization && run.months <= clampedTarget) {
			hi = mid;
		} else {
			lo = mid + 1;
		}
	}
	return hi;
}

export interface ComputedSingleLoanSim {
	debt: DebtAccount;
	baseline: AmortizationRun;
	simulated: AmortizationRun;
	effectiveExtraMonthlyMinor: number;
	monthsSaved: number;
	interestSavedMinor: number;
	monthlyInterestPreviewMinor: number;
}

export function computeSingleLoanSim(
	state: GoalsPrototypeState,
): ComputedSingleLoanSim {
	const debt =
		state.debts.find((d) => d.id === state.singleLoanSim.debtId) ??
		state.debts[0];
	const baseline = runSingleAmortization(debt, 0, 0, 1);
	const effectiveExtraMonthlyMinor =
		state.singleLoanSim.mode === "target-date"
			? solveExtraMonthlyForTargetMonths(
					debt,
					state.singleLoanSim.targetMonths,
					state.singleLoanSim.lumpSumMinor,
					state.singleLoanSim.lumpSumMonth,
				)
			: state.singleLoanSim.extraMonthlyMinor;

	const simulated = runSingleAmortization(
		debt,
		effectiveExtraMonthlyMinor,
		state.singleLoanSim.lumpSumMinor,
		state.singleLoanSim.lumpSumMonth,
	);

	const monthlyInterestPreviewMinor = Math.round(
		(debt.balanceMinor * (debt.aprBps / 10000)) / 12,
	);

	return {
		debt,
		baseline,
		simulated,
		effectiveExtraMonthlyMinor,
		monthsSaved: Math.max(0, baseline.months - simulated.months),
		interestSavedMinor: Math.max(
			0,
			baseline.totalInterestMinor - simulated.totalInterestMinor,
		),
		monthlyInterestPreviewMinor,
	};
}

// ---------------------------------------------------------------------------
// Multi-Debt Avalanche vs. Snowball Simulator
// ---------------------------------------------------------------------------

export interface DebtPayoffMilestone {
	debtId: string;
	debtName: string;
	kind: DebtKind;
	aprBps: number;
	startingBalanceMinor: number;
	payoffMonth: number;
	payoffLabel: string;
	interestPaidMinor: number;
	orderIndex: number;
	color: string;
}

export interface MultiDebtMonthPoint {
	month: number;
	dateLabel: string;
	totalRemainingMinor: number;
	cumulativeInterestMinor: number;
	perDebtRemainingMinor: Record<string, number>;
}

export interface StrategySimulationResult {
	strategy: "minimums" | "avalanche" | "snowball";
	totalMonths: number;
	debtFreeLabel: string;
	totalInterestMinor: number;
	totalPaidMinor: number;
	milestones: DebtPayoffMilestone[];
	series: MultiDebtMonthPoint[];
}

export function simulateStrategy(
	debts: DebtAccount[],
	extraMonthlyMinor: number,
	lumpSumMinor: number,
	strategy: "minimums" | "avalanche" | "snowball",
): StrategySimulationResult {
	if (debts.length === 0) {
		return {
			strategy,
			totalMonths: 0,
			debtFreeLabel: "No debts selected",
			totalInterestMinor: 0,
			totalPaidMinor: 0,
			milestones: [],
			series: [],
		};
	}

	const balances = new Map<string, number>(
		debts.map((d) => [d.id, d.balanceMinor]),
	);
	const interestPerDebt = new Map<string, number>(debts.map((d) => [d.id, 0]));
	const payoffMonthByDebt = new Map<string, number>();

	const totalMinBudget = debts.reduce((sum, d) => sum + d.minPaymentMinor, 0);
	const monthlyBudget =
		strategy === "minimums"
			? totalMinBudget
			: totalMinBudget + Math.max(0, extraMonthlyMinor);

	const maxMonths = 480;
	let month = 0;
	let cumulativeInterest = 0;
	let totalPaid = 0;

	const initialSnapshot: Record<string, number> = {};
	for (const d of debts) initialSnapshot[d.id] = d.balanceMinor;

	const series: MultiDebtMonthPoint[] = [
		{
			month: 0,
			dateLabel: formatMonthOffset(0),
			totalRemainingMinor: debts.reduce((s, d) => s + d.balanceMinor, 0),
			cumulativeInterestMinor: 0,
			perDebtRemainingMinor: initialSnapshot,
		},
	];

	function sortTargetDebts(active: DebtAccount[]): DebtAccount[] {
		const copy = [...active];
		if (strategy === "avalanche") {
			copy.sort((a, b) => {
				if (b.aprBps !== a.aprBps) return b.aprBps - a.aprBps;
				return (balances.get(a.id) ?? 0) - (balances.get(b.id) ?? 0);
			});
		} else if (strategy === "snowball") {
			copy.sort((a, b) => {
				const balDiff = (balances.get(a.id) ?? 0) - (balances.get(b.id) ?? 0);
				if (balDiff !== 0) return balDiff;
				return b.aprBps - a.aprBps;
			});
		}
		return copy;
	}

	while (month < maxMonths) {
		const activeDebts = debts.filter((d) => (balances.get(d.id) ?? 0) > 0);
		if (activeDebts.length === 0) break;
		month += 1;

		let availablePool =
			monthlyBudget +
			(month === 1 && strategy !== "minimums" ? Math.max(0, lumpSumMinor) : 0);

		// 1. Accrue monthly interest and pay required minimums (net of escrow)
		for (const debt of activeDebts) {
			const curBal = balances.get(debt.id) ?? 0;
			const interest = Math.round((curBal * (debt.aprBps / 10000)) / 12);
			cumulativeInterest += interest;
			interestPerDebt.set(
				debt.id,
				(interestPerDebt.get(debt.id) ?? 0) + interest,
			);

			const netMin = Math.max(0, debt.minPaymentMinor - debt.escrowMinor);
			const needed = curBal + interest;
			const appliedToDebt = Math.min(netMin, needed);
			const nextBal = Math.max(0, needed - appliedToDebt);
			balances.set(debt.id, nextBal);

			const spent = appliedToDebt + debt.escrowMinor;
			totalPaid += spent;
			availablePool = Math.max(0, availablePool - spent);

			if (nextBal === 0 && !payoffMonthByDebt.has(debt.id)) {
				payoffMonthByDebt.set(debt.id, month);
			}
		}

		// 2. Roll over remaining pool + freed minimums according to Avalanche or Snowball
		if (strategy !== "minimums" && availablePool > 0) {
			const remainingActive = sortTargetDebts(
				debts.filter((d) => (balances.get(d.id) ?? 0) > 0),
			);
			for (const target of remainingActive) {
				if (availablePool <= 0) break;
				const curBal = balances.get(target.id) ?? 0;
				const extraApplied = Math.min(curBal, availablePool);
				const nextBal = curBal - extraApplied;
				balances.set(target.id, nextBal);
				totalPaid += extraApplied;
				availablePool -= extraApplied;
				if (nextBal === 0 && !payoffMonthByDebt.has(target.id)) {
					payoffMonthByDebt.set(target.id, month);
				}
			}
		}

		const snap: Record<string, number> = {};
		let totalRemainingMinor = 0;
		for (const d of debts) {
			const b = balances.get(d.id) ?? 0;
			snap[d.id] = b;
			totalRemainingMinor += b;
		}

		series.push({
			month,
			dateLabel: formatMonthOffset(month),
			totalRemainingMinor,
			cumulativeInterestMinor: cumulativeInterest,
			perDebtRemainingMinor: snap,
		});
	}

	const milestones: DebtPayoffMilestone[] = debts
		.map((d) => ({
			debtId: d.id,
			debtName: d.name,
			kind: d.kind,
			aprBps: d.aprBps,
			startingBalanceMinor: d.balanceMinor,
			payoffMonth: payoffMonthByDebt.get(d.id) ?? month,
			payoffLabel: formatMonthOffset(payoffMonthByDebt.get(d.id) ?? month),
			interestPaidMinor: interestPerDebt.get(d.id) ?? 0,
			orderIndex: 0,
			color: d.color,
		}))
		.sort((a, b) => a.payoffMonth - b.payoffMonth)
		.map((m, idx) => ({ ...m, orderIndex: idx + 1 }));

	return {
		strategy,
		totalMonths: month,
		debtFreeLabel: month >= maxMonths ? "40+ years" : formatMonthOffset(month),
		totalInterestMinor: cumulativeInterest,
		totalPaidMinor: totalPaid,
		milestones,
		series,
	};
}

export interface ComputedMultiDebtSim {
	selectedDebts: DebtAccount[];
	totalStartingBalanceMinor: number;
	totalMinPaymentsMinor: number;
	totalMonthlyOutlayMinor: number;
	minimums: StrategySimulationResult;
	avalanche: StrategySimulationResult;
	snowball: StrategySimulationResult;
	avalancheInterestSavingsVsMinimumsMinor: number;
	snowballInterestSavingsVsMinimumsMinor: number;
	avalancheSavingsOverSnowballMinor: number;
	avalancheMonthsSavedVsMinimums: number;
	snowballMonthsSavedVsMinimums: number;
	firstWinDeltaMonths: number; // positive when snowball scores an earlier first payoff!
}

export function computeMultiDebtSim(
	state: GoalsPrototypeState,
): ComputedMultiDebtSim {
	const includedSet = new Set(state.multiDebtSim.includedDebtIds);
	const selectedDebts = state.debts.filter((d) => includedSet.has(d.id));
	const totalStartingBalanceMinor = selectedDebts.reduce(
		(s, d) => s + d.balanceMinor,
		0,
	);
	const totalMinPaymentsMinor = selectedDebts.reduce(
		(s, d) => s + d.minPaymentMinor,
		0,
	);
	const extra = state.multiDebtSim.extraMonthlyBudgetMinor;
	const lump = state.multiDebtSim.lumpSumMinor;

	const minimums = simulateStrategy(selectedDebts, 0, 0, "minimums");
	const avalanche = simulateStrategy(selectedDebts, extra, lump, "avalanche");
	const snowball = simulateStrategy(selectedDebts, extra, lump, "snowball");

	const avFirst = avalanche.milestones[0]?.payoffMonth ?? 0;
	const sbFirst = snowball.milestones[0]?.payoffMonth ?? 0;

	return {
		selectedDebts,
		totalStartingBalanceMinor,
		totalMinPaymentsMinor,
		totalMonthlyOutlayMinor: totalMinPaymentsMinor + extra,
		minimums,
		avalanche,
		snowball,
		avalancheInterestSavingsVsMinimumsMinor: Math.max(
			0,
			minimums.totalInterestMinor - avalanche.totalInterestMinor,
		),
		snowballInterestSavingsVsMinimumsMinor: Math.max(
			0,
			minimums.totalInterestMinor - snowball.totalInterestMinor,
		),
		avalancheSavingsOverSnowballMinor:
			snowball.totalInterestMinor - avalanche.totalInterestMinor,
		avalancheMonthsSavedVsMinimums: Math.max(
			0,
			minimums.totalMonths - avalanche.totalMonths,
		),
		snowballMonthsSavedVsMinimums: Math.max(
			0,
			minimums.totalMonths - snowball.totalMonths,
		),
		firstWinDeltaMonths: avFirst - sbFirst,
	};
}

// ---------------------------------------------------------------------------
// Interactive State Hook
// ---------------------------------------------------------------------------

export interface GoalsPrototypeActions {
	setBudgetMode: (mode: BudgetMode) => void;
	setRole: (role: MemberRole) => void;
	toggleHideAmounts: () => void;
	setAllocation: (
		goalId: string,
		accountId: string,
		amountMinor: number,
	) => void;
	toggleFullAccountBalance: (goalId: string, accountId: string) => void;
	trimOverAllocation: (accountId: string) => void;
	setSaveUpPlanned: (goalId: string, monthlyPlannedMinor: number) => void;
	setSaveUpGrowthRate: (goalId: string, annualGrowthRateBps: number) => void;
	setSaveUpTarget: (
		goalId: string,
		targetMinor: number,
		targetMonthOffset: number,
	) => void;
	setPayDownPlanned: (goalId: string, monthlyPlannedMinor: number) => void;
	linkTransaction: (
		txId: string,
		goalId: string | null,
		linkType: GoalTransaction["linkType"],
	) => void;
	setLiabilityTrackingMode: (
		debtId: string,
		mode: LiabilityTrackingMode,
	) => void;
	triggerMortgageDoubleCountDemo: () => void;
	resolveDoubleCountToGoal: (debtId: string) => void;
	resolveDoubleCountToExpense: (debtId: string) => void;
	toggleDebtAutoInterest: (debtId: string) => void;
	updateSingleLoanSim: (patch: Partial<SingleLoanSimParams>) => void;
	updateMultiDebtSim: (patch: Partial<MultiDebtSimParams>) => void;
	toggleDebtInMultiSim: (debtId: string) => void;
	toggleIncludeMortgagePreset: () => void;
	resetDemo: () => void;
}

export function useGoalsPrototypeState(): {
	state: GoalsPrototypeState;
	goalsView: ComputedGoalsView;
	singleLoan: ComputedSingleLoanSim;
	multiDebt: ComputedMultiDebtSim;
	actions: GoalsPrototypeActions;
} {
	const [state, setState] = useState<GoalsPrototypeState>(
		createInitialGoalsPrototypeState,
	);

	const goalsView = useMemo(() => computeGoalsView(state), [state]);
	const singleLoan = useMemo(() => computeSingleLoanSim(state), [state]);
	const multiDebt = useMemo(() => computeMultiDebtSim(state), [state]);

	const setBudgetMode = useCallback((budgetMode: BudgetMode) => {
		setState((prev) => ({
			...prev,
			budgetMode,
			lastActionNote:
				budgetMode === "zero-based"
					? "Switched to Zero-Based Mode: Goals are Forecast-only (ADR-0005), while Loan Planner stays shared with paired Categories."
					: "Switched to Forecast Mode: Account-backed Save Up & Pay Down Goals active.",
		}));
	}, []);

	const setRole = useCallback((role: MemberRole) => {
		setState((prev) => ({
			...prev,
			role,
			lastActionNote:
				role === "viewer"
					? "Role = Viewer: Goal & allocation edits locked; local Payoff Simulator sliders remain interactive."
					: "Role = Owner: Full editing enabled across Goals, Fund Allocations, and Loan Planner.",
		}));
	}, []);

	const toggleHideAmounts = useCallback(() => {
		setState((prev) => ({
			...prev,
			hideAmounts: !prev.hideAmounts,
			lastActionNote: !prev.hideAmounts
				? "Hide Amounts enabled: monetary values masked across Goals and Loan Planner."
				: "Hide Amounts disabled.",
		}));
	}, []);

	const setAllocation = useCallback(
		(goalId: string, accountId: string, amountMinor: number) => {
			setState((prev) => {
				if (prev.role === "viewer") return prev;
				const clamped = Math.max(0, Math.round(amountMinor));
				const goalName =
					prev.saveUpGoals.find((g) => g.id === goalId)?.name ?? "Goal";
				const acctName =
					prev.fundingAccounts.find((a) => a.id === accountId)?.name ??
					"Account";
				return {
					...prev,
					saveUpGoals: prev.saveUpGoals.map((goal) => {
						if (goal.id !== goalId) return goal;
						const exists = goal.allocations.some(
							(a) => a.accountId === accountId,
						);
						const nextAllocs = exists
							? goal.allocations
									.map((a) =>
										a.accountId === accountId
											? { ...a, amountMinor: clamped, fullBalance: false }
											: a,
									)
									.filter((a) => a.amountMinor > 0 || a.fullBalance)
							: clamped > 0
								? [
										...goal.allocations,
										{ accountId, amountMinor: clamped, fullBalance: false },
									]
								: goal.allocations;
						return { ...goal, allocations: nextAllocs };
					}),
					lastActionNote: `Set ${goalName} allocation from ${acctName} to $${(clamped / 100).toLocaleString()}.`,
				};
			});
		},
		[],
	);

	const toggleFullAccountBalance = useCallback(
		(goalId: string, accountId: string) => {
			setState((prev) => {
				if (prev.role === "viewer") return prev;
				const account = prev.fundingAccounts.find((a) => a.id === accountId);
				if (!account) return prev;
				const goalName =
					prev.saveUpGoals.find((g) => g.id === goalId)?.name ?? "Goal";
				return {
					...prev,
					saveUpGoals: prev.saveUpGoals.map((goal) => {
						if (goal.id !== goalId) return goal;
						const existing = goal.allocations.find(
							(a) => a.accountId === accountId,
						);
						if (existing?.fullBalance) {
							return {
								...goal,
								allocations: goal.allocations.map((a) =>
									a.accountId === accountId
										? {
												...a,
												fullBalance: false,
												amountMinor: account.balanceMinor,
											}
										: a,
								),
							};
						}
						const others = goal.allocations.filter(
							(a) => a.accountId !== accountId,
						);
						return {
							...goal,
							allocations: [
								...others,
								{
									accountId,
									amountMinor: account.balanceMinor,
									fullBalance: true,
								},
							],
						};
					}),
					lastActionNote: `Toggled Full Account Balance (${account.name}) on ${goalName}.`,
				};
			});
		},
		[],
	);

	const trimOverAllocation = useCallback((accountId: string) => {
		setState((prev) => {
			if (prev.role === "viewer") return prev;
			const account = prev.fundingAccounts.find((a) => a.id === accountId);
			if (!account) return prev;
			let total = 0;
			for (const g of prev.saveUpGoals) {
				const alloc = g.allocations.find((a) => a.accountId === accountId);
				if (alloc) {
					total += alloc.fullBalance ? account.balanceMinor : alloc.amountMinor;
				}
			}
			let excess = total - account.balanceMinor;
			if (excess <= 0) return prev;

			// Trim from the last goals first (reversible in-memory demo)
			const reversed = [...prev.saveUpGoals].reverse().map((g) => {
				const alloc = g.allocations.find((a) => a.accountId === accountId);
				if (!alloc || excess <= 0) return g;
				const current = alloc.fullBalance
					? account.balanceMinor
					: alloc.amountMinor;
				const reduction = Math.min(current, excess);
				excess -= reduction;
				const nextAmt = current - reduction;
				return {
					...g,
					allocations: g.allocations
						.map((a) =>
							a.accountId === accountId
								? { ...a, fullBalance: false, amountMinor: nextAmt }
								: a,
						)
						.filter((a) => a.amountMinor > 0),
				};
			});

			return {
				...prev,
				saveUpGoals: reversed.reverse(),
				lastActionNote: `Rebalanced ${account.name} to 100% allocated ($0 over-allocated).`,
			};
		});
	}, []);

	const setSaveUpPlanned = useCallback(
		(goalId: string, monthlyPlannedMinor: number) => {
			setState((prev) => {
				if (prev.role === "viewer") return prev;
				const clamped = Math.max(0, Math.round(monthlyPlannedMinor));
				const goalName =
					prev.saveUpGoals.find((g) => g.id === goalId)?.name ?? "Goal";
				return {
					...prev,
					saveUpGoals: prev.saveUpGoals.map((g) =>
						g.id === goalId ? { ...g, monthlyPlannedMinor: clamped } : g,
					),
					lastActionNote: `Updated ${goalName} monthly Planned to $${(clamped / 100).toLocaleString()}/mo.`,
				};
			});
		},
		[],
	);

	const setSaveUpGrowthRate = useCallback(
		(goalId: string, annualGrowthRateBps: number) => {
			setState((prev) => {
				if (prev.role === "viewer") return prev;
				const clamped = Math.max(
					0,
					Math.min(1500, Math.round(annualGrowthRateBps)),
				);
				const goalName =
					prev.saveUpGoals.find((g) => g.id === goalId)?.name ?? "Goal";
				return {
					...prev,
					saveUpGoals: prev.saveUpGoals.map((g) =>
						g.id === goalId ? { ...g, annualGrowthRateBps: clamped } : g,
					),
					lastActionNote: `Set ${goalName} expected annual growth to ${(clamped / 100).toFixed(1)}%.`,
				};
			});
		},
		[],
	);

	const setSaveUpTarget = useCallback(
		(goalId: string, targetMinor: number, targetMonthOffset: number) => {
			setState((prev) => {
				if (prev.role === "viewer") return prev;
				return {
					...prev,
					saveUpGoals: prev.saveUpGoals.map((g) =>
						g.id === goalId
							? {
									...g,
									targetMinor: Math.max(10000, Math.round(targetMinor)),
									targetMonthOffset: Math.max(1, Math.round(targetMonthOffset)),
								}
							: g,
					),
				};
			});
		},
		[],
	);

	const setPayDownPlanned = useCallback(
		(goalId: string, monthlyPlannedMinor: number) => {
			setState((prev) => {
				if (prev.role === "viewer") return prev;
				const clamped = Math.max(0, Math.round(monthlyPlannedMinor));
				const goalName =
					prev.payDownGoals.find((g) => g.id === goalId)?.name ??
					"Pay Down Goal";
				return {
					...prev,
					payDownGoals: prev.payDownGoals.map((g) =>
						g.id === goalId ? { ...g, monthlyPlannedMinor: clamped } : g,
					),
					lastActionNote: `Updated ${goalName} planned monthly payment to $${(clamped / 100).toLocaleString()}/mo.`,
				};
			});
		},
		[],
	);

	const linkTransaction = useCallback(
		(
			txId: string,
			goalId: string | null,
			linkType: GoalTransaction["linkType"],
		) => {
			setState((prev) => {
				if (prev.role === "viewer") return prev;
				const tx = prev.transactions.find((t) => t.id === txId);
				const goalName =
					prev.saveUpGoals.find((g) => g.id === goalId)?.name ?? "none";
				return {
					...prev,
					transactions: prev.transactions.map((t) =>
						t.id === txId
							? {
									...t,
									linkedGoalId: linkType === "none" ? null : goalId,
									linkType,
								}
							: t,
					),
					lastActionNote:
						linkType === "spend-from-goal"
							? `Linked "${tx?.payee}" as Spend from Goal (${goalName}) — deducted from Goal & excluded from monthly Actual.`
							: linkType === "contribution"
								? `Linked "${tx?.payee}" as contribution to ${goalName}.`
								: `Unlinked "${tx?.payee}" from Goals — restored to normal monthly Actual.`,
				};
			});
		},
		[],
	);

	const setLiabilityTrackingMode = useCallback(
		(debtId: string, mode: LiabilityTrackingMode) => {
			setState((prev) => {
				if (prev.role === "viewer") return prev;
				const debt = prev.debts.find((d) => d.id === debtId);
				if (!debt) return prev;

				let nextPayDownGoals = prev.payDownGoals;
				const hasGoalForDebt = prev.payDownGoals.some((g) =>
					g.debtIds.includes(debtId),
				);

				if (mode === "pay-down-goal" || mode === "both-conflict") {
					if (!hasGoalForDebt) {
						nextPayDownGoals = [
							...prev.payDownGoals,
							{
								id: `goal-${debt.id}`,
								name: `${debt.name} Payoff`,
								accentColor: "indigo",
								debtIds: [debt.id],
								monthlyPlannedMinor: debt.minPaymentMinor,
							},
						];
					}
				} else {
					nextPayDownGoals = prev.payDownGoals
						.map((g) => ({
							...g,
							debtIds: g.debtIds.filter((id) => id !== debtId),
						}))
						.filter((g) => g.debtIds.length > 0);
				}

				return {
					...prev,
					payDownGoals: nextPayDownGoals,
					debts: prev.debts.map((d) => {
						if (d.id !== debtId) return d;
						return {
							...d,
							trackingMode: mode,
							expenseCategoryPlannedMinor:
								mode === "expense-category" || mode === "both-conflict"
									? d.minPaymentMinor
									: 0,
						};
					}),
					lastActionNote:
						mode === "both-conflict"
							? `Double-Count Guard triggered on ${debt.name}: tracked in BOTH Expense Category and Pay Down Goal!`
							: mode === "pay-down-goal"
								? `${debt.name} switched to Pay Down Goal (non-expense transfer; Expense Category zeroed).`
								: mode === "expense-category"
									? `${debt.name} tracked via Expense Category (${debt.expenseCategoryName}) — excluded from Pay Down Goals.`
									: `${debt.name} set to Unplanned (still available in Loan Planner).`,
				};
			});
		},
		[],
	);

	const triggerMortgageDoubleCountDemo = useCallback(() => {
		setLiabilityTrackingMode("debt-mortgage", "both-conflict");
	}, [setLiabilityTrackingMode]);

	const resolveDoubleCountToGoal = useCallback(
		(debtId: string) => {
			setLiabilityTrackingMode(debtId, "pay-down-goal");
		},
		[setLiabilityTrackingMode],
	);

	const resolveDoubleCountToExpense = useCallback(
		(debtId: string) => {
			setLiabilityTrackingMode(debtId, "expense-category");
		},
		[setLiabilityTrackingMode],
	);

	const toggleDebtAutoInterest = useCallback((debtId: string) => {
		setState((prev) => {
			if (prev.role === "viewer") return prev;
			const debt = prev.debts.find((d) => d.id === debtId);
			if (!debt) return prev;
			const next = !debt.autoPostInterest;
			return {
				...prev,
				debts: prev.debts.map((d) =>
					d.id === debtId ? { ...d, autoPostInterest: next } : d,
				),
				lastActionNote: `${debt.name} monthly auto-interest posting turned ${next ? "ON" : "OFF"}.`,
			};
		});
	}, []);

	const updateSingleLoanSim = useCallback(
		(patch: Partial<SingleLoanSimParams>) => {
			setState((prev) => ({
				...prev,
				singleLoanSim: { ...prev.singleLoanSim, ...patch },
			}));
		},
		[],
	);

	const updateMultiDebtSim = useCallback(
		(patch: Partial<MultiDebtSimParams>) => {
			setState((prev) => ({
				...prev,
				multiDebtSim: { ...prev.multiDebtSim, ...patch },
			}));
		},
		[],
	);

	const toggleDebtInMultiSim = useCallback((debtId: string) => {
		setState((prev) => {
			const exists = prev.multiDebtSim.includedDebtIds.includes(debtId);
			const nextIds = exists
				? prev.multiDebtSim.includedDebtIds.filter((id) => id !== debtId)
				: [...prev.multiDebtSim.includedDebtIds, debtId];
			return {
				...prev,
				multiDebtSim: { ...prev.multiDebtSim, includedDebtIds: nextIds },
			};
		});
	}, []);

	const toggleIncludeMortgagePreset = useCallback(() => {
		setState((prev) => {
			const hasMortgage =
				prev.multiDebtSim.includedDebtIds.includes("debt-mortgage");
			const nextIds = hasMortgage
				? prev.multiDebtSim.includedDebtIds.filter(
						(id) => id !== "debt-mortgage",
					)
				: [...prev.multiDebtSim.includedDebtIds, "debt-mortgage"];
			return {
				...prev,
				multiDebtSim: { ...prev.multiDebtSim, includedDebtIds: nextIds },
				lastActionNote: hasMortgage
					? "Multi-debt simulator scoped to consumer debts (Mortgage excluded for scale)."
					: "Included Home Mortgage in multi-debt Avalanche vs. Snowball simulation.",
			};
		});
	}, []);

	const resetDemo = useCallback(() => {
		setState(createInitialGoalsPrototypeState());
	}, []);

	const actions: GoalsPrototypeActions = useMemo(
		() => ({
			setBudgetMode,
			setRole,
			toggleHideAmounts,
			setAllocation,
			toggleFullAccountBalance,
			trimOverAllocation,
			setSaveUpPlanned,
			setSaveUpGrowthRate,
			setSaveUpTarget,
			setPayDownPlanned,
			linkTransaction,
			setLiabilityTrackingMode,
			triggerMortgageDoubleCountDemo,
			resolveDoubleCountToGoal,
			resolveDoubleCountToExpense,
			toggleDebtAutoInterest,
			updateSingleLoanSim,
			updateMultiDebtSim,
			toggleDebtInMultiSim,
			toggleIncludeMortgagePreset,
			resetDemo,
		}),
		[
			setBudgetMode,
			setRole,
			toggleHideAmounts,
			setAllocation,
			toggleFullAccountBalance,
			trimOverAllocation,
			setSaveUpPlanned,
			setSaveUpGrowthRate,
			setSaveUpTarget,
			setPayDownPlanned,
			linkTransaction,
			setLiabilityTrackingMode,
			triggerMortgageDoubleCountDemo,
			resolveDoubleCountToGoal,
			resolveDoubleCountToExpense,
			toggleDebtAutoInterest,
			updateSingleLoanSim,
			updateMultiDebtSim,
			toggleDebtInMultiSim,
			toggleIncludeMortgagePreset,
			resetDemo,
		],
	);

	return { state, goalsView, singleLoan, multiDebt, actions };
}
