import { and, asc, eq, inArray } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	monthlyBudget,
	payee,
	scheduledTransaction,
	target,
	transaction,
	transactionSplit,
} from "@/db/schema";
import { isValidMonth } from "@/lib/contracts/common";
import { getMinorUnitExponent } from "@/lib/currency";

type Db = BunSQLiteDatabase<typeof schema>;

export class ExportServiceError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "ExportServiceError";
		this.status = status;
	}
}

export interface BudgetExportSnapshot {
	budget: typeof budget.$inferSelect;
	accounts: Array<typeof financialAccount.$inferSelect>;
	groups: Array<typeof categoryGroup.$inferSelect>;
	categories: Array<typeof category.$inferSelect>;
	targets: Array<typeof target.$inferSelect>;
	payees: Array<typeof payee.$inferSelect>;
	transactions: Array<typeof transaction.$inferSelect>;
	splits: Array<typeof transactionSplit.$inferSelect>;
	scheduledTransactions: Array<typeof scheduledTransaction.$inferSelect>;
	monthlyBudgets: Array<typeof monthlyBudget.$inferSelect>;
}

const FORMULA_TRIGGER_RE = /^[=+\-@\t\r\n]/;

export function neutralizeFormulaInjection(value: string): string {
	if (FORMULA_TRIGGER_RE.test(value)) {
		return `'${value}`;
	}
	return value;
}

function quoteCsvCell(value: string): string {
	if (
		value.includes(",") ||
		value.includes('"') ||
		value.includes("\n") ||
		value.includes("\r")
	) {
		return `"${value.replace(/"/g, '""')}"`;
	}
	return value;
}

export function formatCsvTextCell(value: string | null | undefined): string {
	if (value === null || value === undefined || value.length === 0) {
		return "";
	}
	return quoteCsvCell(neutralizeFormulaInjection(value));
}

export function formatCsvNumericCell(value: string): string {
	if (value.length === 0) return "";
	return quoteCsvCell(value);
}

export function formatMinorUnitsForCsv(
	amount: number,
	currencyCode: string,
): string {
	if (!Number.isSafeInteger(amount)) {
		throw new ExportServiceError(
			500,
			`Amount must be a safe integer in minor units: ${amount}`,
		);
	}
	const exponent = getMinorUnitExponent(currencyCode);
	const negative = amount < 0;
	const digits = Math.abs(amount).toString();

	if (exponent === 0) {
		return negative ? `-${digits}` : digits;
	}

	const padded = digits.padStart(exponent + 1, "0");
	const whole = padded.slice(0, padded.length - exponent);
	const fraction = padded.slice(padded.length - exponent);
	return negative ? `-${whole}.${fraction}` : `${whole}.${fraction}`;
}

function chunkArray<T>(items: T[], size = 500): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		chunks.push(items.slice(i, i + size));
	}
	return chunks;
}

function appendRows<T>(target: T[], rows: T[]): void {
	for (const row of rows) {
		target.push(row);
	}
}

export class ExportService {
	private db: Db;

	constructor(db: Db) {
		this.db = db;
	}

	private getBudgetOrThrow(budgetId: string): typeof budget.$inferSelect {
		const row = this.db
			.select()
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();
		if (!row) {
			throw new ExportServiceError(404, "Budget not found");
		}
		return row;
	}

	exportTransactionsCsv(budgetId: string): string {
		const budgetRow = this.getBudgetOrThrow(budgetId);

		const accounts = this.db
			.select()
			.from(financialAccount)
			.where(eq(financialAccount.budgetId, budgetId))
			.all();
		const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
		const accountIds = accounts.map((a) => a.id);

		const header =
			"Date,Account,Payee,Category,Memo,Outflow,Inflow,Cleared,Reconciled,Flag,Original Statement";
		if (accountIds.length === 0) {
			return header;
		}

		const payees = this.db
			.select()
			.from(payee)
			.where(eq(payee.budgetId, budgetId))
			.all();
		const payeeMap = new Map(payees.map((p) => [p.id, p.name]));

		const categories = this.db
			.select({ id: category.id, name: category.name })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(eq(categoryGroup.budgetId, budgetId))
			.all();
		const categoryMap = new Map(categories.map((c) => [c.id, c.name]));

		const txRows = this.db
			.select({
				id: transaction.id,
				accountId: transaction.accountId,
				date: transaction.date,
				amount: transaction.amount,
				payeeId: transaction.payeeId,
				categoryId: transaction.categoryId,
				memo: transaction.memo,
				originalStatement: transaction.originalStatement,
				cleared: transaction.cleared,
				reconciled: transaction.reconciled,
				flagColor: transaction.flagColor,
				createdAt: transaction.createdAt,
			})
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(transaction.accountId, financialAccount.id),
			)
			.where(eq(financialAccount.budgetId, budgetId))
			.orderBy(
				asc(transaction.date),
				asc(transaction.createdAt),
				asc(transaction.id),
			)
			.all();

		const splitTxIds = new Set<string>();
		if (txRows.length > 0) {
			const splitRows = this.db
				.select({ transactionId: transactionSplit.transactionId })
				.from(transactionSplit)
				.innerJoin(
					transaction,
					eq(transactionSplit.transactionId, transaction.id),
				)
				.innerJoin(
					financialAccount,
					eq(transaction.accountId, financialAccount.id),
				)
				.where(eq(financialAccount.budgetId, budgetId))
				.all();
			for (const s of splitRows) {
				splitTxIds.add(s.transactionId);
			}
		}

