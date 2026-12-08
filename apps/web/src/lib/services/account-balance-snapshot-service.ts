import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { accountBalanceSnapshot, budget } from "@/db/schema";
import {
	ACCOUNT_BALANCE_SNAPSHOT_SOURCES,
	type AccountBalanceSnapshotSource,
	type BudgetRole,
	type Day,
	isValidDay,
	isValidMinor,
	type Minor,
} from "@/lib/contracts/common";
import type {
	AccountBalanceSnapshotDto,
	ImportAccountBalanceSnapshotsCsvInput,
	ImportAccountBalanceSnapshotsCsvResult,
	UpsertAccountBalanceSnapshotInput,
} from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import { requireAccount } from "@/lib/services/account-service";
import {
	ImportServiceError,
	MAX_IMPORT_BYTES,
	MAX_IMPORT_ROWS,
	parseCsv,
	parseImportAmount,
	parseImportDate,
} from "@/lib/services/import-service";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";

const upsertSnapshotSchema = z.object({
	date: z.string().refine(isValidDay, "Expected a valid YYYY-MM-DD date"),
	balance: z
		.number()
		.refine(isValidMinor, "Expected integer minor units for balance"),
	source: z.enum(ACCOUNT_BALANCE_SNAPSHOT_SOURCES).default("manual"),
});

const importCsvSchema = z.object({
	contents: z.string().min(1, "CSV contents are required"),
});

