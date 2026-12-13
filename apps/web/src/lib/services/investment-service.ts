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
	type HoldingDto,
	type InvestmentAccountDetail,
	type InvestmentPortfolioAccountItem,
	type InvestmentPortfolioSummary,
	type UpdateHoldingInput,
	type UpdateInvestmentAccountSettingsInput,
	updateHoldingInputSchema,
	updateInvestmentAccountSettingsInputSchema,
} from "@/lib/contracts/investments";
import { generateId } from "@/lib/id";
import {
	computePercentageString,
	normalizeDecimalString,
} from "@/lib/investments/decimal";
import {
	defaultInvestmentValuationResolvers,
	type InvestmentValuationResolvers,
} from "@/lib/investments/resolvers";
import {
	buildAssetAllocation,
	type HoldingRow,
	valuateHoldings,
} from "@/lib/investments/valuation";
import { requireAccount } from "./account-service";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	requireBudget,
	requireWriteRole,
	ServiceError,
} from "./payee-service";

export class InvestmentServiceError extends ServiceError {
	constructor(status: ServiceError["status"], message: string) {
		super(status, message);
		this.name = "InvestmentServiceError";
	}
}

type InvestmentAccountRow = typeof financialAccount.$inferSelect & {
	type: InvestmentAccountType;
};

