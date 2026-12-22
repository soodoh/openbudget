/**
 * The idempotent Bank Sync runner. Link backfill uses its pieces; Sync Now,
 * the scheduler and the cron trigger reach it through `sync-scheduler.ts`.
 *
 * Shape: (1) read the connection and links and open the vault, (2) make every
 * provider request, in windows of at most 90 days, before any write, (3)
 * apply everything in one immediate write transaction (bun:sqlite
 * transactions cannot await), dispatching each link by Sync Mode and each
 * posted row through `POSTED_ROW_STAGES`. An Investment Account valued from
 * its Holdings syncs those instead, whatever its Sync Mode, when the provider
 * reports them (`holdings-sync.ts`).
 */
import { and, eq, inArray } from "drizzle-orm";
import {
	bankAccountLink,
	bankConnection,
	budget,
	financialAccount,
} from "@/db/schema";
import { applyBalanceOnly } from "@/lib/bank-sync/balance-only";
import {
	type BankConnectionRow,
	connectionHealth,
	openCredentials,
	type ProviderFetchOutcome,
} from "@/lib/bank-sync/bank-connection-service";
import {
	applyHoldings,
	fetchAccountHoldings,
	holdingsCurrencies,
	syncsHoldings,
} from "@/lib/bank-sync/holdings-sync";
import { applyLinkedRows } from "@/lib/bank-sync/pipeline";
import { runAfterIngestStages } from "@/lib/bank-sync/pipeline/after-ingest";
import {
	addOutcomeCounts,
	type BankAccountLinkRow,
	type OutcomeCounts,
	type PostedRowContext,
	type StageOutcome,
} from "@/lib/bank-sync/pipeline/types";
import {
	getBankSyncProvider,
	type ProviderDeps,
} from "@/lib/bank-sync/providers";
import { applyRemovedRows } from "@/lib/bank-sync/removed-rows";
import {
	type BankSyncProvider,
	BankSyncProviderError,
	type FetchResult,
	findExternalAccount,
	type ProviderErrorMessage,
} from "@/lib/bank-sync/types";
import {
	type BankSyncRunDto,
	importsTransactions,
} from "@/lib/contracts/bank-sync";
import {
	addDays,
	type BankSyncProviderId,
	chunkDayRange,
	type Day,
} from "@/lib/contracts/common";
import { isHoldingsValuedAccount } from "@/lib/contracts/investments";
import type { Vault } from "@/lib/crypto/vault";
import type { FxRateRefresher } from "@/lib/market-data/fx-rate-service";
import { createFxRateService } from "@/lib/market-data/fx-runtime";
import { getTodayInTimezone } from "@/lib/planning/occurrences";
import type { DbExecutor, LedgerDb } from "@/lib/services/payee-service";
import { loadBudgetRuleSet } from "@/lib/services/rule-engine-service";

/** Longest window one provider request may cover. */
export const MAX_SYNC_WINDOW_DAYS = 90;
/**
 * How far before the last sync a later sync looks again, so rows the bank
 * posts late are still picked up. Known rows are skipped, so overlap is safe.
 */
export const RESYNC_OVERLAP_DAYS = 14;

export interface SyncRunnerDeps {
	vault: () => Vault;
	/** Defaults to the shipped adapter with `providerDeps`. */
	resolveProvider?: (id: BankSyncProviderId) => BankSyncProvider;
	providerDeps?: ProviderDeps;
	/** Caches FX rates before synced Holdings are valued; by default, from the network. */
	fxRates?: FxRateRefresher;
}

export function resolveSyncProvider(
	deps: Pick<SyncRunnerDeps, "resolveProvider" | "providerDeps">,
	id: BankSyncProviderId,
): BankSyncProvider {
	return deps.resolveProvider
		? deps.resolveProvider(id)
		: getBankSyncProvider(id, deps.providerDeps);
}

export interface SyncRunResult extends BankSyncRunDto {
	/** Rows per pipeline outcome (`ingested`, `already_synced`, ...). */
	outcomes: OutcomeCounts;
}

/** Inclusive dates to request; null means balances only. */
export type SyncRange = { start: Day; end: Day } | null;

export interface SyncAccountScope {
	/** Balance-scope external account IDs (omit to report all connection accounts). */
	externalAccountIds?: readonly string[];
	/** Transaction-scope external account IDs (omit to default to `externalAccountIds`). */
	transactionAccountIds?: readonly string[];
	/** External account IDs whose Holdings to fetch as well. */
	holdingsAccountIds?: readonly string[];
}

export { openCredentials };