function toSnapshotDto(
	row: typeof accountBalanceSnapshot.$inferSelect,
): AccountBalanceSnapshotDto {
	return {
		id: row.id,
		accountId: row.accountId,
		date: row.date,
		balance: row.balance,
		source: row.source as AccountBalanceSnapshotSource,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

/**
 * Writes the account's snapshot for `date`, replacing any earlier one for
 * that day, inside the caller's open DB transaction.
 */
export function writeAccountBalanceSnapshot(
	tx: DbExecutor,
	accountId: string,
	{
		date,
		balance,
		source,
	}: { date: Day; balance: Minor; source: AccountBalanceSnapshotSource },
) {
	return tx
		.insert(accountBalanceSnapshot)
		.values({ id: generateId(), accountId, date, balance, source })
		.onConflictDoUpdate({
			target: [accountBalanceSnapshot.accountId, accountBalanceSnapshot.date],
			set: { balance, source, updatedAt: new Date() },
		})
		.returning()
		.get();
}

function normalizeHeader(header: string): string {
	return header.trim().toLowerCase().replace(/\s+/g, " ");
}

export class AccountBalanceSnapshotService {
	constructor(private readonly db: LedgerDb) {}

	list(budgetId: string, accountId: string): AccountBalanceSnapshotDto[] {
		requireAccount(this.db, budgetId, accountId);
		return this.db
			.select()
			.from(accountBalanceSnapshot)
			.where(eq(accountBalanceSnapshot.accountId, accountId))
			.orderBy(
				desc(accountBalanceSnapshot.date),
				desc(accountBalanceSnapshot.id),
			)
			.all()
			.map(toSnapshotDto);
	}

	upsert(
		budgetId: string,
		accountId: string,
		draft: UpsertAccountBalanceSnapshotInput,
		actorRole: BudgetRole = "editor",
	): AccountBalanceSnapshotDto {
		requireWriteRole(actorRole);
		const input = ledgerInput(upsertSnapshotSchema, draft);
		return this.db.transaction(
			(tx) => {
				requireAccount(tx, budgetId, accountId);
				return toSnapshotDto(writeAccountBalanceSnapshot(tx, accountId, input));
			},
			{ behavior: "immediate" },
		);
	}

	delete(
		budgetId: string,
		accountId: string,
		snapshotId: string,
		actorRole: BudgetRole = "editor",
	): void {
		requireWriteRole(actorRole);
		this.db.transaction(
			(tx) => {
				requireAccount(tx, budgetId, accountId);
				const deleted = tx
					.delete(accountBalanceSnapshot)
					.where(
						and(
							eq(accountBalanceSnapshot.id, snapshotId),
							eq(accountBalanceSnapshot.accountId, accountId),
						),
					)
					.returning({ id: accountBalanceSnapshot.id })
					.get();
				if (!deleted) {
					throw new ServiceError(404, "Account balance snapshot not found");
				}
			},
			{ behavior: "immediate" },
		);
	}

	importCsv(
		budgetId: string,
		accountId: string,
		draft: ImportAccountBalanceSnapshotsCsvInput,
		actorRole: BudgetRole = "editor",
	): ImportAccountBalanceSnapshotsCsvResult {
		requireWriteRole(actorRole);
		const { contents } = ledgerInput(importCsvSchema, draft);
		if (Buffer.byteLength(contents, "utf8") > MAX_IMPORT_BYTES) {
			throw new ServiceError(
				413,
				`CSV file exceeds maximum size of ${MAX_IMPORT_BYTES} bytes`,
			);
		}

		let parsedRows: string[][];
		try {
			parsedRows = parseCsv(contents, { maxDataRows: MAX_IMPORT_ROWS });
		} catch (error) {
			if (error instanceof ImportServiceError) {
				throw new ServiceError(400, error.message);
			}
			throw error;
		}

		if (parsedRows.length < 2) {
			throw new ServiceError(
				400,
				"CSV must include a header row (date,balance) and at least one snapshot row",
			);
		}

		const headerRow = parsedRows[0].map(normalizeHeader);
		const dateColIdx = headerRow.indexOf("date");
		const balanceColIdx = headerRow.indexOf("balance");
		if (dateColIdx === -1 || balanceColIdx === -1) {
			throw new ServiceError(
				400,
				'CSV header must include both "date" and "balance" columns',
			);
		}

		return this.db.transaction(
			(tx) => {
				requireAccount(tx, budgetId, accountId);
				const budgetRow = tx
					.select({ currency: budget.currency })
					.from(budget)
					.where(eq(budget.id, budgetId))
					.get();
				if (!budgetRow) {
					throw new ServiceError(404, "Budget not found");
				}

				const byDate = new Map<Day, Minor>();
				const errors: string[] = [];

				for (let i = 1; i < parsedRows.length; i++) {
					const rowNumber = i + 1;
					const row = parsedRows[i];
					const rawDate = row[dateColIdx] ?? "";
					const rawBalance = row[balanceColIdx] ?? "";

					const date = parseImportDate(rawDate);
					if (!date) {
						errors.push(`Row ${rowNumber}: invalid date "${rawDate.trim()}"`);
						continue;
					}
					const balance = parseImportAmount(rawBalance, budgetRow.currency);
					if (balance === null) {
						errors.push(
							`Row ${rowNumber}: invalid balance "${rawBalance.trim()}"`,
						);
						continue;
					}
					byDate.set(date, balance);
				}

				if (errors.length > 0) {
					const preview = errors.slice(0, 5).join("; ");
					const suffix =
						errors.length > 5 ? ` (+${errors.length - 5} more)` : "";
					throw new ServiceError(
						400,
						`Invalid Balance History CSV: ${preview}${suffix}`,
					);
				}

				const existingDates = new Set(
					tx
						.select({ date: accountBalanceSnapshot.date })
						.from(accountBalanceSnapshot)
						.where(eq(accountBalanceSnapshot.accountId, accountId))
						.all()
						.map((row) => row.date),
				);

				let createdCount = 0;
				let updatedCount = 0;
				const upserted: AccountBalanceSnapshotDto[] = [];

				for (const [date, balance] of byDate.entries()) {
					if (existingDates.has(date)) {
						updatedCount++;
					} else {
						createdCount++;
					}
					const row = tx
						.insert(accountBalanceSnapshot)
						.values({
							id: generateId(),
							accountId,
							date,
							balance,
							source: "csv",
						})
						.onConflictDoUpdate({
							target: [
								accountBalanceSnapshot.accountId,
								accountBalanceSnapshot.date,
							],
							set: {
								balance,
								source: "csv",
								updatedAt: new Date(),
							},
						})
						.returning()
						.get();
					upserted.push(toSnapshotDto(row));
				}

				upserted.sort((a, b) =>
					a.date < b.date ? 1 : a.date > b.date ? -1 : 0,
				);

				return {
					importedCount: upserted.length,
					createdCount,
					updatedCount,
					snapshots: upserted,
				};
			},
			{ behavior: "immediate" },
		);
	}
}
