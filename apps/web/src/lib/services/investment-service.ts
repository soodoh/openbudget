import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { financialAccount, investmentHolding, transaction } from "@/db/schema";
import {
	type BudgetRole,
	INVESTMENT_ACCOUNT_TYPES,
	type InvestmentAccountType,
	isInvestmentAccountType,
	type Minor,
} from "@/lib/contracts/common";
import {
	type CreateHoldingInput,
	createHoldingInputSchema,
	defaultHoldingPricingSource,
	type HoldingDto,
	type InvestmentAccountDetail,
	type InvestmentPortfolioAccountItem,
	type InvestmentPortfolioSummary,
	manualPriceRefusal,
	type UpdateHoldingInput,
	type UpdateInvestmentAccountSettingsInput,
	updateHoldingInputSchema,
	updateInvestmentAccountSettingsInputSchema,
	usesHoldingsValuation,
} from "@/lib/contracts/investments";
import { generateId } from "@/lib/id";
import {
	computePercentageString,
	normalizeDecimalString,
} from "@/lib/investments/decimal";
import type { InvestmentValuationResolvers } from "@/lib/investments/resolvers";
import {
	buildAssetAllocation,
	type HoldingRow,
	resolveInvestmentBalances,
	safeAddMinor,
	summarizeValuatedHoldings,
	valuateHoldings,
} from "@/lib/investments/valuation";
import { createInvestmentValuationResolvers } from "@/lib/market-data/fx-cache";
import type { FxRateRefresher } from "@/lib/market-data/fx-rate-service";
import { createFxRateService } from "@/lib/market-data/fx-runtime";
import { requireAccount } from "./account-service";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	requireBudget,
	requireWriteRole,
	ServiceError,
} from "./payee-service";
import { recordClosedAccountValuation } from "./write-account-balance-snapshot";

export class InvestmentServiceError extends ServiceError {
	constructor(status: ServiceError["status"], message: string) {
		super(status, message);
		this.name = "InvestmentServiceError";
	}
}

type InvestmentAccountRow = typeof financialAccount.$inferSelect & {
	type: InvestmentAccountType;
};

export function requireInvestmentAccount(
	db: DbExecutor,
	budgetId: string,
	accountId: string,
): InvestmentAccountRow {
	const row = requireAccount(db, budgetId, accountId);
	if (!isInvestmentAccountType(row.type)) {
		throw new InvestmentServiceError(
			422,
			"Account is not an investment account",
		);
	}
	return row as InvestmentAccountRow;
}

export function requireOpenInvestmentAccount(account: {
	closed: boolean;
}): void {
	if (account.closed) {
		throw new InvestmentServiceError(
			409,
			"Cannot modify a closed investment account",
		);
	}
}

function loadLedgerBalances(
	db: DbExecutor,
	accountIds: readonly string[],
): Map<string, { working: Minor; cleared: Minor; uncleared: Minor }> {
	const map = new Map<
		string,
		{ working: Minor; cleared: Minor; uncleared: Minor }
	>();
	if (accountIds.length === 0) return map;
	const rows = db
		.select({
			accountId: transaction.accountId,
			working: sql<number>`coalesce(sum(${transaction.amount}), 0)`,
			cleared: sql<number>`coalesce(sum(${transaction.amount}) filter (where ${transaction.cleared} = 1), 0)`,
			uncleared: sql<number>`coalesce(sum(${transaction.amount}) filter (where ${transaction.cleared} = 0), 0)`,
		})
		.from(transaction)
		.where(inArray(transaction.accountId, [...accountIds]))
		.groupBy(transaction.accountId)
		.all();
	for (const row of rows) {
		map.set(row.accountId, {
			working: row.working,
			cleared: row.cleared,
			uncleared: row.uncleared,
		});
	}
	return map;
}

/**
 * A Holding change moves its account's `workingBalance` without touching the
 * account row, so stamp the row. That bumps the **Budget Revision** and puts
 * the account in the next Delta Sync.
 */
export function touchAccount(db: DbExecutor, accountId: string): void {
	db.update(financialAccount)
		.set({ updatedAt: new Date() })
		.where(eq(financialAccount.id, accountId))
		.run();
}

