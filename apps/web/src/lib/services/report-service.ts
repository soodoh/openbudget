import { and, eq, gte, isNull, lte } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import {
	category,
	categoryGroup,
	financialAccount,
	transaction,
	transactionSplit,
} from "@/db/schema";
import {
	isValidMonth,
	lastDayOfMonth,
	type Month,
	monthFromDay,
	monthRange,
} from "@/lib/contracts/common";
import type {
	IncomeExpenseMonthRow,
	IncomeExpenseReport,
	NetWorthPoint,
	NetWorthReport,
	SpendingBreakdownItem,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";

type Db = BunSQLiteDatabase<typeof schema>;

export class ReportServiceError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "ReportServiceError";
		this.status = status;
	}
}

interface EffectiveLineItem {
	date: string;
	categoryId: string | null;
	amount: number;
}

export class ReportService {
	private db: Db;

	constructor(db: Db) {
		this.db = db;
	}

	private validateMonthRange(startMonth: string, endMonth: string): void {
		if (!isValidMonth(startMonth)) {
			throw new ReportServiceError(
				400,
				"Invalid startMonth (expected YYYY-MM)",
			);
		}
		if (!isValidMonth(endMonth)) {
			throw new ReportServiceError(400, "Invalid endMonth (expected YYYY-MM)");
		}
		if (startMonth > endMonth) {
			throw new ReportServiceError(
				400,
				"startMonth must be less than or equal to endMonth",
			);
		}
	}

	/**
	 * Loads effective on-budget, normal, non-transfer line items within
	 * [startMonth, endMonth], replacing split parent transactions with their
	 * constituent split lines so amounts are never double-counted.
	 */
	private loadOnBudgetNormalLineItems(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): EffectiveLineItem[] {
		const startDay = `${startMonth}-01`;
		const endDay = lastDayOfMonth(endMonth);

		const baseConditions = and(
			eq(financialAccount.budgetId, budgetId),
			eq(financialAccount.onBudget, true),
			eq(transaction.entryKind, "normal"),
			isNull(transaction.transferTransactionId),
			gte(transaction.date, startDay),
			lte(transaction.date, endDay),
		);

		const parentRows = this.db
			.select({
				id: transaction.id,
				date: transaction.date,
				categoryId: transaction.categoryId,
				amount: transaction.amount,
			})
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(transaction.accountId, financialAccount.id),
			)
			.where(baseConditions)
			.all();

		if (parentRows.length === 0) {
			return [];
		}

		const splitRows = this.db
			.select({
				transactionId: transactionSplit.transactionId,
				date: transaction.date,
				categoryId: transactionSplit.categoryId,
				amount: transactionSplit.amount,
			})
			.from(transactionSplit)
			.innerJoin(
				transaction,
				eq(transactionSplit.transactionId, transaction.id),
			)
			.innerJoin(
				financialAccount,
				eq(transaction.accountId, financialAccount.id),
			)
			.where(baseConditions)
			.all();

		const splitParentIds = new Set<string>();
		for (const split of splitRows) {
			splitParentIds.add(split.transactionId);
		}

		const lines: EffectiveLineItem[] = [];
		for (const tx of parentRows) {
			if (!splitParentIds.has(tx.id)) {
				lines.push({
					date: tx.date,
					categoryId: tx.categoryId,
					amount: tx.amount,
				});
			}
		}
		for (const split of splitRows) {
			lines.push({
				date: split.date,
				categoryId: split.categoryId,
				amount: split.amount,
			});
		}

		return lines;
	}

	getSpendingBreakdown(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): SpendingBreakdownReport {
		this.validateMonthRange(startMonth, endMonth);

		const lines = this.loadOnBudgetNormalLineItems(
			budgetId,
			startMonth,
			endMonth,
		);

		// Map categoryId (or null for uncategorized) -> net signed sum (negative = net spending)
		const netByCategory = new Map<string | null, number>();
		for (const line of lines) {
			// Uncategorized inflows are income (Ready to Assign), not category refunds
			if (line.categoryId === null && line.amount > 0) {
				continue;
			}
			netByCategory.set(
				line.categoryId,
				(netByCategory.get(line.categoryId) ?? 0) + line.amount,
			);
		}

		const categories = this.db
			.select({ id: category.id, name: category.name })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(eq(categoryGroup.budgetId, budgetId))
			.all();
		const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));

		const items: SpendingBreakdownItem[] = [];
		for (const [categoryId, netSigned] of netByCategory.entries()) {
			const netSpending = -netSigned;
			if (netSpending > 0) {
				items.push({
					categoryId,
					categoryName:
						categoryId !== null
							? (categoryNameById.get(categoryId) ?? null)
							: null,
					amount: netSpending,
				});
			}
		}

		items.sort((a, b) => {
			if (b.amount !== a.amount) return b.amount - a.amount;
			return (a.categoryName ?? "").localeCompare(b.categoryName ?? "");
		});

		const total = items.reduce((sum, item) => sum + item.amount, 0);

		return {
			startMonth,
			endMonth,
			total,
			items,
		};
	}

	getIncomeExpense(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): IncomeExpenseReport {
		this.validateMonthRange(startMonth, endMonth);

		const months = monthRange(startMonth, endMonth);
		const totalsByMonth = new Map<
			Month,
			{ income: number; expenses: number }
		>();
		for (const m of months) {
			totalsByMonth.set(m, { income: 0, expenses: 0 });
		}

		const lines = this.loadOnBudgetNormalLineItems(
			budgetId,
			startMonth,
			endMonth,
		);

		for (const line of lines) {
			const month = monthFromDay(line.date);
			const bucket = totalsByMonth.get(month);
			if (!bucket) continue;
			if (line.amount > 0) {
				bucket.income += line.amount;
			} else if (line.amount < 0) {
				bucket.expenses += -line.amount;
			}
		}

		const rows: IncomeExpenseMonthRow[] = months.map((month) => {
			const bucket = totalsByMonth.get(month) ?? { income: 0, expenses: 0 };
			return {
				month,
				income: bucket.income,
				expenses: bucket.expenses,
				net: bucket.income - bucket.expenses,
			};
		});

		return {
			startMonth,
			endMonth,
			rows,
		};
	}

	getNetWorth(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): NetWorthReport {
		this.validateMonthRange(startMonth, endMonth);

		const months = monthRange(startMonth, endMonth);
		const endDay = lastDayOfMonth(endMonth);

		const txRows = this.db
			.select({
				accountId: transaction.accountId,
				date: transaction.date,
				amount: transaction.amount,
			})
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(transaction.accountId, financialAccount.id),
			)
			.where(
				and(
					eq(financialAccount.budgetId, budgetId),
					lte(transaction.date, endDay),
				),
			)
			.all();

		const runningBalance = new Map<string, number>();
		const monthlyDeltas = new Map<Month, Map<string, number>>();
		for (const m of months) {
			monthlyDeltas.set(m, new Map());
		}

		for (const tx of txRows) {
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
			startMonth,
			endMonth,
			points,
		};
	}
}
