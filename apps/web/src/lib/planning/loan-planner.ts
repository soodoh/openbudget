import {
	type AccountType,
	addMonths,
	type DebtPayoffStrategy,
	type LoanWhatIfTab,
	type Minor,
	type Month,
} from "@/lib/contracts/common";

export const DEFAULT_MAX_AMORTIZATION_MONTHS = 600;

export interface AmortizationRow {
	monthOffset: number;
	month: Month;
	paymentMinor: Minor;
	principalMinor: Minor;
	interestMinor: Minor;
	escrowMinor: Minor;
	endingBalanceMinor: Minor;
	cumulativeInterestMinor: Minor;
}

export interface AmortizationRun {
	months: number;
	payoffMonth: Month | null;
	totalInterestMinor: Minor;
	totalEscrowMinor: Minor;
	totalPaidMinor: Minor;
	negativeAmortization: boolean;
	rows: AmortizationRow[];
}

export interface SingleLoanAmortizationInput {
	principalMinor: Minor;
	aprBasisPoints: number;
	minimumPaymentMinor: Minor;
	monthlyEscrowFeesMinor: Minor;
	startMonth: Month;
	extraMonthlyMinor?: Minor;
	lumpSumMinor?: Minor;
	lumpSumMonthOffset?: number;
	maxMonths?: number;
}

/**
 * Exact monthly interest in integer minor units:
 * `round(principalMinor * (aprBasisPoints / 10000) / 12)`.
 */
export function computeMonthlyInterestMinor(
	principalMinor: Minor,
	aprBasisPoints: number,
): Minor {
	if (principalMinor <= 0 || aprBasisPoints <= 0) return 0;
	return Math.round((principalMinor * aprBasisPoints) / 120_000);
}

export function amortizeSingleLoan({
	principalMinor,
	aprBasisPoints,
	minimumPaymentMinor,
	monthlyEscrowFeesMinor,
	startMonth,
	extraMonthlyMinor = 0,
	lumpSumMinor = 0,
	lumpSumMonthOffset = 1,
	maxMonths = DEFAULT_MAX_AMORTIZATION_MONTHS,
}: SingleLoanAmortizationInput): AmortizationRun {
	const startingBalance = Math.max(0, principalMinor);
	if (startingBalance === 0) {
		return {
			months: 0,
			payoffMonth: startMonth,
			totalInterestMinor: 0,
			totalEscrowMinor: 0,
			totalPaidMinor: 0,
			negativeAmortization: false,
			rows: [],
		};
	}

	const escrow = Math.max(0, monthlyEscrowFeesMinor);
	const extraMonthly = Math.max(0, extraMonthlyMinor);
	const lumpSum = Math.max(0, lumpSumMinor);
	const lumpOffset = Math.max(1, Math.round(lumpSumMonthOffset));
	const baseRecurringNet =
		Math.max(0, minimumPaymentMinor - escrow) + extraMonthly;

	let balance = startingBalance;
	let cumulativeInterest = 0;
	let totalEscrow = 0;
	let totalPaid = 0;
	const rows: AmortizationRow[] = [];

	const initialInterest = computeMonthlyInterestMinor(balance, aprBasisPoints);
	if (baseRecurringNet <= initialInterest && lumpSum === 0) {
		return {
			months: maxMonths,
			payoffMonth: null,
			totalInterestMinor: initialInterest * maxMonths,
			totalEscrowMinor: escrow * maxMonths,
			totalPaidMinor:
				(Math.max(0, minimumPaymentMinor) + extraMonthly) * maxMonths,
			negativeAmortization: true,
			rows: [],
		};
	}

	for (
		let monthOffset = 1;
		monthOffset <= maxMonths && balance > 0;
		monthOffset++
	) {
		const interestMinor = computeMonthlyInterestMinor(balance, aprBasisPoints);
		const lumpThisMonth = monthOffset === lumpOffset ? lumpSum : 0;
		const intendedPiPayment = baseRecurringNet + lumpThisMonth;

		if (intendedPiPayment <= interestMinor && monthOffset >= lumpOffset) {
			return {
				months: maxMonths,
				payoffMonth: null,
				totalInterestMinor: cumulativeInterest,
				totalEscrowMinor: totalEscrow,
				totalPaidMinor: totalPaid,
				negativeAmortization: true,
				rows,
			};
		}

		const maxNeededForPi = balance + interestMinor;
		const actualPiPayment = Math.min(intendedPiPayment, maxNeededForPi);
		const unpaidInterest = Math.max(0, interestMinor - actualPiPayment);
		const principalMinor = Math.max(0, actualPiPayment - interestMinor);
		balance = Math.max(0, balance - principalMinor + unpaidInterest);

		cumulativeInterest += interestMinor;
		totalEscrow += escrow;
		const paymentMinor = actualPiPayment + escrow;
		totalPaid += paymentMinor;

		rows.push({
			monthOffset,
			month: addMonths(startMonth, monthOffset),
			paymentMinor,
			principalMinor,
			interestMinor,
			escrowMinor: escrow,
			endingBalanceMinor: balance,
			cumulativeInterestMinor: cumulativeInterest,
		});
	}

	if (balance > 0) {
		return {
			months: maxMonths,
			payoffMonth: null,
			totalInterestMinor: cumulativeInterest,
			totalEscrowMinor: totalEscrow,
			totalPaidMinor: totalPaid,
			negativeAmortization: true,
			rows,
		};
	}

	const months = rows.length;
	return {
		months,
		payoffMonth: addMonths(startMonth, months),
		totalInterestMinor: cumulativeInterest,
		totalEscrowMinor: totalEscrow,
		totalPaidMinor: totalPaid,
		negativeAmortization: false,
		rows,
	};
}

