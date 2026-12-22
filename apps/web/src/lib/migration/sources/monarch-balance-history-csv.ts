import type { Day, Minor } from "@/lib/contracts/common";
import type {
	MigrationNamedFile,
	MigrationWarning,
} from "@/lib/contracts/migration";
import { normalizeHeader } from "@/lib/csv-import";
import {
	ImportServiceError,
	parseCsv,
	parseImportAmount,
	parseImportDate,
} from "@/lib/services/import-service";
import {
	cell,
	hasMisplacedValue,
	MISPLACED_VALUE_MESSAGE,
	MONARCH_CURRENCY,
	normalizeKeyPart,
} from "./monarch-shared";

/** One account's balance at the end of one day. */
export interface MonarchBalance {
	accountName: string;
	date: Day;
	balance: Minor;
}

/**
 * Parses a Monarch Balance History CSV: `Date` and `Balance` columns, plus an
 * `Account` column unless the Transactions CSVs have exactly one account
 * (`transactionAccounts`) for the balances to belong to. When an account has
 * several rows for one day, the last one listed wins, with a warning.
 *
 * Pushes what blocks the import onto `errors`, and returns null if anything
 * did.
 */
export function parseMonarchBalanceHistoryCsv(
	file: MigrationNamedFile,
	transactionAccounts: readonly string[],
	errors: string[],
	warnings: MigrationWarning[],
): MonarchBalance[] | null {
	const { fileName } = file;
	let rows: string[][];
	try {
		rows = parseCsv(file.contents);
	} catch (error) {
		if (!(error instanceof ImportServiceError)) throw error;
		errors.push(`${fileName}: ${error.message}`);
		return null;
	}
	const headerRow = rows[0];
	if (!headerRow) {
		errors.push(`${fileName}: CSV file is empty.`);
		return null;
	}

	const headers = headerRow.map(normalizeHeader);
	const column = (name: string) => {
		const index = headers.indexOf(name);
		return index === -1 ? undefined : index;
	};
	const dateColumn = column("date");
	const balanceColumn = column("balance");
	const accountColumn = column("account");
	const missing: string[] = [];
	if (dateColumn === undefined) missing.push("Date");
	if (balanceColumn === undefined) missing.push("Balance");
	if (missing.length > 0) {
		errors.push(
			`${fileName}: missing required column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.`,
		);
		return null;
	}
	if (accountColumn === undefined && transactionAccounts.length !== 1) {
		// With no accounts at all, the Transactions CSVs already block the import.
		if (transactionAccounts.length > 1)
			errors.push(
				`${fileName}: has no Account column, but the Transactions CSVs have ${transactionAccounts.length} accounts. Use a Balance History CSV with an Account column.`,
			);
		return null;
	}

	const errorsBefore = errors.length;
	const balances = new Map<string, MonarchBalance>();
	let duplicateRows = 0;
	for (let i = 1; i < rows.length; i++) {
		const row = rows[i] ?? [];
		if (row.every((value) => !value.trim())) continue;
		const at = `${fileName} row ${i + 1}`;
		if (hasMisplacedValue(row, headerRow)) {
			errors.push(`${at}: ${MISPLACED_VALUE_MESSAGE}`);
			continue;
		}
		const rawDate = cell(row, dateColumn);
		const rawBalance = cell(row, balanceColumn);
		const accountName =
			accountColumn === undefined
				? transactionAccounts[0]
				: cell(row, accountColumn);
		const date = parseImportDate(rawDate);
		const balance = parseImportAmount(rawBalance, MONARCH_CURRENCY);
		if (!date) errors.push(`${at}: invalid Date "${rawDate}".`);
		if (balance === null)
			errors.push(`${at}: invalid Balance "${rawBalance}".`);
		if (!accountName) errors.push(`${at}: missing Account.`);
		if (!date || balance === null || !accountName) continue;

		const key = `${normalizeKeyPart(accountName)}\u0000${date}`;
		if (balances.has(key)) duplicateRows += 1;
		balances.set(key, { accountName, date, balance });
	}

	if (errors.length > errorsBefore) return null;
	if (balances.size === 0) {
		errors.push(`${fileName}: no balances found.`);
		return null;
	}
	if (duplicateRows > 0)
		warnings.push({
			code: "monarch_balance_history_duplicates",
			message: `${duplicateRows} Balance History CSV ${duplicateRows === 1 ? "row repeats" : "rows repeat"} an account and day. The last balance listed for each day is imported.`,
		});
	return [...balances.values()];
}
