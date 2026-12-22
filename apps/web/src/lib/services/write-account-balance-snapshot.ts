import { accountBalanceSnapshot } from "@/db/schema";
import type {
	AccountBalanceSnapshotSource,
	Day,
	Minor,
} from "@/lib/contracts/common";
import { isHoldingsValuedAccount } from "@/lib/contracts/investments";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import { budgetValuationDate } from "@/lib/market-data/budget-valuation-date";
import type { DbExecutor } from "./payee-service";

/**
 * Writes the account's snapshot for `date`, replacing any earlier one for
 * that day, inside the caller's open DB transaction.
 */
export function writeAccountBalanceSnapshot(
	tx: DbExecutor,
	accountId: string,
	{
		date,
		balance,
		source,
	}: { date: Day; balance: Minor; source: AccountBalanceSnapshotSource },
) {
	return tx
		.insert(accountBalanceSnapshot)
		.values({ id: generateId(), accountId, date, balance, source })
		.onConflictDoUpdate({
			target: [accountBalanceSnapshot.accountId, accountBalanceSnapshot.date],
			set: { balance, source, updatedAt: new Date() },
		})
		.returning()
		.get();
}

/**
 * Records today's value of a closed account that is valued from Holdings. The
 * daily refresh skips closed accounts, and Net Worth carries the last snapshot
 * forward, so without this a reopened account's history would hold an old value
 * across the days it was closed.
 */
export function recordClosedAccountValuation(
	tx: DbExecutor,
	budgetId: string,
	account: Pick<
		AccountSummary,
		"id" | "type" | "closed" | "valuationMode" | "workingBalance"
	>,
	now: Date,
): void {
	if (!account.closed || !isHoldingsValuedAccount(account)) return;
	writeAccountBalanceSnapshot(tx, account.id, {
		date: budgetValuationDate(tx, budgetId, now),
		balance: account.workingBalance,
		source: "valuation",
	});
}