export interface SolveTargetMonthsInput
	extends Omit<SingleLoanAmortizationInput, "extraMonthlyMinor"> {
	targetMonths: number;
}

export function solveExtraMonthlyForTargetMonths({
	targetMonths,
	...loan
}: SolveTargetMonthsInput): Minor {
	if (loan.principalMinor <= 0) return 0;
	const clampedTarget = Math.max(1, Math.round(targetMonths));
	const baseline = amortizeSingleLoan({ ...loan, extraMonthlyMinor: 0 });
	if (!baseline.negativeAmortization && baseline.months <= clampedTarget) {
		return 0;
	}

	const firstInterest = computeMonthlyInterestMinor(
		loan.principalMinor,
		loan.aprBasisPoints,
	);
	let lo = 0;
	let hi =
		loan.principalMinor +
		firstInterest +
		Math.max(0, loan.monthlyEscrowFeesMinor) +
		1;

	while (lo < hi) {
		const mid = Math.floor((lo + hi) / 2);
		const run = amortizeSingleLoan({ ...loan, extraMonthlyMinor: mid });
		if (!run.negativeAmortization && run.months <= clampedTarget) {
			hi = mid;
		} else {
			lo = mid + 1;
		}
	}
	return lo;
}

export interface SingleLoanWhatIfInput
	extends Omit<
		SingleLoanAmortizationInput,
		"extraMonthlyMinor" | "lumpSumMinor"
	> {
	tab: LoanWhatIfTab;
	extraMonthlyMinor?: Minor;
	lumpSumMinor?: Minor;
	lumpSumMonthOffset?: number;
	targetMonths?: number;
}

export interface SingleLoanWhatIfResult {
	tab: LoanWhatIfTab;
	baseline: AmortizationRun;
	simulated: AmortizationRun;
	effectiveExtraMonthlyMinor: Minor;
	effectiveLumpSumMinor: Minor;
	lumpSumMonthOffset: number;
	monthsSaved: number;
	interestSavedMinor: Minor;
	monthlyInterestPreviewMinor: Minor;
}