/**
 * Fetches `range` in windows of at most `MAX_SYNC_WINDOW_DAYS` (or the
 * provider's own limit, if lower) and merges the results. All network I/O of
 * a sync happens here, before any DB transaction.
 */
export async function fetchSyncRange(
	provider: BankSyncProvider,
	credentials: string,
	syncState: unknown,
	range: SyncRange,
	scope: SyncAccountScope = {},
): Promise<ProviderFetchOutcome> {
	const windows = !range
		? []
		: provider.maxWindowDays !== undefined
			? chunkDayRange(
					range.start,
					range.end,
					Math.min(provider.maxWindowDays, MAX_SYNC_WINDOW_DAYS),
				)
			: [range];
	const balanceScope =
		scope.externalAccountIds && scope.externalAccountIds.length > 0
			? [...scope.externalAccountIds]
			: undefined;
	const transactionScope =
		scope.transactionAccountIds && scope.transactionAccountIds.length > 0
			? [...scope.transactionAccountIds]
			: undefined;
	const withHoldings = async (
		result: FetchResult,
	): Promise<ProviderFetchOutcome> => {
		const { holdings, providerErrors } = await fetchAccountHoldings(
			provider,
			credentials,
			scope.holdingsAccountIds ?? [],
			result.accounts,
		);
		return {
			ok: true,
			holdings,
			result: {
				...result,
				providerErrors: [...result.providerErrors, ...providerErrors],
			},
		};
	};
	try {
		if (windows.length === 0) {
			return await withHoldings(
				await provider.fetch({
					credentials,
					syncState,
					balancesOnly: true,
					...(balanceScope ? { externalAccountIds: balanceScope } : {}),
				}),
			);
		}
		let state = syncState;
		const results: FetchResult[] = [];
		for (const window of windows) {
			const result = await provider.fetch({
				credentials,
				syncState: state,
				window,
				...(balanceScope ? { externalAccountIds: balanceScope } : {}),
				...(transactionScope
					? { transactionAccountIds: transactionScope }
					: {}),
			});
			state = result.nextSyncState;
			results.push(result);
		}
		return await withHoldings(mergeFetchResults(results));
	} catch (error) {
		if (error instanceof BankSyncProviderError) return { ok: false, error };
		throw error;
	}
}

function mergeFetchResults(results: FetchResult[]): FetchResult {
	const last = results[results.length - 1];
	const errors = new Map<string, ProviderErrorMessage>();
	for (const error of results.flatMap((result) => result.providerErrors)) {
		errors.set(
			`${error.code}\u0000${error.externalAccountId ?? ""}\u0000${error.message}`,
			error,
		);
	}
	return {
		// Balances are as of the latest request.
		accounts: last.accounts,
		transactions: results.flatMap((result) => result.transactions),
		removedExternalTransactionIds: results.flatMap(
			(result) => result.removedExternalTransactionIds ?? [],
		),
		nextSyncState: last.nextSyncState,
		providerErrors: [...errors.values()],
	};
}

/**
 * Caches today's FX rates for the Holdings a fetch reported, so the write can
 * value them. Network I/O: run it before the write transaction.
 */
export async function cacheHoldingsFxRates(
	db: LedgerDb,
	deps: Pick<SyncRunnerDeps, "fxRates">,
	budgetId: string,
	outcome: ProviderFetchOutcome,
): Promise<void> {
	if (!outcome.ok || !outcome.holdings) return;
	const currencies = holdingsCurrencies(outcome.holdings);
	if (currencies.length === 0) return;
	await (deps.fxRates ?? createFxRateService(db)).refreshBudgetRates(
		budgetId,
		currencies,
	);
}

/** The first day a sync of this link asks for. */
export function linkRangeStart(link: BankAccountLinkRow): Day {
	if (!link.lastSyncedBalanceAt) return link.syncStartDate;
	const overlapStart = addDays(
		link.lastSyncedBalanceAt.toISOString().slice(0, 10),
		-RESYNC_OVERLAP_DAYS,
	);
	// Never before the Sync Start Date.
	if (overlapStart <= link.syncStartDate) return link.syncStartDate;
	return overlapStart;
}

/**
 * The range covering every link's next sync, through the Budget's today.
 * `Balance Only` links need no transactions, so they do not widen it.
 */
export function syncRangeFor(
	links: readonly BankAccountLinkRow[],
	today: Day,
): SyncRange {
	const starts = links
		.filter((link) => importsTransactions(link.syncMode))
		.map(linkRangeStart);
	if (starts.length === 0) return null;
	const start = starts.sort()[0];
	return start <= today ? { start, end: today } : null;
}