		const lines = [header];
		for (const tx of txRows) {
			const accountName = accountMap.get(tx.accountId) ?? "";
			const payeeName = tx.payeeId ? (payeeMap.get(tx.payeeId) ?? "") : "";
			const categoryName = tx.categoryId
				? (categoryMap.get(tx.categoryId) ?? "")
				: splitTxIds.has(tx.id)
					? "Split"
					: "";
			const outflow =
				tx.amount < 0
					? formatMinorUnitsForCsv(Math.abs(tx.amount), budgetRow.currency)
					: "";
			const inflow =
				tx.amount >= 0
					? formatMinorUnitsForCsv(tx.amount, budgetRow.currency)
					: "";

			const row = [
				formatCsvTextCell(tx.date),
				formatCsvTextCell(accountName),
				formatCsvTextCell(payeeName),
				formatCsvTextCell(categoryName),
				formatCsvTextCell(tx.memo),
				formatCsvNumericCell(outflow),
				formatCsvNumericCell(inflow),
				tx.cleared ? "true" : "false",
				tx.reconciled ? "true" : "false",
				formatCsvTextCell(tx.flagColor),
				formatCsvTextCell(tx.originalStatement),
			];
			lines.push(row.join(","));
		}

		return lines.join("\r\n");
	}

	exportAssignmentsCsv(budgetId: string, month?: string): string {
		const budgetRow = this.getBudgetOrThrow(budgetId);
		if (month !== undefined && !isValidMonth(month)) {
			throw new ExportServiceError(400, "Invalid month (expected YYYY-MM)");
		}

		const conditions = [eq(categoryGroup.budgetId, budgetId)];
		if (month !== undefined) {
			conditions.push(eq(monthlyBudget.month, month));
		}

		const rows = this.db
			.select({
				groupName: categoryGroup.name,
				categoryName: category.name,
				month: monthlyBudget.month,
				assigned: monthlyBudget.assigned,
			})
			.from(monthlyBudget)
			.innerJoin(category, eq(monthlyBudget.categoryId, category.id))
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(and(...conditions))
			.orderBy(
				asc(monthlyBudget.month),
				asc(categoryGroup.sortOrder),
				asc(category.sortOrder),
			)
			.all();

		const lines = ["Group,Category,Month,Assigned"];
		for (const row of rows) {
			lines.push(
				[
					formatCsvTextCell(row.groupName),
					formatCsvTextCell(row.categoryName),
					formatCsvTextCell(row.month),
					formatCsvNumericCell(
						formatMinorUnitsForCsv(row.assigned, budgetRow.currency),
					),
				].join(","),
			);
		}

		return lines.join("\r\n");
	}

	exportJson(budgetId: string): BudgetExportSnapshot {
		const budgetRow = this.getBudgetOrThrow(budgetId);

		const accounts = this.db
			.select()
			.from(financialAccount)
			.where(eq(financialAccount.budgetId, budgetId))
			.orderBy(asc(financialAccount.sortOrder), asc(financialAccount.name))
			.all();

		const groups = this.db
			.select()
			.from(categoryGroup)
			.where(eq(categoryGroup.budgetId, budgetId))
			.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.name))
			.all();

		const groupIds = groups.map((g) => g.id);
		const categories: Array<typeof category.$inferSelect> = [];
		for (const chunk of chunkArray(groupIds)) {
			appendRows(
				categories,
				this.db
					.select()
					.from(category)
					.where(inArray(category.groupId, chunk))
					.orderBy(asc(category.sortOrder), asc(category.name))
					.all(),
			);
		}

		const categoryIds = categories.map((c) => c.id);
		const targets: Array<typeof target.$inferSelect> = [];
		const monthlyBudgets: Array<typeof monthlyBudget.$inferSelect> = [];
		for (const chunk of chunkArray(categoryIds)) {
			appendRows(
				targets,
				this.db
					.select()
					.from(target)
					.where(inArray(target.categoryId, chunk))
					.all(),
			);
			appendRows(
				monthlyBudgets,
				this.db
					.select()
					.from(monthlyBudget)
					.where(inArray(monthlyBudget.categoryId, chunk))
					.orderBy(asc(monthlyBudget.month))
					.all(),
			);
		}

		const payees = this.db
			.select()
			.from(payee)
			.where(eq(payee.budgetId, budgetId))
			.orderBy(asc(payee.name))
			.all();

		const accountIds = accounts.map((a) => a.id);
		const transactions: Array<typeof transaction.$inferSelect> = [];
		const scheduledTransactions: Array<
			typeof scheduledTransaction.$inferSelect
		> = [];
		for (const chunk of chunkArray(accountIds)) {
			appendRows(
				transactions,
				this.db
					.select()
					.from(transaction)
					.where(inArray(transaction.accountId, chunk))
					.orderBy(asc(transaction.date), asc(transaction.id))
					.all(),
			);
			appendRows(
				scheduledTransactions,
				this.db
					.select()
					.from(scheduledTransaction)
					.where(inArray(scheduledTransaction.accountId, chunk))
					.orderBy(asc(scheduledTransaction.nextDate))
					.all(),
			);
		}

		const txIds = transactions.map((t) => t.id);
		const splits: Array<typeof transactionSplit.$inferSelect> = [];
		for (const chunk of chunkArray(txIds)) {
			appendRows(
				splits,
				this.db
					.select()
					.from(transactionSplit)
					.where(inArray(transactionSplit.transactionId, chunk))
					.all(),
			);
		}

		return {
			budget: budgetRow,
			accounts,
			groups,
			categories,
			targets,
			payees,
			transactions,
			splits,
			scheduledTransactions,
			monthlyBudgets,
		};
	}
}
