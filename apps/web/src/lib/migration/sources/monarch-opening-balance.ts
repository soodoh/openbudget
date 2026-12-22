import type { Day, Minor } from "@/lib/contracts/common";
import type { MigrationPreviewOpeningAnchor } from "@/lib/contracts/migration";

interface DatedAmount {
	date: Day;
	amount: Minor;
}

export interface OpeningAnchorResult extends MigrationPreviewOpeningAnchor {
	/** The balance the anchored account ends at, or null when not anchored. */
	anchoredBalance: Minor | null;
}

function sum(entries: readonly DatedAmount[]): Minor {
	return entries.reduce((total, { amount }) => total + amount, 0);
}

function earliest(days: readonly Day[]): Day | undefined {
	return days.reduce<Day | undefined>(
		(first, day) => (first === undefined || day < first ? day : first),
		undefined,
	);
}

/**
 * Works out the opening entry that brings one account to a known balance,
 * since Monarch exports often start mid-history.
 *
 * - `currentBalance` undefined: anchor to the latest snapshot, so the balance
 *   on its day equals the snapshot and later transactions add to it. Without
 *   snapshots the account isn't anchored.
 * - `currentBalance` a number: the user entered the balance after every
 *   imported transaction.
 * - `currentBalance` null: the user turned anchoring off.
 */
export function anchorOpeningBalance(
	transactions: readonly DatedAmount[],
	snapshots: readonly { date: Day; balance: Minor }[],
	currentBalance: Minor | null | undefined,
): OpeningAnchorResult {
	const latest = snapshots.reduce<(typeof snapshots)[number] | null>(
		(best, next) => (best === null || next.date > best.date ? next : best),
		null,
	);
	const latestSnapshot = latest && {
		date: latest.date,
		balance: latest.balance,
	};

	let anchoredBalance: Minor;
	const anchorDays = transactions.map(({ date }) => date);
	if (typeof currentBalance === "number") {
		anchoredBalance = currentBalance;
		// An entered balance has no day of its own. Only an account without
		// transactions needs one, and it always has a snapshot.
		if (anchorDays.length === 0 && latest) anchorDays.push(latest.date);
	} else if (currentBalance === undefined && latest) {
		anchoredBalance =
			latest.balance + sum(transactions.filter((tx) => tx.date > latest.date));
		anchorDays.push(latest.date);
	} else {
		return { latestSnapshot, opening: null, anchoredBalance: null };
	}

	const amount = anchoredBalance - sum(transactions);
	const date = earliest(anchorDays);
	return {
		latestSnapshot,
		opening: amount === 0 || date === undefined ? null : { date, amount },
		anchoredBalance,
	};
}