export function sortHoldings(rows: HoldingRow[]): HoldingRow[] {
	return [...rows].sort((a, b) => {
		const symA = a.symbol ?? "\uffff";
		const symB = b.symbol ?? "\uffff";
		return (
			symA.localeCompare(symB) ||
			a.name.localeCompare(b.name) ||
			a.id.localeCompare(b.id)
		);
	});
}

export interface InvestmentServiceDeps {
	/** How Holdings are priced and converted; by default, manual or cached market prices and cached FX rates. */
	resolvers?: InvestmentValuationResolvers;
	/** Caches today's FX rates before Holdings are valued; by default, from the network. */
	fxRates?: FxRateRefresher;
	now?: () => Date;
}

/**
 * Investment Accounts and their Holdings. Every method that returns a
 * valuation first caches today's FX rates for the budget's foreign-currency
 * Holdings (`FxRateRefresher`), then values them from that cache. A write
 * caches them before its transaction and values inside it, so a valuation that
 * cannot be represented rolls the write back.
 */
export class InvestmentService {
	private readonly resolvers: InvestmentValuationResolvers;
	private readonly fxRates: FxRateRefresher;
	private readonly now: () => Date;

	constructor(
		private readonly db: LedgerDb,
		{ resolvers, fxRates, now }: InvestmentServiceDeps = {},
	) {
		this.resolvers = resolvers ?? createInvestmentValuationResolvers(db);
		this.fxRates = fxRates ?? createFxRateService(db);
		this.now = now ?? (() => new Date());
	}

	async getPortfolio(budgetId: string): Promise<InvestmentPortfolioSummary> {
		await this.fxRates.refreshBudgetRates(budgetId);
		return this.valuePortfolio(budgetId);
	}

	private valuePortfolio(budgetId: string): InvestmentPortfolioSummary {
		const budgetRow = requireBudget(this.db, budgetId);
		const investmentAccounts = this.db
			.select()
			.from(financialAccount)
			.where(
				and(
					eq(financialAccount.budgetId, budgetId),
					inArray(financialAccount.type, [...INVESTMENT_ACCOUNT_TYPES]),
				),
			)
			.orderBy(asc(financialAccount.sortOrder), asc(financialAccount.id))
			.all() as InvestmentAccountRow[];

		const accountIds = investmentAccounts.map((acc) => acc.id);
		const ledgerBalances = loadLedgerBalances(this.db, accountIds);
		const allHoldingRows =
			accountIds.length > 0
				? this.db
						.select()
						.from(investmentHolding)
						.where(inArray(investmentHolding.accountId, accountIds))
						.all()
				: [];

		const valuedAll = valuateHoldings({
			budgetId,
			budgetCurrency: budgetRow.currency,
			rows: sortHoldings(allHoldingRows),
			resolvers: this.resolvers,
		});

		const holdingsByAccount = new Map<string, HoldingDto[]>();
		for (const holding of valuedAll.holdings) {
			const list = holdingsByAccount.get(holding.accountId);
			if (list) list.push(holding);
			else holdingsByAccount.set(holding.accountId, [holding]);
		}

		let totalValue = 0;
		let totalHoldingsValue = 0;
		let totalCashSettlement = 0;
		let totalCostBasis = 0;
		let totalPricedCostBasis = 0;
		let totalUnrealizedGainLoss = 0;
		let unpricedHoldingsCount = 0;
		let fxUnavailableCount = 0;
		const openHoldingsForAllocation: HoldingDto[] = [];

		const accounts: InvestmentPortfolioAccountItem[] = investmentAccounts.map(
			(acc) => {
				const ledger = ledgerBalances.get(acc.id)?.working ?? 0;
				const accHoldings = holdingsByAccount.get(acc.id) ?? [];
				const accTotals = summarizeValuatedHoldings(accHoldings);

				const workingBalance = resolveInvestmentBalances({
					valuationMode: acc.valuationMode,
					holdingsMarketValue: accTotals.holdingsMarketValue,
					cashSettlementBalance: acc.cashSettlementBalance,
					ledger: { working: ledger, cleared: ledger, uncleared: 0 },
				}).working;

				if (!acc.closed) {
					totalValue = safeAddMinor(totalValue, workingBalance);
					if (usesHoldingsValuation(acc.valuationMode)) {
						totalHoldingsValue = safeAddMinor(
							totalHoldingsValue,
							accTotals.holdingsMarketValue,
						);
						totalCashSettlement = safeAddMinor(
							totalCashSettlement,
							acc.cashSettlementBalance,
						);
						totalCostBasis = safeAddMinor(
							totalCostBasis,
							accTotals.totalCostBasis,
						);
						totalPricedCostBasis = safeAddMinor(
							totalPricedCostBasis,
							accTotals.pricedCostBasis,
						);
						totalUnrealizedGainLoss = safeAddMinor(
							totalUnrealizedGainLoss,
							accTotals.unrealizedGainLoss,
						);
						unpricedHoldingsCount += accTotals.unpricedHoldingsCount;
						fxUnavailableCount += accTotals.fxUnavailableCount;
						openHoldingsForAllocation.push(...accHoldings);
					}
				}

				return {
					id: acc.id,
					name: acc.name,
					type: acc.type,
					closed: acc.closed,
					notes: acc.notes,
					valuationMode: acc.valuationMode,
					cashSettlementBalance: acc.cashSettlementBalance,
					ledgerBalance: ledger,
					workingBalance,
					holdingsMarketValue: accTotals.holdingsMarketValue,
					totalCostBasis: accTotals.totalCostBasis,
					unrealizedGainLoss: accTotals.unrealizedGainLoss,
					unrealizedGainLossPercent: accTotals.unrealizedGainLossPercent,
					holdingsCount: accHoldings.length,
					pricedHoldingsCount: accTotals.pricedHoldingsCount,
					unpricedHoldingsCount: accTotals.unpricedHoldingsCount,
					fxUnavailableCount: accTotals.fxUnavailableCount,
				};
			},
		);

		return {
			budgetCurrency: budgetRow.currency,
			totalValue,
			totalHoldingsValue,
			totalCashSettlement,
			totalCostBasis,
			totalUnrealizedGainLoss,
			totalUnrealizedGainLossPercent:
				totalPricedCostBasis > 0
					? computePercentageString(
							BigInt(totalUnrealizedGainLoss),
							BigInt(totalPricedCostBasis),
						)
					: null,
			unpricedHoldingsCount,
			fxUnavailableCount,
			accounts,
			allocation: buildAssetAllocation(openHoldingsForAllocation),
		};
	}