export function solveSingleLoanWhatIf({
	tab,
	extraMonthlyMinor = 0,
	lumpSumMinor = 0,
	lumpSumMonthOffset = 1,
	targetMonths = 12,
	...loan
}: SingleLoanWhatIfInput): SingleLoanWhatIfResult {
	const baseline = amortizeSingleLoan({
		...loan,
		extraMonthlyMinor: 0,
		lumpSumMinor: 0,
	});

	let effectiveExtra = 0;
	let effectiveLump = 0;
	const clampedOffset = Math.max(1, Math.round(lumpSumMonthOffset));

	if (tab === "extra_monthly") {
		effectiveExtra = Math.max(0, extraMonthlyMinor);
	} else if (tab === "lump_sum") {
		effectiveLump = Math.max(0, lumpSumMinor);
	} else {
		effectiveExtra = solveExtraMonthlyForTargetMonths({
			...loan,
			lumpSumMinor: 0,
			lumpSumMonthOffset: clampedOffset,
			targetMonths,
		});
	}

	const simulated = amortizeSingleLoan({
		...loan,
		extraMonthlyMinor: effectiveExtra,
		lumpSumMinor: effectiveLump,
		lumpSumMonthOffset: clampedOffset,
	});

	const monthsSaved =
		!baseline.negativeAmortization && !simulated.negativeAmortization
			? Math.max(0, baseline.months - simulated.months)
			: 0;
	const interestSavedMinor =
		!baseline.negativeAmortization && !simulated.negativeAmortization
			? Math.max(0, baseline.totalInterestMinor - simulated.totalInterestMinor)
			: 0;

	return {
		tab,
		baseline,
		simulated,
		effectiveExtraMonthlyMinor: effectiveExtra,
		effectiveLumpSumMinor: effectiveLump,
		lumpSumMonthOffset: clampedOffset,
		monthsSaved,
		interestSavedMinor,
		monthlyInterestPreviewMinor: computeMonthlyInterestMinor(
			loan.principalMinor,
			loan.aprBasisPoints,
		),
	};
}

export interface LoanPlannerDebt {
	id: string;
	name: string;
	type: AccountType;
	principalMinor: Minor;
	aprBasisPoints: number;
	minimumPaymentMinor: Minor;
	monthlyEscrowFeesMinor: Minor;
}

export function filterMultiDebtCandidates(
	debts: readonly LoanPlannerDebt[],
	options: {
		includedDebtIds?: ReadonlySet<string> | readonly string[];
		includeMortgages?: boolean;
	} = {},
): LoanPlannerDebt[] {
	const includedSet =
		options.includedDebtIds === undefined
			? null
			: options.includedDebtIds instanceof Set
				? options.includedDebtIds
				: new Set(options.includedDebtIds);

	return debts.filter((debt) => {
		if (debt.principalMinor <= 0) return false;
		if (options.includeMortgages === false && debt.type === "loan_mortgage") {
			return false;
		}
		if (includedSet !== null && !includedSet.has(debt.id)) {
			return false;
		}
		return true;
	});
}

export interface DebtPayoffMilestone {
	debtId: string;
	debtName: string;
	type: AccountType;
	aprBasisPoints: number;
	startingBalanceMinor: Minor;
	payoffMonthOffset: number;
	payoffMonth: Month | null;
	interestPaidMinor: Minor;
	orderIndex: number;
}

export interface MultiDebtMonthSnapshot {
	monthOffset: number;
	month: Month;
	totalRemainingMinor: Minor;
	cumulativeInterestMinor: Minor;
	perDebtRemainingMinor: Record<string, Minor>;
	paidOffDebtIds: string[];
}

export interface StrategySimulationResult {
	strategy: DebtPayoffStrategy;
	totalMonths: number;
	debtFreeMonth: Month | null;
	totalInterestMinor: Minor;
	totalEscrowMinor: Minor;
	totalPaidMinor: Minor;
	negativeAmortization: boolean;
	payoffOrder: DebtPayoffMilestone[];
	snapshots: MultiDebtMonthSnapshot[];
}

export interface MultiDebtSimulationInput {
	debts: readonly LoanPlannerDebt[];
	extraMonthlyMinor: Minor;
	lumpSumMinor?: Minor;
	startMonth: Month;
	maxMonths?: number;
}

