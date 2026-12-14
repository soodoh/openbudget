import { and, desc, eq } from "drizzle-orm";
import {
	financialAccount,
	investmentHolding,
	investmentTransaction,
} from "@/db/schema";
import type { BudgetRole, Day } from "@/lib/contracts/common";
import {
	type CreateInvestmentTransactionInput,
	createInvestmentTransactionInputSchema,
	type InvestmentTransactionDto,
} from "@/lib/contracts/investments";
import { generateId } from "@/lib/id";
import { normalizeDecimalString } from "@/lib/investments/decimal";
import {
	defaultInvestmentValuationResolvers,
	type InvestmentValuationResolvers,
} from "@/lib/investments/resolvers";
import {
	applyInvestmentTransaction,
	InvestmentTransactionRefusal,
	movesCashSettlement,
	tradeTotal,
} from "@/lib/investments/transaction-engine";
import { safeAddMinor } from "@/lib/investments/valuation";
import {
	buildInvestmentAccountDetail,
	InvestmentServiceError,
	requireInvestmentAccount,
	requireOpenInvestmentAccount,
	touchAccount,
} from "./investment-service";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	requireBudget,
	requireWriteRole,
} from "./payee-service";

type InvestmentTransactionRow = typeof investmentTransaction.$inferSelect & {
	holdingSymbol: string | null;
	holdingName: string | null;
};