	async getAccountDetail(
		budgetId: string,
		accountId: string,
	): Promise<InvestmentAccountDetail> {
		await this.fxRates.refreshBudgetRates(budgetId);
		return this.buildAccountDetail(this.db, budgetId, accountId);
	}

	async listHoldings(
		budgetId: string,
		accountId: string,
	): Promise<HoldingDto[]> {
		return (await this.getAccountDetail(budgetId, accountId)).holdings;
	}

	private buildAccountDetail(
		db: DbExecutor,
		budgetId: string,
		accountId: string,
	): InvestmentAccountDetail {
		return buildInvestmentAccountDetail(
			db,
			budgetId,
			accountId,
			this.resolvers,
		);
	}

	/** One Holding valued inside the transaction that wrote it. */
	private valueHolding(
		tx: DbExecutor,
		budgetId: string,
		accountId: string,
		holdingId: string,
	): HoldingDto {
		const detail = this.buildAccountDetail(tx, budgetId, accountId);
		const holding = detail.holdings.find((h) => h.id === holdingId);
		if (!holding) {
			throw new InvestmentServiceError(404, "Holding not found");
		}
		return holding;
	}

	async createHolding(
		budgetId: string,
		accountId: string,
		draft: CreateHoldingInput,
		actorRole: BudgetRole,
	): Promise<HoldingDto> {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(createHoldingInputSchema, draft);
		const budgetRow = requireBudget(this.db, budgetId);

		const symbol = parsed.symbol ?? null;
		const manualPrice = parsed.manualPrice ?? null;
		const pricingSource =
			parsed.pricingSource ?? defaultHoldingPricingSource(symbol, manualPrice);
		const manualPriceProblem = manualPriceRefusal(pricingSource, manualPrice);
		if (manualPriceProblem) {
			throw new InvestmentServiceError(400, manualPriceProblem);
		}
		const quantity = normalizeDecimalString(parsed.quantity);
		const quoteCurrency = (
			parsed.quoteCurrency ?? budgetRow.currency
		).toUpperCase();

		await this.fxRates.refreshBudgetRates(budgetId, [quoteCurrency]);
		const id = generateId();
		return this.db.transaction(
			(tx) => {
				const account = requireInvestmentAccount(tx, budgetId, accountId);
				requireOpenInvestmentAccount(account);
				tx.insert(investmentHolding)
					.values({
						id,
						accountId,
						symbol,
						name: parsed.name,
						assetClass: parsed.assetClass,
						quantity,
						averageCostBasis: parsed.averageCostBasis,
						quoteCurrency,
						pricingSource,
						manualPrice,
						externalHoldingId: parsed.externalHoldingId ?? null,
					})
					.run();
				touchAccount(tx, accountId);
				return this.valueHolding(tx, budgetId, accountId, id);
			},
			{ behavior: "immediate" },
		);
	}