export interface MultiDebtComparisonResult {
	debts: LoanPlannerDebt[];
	totalStartingBalanceMinor: Minor;
	totalMinimumPaymentsMinor: Minor;
	totalMonthlyOutlayMinor: Minor;
	minimums: StrategySimulationResult;
	avalanche: StrategySimulationResult;
	snowball: StrategySimulationResult;
	avalancheInterestSavedVsMinimumsMinor: Minor;
	snowballInterestSavedVsMinimumsMinor: Minor;
	avalancheMonthsSavedVsMinimums: number;
	snowballMonthsSavedVsMinimums: number;
	avalancheVsSnowballInterestDeltaMinor: Minor;
	snowballFirstPayoffAdvantageMonths: number;
}

function sortPriorityDebts(
	active: readonly LoanPlannerDebt[],
	balances: ReadonlyMap<string, Minor>,
	strategy: Exclude<DebtPayoffStrategy, "minimums">,
): LoanPlannerDebt[] {
	const copy = [...active];
	if (strategy === "avalanche") {
		copy.sort((a, b) => {
			if (b.aprBasisPoints !== a.aprBasisPoints) {
				return b.aprBasisPoints - a.aprBasisPoints;
			}
			const balDiff = (balances.get(a.id) ?? 0) - (balances.get(b.id) ?? 0);
			if (balDiff !== 0) return balDiff;
			return a.id.localeCompare(b.id);
		});
	} else {
		copy.sort((a, b) => {
			const balDiff = (balances.get(a.id) ?? 0) - (balances.get(b.id) ?? 0);
			if (balDiff !== 0) return balDiff;
			if (b.aprBasisPoints !== a.aprBasisPoints) {
				return b.aprBasisPoints - a.aprBasisPoints;
			}
			return a.id.localeCompare(b.id);
		});
	}
	return copy;
}

