/**
 * Syncing the Holdings of an Investment Account that is valued from them. Each
 * sync makes the account's synced Holdings (those with an `externalHoldingId`)
 * match what the provider reports, and never touches the ones a user added.
 * Nothing here writes ledger transactions.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { financialAccount, investmentHolding } from "@/db/schema";
import type {
	OutcomeCounts,
	PostedRowContext,
} from "@/lib/bank-sync/pipeline/types";
import {
	type BankSyncProvider,
	BankSyncProviderError,
	type ProviderErrorMessage,
	type ProviderHolding,
	type ProviderHoldingsResult,
} from "@/lib/bank-sync/types";
import {
	type Day,
	isIsoCurrencyCode,
	isValidMinor,
	type Minor,
} from "@/lib/contracts/common";
import {
	isHoldingsValuedAccount,
	isValidHoldingQuantity,
} from "@/lib/contracts/investments";
import { generateId } from "@/lib/id";
import {
	changeHolding,
	type HoldingDecision,
	type HoldingValues,
	newHolding,
} from "@/lib/investments/holding-change";
import { createInvestmentValuationResolvers } from "@/lib/market-data/fx-cache";
import { cacheInstitutionPrice } from "@/lib/market-data/price-cache";
import { buildInvestmentAccountDetail } from "@/lib/services/investment-service";
import { writeAccountBalanceSnapshot } from "@/lib/services/write-account-balance-snapshot";

const MAX_QUANTITY_DECIMALS = 18;
const MAX_NAME_LENGTH = 120;
const MAX_SYMBOL_LENGTH = 32;

/** What one external account reported, reduced to Holdings that can be stored. */
export interface AccountHoldings {
	cashSettlementBalance: Minor;
	holdings: ProviderHolding[];
}

/** Whether a sync of `account` through `provider` writes its Holdings. */
export function syncsHoldings(
	provider: BankSyncProvider,
	account: Pick<
		typeof financialAccount.$inferSelect,
		"type" | "valuationMode" | "closed"
	>,
): boolean {
	return (
		provider.fetchInvestmentsHoldings !== undefined &&
		!account.closed &&
		isHoldingsValuedAccount(account)
	);
}

/**
 * Fetches the Holdings of `requested` accounts, limited to those the provider
 * still reports (`reported`): Plaid refuses a whole request that names an
 * account it no longer has. An account maps to null when the provider could not
 * supply its Holdings, which is not the same as holding nothing.
 *
 * A refusal (such as a bank or login without investment access) becomes a
 * provider message, so it does not stop the connection's other accounts. A
 * failure that needs Reconnect or a retry is thrown.
 */
export async function fetchAccountHoldings(
	provider: BankSyncProvider,
	credentials: string,
	requested: readonly string[],
	reported: readonly { externalAccountId: string }[],
): Promise<{
	holdings: ReadonlyMap<string, AccountHoldings | null>;
	providerErrors: ProviderErrorMessage[];
}> {
	const holdings = new Map<string, AccountHoldings | null>(
		requested.map((id) => [id, null]),
	);
	const available = reported
		.map(({ externalAccountId }) => externalAccountId)
		.filter((id) => holdings.has(id));
	if (!provider.fetchInvestmentsHoldings || available.length === 0) {
		return { holdings, providerErrors: [] };
	}
	let result: ProviderHoldingsResult;
	try {
		result = await provider.fetchInvestmentsHoldings({
			credentials,
			externalAccountIds: available,
		});
	} catch (error) {
		if (!(error instanceof BankSyncProviderError) || error.kind !== "provider")
			throw error;
		return {
			holdings,
			providerErrors: [
				{
					code: "holdings_unavailable",
					message: `Holdings were not synced. ${error.message}`,
				},
			],
		};
	}
	const providerErrors: ProviderErrorMessage[] = [];
	for (const account of result.accounts) {
		if (!holdings.has(account.externalAccountId)) continue;
		const accepted: ProviderHolding[] = [];
		for (const holding of result.holdings) {
			if (holding.externalAccountId !== account.externalAccountId) continue;
			const checked = checkHolding(holding);
			if (checked.ok) accepted.push(checked.holding);
			else {
				providerErrors.push({
					code: "holding_not_supported",
					message: checked.refusal,
					externalAccountId: account.externalAccountId,
				});
			}
		}
		holdings.set(account.externalAccountId, {
			cashSettlementBalance: account.cashSettlementBalance,
			holdings: accepted,
		});
	}
	return { holdings, providerErrors };
}

/** Fits a reported Holding to what a Holding can store, or says why it can't. */
function checkHolding(
	reported: ProviderHolding,
): { ok: true; holding: ProviderHolding } | { ok: false; refusal: string } {
	const name = reported.name.trim().slice(0, MAX_NAME_LENGTH);
	const refuse = (reason: string) => ({
		ok: false as const,
		refusal: `${name} was not synced: ${reason}`,
	});
	if (reported.quantity.startsWith("-")) {
		return refuse("OpenBudget can't track a short position.");
	}
	const [whole, fraction] = reported.quantity.split(".");
	const quantity = fraction
		? `${whole}.${fraction.slice(0, MAX_QUANTITY_DECIMALS)}`
		: whole;
	if (!isValidHoldingQuantity(quantity)) {
		return refuse("its quantity can't be read.");
	}
	const quoteCurrency = reported.quoteCurrency.toUpperCase();
	if (!isIsoCurrencyCode(quoteCurrency)) {
		return refuse(`${reported.quoteCurrency} is not a supported currency.`);
	}
	const symbol = reported.symbol?.trim().toUpperCase() ?? "";
	const cost = reported.averageCostBasis;
	const price = reported.institutionPrice ?? null;
	return {
		ok: true,
		holding: {
			...reported,
			name,
			quantity,
			quoteCurrency,
			symbol: symbol && symbol.length <= MAX_SYMBOL_LENGTH ? symbol : null,
			averageCostBasis:
				cost !== null && isValidMinor(cost) && cost >= 0 ? cost : null,
			institutionPrice: price?.startsWith("-") ? null : price,
		},
	};
}