	async updateHolding(
		budgetId: string,
		accountId: string,
		holdingId: string,
		draft: UpdateHoldingInput,
		actorRole: BudgetRole,
	): Promise<HoldingDto> {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(updateHoldingInputSchema, draft);

		await this.fxRates.refreshBudgetRates(
			budgetId,
			parsed.quoteCurrency === undefined ? [] : [parsed.quoteCurrency],
		);
		return this.db.transaction(
			(tx) => {
				const account = requireInvestmentAccount(tx, budgetId, accountId);
				requireOpenInvestmentAccount(account);
				const existing = tx
					.select()
					.from(investmentHolding)
					.where(
						and(
							eq(investmentHolding.id, holdingId),
							eq(investmentHolding.accountId, accountId),
						),
					)
					.get();
				if (!existing) {
					throw new InvestmentServiceError(404, "Holding not found");
				}

				const nextPricingSource =
					parsed.pricingSource ?? existing.pricingSource;
				const nextManualPrice =
					parsed.manualPrice !== undefined
						? parsed.manualPrice
						: existing.manualPrice;
				const manualPriceProblem = manualPriceRefusal(
					nextPricingSource,
					nextManualPrice,
				);
				if (manualPriceProblem) {
					throw new InvestmentServiceError(400, manualPriceProblem);
				}

				const updateValues: Partial<typeof investmentHolding.$inferInsert> = {
					updatedAt: new Date(),
				};
				if (parsed.symbol !== undefined) updateValues.symbol = parsed.symbol;
				if (parsed.name !== undefined) updateValues.name = parsed.name;
				if (parsed.assetClass !== undefined)
					updateValues.assetClass = parsed.assetClass;
				if (parsed.quantity !== undefined)
					updateValues.quantity = normalizeDecimalString(parsed.quantity);
				if (parsed.averageCostBasis !== undefined)
					updateValues.averageCostBasis = parsed.averageCostBasis;
				if (parsed.quoteCurrency !== undefined)
					updateValues.quoteCurrency = parsed.quoteCurrency;
				if (parsed.pricingSource !== undefined)
					updateValues.pricingSource = parsed.pricingSource;
				if (parsed.manualPrice !== undefined)
					updateValues.manualPrice = parsed.manualPrice;
				if (parsed.externalHoldingId !== undefined)
					updateValues.externalHoldingId = parsed.externalHoldingId;

				tx.update(investmentHolding)
					.set(updateValues)
					.where(eq(investmentHolding.id, holdingId))
					.run();
				touchAccount(tx, accountId);
				return this.valueHolding(tx, budgetId, accountId, holdingId);
			},
			{ behavior: "immediate" },
		);
	}

	deleteHolding(
		budgetId: string,
		accountId: string,
		holdingId: string,
		actorRole: BudgetRole,
	): void {
		requireWriteRole(actorRole);
		this.db.transaction(
			(tx) => {
				const account = requireInvestmentAccount(tx, budgetId, accountId);
				requireOpenInvestmentAccount(account);
				const existing = tx
					.select({ id: investmentHolding.id })
					.from(investmentHolding)
					.where(
						and(
							eq(investmentHolding.id, holdingId),
							eq(investmentHolding.accountId, accountId),
						),
					)
					.get();
				if (!existing) {
					throw new InvestmentServiceError(404, "Holding not found");
				}
				tx.delete(investmentHolding)
					.where(eq(investmentHolding.id, holdingId))
					.run();
				touchAccount(tx, accountId);
			},
			{ behavior: "immediate" },
		);
	}

