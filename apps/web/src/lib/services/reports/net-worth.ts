import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import {
	accountBalanceSnapshot,
	financialAccount,
	transaction,
} from "@/db/schema";
import {
	type Day,
	lastDayOfMonth,
	type Month,
	monthFromDay,
	monthRange,
} from "@/lib/contracts/common";
import { isHoldingsValuedAccount } from "@/lib/contracts/investments";
import type { NetWorthPoint, NetWorthReport } from "@/lib/contracts/planning";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import type { InvestmentValuationResolvers } from "@/lib/investments/resolvers";
import { AccountService } from "../account-service";
import type { ReportFilter } from "./report-filter";

type Db = BunSQLiteDatabase<typeof schema>;

/**
 * Month-end net worth over an already-resolved range, valued with the FX rates
 * cached now. The last month's point is the balance on the range's last day. A
 * Holdings-mode Investment Account counts with its latest Account Balance
 * Snapshot on or before the month's end, or its live valuation before it has one;
 * every other account counts with its ledger balance. Of the filters, only those
 * on accounts and Member Attribution apply, and they read the account's own.
 */
export function computeNetWorth(
	db: Db,
	resolvers: InvestmentValuationResolvers,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
): NetWorthReport {
	const startMonth = monthFromDay(startDate);
	const months = monthRange(startMonth, monthFromDay(endDate));

	const txRows = db
		.select({
			accountId: transaction.accountId,
			date: transaction.date,
			amount: transaction.amount,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				lte(transaction.date, endDate),
			),
		)
		.all()
		.filter(({ accountId }) => filter.matchesAccountBalance(accountId));

	// A Holdings-mode Investment Account's balance is never a ledger sum, so
	// its ledger entries are left out. This is its live valuation, the same
	// `workingBalance` the sidebar shows, for months without a snapshot.
	const holdingsValued = new Map<string, number>();
	for (const account of new AccountService(db, resolvers).list(budgetId)) {
		if (
			isHoldingsValuedAccount(account) &&
			filter.matchesAccountBalance(account.id)
		) {
			holdingsValued.set(account.id, account.workingBalance);
		}
	}

	const snapshots = loadSnapshots(db, [...holdingsValued.keys()], endDate);

	const runningBalance = new Map<string, number>(holdingsValued);
	const monthlyDeltas = new Map<Month, Map<string, number>>();
	for (const m of months) {
		monthlyDeltas.set(m, new Map());
	}

	for (const tx of txRows) {
		if (holdingsValued.has(tx.accountId)) continue;
		const txMonth = monthFromDay(tx.date);
		if (txMonth < startMonth) {
			runningBalance.set(
				tx.accountId,
				(runningBalance.get(tx.accountId) ?? 0) + tx.amount,
			);
		} else {
			const deltaMap = monthlyDeltas.get(txMonth);
			if (deltaMap) {
				deltaMap.set(
					tx.accountId,
					(deltaMap.get(tx.accountId) ?? 0) + tx.amount,
				);
			}
		}
	}

	let nextSnapshot = 0;
	const points: NetWorthPoint[] = months.map((month) => {
		const deltaMap = monthlyDeltas.get(month);
		if (deltaMap) {
			for (const [accountId, delta] of deltaMap.entries()) {
				runningBalance.set(
					accountId,
					(runningBalance.get(accountId) ?? 0) + delta,
				);
			}
		}

		const monthEnd = lastDayOfMonth(month);
		while (snapshots[nextSnapshot]?.date <= monthEnd) {
			const { accountId, balance } = snapshots[nextSnapshot];
			runningBalance.set(accountId, balance);
			nextSnapshot += 1;
		}

		let assets = 0;
		let liabilities = 0;
		for (const balance of runningBalance.values()) {
			if (balance > 0) {
				assets += balance;
			} else if (balance < 0) {
				liabilities += -balance;
			}
		}

		return {
			month,
			assets,
			liabilities,
			netWorth: assets - liabilities,
		};
	});

	return {
		startDate,
		endDate,
		points,
	};
}

/** The accounts' snapshots through `endDay`, oldest first. */
function loadSnapshots(db: Db, accountIds: string[], endDay: Day) {
	if (accountIds.length === 0) return [];
	return db
		.select({
			accountId: accountBalanceSnapshot.accountId,
			date: accountBalanceSnapshot.date,
			balance: accountBalanceSnapshot.balance,
		})
		.from(accountBalanceSnapshot)
		.where(
			and(
				inArray(accountBalanceSnapshot.accountId, accountIds),
				lte(accountBalanceSnapshot.date, endDay),
			),
		)
		.orderBy(asc(accountBalanceSnapshot.date))
		.all();
}