export function simulateSingleStrategy(
	rawDebts: readonly LoanPlannerDebt[],
	strategy: DebtPayoffStrategy,
	{
		extraMonthlyMinor,
		lumpSumMinor = 0,
		startMonth,
		maxMonths = DEFAULT_MAX_AMORTIZATION_MONTHS,
	}: Omit<MultiDebtSimulationInput, "debts">,
): StrategySimulationResult {
	const debts = rawDebts.filter((d) => d.principalMinor > 0);
	if (debts.length === 0) {
		return {
			strategy,
			totalMonths: 0,
			debtFreeMonth: startMonth,
			totalInterestMinor: 0,
			totalEscrowMinor: 0,
			totalPaidMinor: 0,
			negativeAmortization: false,
			payoffOrder: [],
			snapshots: [
				{
					monthOffset: 0,
					month: startMonth,
					totalRemainingMinor: 0,
					cumulativeInterestMinor: 0,
					perDebtRemainingMinor: {},
					paidOffDebtIds: [],
				},
			],
		};
	}

	const balances = new Map<string, Minor>(
		debts.map((d) => [d.id, Math.max(0, d.principalMinor)]),
	);
	const interestByDebt = new Map<string, Minor>(debts.map((d) => [d.id, 0]));
	const payoffMonthOffsetByDebt = new Map<string, number>();

	const totalMinBudget = debts.reduce(
		(sum, d) => sum + Math.max(0, d.minimumPaymentMinor),
		0,
	);
	const committedMonthlyBudget =
		strategy === "minimums"
			? totalMinBudget
			: totalMinBudget + Math.max(0, extraMonthlyMinor);

	const initialPerDebt: Record<string, Minor> = {};
	for (const d of debts) initialPerDebt[d.id] = Math.max(0, d.principalMinor);

	const snapshots: MultiDebtMonthSnapshot[] = [
		{
			monthOffset: 0,
			month: startMonth,
			totalRemainingMinor: debts.reduce(
				(s, d) => s + Math.max(0, d.principalMinor),
				0,
			),
			cumulativeInterestMinor: 0,
			perDebtRemainingMinor: initialPerDebt,
			paidOffDebtIds: [],
		},
	];

	let monthOffset = 0;
	let cumulativeInterest = 0;
	let totalEscrow = 0;
	let totalPaid = 0;

	// For snowball, prioritize by balance at the start of the month before minimums shift tiny edges
	while (monthOffset < maxMonths) {
		const activeDebts = debts.filter((d) => (balances.get(d.id) ?? 0) > 0);
		if (activeDebts.length === 0) break;
		monthOffset += 1;

		const orderedForRollover =
			strategy === "minimums"
				? []
				: sortPriorityDebts(activeDebts, balances, strategy);

		let availablePool =
			committedMonthlyBudget +
			(monthOffset === 1 && strategy !== "minimums"
				? Math.max(0, lumpSumMinor)
				: 0);

		for (const debt of activeDebts) {
			const curBal = balances.get(debt.id) ?? 0;
			const interest = computeMonthlyInterestMinor(curBal, debt.aprBasisPoints);
			cumulativeInterest += interest;
			interestByDebt.set(
				debt.id,
				(interestByDebt.get(debt.id) ?? 0) + interest,
			);

			const escrow = Math.max(0, debt.monthlyEscrowFeesMinor);
			const netMin = Math.max(
				0,
				Math.max(0, debt.minimumPaymentMinor) - escrow,
			);
			const neededForPi = curBal + interest;
			const appliedToPi = Math.min(netMin, neededForPi);
			const nextBal = Math.max(0, neededForPi - appliedToPi);
			balances.set(debt.id, nextBal);

			totalEscrow += escrow;
			const spent = appliedToPi + escrow;
			totalPaid += spent;
			availablePool = Math.max(0, availablePool - spent);

			if (nextBal === 0 && !payoffMonthOffsetByDebt.has(debt.id)) {
				payoffMonthOffsetByDebt.set(debt.id, monthOffset);
			}
		}

		if (strategy !== "minimums" && availablePool > 0) {
			for (const target of orderedForRollover) {
				if (availablePool <= 0) break;
				const curBal = balances.get(target.id) ?? 0;
				if (curBal <= 0) continue;
				const extraApplied = Math.min(curBal, availablePool);
				const nextBal = curBal - extraApplied;
				balances.set(target.id, nextBal);
				totalPaid += extraApplied;
				availablePool -= extraApplied;
				if (nextBal === 0 && !payoffMonthOffsetByDebt.has(target.id)) {
					payoffMonthOffsetByDebt.set(target.id, monthOffset);
				}
			}
		}

		const perDebtRemainingMinor: Record<string, Minor> = {};
		const paidOffDebtIds: string[] = [];
		let totalRemainingMinor = 0;
		for (const d of debts) {
			const rem = balances.get(d.id) ?? 0;
			perDebtRemainingMinor[d.id] = rem;
			totalRemainingMinor += rem;
			if (rem === 0) paidOffDebtIds.push(d.id);
		}

		snapshots.push({
			monthOffset,
			month: addMonths(startMonth, monthOffset),
			totalRemainingMinor,
			cumulativeInterestMinor: cumulativeInterest,
			perDebtRemainingMinor,
			paidOffDebtIds,
		});
	}

	const stillRemaining = debts.some((d) => (balances.get(d.id) ?? 0) > 0);
	const initialPriorityOrder =
		strategy === "minimums"
			? [...debts]
			: sortPriorityDebts(
					debts,
					new Map(debts.map((d) => [d.id, d.principalMinor])),
					strategy,
				);
	const priorityRank = new Map(
		initialPriorityOrder.map((d, idx) => [d.id, idx]),
	);

	const payoffOrder: DebtPayoffMilestone[] = debts
		.map((d) => {
			const offset = payoffMonthOffsetByDebt.get(d.id) ?? null;
			return {
				debtId: d.id,
				debtName: d.name,
				type: d.type,
				aprBasisPoints: d.aprBasisPoints,
				startingBalanceMinor: d.principalMinor,
				payoffMonthOffset: offset ?? maxMonths,
				payoffMonth: offset !== null ? addMonths(startMonth, offset) : null,
				interestPaidMinor: interestByDebt.get(d.id) ?? 0,
				orderIndex: 0,
			};
		})
		.sort((a, b) => {
			if (a.payoffMonthOffset !== b.payoffMonthOffset) {
				return a.payoffMonthOffset - b.payoffMonthOffset;
			}
			return (
				(priorityRank.get(a.debtId) ?? 0) - (priorityRank.get(b.debtId) ?? 0)
			);
		})
		.map((milestone, idx) => ({ ...milestone, orderIndex: idx + 1 }));

	return {
		strategy,
		totalMonths: monthOffset,
		debtFreeMonth: stillRemaining ? null : addMonths(startMonth, monthOffset),
		totalInterestMinor: cumulativeInterest,
		totalEscrowMinor: totalEscrow,
		totalPaidMinor: totalPaid,
		negativeAmortization: stillRemaining,
		payoffOrder,
		snapshots,
	};
}