export function budgetToday(db: DbExecutor, budgetId: string, now: Date): Day {
	const row = db
		.select({ timezone: budget.timezone })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	return getTodayInTimezone(row?.timezone ?? "UTC", now);
}

/**
 * Thrown inside a sync's write transaction when what the fetch was made for
 * changed meanwhile (the connection moved to another Budget, a link now
 * points at another account, or another run took over the lease). The
 * transaction rolls back, so nothing fetched is written.
 */
export class StaleSyncError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "StaleSyncError";
	}
}

/** The link fields a fetch was planned against. */
export type FetchedLink = Pick<BankAccountLinkRow, "id" | "accountId">;

/**
 * Writes a fetch outcome inside the caller's transaction: connection health
 * and provider state, then each requested link's rows and reported balance.
 * Links whose account is closed are left alone. Returns counted outcomes.
 * Throws `StaleSyncError` when the connection's Budget or a link's account
 * changed since the fetch.
 */
export function applySyncResult(
	tx: DbExecutor,
	{
		connection,
		links,
		outcome,
		now,
	}: {
		/** The connection as read before the fetch. */
		connection: BankConnectionRow;
		/** Links to apply, as read before the fetch; removed ones are skipped. */
		links: readonly FetchedLink[];
		outcome: ProviderFetchOutcome;
		now: Date;
	},
): OutcomeCounts {
	const current = tx
		.select({ budgetId: bankConnection.budgetId })
		.from(bankConnection)
		.where(eq(bankConnection.id, connection.id))
		.get();
	if (current?.budgetId !== connection.budgetId) {
		throw new StaleSyncError(
			"The Bank Connection moved to another budget during the sync. It will sync again.",
		);
	}
	tx.update(bankConnection)
		.set({
			...connectionHealth(outcome),
			...(outcome.ok ? { syncState: outcome.result.nextSyncState } : {}),
		})
		.where(eq(bankConnection.id, connection.id))
		.run();
	if (!outcome.ok || links.length === 0) return {};
	const { result } = outcome;
	const fetchedAccountIds = new Map(
		links.map((link) => [link.id, link.accountId]),
	);

	const linked = tx
		.select({ link: bankAccountLink, account: financialAccount })
		.from(bankAccountLink)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, bankAccountLink.accountId),
		)
		.where(
			and(
				eq(bankAccountLink.bankConnectionId, connection.id),
				inArray(bankAccountLink.id, [...fetchedAccountIds.keys()]),
			),
		)
		.all();
	if (
		linked.some(({ link }) => fetchedAccountIds.get(link.id) !== link.accountId)
	) {
		throw new StaleSyncError(
			"A linked account changed during the sync. It will sync again.",
		);
	}
	const ruleSet = loadBudgetRuleSet(tx, connection.budgetId);
	const counts: OutcomeCounts = {};
	const ingestedIds: string[] = [];
	const settledFileRowIds = new Set<string>();
	const collectIngested = (settled: StageOutcome) => {
		if (settled.done && settled.outcome === "ingested" && settled.transactionId)
			ingestedIds.push(settled.transactionId);
	};

	for (const { link, account } of linked) {
		if (account.closed) continue;
		const ctx: PostedRowContext = {
			tx,
			budgetId: connection.budgetId,
			account,
			link,
			connection: { id: connection.id, provider: connection.provider },
			ruleSet,
			now,
			settledFileRowIds,
		};
		const rows = result.transactions.filter(
			(row) => row.externalAccountId === link.externalAccountId,
		);
		const reported = findExternalAccount(
			result.accounts,
			link.externalAccountId,
		);
		const holdings = isHoldingsValuedAccount(account)
			? outcome.holdings?.get(link.externalAccountId)
			: undefined;
		let linkCounts: OutcomeCounts = {};
		if (holdings !== undefined) {
			// Valued from its Holdings, so the sync writes no ledger rows. Null means
			// the provider could not supply them: keep what is stored.
			if (holdings) {
				linkCounts = applyHoldings(ctx, {
					reported: holdings,
					today: budgetToday(tx, connection.budgetId, now),
				});
			}
		} else {
			switch (link.syncMode) {
				case "transactions_and_balance":
					linkCounts = applyLinkedRows(ctx, rows, collectIngested);
					Object.assign(
						linkCounts,
						applyRemovedRows(ctx, result.removedExternalTransactionIds ?? []),
					);
					break;
				case "balance_only":
					if (reported) {
						linkCounts = applyBalanceOnly(ctx, {
							balance: reported.balance,
							today: budgetToday(tx, connection.budgetId, now),
						});
					}
					break;
			}
		}
		addOutcomeCounts(counts, linkCounts);

		if (reported) {
			tx.update(bankAccountLink)
				.set({
					lastSyncedBalance: reported.balance,
					lastSyncedBalanceAt: now,
				})
				.where(eq(bankAccountLink.id, link.id))
				.run();
		}
	}
	const afterCounts = runAfterIngestStages(
		{ tx, budgetId: connection.budgetId, now },
		ingestedIds,
	);
	addOutcomeCounts(counts, afterCounts);
	return counts;
}