function requireInvestmentAccount(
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

function requireOpenInvestmentAccount(account: { closed: boolean }): void {
	if (account.closed) {
		throw new InvestmentServiceError(
			409,
			"Cannot modify holdings on a closed investment account",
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

function sortHoldings(rows: HoldingRow[]): HoldingRow[] {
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

function safeAdd(a: Minor, b: Minor): Minor {
	const sum = a + b;
	if (!Number.isSafeInteger(sum)) {
		throw new InvestmentServiceError(
			400,
			"Investment valuation exceeds safe integer range",
		);
	}
	return sum;
}

export class InvestmentService {
	constructor(
		private readonly db: LedgerDb,
		private readonly resolvers: InvestmentValuationResolvers = defaultInvestmentValuationResolvers,
	) {}

	getPortfolio(budgetId: string): InvestmentPortfolioSummary {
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

				let accHoldingsMarketValue = 0;
				let accCostBasis = 0;
				let accPricedCostBasis = 0;
				let accGainLoss = 0;
				let accUnpriced = 0;
				let accFxUnavailable = 0;

				for (const h of accHoldings) {
					if (h.priceUnavailable) accUnpriced += 1;
					if (h.fxUnavailable) accFxUnavailable += 1;
					if (h.totalCostBasis !== null) {
						accCostBasis = safeAdd(accCostBasis, h.totalCostBasis);
					}
					if (h.marketValue !== null) {
						accHoldingsMarketValue = safeAdd(
							accHoldingsMarketValue,
							h.marketValue,
						);
					}
					if (h.unrealizedGainLoss !== null && h.totalCostBasis !== null) {
						accPricedCostBasis = safeAdd(accPricedCostBasis, h.totalCostBasis);
						accGainLoss = safeAdd(accGainLoss, h.unrealizedGainLoss);
					}
				}

				const holdingsTotal = safeAdd(
					accHoldingsMarketValue,
					acc.cashSettlementBalance,
				);
				const workingBalance =
					acc.valuationMode === "holdings" ? holdingsTotal : ledger;

				if (!acc.closed) {
					totalValue = safeAdd(totalValue, workingBalance);
					if (acc.valuationMode === "holdings") {
						totalHoldingsValue = safeAdd(
							totalHoldingsValue,
							accHoldingsMarketValue,
						);
						totalCashSettlement = safeAdd(
							totalCashSettlement,
							acc.cashSettlementBalance,
						);
						totalCostBasis = safeAdd(totalCostBasis, accCostBasis);
						totalPricedCostBasis = safeAdd(
							totalPricedCostBasis,
							accPricedCostBasis,
						);
						totalUnrealizedGainLoss = safeAdd(
							totalUnrealizedGainLoss,
							accGainLoss,
						);
						unpricedHoldingsCount += accUnpriced;
						fxUnavailableCount += accFxUnavailable;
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
					holdingsMarketValue: accHoldingsMarketValue,
					totalCostBasis: accCostBasis,
					unrealizedGainLoss: accGainLoss,
					unrealizedGainLossPercent:
						accPricedCostBasis > 0
							? computePercentageString(
									BigInt(accGainLoss),
									BigInt(accPricedCostBasis),
								)
							: null,
					holdingsCount: accHoldings.length,
					unpricedHoldingsCount: accUnpriced,
					fxUnavailableCount: accFxUnavailable,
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

	getAccountDetail(
		budgetId: string,
		accountId: string,
	): InvestmentAccountDetail {
		return this.buildAccountDetail(this.db, budgetId, accountId);
	}

	listHoldings(budgetId: string, accountId: string): HoldingDto[] {
		return this.buildAccountDetail(this.db, budgetId, accountId).holdings;
	}

	createHolding(
		budgetId: string,
		accountId: string,
		draft: CreateHoldingInput,
		actorRole: BudgetRole,
	): HoldingDto {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(createHoldingInputSchema, draft);
		const budgetRow = requireBudget(this.db, budgetId);

		const symbol = parsed.symbol ?? null;
		const manualPrice = parsed.manualPrice ?? null;
		const pricingSource =
			parsed.pricingSource ??
			(manualPrice !== null || symbol === null ? "manual" : "market");
		if (pricingSource === "manual" && manualPrice === null) {
			throw new InvestmentServiceError(
				400,
				"Manual price is required when pricing source is manual",
			);
		}
		const quantity = normalizeDecimalString(parsed.quantity);
		const quoteCurrency = (
			parsed.quoteCurrency ?? budgetRow.currency
		).toUpperCase();

		const id = generateId();
		this.db.transaction(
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
			},
			{ behavior: "immediate" },
		);

		const detail = this.buildAccountDetail(this.db, budgetId, accountId);
		const created = detail.holdings.find((h) => h.id === id);
		if (!created) {
			throw new InvestmentServiceError(404, "Holding not found");
		}
		return created;
	}

	updateHolding(
		budgetId: string,
		accountId: string,
		holdingId: string,
		draft: UpdateHoldingInput,
		actorRole: BudgetRole,
	): HoldingDto {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(updateHoldingInputSchema, draft);

		this.db.transaction(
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
				if (nextPricingSource === "manual" && nextManualPrice === null) {
					throw new InvestmentServiceError(
						400,
						"Manual price is required when pricing source is manual",
					);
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
			},
			{ behavior: "immediate" },
		);

		const detail = this.buildAccountDetail(this.db, budgetId, accountId);
		const updated = detail.holdings.find((h) => h.id === holdingId);
		if (!updated) {
			throw new InvestmentServiceError(404, "Holding not found");
		}
		return updated;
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
			},
			{ behavior: "immediate" },
		);
	}

	updateAccountSettings(
		budgetId: string,
		accountId: string,
		draft: UpdateInvestmentAccountSettingsInput,
		actorRole: BudgetRole,
	): InvestmentAccountDetail {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(
			updateInvestmentAccountSettingsInputSchema,
			draft,
		);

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
				return this.buildAccountDetail(tx, budgetId, accountId);
			},
			{ behavior: "immediate" },
		);
	}

	private buildAccountDetail(
		db: DbExecutor,
		budgetId: string,
		accountId: string,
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
			resolvers: this.resolvers,
		});
		const holdingsValuationTotal = safeAdd(
			valued.holdingsMarketValue,
			account.cashSettlementBalance,
		);
		const isHoldingsMode = account.valuationMode === "holdings";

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
				workingBalance: isHoldingsMode
					? holdingsValuationTotal
					: ledger.working,
				clearedBalance: isHoldingsMode
					? holdingsValuationTotal
					: ledger.cleared,
				unclearedBalance: isHoldingsMode ? 0 : ledger.uncleared,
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
}