/** The currencies valuing the fetched Holdings needs FX Rates for. */
export function holdingsCurrencies(
	fetched: ReadonlyMap<string, AccountHoldings | null>,
): string[] {
	return [
		...new Set(
			[...fetched.values()].flatMap((account) =>
				(account?.holdings ?? []).map(({ quoteCurrency }) => quoteCurrency),
			),
		),
	];
}

/**
 * Makes the account's synced Holdings and cash settlement balance match
 * `reported`, then records what the account is now worth as the day's snapshot
 * (source `sync`). Runs inside the sync's write transaction.
 */
export function applyHoldings(
	ctx: PostedRowContext,
	{ reported, today }: { reported: AccountHoldings; today: Day },
): OutcomeCounts {
	const { tx, budgetId, account, connection, now } = ctx;
	const stored = tx
		.select()
		.from(investmentHolding)
		.where(
			and(
				eq(investmentHolding.accountId, account.id),
				isNotNull(investmentHolding.externalHoldingId),
			),
		)
		.all();
	const byExternalId = new Map(
		stored.map((row) => [row.externalHoldingId, row]),
	);
	const kept = new Set<string>();
	for (const holding of reported.holdings) {
		const existing = byExternalId.get(holding.externalHoldingId);
		if (existing) {
			kept.add(existing.id);
			tx.update(investmentHolding)
				.set(requireHolding(changeSyncedHolding(existing, holding)))
				.where(eq(investmentHolding.id, existing.id))
				.run();
		} else {
			tx.insert(investmentHolding)
				.values({
					id: generateId(),
					accountId: account.id,
					...requireHolding(
						newHolding({
							...syncedFields(holding),
							averageCostBasis: holding.averageCostBasis ?? 0,
							// Even without a symbol: the institution's price values it.
							pricingSource: "market",
							externalHoldingId: holding.externalHoldingId,
						}),
					),
				})
				.run();
		}
		if (holding.institutionPrice) {
			cacheInstitutionPrice(tx, {
				provider: connection.provider,
				externalHoldingId: holding.externalHoldingId,
				symbol: holding.symbol,
				assetClass: holding.assetClass,
				price: holding.institutionPrice,
				currency: holding.quoteCurrency,
				asOf: holding.institutionPriceAsOf ?? null,
				today,
				fetchedAt: now,
			});
		}
	}
	const closed = stored.filter((row) => !kept.has(row.id));
	if (closed.length > 0) {
		tx.delete(investmentHolding)
			.where(
				inArray(
					investmentHolding.id,
					closed.map((row) => row.id),
				),
			)
			.run();
	}
	// Written even when unchanged: a new price moves the account's balance too,
	// and stamping the row puts it in the next Delta Sync.
	tx.update(financialAccount)
		.set({
			cashSettlementBalance: reported.cashSettlementBalance,
			updatedAt: new Date(),
		})
		.where(eq(financialAccount.id, account.id))
		.run();
	const { account: valued } = buildInvestmentAccountDetail(
		tx,
		budgetId,
		account.id,
		createInvestmentValuationResolvers(tx, { now: () => now }),
	);
	writeAccountBalanceSnapshot(tx, account.id, {
		date: today,
		balance: valued.workingBalance,
		source: "sync",
	});
	return {
		holding_added: reported.holdings.length - kept.size,
		holding_updated: kept.size,
		holding_removed: closed.length,
	};
}

/** The fields the provider decides on every sync. */
function syncedFields(holding: ProviderHolding) {
	return {
		symbol: holding.symbol,
		name: holding.name,
		assetClass: holding.assetClass,
		quantity: holding.quantity,
		quoteCurrency: holding.quoteCurrency,
	};
}

/**
 * How a sync changes a stored Holding. The user's pricing source and manual
 * price stay, and so does an average cost they entered when the provider
 * reports none. Those amounts are in the quote currency, so when the provider
 * reports another currency they are dropped and the market prices the Holding.
 */
function changeSyncedHolding(
	existing: HoldingValues,
	holding: ProviderHolding,
): HoldingDecision {
	const fields = syncedFields(holding);
	if (holding.quoteCurrency !== existing.quoteCurrency.toUpperCase()) {
		return changeHolding(existing, {
			...fields,
			averageCostBasis: holding.averageCostBasis ?? 0,
			pricingSource: "market",
			manualPrice: null,
		});
	}
	return changeHolding(existing, {
		...fields,
		averageCostBasis: holding.averageCostBasis ?? undefined,
	});
}

function requireHolding(decision: HoldingDecision): HoldingValues {
	if (!decision.ok) throw new Error(decision.refusal);
	return decision.holding;
}