export function toSyncRunResult(
	outcome: ProviderFetchOutcome | { ok: false; error: string },
	outcomes: OutcomeCounts,
): SyncRunResult {
	return {
		ok: outcome.ok,
		error: outcome.ok
			? null
			: typeof outcome.error === "string"
				? outcome.error
				: outcome.error.message,
		importedCount: outcomes.ingested ?? 0,
		outcomes,
	};
}

/**
 * True while `lease` is still the connection's lease: no other run took it
 * over after it expired. Read inside the write transaction, so no other run
 * can take it before the write commits.
 */
function holdsLease(
	tx: DbExecutor,
	connectionId: string,
	lease: Date,
): boolean {
	const row = tx
		.select({ lockedUntil: bankConnection.lockedUntil })
		.from(bankConnection)
		.where(eq(bankConnection.id, connectionId))
		.get();
	return row?.lockedUntil?.getTime() === lease.getTime();
}

/**
 * Syncs the links of one Bank Connection (all of them, or just `linkIds`).
 * Safe to repeat: known rows are skipped. A provider failure is recorded on
 * the connection and returned, not thrown. Callers hold the connection's
 * sync lease (`sync-scheduler.ts`), so runs never overlap: the write checks
 * that the lease is still theirs and writes nothing otherwise. `clock` is
 * read when the run starts and again when it writes.
 */
export async function runConnectionSync(
	db: LedgerDb,
	connectionId: string,
	{
		clock,
		deps,
		linkIds,
		lease,
	}: {
		clock: () => Date;
		deps: SyncRunnerDeps;
		linkIds?: readonly string[];
		/** The caller's lease; the write is skipped once it is lost. */
		lease?: Date;
	},
): Promise<SyncRunResult> {
	const connection = db
		.select()
		.from(bankConnection)
		.where(eq(bankConnection.id, connectionId))
		.get();
	if (!connection) {
		return toSyncRunResult(
			{ ok: false, error: "Bank Connection not found" },
			{},
		);
	}
	const opened = openCredentials(deps.vault(), connection);
	if (!opened.ok) {
		db.update(bankConnection)
			.set({ status: "reconnect_required", lastError: opened.error })
			.where(eq(bankConnection.id, connection.id))
			.run();
		return toSyncRunResult(opened, {});
	}
	const provider = resolveSyncProvider(deps, connection.provider);
	const linked = db
		.select({ link: bankAccountLink, account: financialAccount })
		.from(bankAccountLink)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, bankAccountLink.accountId),
		)
		.where(eq(bankAccountLink.bankConnectionId, connection.id))
		.all()
		.filter(({ link }) => !linkIds || linkIds.includes(link.id));
	const links = linked.map(({ link }) => link);
	const holdingsAccountIds = linked
		.filter(({ account }) => syncsHoldings(provider, account))
		.map(({ link }) => link.externalAccountId);
	// Their transactions are not fetched either: a skipped row would be lost.
	const ledgerLinks = links.filter(
		(link) => !holdingsAccountIds.includes(link.externalAccountId),
	);
	const outcome = await fetchSyncRange(
		provider,
		opened.credentials,
		connection.syncState ?? null,
		syncRangeFor(ledgerLinks, budgetToday(db, connection.budgetId, clock())),
		{
			transactionAccountIds: ledgerLinks
				.filter((link) => importsTransactions(link.syncMode))
				.map((link) => link.externalAccountId),
			holdingsAccountIds,
		},
	);
	await cacheHoldingsFxRates(db, deps, connection.budgetId, outcome);
	try {
		const outcomes = db.transaction(
			(tx) => {
				if (lease && !holdsLease(tx, connection.id, lease)) {
					throw new StaleSyncError(
						"Another sync took over this Bank Connection. It will sync again.",
					);
				}
				return applySyncResult(tx, {
					connection,
					links,
					outcome,
					now: clock(),
				});
			},
			{ behavior: "immediate" },
		);
		return toSyncRunResult(outcome, outcomes);
	} catch (error) {
		if (!(error instanceof StaleSyncError)) throw error;
		return toSyncRunResult({ ok: false, error: error.message }, {});
	}
}
