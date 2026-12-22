import type {
	BankSyncProvider,
	FetchRequest,
	FetchResult,
	HoldingsRequest,
	ProviderAccount,
	ProviderHolding,
	ProviderHoldingsResult,
	ProviderTransaction,
} from "@/lib/bank-sync/types";
import { BankSyncProviderError } from "@/lib/bank-sync/types";

/**
 * An in-memory Bank Sync provider for pipeline tests: no HTTP. It serves the
 * accounts and transactions you give it, filters transactions by the request
 * window like a date-window provider, and records every request.
 */
export function fakeProvider({
	accounts = [],
	transactions = [],
	maxWindowDays = 90,
	holdings,
}: {
	accounts?: ProviderAccount[];
	transactions?: ProviderTransaction[];
	maxWindowDays?: number;
	/** Makes the provider report Holdings, as Plaid does. */
	holdings?: ProviderHoldingsResult;
} = {}) {
	const state = {
		accounts: [...accounts],
		transactions: [...transactions],
		/** Ids every fetch reports as removed, like a cursor provider. */
		removedExternalTransactionIds: [] as string[],
		/** Set to make every fetch fail with this error. */
		failWith: null as BankSyncProviderError | null,
		/** Set to hold every fetch until this promise settles. */
		holdUntil: null as Promise<void> | null,
		holdings: holdings ?? { accounts: [], holdings: [] },
		/** Set to make only the Holdings request fail with this error. */
		failHoldingsWith: null as BankSyncProviderError | null,
	};
	const holdingsRequests: Omit<HoldingsRequest, "credentials">[] = [];
	const requests: Omit<FetchRequest, "credentials">[] = [];
	const credentialsSeen: string[] = [];
	const provider: BankSyncProvider = {
		id: "simplefin",
		maxWindowDays,
		async connect() {
			throw new BankSyncProviderError("setup", "Not supported by the fake");
		},
		async fetch({ credentials, ...request }): Promise<FetchResult> {
			requests.push(request);
			credentialsSeen.push(credentials);
			if (state.holdUntil) await state.holdUntil;
			if (state.failWith) throw state.failWith;
			const { window } = request;
			return {
				accounts: state.accounts,
				transactions: request.balancesOnly
					? []
					: state.transactions.filter(
							(row) =>
								!window || (row.date >= window.start && row.date <= window.end),
						),
				removedExternalTransactionIds: request.balancesOnly
					? []
					: state.removedExternalTransactionIds,
				nextSyncState: { fetched: requests.length },
				providerErrors: [],
			};
		},
		...(holdings
			? {
					async fetchInvestmentsHoldings({
						credentials,
						...request
					}: HoldingsRequest) {
						holdingsRequests.push(request);
						credentialsSeen.push(credentials);
						if (state.failHoldingsWith) throw state.failHoldingsWith;
						return state.holdings;
					},
				}
			: {}),
	};
	return { provider, state, requests, holdingsRequests, credentialsSeen };
}

export function providerHolding(
	overrides: Partial<ProviderHolding> = {},
): ProviderHolding {
	return {
		externalHoldingId: "sec-vti",
		externalAccountId: "BROKERAGE",
		symbol: "VTI",
		name: "Vanguard Total Stock Market ETF",
		assetClass: "us_equity",
		quantity: "10",
		averageCostBasis: null,
		quoteCurrency: "USD",
		institutionPrice: null,
		institutionPriceAsOf: null,
		...overrides,
	};
}

export function providerAccount(
	overrides: Partial<ProviderAccount> = {},
): ProviderAccount {
	return {
		externalAccountId: "ACT-1",
		name: "Everyday Checking",
		institution: "First Bank",
		currency: "USD",
		balance: 0,
		availableBalance: null,
		balanceDate: "2025-12-01",
		...overrides,
	};
}

export function providerTransaction(
	overrides: Partial<ProviderTransaction> = {},
): ProviderTransaction {
	return {
		externalTransactionId: "TRN-1",
		externalAccountId: "ACT-1",
		date: "2025-11-15",
		amount: -1000,
		originalStatement: "POS PURCHASE",
		payeeName: null,
		memo: null,
		pending: false,
		...overrides,
	};
}
