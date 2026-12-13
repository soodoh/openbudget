import type { ImportColumnMap } from "@/lib/contracts/planning";

export type BuiltInCsvPresetId = "monarch_transactions";

export interface BuiltInCsvPresetMatch {
	id: BuiltInCsvPresetId;
	label: string;
}

export interface CsvColumnDetectionResult {
	preset: BuiltInCsvPresetMatch | null;
	columnMap: ImportColumnMap;
	amountMode: "single" | "split";
}

function normalizeHeader(header: string): string {
	return header
		.trim()
		.toLowerCase()
		.replace(/[_-]+/g, " ")
		.replace(/\s+/g, " ");
}

/**
 * Extracts the first non-empty RFC 4180 CSV header row for immediate client-side
 * column mapping dropdowns before server preview runs.
 */
export function extractCsvHeaders(contents: string): string[] {
	const text = contents.startsWith("\uFEFF") ? contents.slice(1) : contents;
	const headers: string[] = [];
	let field = "";
	let inQuotes = false;
	let sawAny = false;

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (inQuotes) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i++;
				} else {
					inQuotes = false;
				}
			} else {
				field += ch;
			}
			continue;
		}
		if (ch === '"' && field.length === 0) {
			inQuotes = true;
			sawAny = true;
		} else if (ch === ",") {
			headers.push(field.trim());
			field = "";
			sawAny = true;
		} else if (ch === "\r" || ch === "\n") {
			if (sawAny || field.trim().length > 0) {
				headers.push(field.trim());
				break;
			}
		} else {
			field += ch;
			if (ch.trim().length > 0) sawAny = true;
		}
	}

	if (headers.length === 0 && field.trim().length > 0) {
		headers.push(field.trim());
	}

	return headers.filter((h) => h.length > 0);
}

/**
 * Recognizes built-in CSV export presets (such as Monarch Money Transactions CSV)
 * and falls back to generic bank CSV column guessing so server preview/commit
 * and the Register Import dialog never drift.
 */
export function detectCsvColumns(
	columns: readonly string[],
): CsvColumnDetectionResult {
	const normalized = columns.map((col) => ({
		original: col,
		norm: normalizeHeader(col),
	}));

	const findExact = (candidates: readonly string[]): string | undefined => {
		for (const candidate of candidates) {
			const match = normalized.find((c) => c.norm === candidate);
			if (match) return match.original;
		}
		return undefined;
	};

	const findContains = (candidates: readonly string[]): string | undefined => {
		for (const candidate of candidates) {
			const match = normalized.find((c) => c.norm.includes(candidate));
			if (match) return match.original;
		}
		return undefined;
	};

	const monarchDate = findExact(["date"]);
	const monarchMerchant = findExact(["merchant"]);
	const monarchCategory = findExact(["category"]);
	const monarchAccount = findExact(["account"]);
	const monarchOriginalStatement = findExact(["original statement"]);
	const monarchNotes = findExact(["notes"]);
	const monarchAmount = findExact(["amount"]);
	const monarchTags = findExact(["tags"]);
	const hasSplitInflowOutflow = Boolean(findExact(["inflow", "outflow"]));

	if (
		monarchDate &&
		monarchMerchant &&
		monarchCategory &&
		monarchAccount &&
		monarchOriginalStatement &&
		monarchNotes &&
		monarchAmount &&
		monarchTags &&
		!hasSplitInflowOutflow
	) {
		const monarchId = findExact(["id"]);
		const columnMap: ImportColumnMap = {
			date: monarchDate,
			amount: monarchAmount,
			payee: monarchMerchant,
			originalStatement: monarchOriginalStatement,
			memo: monarchNotes,
			...(monarchId ? { importId: monarchId } : {}),
		};
		return {
			preset: {
				id: "monarch_transactions",
				label: "Monarch Money",
			},
			columnMap,
			amountMode: "single",
		};
	}

	const date =
		findExact([
			"date",
			"transaction date",
			"trans date",
			"posting date",
			"post date",
			"posted date",
			"txn date",
		]) ??
		findContains(["date"]) ??
		"";

	const inflow =
		findExact([
			"inflow",
			"credit",
			"deposit",
			"deposits",
			"credit amount",
			"money in",
		]) ?? findContains(["inflow", "credit", "deposit"]);

	const outflow =
		findExact([
			"outflow",
			"debit",
			"withdrawal",
			"withdrawals",
			"debit amount",
			"money out",
		]) ?? findContains(["outflow", "debit", "withdrawal"]);

	const amount =
		findExact([
			"amount",
			"value",
			"total",
			"net amount",
			"transaction amount",
		]) ?? (!inflow && !outflow ? findContains(["amount"]) : undefined);

	const payee =
		findExact([
			"payee",
			"description",
			"merchant",
			"name",
			"vendor",
			"payee name",
			"counterparty",
		]) ?? findContains(["payee", "description", "merchant"]);

	const importId = findExact([
		"import id",
		"importid",
		"fitid",
		"transaction id",
		"txn id",
		"reference id",
		"reference",
		"id",
	]);

	const memo =
		findExact(["memo", "note", "notes", "details", "comment"]) ??
		findContains(["memo", "note"]);

	const columnMap: ImportColumnMap = { date };
	if (inflow && outflow) {
		columnMap.inflow = inflow;
		columnMap.outflow = outflow;
	} else if (amount) {
		columnMap.amount = amount;
	} else {
		if (inflow) columnMap.inflow = inflow;
		if (outflow) columnMap.outflow = outflow;
	}
	if (payee) columnMap.payee = payee;
	if (memo) columnMap.memo = memo;
	if (importId) columnMap.importId = importId;

	const amountMode: "single" | "split" =
		!columnMap.amount && (columnMap.inflow || columnMap.outflow)
			? "split"
			: "single";

	return {
		preset: null,
		columnMap,
		amountMode,
	};
}

export function guessCsvColumnMap(columns: readonly string[]): ImportColumnMap {
	return detectCsvColumns(columns).columnMap;
}