	async updateAccountSettings(
		budgetId: string,
		accountId: string,
		draft: UpdateInvestmentAccountSettingsInput,
		actorRole: BudgetRole,
	): Promise<InvestmentAccountDetail> {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(
			updateInvestmentAccountSettingsInputSchema,
			draft,
		);

		await this.fxRates.refreshBudgetRates(budgetId);
		return this.db.transaction(
			(tx) => {
				const account = requireInvestmentAccount(tx, budgetId, accountId);
				if (parsed.cashSettlementBalance !== undefined) {
					requireOpenInvestmentAccount(account);
				}
				const updateValues: Partial<typeof financialAccount.$inferInsert> = {
					updatedAt: new Date(),
				};
				if (parsed.valuationMode !== undefined) {
					updateValues.valuationMode = parsed.valuationMode;
				}
				if (parsed.cashSettlementBalance !== undefined) {
					updateValues.cashSettlementBalance = parsed.cashSettlementBalance;
				}
				tx.update(financialAccount)
					.set(updateValues)
					.where(eq(financialAccount.id, accountId))
					.run();
				const detail = this.buildAccountDetail(tx, budgetId, accountId);
				if (detail.valuationMode !== account.valuationMode) {
					recordClosedAccountValuation(
						tx,
						budgetId,
						detail.account,
						this.now(),
					);
				}
				return detail;
			},
			{ behavior: "immediate" },
		);
	}
}

/**
 * An Investment Account's valuation detail, read through `db` (the caller's
 * open DB transaction when it writes first, so overflow rolls the write back).
 */
export function buildInvestmentAccountDetail(
	db: DbExecutor,
	budgetId: string,
	accountId: string,
	resolvers: InvestmentValuationResolvers,
): InvestmentAccountDetail {
	const budgetRow = requireBudget(db, budgetId);
	const account = requireInvestmentAccount(db, budgetId, accountId);
	const ledger = loadLedgerBalances(db, [accountId]).get(accountId) ?? {
		working: 0,
		cleared: 0,
		uncleared: 0,
	};
	const rows = sortHoldings(
		db
			.select()
			.from(investmentHolding)
			.where(eq(investmentHolding.accountId, accountId))
			.all(),
	);
	const valued = valuateHoldings({
		budgetId,
		budgetCurrency: budgetRow.currency,
		rows,
		resolvers,
	});
	const holdingsValuationTotal = safeAddMinor(
		valued.holdingsMarketValue,
		account.cashSettlementBalance,
	);
	const balances = resolveInvestmentBalances({
		valuationMode: account.valuationMode,
		holdingsMarketValue: valued.holdingsMarketValue,
		cashSettlementBalance: account.cashSettlementBalance,
		ledger,
	});

	return {
		account: {
			id: account.id,
			budgetId: account.budgetId,
			name: account.name,
			type: account.type,
			onBudget: account.onBudget,
			closed: account.closed,
			notes: account.notes,
			sortOrder: account.sortOrder,
			valuationMode: account.valuationMode,
			cashSettlementBalance: account.cashSettlementBalance,
			workingBalance: balances.working,
			clearedBalance: balances.cleared,
			unclearedBalance: balances.uncleared,
			linkedCategoryId: null,
		},
		budgetCurrency: budgetRow.currency,
		valuationMode: account.valuationMode,
		cashSettlementBalance: account.cashSettlementBalance,
		ledgerBalance: ledger.working,
		holdingsMarketValue: valued.holdingsMarketValue,
		holdingsValuationTotal,
		totalCostBasis: valued.totalCostBasis,
		unrealizedGainLoss: valued.unrealizedGainLoss,
		unrealizedGainLossPercent: valued.unrealizedGainLossPercent,
		unpricedHoldingsCount: valued.unpricedHoldingsCount,
		fxUnavailableCount: valued.fxUnavailableCount,
		holdings: valued.holdings,
		allocation: valued.allocation,
	};
}
