import { and, asc, inArray, lte } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import { accountBalanceSnapshot, transaction } from "@/db/schema";
import {
	countsInNetWorth,
	DASHBOARD_ACCOUNT_FAMILIES,
	type Day,
	lastDayOfMonth,
	type Minor,
	monthFromDay,
	monthRange,
} from "@/lib/contracts/common";
import { classifyDashboardAccountFamily } from "@/lib/contracts/dashboard";
import { isHoldingsValuedAccount } from "@/lib/contracts/investments";
import type { AccountSummary } from "@/lib/contracts/ledger";
import type { NetWorthPoint, NetWorthReport } from "@/lib/contracts/planning";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import type { InvestmentValuationResolvers } from "@/lib/investments/resolvers";
import { AccountService } from "../account-service";
import type { ReportFilter } from "./report-filter";

type Db = BunSQLiteDatabase<typeof schema>;

/**
 * Net worth at each month-end inside an already-resolved range, valued with the
 * FX rates cached now. With `today`, only months that ended before it count, and
 * a range that includes it ends with a Today point: the live balances the
 * sidebar shows. With `today` null, every month-end in the range counts. Of the
 * filters, only those on accounts and Member Attribution apply, and they read
 * the account's own. Each point counts only the accounts open on its day.
 */
export function computeNetWorth(
	db: Db,
	resolvers: InvestmentValuationResolvers,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
	today: Day | null,
): NetWorthReport {
	const accounts = reportAccounts(db, resolvers, budgetId, filter);
	const monthEnds = monthRange(monthFromDay(startDate), monthFromDay(endDate))
		.map(lastDayOfMonth)
		.filter((day) => day <= endDate && (today === null || day < today));

	const points = balancesOnDays(db, accounts, monthEnds).map(
		(balances, index) => ({
			month: monthFromDay(monthEnds[index]),
			isToday: false,
			...totalsOn(accounts, monthEnds[index], balances),
		}),
	);
	if (today !== null && startDate <= today && today <= endDate) {
		points.push({
			month: monthFromDay(today),
			isToday: true,
			...totalsOn(accounts, today, liveBalances(accounts)),
		});
	}
	return { startDate, endDate, points };
}

/**
 * The totals `computeNetWorth` gives a point on `day`: the live balances when
 * `day` is `today`, and the balances at the end of the day otherwise.
 */
export function computeBalanceTotals(
	db: Db,
	resolvers: InvestmentValuationResolvers,
	budgetId: string,
	day: Day,
	filter: ReportFilter,
	today: Day,
): { assets: Minor; liabilities: Minor; netWorth: Minor } {
	const accounts = reportAccounts(db, resolvers, budgetId, filter);
	const balances =
		day === today
			? liveBalances(accounts)
			: balancesOnDays(db, accounts, [day])[0];
	const { assets, liabilities, netWorth } = totalsOn(accounts, day, balances);
	return { assets, liabilities, netWorth };
}

function reportAccounts(
	db: Db,
	resolvers: InvestmentValuationResolvers,
	budgetId: string,
	filter: ReportFilter,
): AccountSummary[] {
	return new AccountService(db, resolvers)
		.list(budgetId)
		.filter(({ id }) => filter.matchesAccountBalance(id));
}

function liveBalances(accounts: AccountSummary[]): Map<string, Minor> {
	return new Map(
		accounts.map(({ id, workingBalance }) => [id, workingBalance]),
	);
}

/** A day's totals, over the accounts still open on it. */
function totalsOn(
	accounts: AccountSummary[],
	day: Day,
	balances: Map<string, Minor>,
) {
	return totalBalances(
		accounts.filter((account) => countsInNetWorth(account, day)),
		balances,
	);
}

/**
 * Each account's balance on each of `days`, which are in order. An account's
 * latest Account Balance Snapshot on or before the day wins, plus the ledger
 * entries dated after it. An `opening` or `adjustment` entry after the snapshot
 * already sets the ledger to a known balance, so from then on, and before any
 * snapshot, the balance is the ledger's. An Investment Account valued from
 * Holdings never counts its ledger entries, and holds its live valuation until
 * its first snapshot.
 */
function balancesOnDays(
	db: Db,
	accounts: AccountSummary[],
	days: Day[],
): Map<string, Minor>[] {
	const lastDay = days.at(-1);
	if (lastDay === undefined) return [];

	const ledger = new Map<string, Minor>();
	/** Balances carried from a snapshot; other accounts use `ledger`. */
	const carried = new Map<string, Minor>();
	const ledgerValued: string[] = [];
	for (const account of accounts) {
		if (isHoldingsValuedAccount(account)) {
			carried.set(account.id, account.workingBalance);
		} else {
			ledger.set(account.id, 0);
			ledgerValued.push(account.id);
		}
	}

	const entries = db
		.select({
			accountId: transaction.accountId,
			date: transaction.date,
			amount: transaction.amount,
			entryKind: transaction.entryKind,
		})
		.from(transaction)
		.where(
			and(
				inArray(transaction.accountId, ledgerValued),
				lte(transaction.date, lastDay),
			),
		)
		.orderBy(asc(transaction.date))
		.all();
	const snapshots = db
		.select({
			accountId: accountBalanceSnapshot.accountId,
			date: accountBalanceSnapshot.date,
			balance: accountBalanceSnapshot.balance,
		})
		.from(accountBalanceSnapshot)
		.where(
			and(
				inArray(
					accountBalanceSnapshot.accountId,
					accounts.map(({ id }) => id),
				),
				lte(accountBalanceSnapshot.date, lastDay),
			),
		)
		.orderBy(asc(accountBalanceSnapshot.date))
		.all();
	// The sort is stable, so a day's snapshot comes after, and replaces, that
	// day's entries.
	const events = [...entries, ...snapshots].sort((a, b) =>
		a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
	);

	let next = 0;
	return days.map((day) => {
		for (; next < events.length && events[next].date <= day; next += 1) {
			const event = events[next];
			const { accountId } = event;
			if ("balance" in event) {
				carried.set(accountId, event.balance);
				continue;
			}
			ledger.set(accountId, (ledger.get(accountId) ?? 0) + event.amount);
			const balance = carried.get(accountId);
			if (balance === undefined) continue;
			if (event.entryKind === "normal") {
				carried.set(accountId, balance + event.amount);
			} else {
				carried.delete(accountId);
			}
		}
		return new Map([...ledger, ...carried]);
	});
}

/** Totals by account family, for the families that have any of `accounts`. */
function totalBalances(
	accounts: AccountSummary[],
	balances: Map<string, Minor>,
): Omit<NetWorthPoint, "month" | "isToday"> {
	const families = DASHBOARD_ACCOUNT_FAMILIES.flatMap((family) => {
		const members = accounts.filter(
			(account) => classifyDashboardAccountFamily(account) === family,
		);
		if (members.length === 0) return [];
		let assets = 0;
		let liabilities = 0;
		for (const { id } of members) {
			const balance = balances.get(id) ?? 0;
			if (balance > 0) assets += balance;
			else liabilities -= balance;
		}
		return [{ family, assets, liabilities }];
	});
	const assets = families.reduce((sum, family) => sum + family.assets, 0);
	const liabilities = families.reduce(
		(sum, family) => sum + family.liabilities,
		0,
	);
	return { assets, liabilities, netWorth: assets - liabilities, families };
}