function toDto(row: InvestmentTransactionRow): InvestmentTransactionDto {
	return {
		id: row.id,
		accountId: row.accountId,
		holdingId: row.holdingId,
		holdingSymbol: row.holdingSymbol,
		holdingName: row.holdingName,
		date: row.date as Day,
		kind: row.kind,
		quantity: row.quantity,
		unitPrice: row.unitPrice,
		totalAmount: row.totalAmount,
		fees: row.fees,
		currency: row.currency,
		memo: row.memo,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

function selectTransactions(db: DbExecutor) {
	return db
		.select({
			id: investmentTransaction.id,
			accountId: investmentTransaction.accountId,
			holdingId: investmentTransaction.holdingId,
			date: investmentTransaction.date,
			kind: investmentTransaction.kind,
			quantity: investmentTransaction.quantity,
			unitPrice: investmentTransaction.unitPrice,
			totalAmount: investmentTransaction.totalAmount,
			fees: investmentTransaction.fees,
			currency: investmentTransaction.currency,
			memo: investmentTransaction.memo,
			createdAt: investmentTransaction.createdAt,
			updatedAt: investmentTransaction.updatedAt,
			holdingSymbol: investmentHolding.symbol,
			holdingName: investmentHolding.name,
		})
		.from(investmentTransaction)
		.leftJoin(
			investmentHolding,
			eq(investmentHolding.id, investmentTransaction.holdingId),
		);
}

/**
 * Off-budget **Investment Transactions** on an **Investment Account**.
 *
 * Recording one updates its Holding and the account's cash settlement balance
 * in the same DB transaction. Nothing here writes the budget `transaction`
 * table, so Activity, Actual and reports never see these entries.
 *
 * Deleting one is audit-only: it removes the record and leaves the Holding and
 * cash settlement balance as they are, because later trades and manual
 * Holding edits make an exact reversal undefined.
 */
export class InvestmentTransactionService {
	constructor(
		private readonly db: LedgerDb,
		private readonly resolvers: InvestmentValuationResolvers = defaultInvestmentValuationResolvers,
	) {}

	list(budgetId: string, accountId: string): InvestmentTransactionDto[] {
		requireInvestmentAccount(this.db, budgetId, accountId);
		return selectTransactions(this.db)
			.where(eq(investmentTransaction.accountId, accountId))
			.orderBy(
				desc(investmentTransaction.date),
				desc(investmentTransaction.createdAt),
				desc(investmentTransaction.id),
			)
			.all()
			.map(toDto);
	}

	create(
		budgetId: string,
		accountId: string,
		draft: CreateInvestmentTransactionInput,
		actorRole: BudgetRole,
	): InvestmentTransactionDto {
		requireWriteRole(actorRole);
		const parsed = ledgerInput(createInvestmentTransactionInputSchema, draft);
		const quantity = normalizeDecimalString(parsed.quantity ?? "0");
		const unitPrice = parsed.unitPrice ?? 0;
		const id = generateId();

		return this.db.transaction(
			(tx) => {
				const budgetRow = requireBudget(tx, budgetId);
				const account = requireInvestmentAccount(tx, budgetId, accountId);
				requireOpenInvestmentAccount(account);

				const holding = parsed.holdingId
					? tx
							.select()
							.from(investmentHolding)
							.where(
								and(
									eq(investmentHolding.id, parsed.holdingId),
									eq(investmentHolding.accountId, accountId),
								),
							)
							.get()
					: null;
				if (parsed.holdingId && !holding) {
					throw new InvestmentServiceError(404, "Holding not found");
				}

				const currency = holding?.quoteCurrency ?? budgetRow.currency;
				const totalAmount =
					parsed.totalAmount ??
					(parsed.kind === "buy" || parsed.kind === "sell"
						? tradeTotal(quantity, unitPrice)
						: 0);
				const amounts = {
					kind: parsed.kind,
					quantity,
					unitPrice,
					totalAmount,
					fees: parsed.fees,
					adjustCashSettlement: parsed.adjustCashSettlement,
				};
				if (movesCashSettlement(amounts) && currency !== budgetRow.currency) {
					throw new InvestmentServiceError(
						422,
						`Cash settlement is in ${budgetRow.currency}; record ${currency} amounts without cash settlement adjustment`,
					);
				}

				let effect: ReturnType<typeof applyInvestmentTransaction>;
				try {
					effect = applyInvestmentTransaction(
						holding
							? {
									quantity: holding.quantity,
									averageCostBasis: holding.averageCostBasis,
								}
							: null,
						amounts,
					);
				} catch (error) {
					if (error instanceof InvestmentTransactionRefusal) {
						throw new InvestmentServiceError(422, error.message);
					}
					throw error;
				}

				if (holding && effect.position) {
					tx.update(investmentHolding)
						.set({
							quantity: effect.position.quantity,
							averageCostBasis: effect.position.averageCostBasis,
							updatedAt: new Date(),
						})
						.where(eq(investmentHolding.id, holding.id))
						.run();
				}
				if (effect.cashDelta !== 0) {
					tx.update(financialAccount)
						.set({
							cashSettlementBalance: safeAddMinor(
								account.cashSettlementBalance,
								effect.cashDelta,
							),
							updatedAt: new Date(),
						})
						.where(eq(financialAccount.id, accountId))
						.run();
				} else {
					touchAccount(tx, accountId);
				}

				tx.insert(investmentTransaction)
					.values({
						id,
						accountId,
						holdingId: holding?.id ?? null,
						date: parsed.date,
						kind: parsed.kind,
						quantity,
						unitPrice,
						totalAmount,
						fees: parsed.fees,
						currency,
						memo: parsed.memo ?? null,
					})
					.run();

				// Valuing the account now rolls the write back if it overflows.
				buildInvestmentAccountDetail(tx, budgetId, accountId, this.resolvers);

				const created = selectTransactions(tx)
					.where(eq(investmentTransaction.id, id))
					.get();
				if (!created) {
					throw new InvestmentServiceError(
						404,
						"Investment transaction not found",
					);
				}
				return toDto(created);
			},
			{ behavior: "immediate" },
		);
	}

	/** Audit-only delete: the Holding and cash settlement balance stay as they are. */
	delete(
		budgetId: string,
		accountId: string,
		transactionId: string,
		actorRole: BudgetRole,
	): void {
		requireWriteRole(actorRole);
		this.db.transaction(
			(tx) => {
				const account = requireInvestmentAccount(tx, budgetId, accountId);
				requireOpenInvestmentAccount(account);
				const deleted = tx
					.delete(investmentTransaction)
					.where(
						and(
							eq(investmentTransaction.id, transactionId),
							eq(investmentTransaction.accountId, accountId),
						),
					)
					.returning({ id: investmentTransaction.id })
					.get();
				if (!deleted) {
					throw new InvestmentServiceError(
						404,
						"Investment transaction not found",
					);
				}
				touchAccount(tx, accountId);
			},
			{ behavior: "immediate" },
		);
	}
}
