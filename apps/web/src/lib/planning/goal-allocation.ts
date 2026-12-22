import type { GoalAllocationMode, Minor } from "@/lib/contracts/common";
import type {
	AccountAllocationSummary,
	GoalAllocationSlice,
} from "@/lib/contracts/goals";

/** What an account can fund: its working balance, or nothing when overdrawn. */
export function allocationCapacity(accountBalance: Minor): Minor {
	return Math.max(0, accountBalance);
}

/** What a **Fund Allocation** claims from an account holding `accountBalance`. */
export function effectiveAllocation(
	allocation: {
		allocationMode: GoalAllocationMode;
		allocatedAmount?: Minor;
	},
	accountBalance: Minor,
): Minor {
	return allocation.allocationMode === "full_balance"
		? allocationCapacity(accountBalance)
		: (allocation.allocatedAmount ?? 0);
}

/** Totals one account's claims (`slices`, in Goal sort order) against its balance. */
export function summarizeAccountAllocation(
	account: Pick<
		AccountAllocationSummary,
		"accountId" | "accountName" | "accountType" | "accountBalance"
	>,
	slices: GoalAllocationSlice[],
): AccountAllocationSummary {
	const allocatedTotal = slices.reduce((sum, slice) => sum + slice.amount, 0);
	const remaining = allocationCapacity(account.accountBalance) - allocatedTotal;
	return {
		...account,
		allocatedTotal,
		unallocated: Math.max(0, remaining),
		overAllocated: Math.max(0, -remaining),
		slices,
	};
}

/**
 * The most `goalId` can claim without over-allocating the account: its capacity
 * less what the other Goals claim.
 */
export function safeAllocationHeadroom(
	account: Pick<AccountAllocationSummary, "accountBalance" | "slices">,
	goalId: string,
): Minor {
	const claimedByOthers = account.slices.reduce(
		(sum, slice) => (slice.goalId === goalId ? sum : sum + slice.amount),
		0,
	);
	return Math.max(
		0,
		allocationCapacity(account.accountBalance) - claimedByOthers,
	);
}

/**
 * **Trim to fit**: the reduced amounts that bring an account's overflow to 0,
 * taken from the last Goal in sort order first. Goals left out keep their
 * allocation as it is.
 */
export function trimAllocationsToFit(
	account: Pick<AccountAllocationSummary, "overAllocated" | "slices">,
): { goalId: string; amount: Minor }[] {
	const trimmed: { goalId: string; amount: Minor }[] = [];
	let excess = account.overAllocated;
	for (const slice of [...account.slices].reverse()) {
		if (excess <= 0) break;
		const reduction = Math.min(slice.amount, excess);
		if (reduction === 0) continue;
		excess -= reduction;
		trimmed.push({ goalId: slice.goalId, amount: slice.amount - reduction });
	}
	return trimmed;
}