export function simulateMultiDebtStrategies({
	debts: rawDebts,
	extraMonthlyMinor,
	lumpSumMinor = 0,
	startMonth,
	maxMonths = DEFAULT_MAX_AMORTIZATION_MONTHS,
}: MultiDebtSimulationInput): MultiDebtComparisonResult {
	const debts = rawDebts.filter((d) => d.principalMinor > 0);
	const totalStartingBalanceMinor = debts.reduce(
		(sum, d) => sum + d.principalMinor,
		0,
	);
	const totalMinimumPaymentsMinor = debts.reduce(
		(sum, d) => sum + Math.max(0, d.minimumPaymentMinor),
		0,
	);
	const extra = Math.max(0, extraMonthlyMinor);

	const minimums = simulateSingleStrategy(debts, "minimums", {
		extraMonthlyMinor: 0,
		lumpSumMinor: 0,
		startMonth,
		maxMonths,
	});
	const avalanche = simulateSingleStrategy(debts, "avalanche", {
		extraMonthlyMinor: extra,
		lumpSumMinor,
		startMonth,
		maxMonths,
	});
	const snowball = simulateSingleStrategy(debts, "snowball", {
		extraMonthlyMinor: extra,
		lumpSumMinor,
		startMonth,
		maxMonths,
	});

	const avFirst = avalanche.payoffOrder[0]?.payoffMonthOffset ?? 0;
	const sbFirst = snowball.payoffOrder[0]?.payoffMonthOffset ?? 0;

	return {
		debts,
		totalStartingBalanceMinor,
		totalMinimumPaymentsMinor,
		totalMonthlyOutlayMinor: totalMinimumPaymentsMinor + extra,
		minimums,
		avalanche,
		snowball,
		avalancheInterestSavedVsMinimumsMinor: Math.max(
			0,
			minimums.totalInterestMinor - avalanche.totalInterestMinor,
		),
		snowballInterestSavedVsMinimumsMinor: Math.max(
			0,
			minimums.totalInterestMinor - snowball.totalInterestMinor,
		),
		avalancheMonthsSavedVsMinimums: Math.max(
			0,
			minimums.totalMonths - avalanche.totalMonths,
		),
		snowballMonthsSavedVsMinimums: Math.max(
			0,
			minimums.totalMonths - snowball.totalMonths,
		),
		avalancheVsSnowballInterestDeltaMinor:
			snowball.totalInterestMinor - avalanche.totalInterestMinor,
		snowballFirstPayoffAdvantageMonths: avFirst - sbFirst,
	};
}

export function formatAprPercent(aprBasisPoints: number): string {
	return `${(aprBasisPoints / 100).toFixed(2)}%`;
}

export function formatDurationMonths(months: number): string {
	if (months <= 0) return "0 mo";
	const years = Math.floor(months / 12);
	const remainingMonths = months % 12;
	if (years === 0) return `${remainingMonths} mo`;
	if (remainingMonths === 0) return `${years} yr`;
	return `${years} yr ${remainingMonths} mo`;
}
