import type { BuiltInImportPresetId } from "@/lib/contracts/common";
import type { ImportColumnMap } from "@/lib/contracts/planning";

export type ImportAmountMode = "single" | "split";

export interface CsvColumnDetectionResult {
	columnMap: ImportColumnMap;
	amountMode: ImportAmountMode;
	detectedPreset: BuiltInImportPresetId | null;
}

/**
 * Extracts the first non-empty RFC 4180 CSV header row (stripping any leading
 * UTF-8 BOM and surrounding quotes) for immediate client-side column mapping.
 * Unlike server `parseCsv`, this never throws on partial quotes while the user
 * is actively typing or editing inside the paste textarea.
 */
export function extractCsvHeaders(contents: string): string[] {
	const text = contents.startsWith("\uFEFF") ? contents.slice(1) : contents;
	const headers: string[] = [];
	let field = "";
	let inQuotes = false;
	let sawAny = false;
	let endedLine = false;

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
				endedLine = true;
				break;
			}
		} else {
			field += ch;
			if (ch.trim().length > 0) sawAny = true;
		}
	}

	if (!endedLine && (sawAny || field.trim().length > 0)) {
		headers.push(field.trim());
	}

	return headers.filter((h) => h.length > 0);
}

function normalizeHeader(header: string): string {
	return header
		.replace(/^\uFEFF/, "")
		.trim()
		.toLowerCase()
		.replace(/\s*\/\s*/g, "/")
		.replace(/[_-]+/g, " ")
		.replace(/\s+/g, " ");
}

export function getImportAmountMode(
	columnMap: ImportColumnMap,
): ImportAmountMode {
	return (columnMap.inflow || columnMap.outflow) && !columnMap.amount
		? "split"
		: "single";
}

export function buildEffectiveCsvColumnMap(
	columnMap: ImportColumnMap,
	amountMode: ImportAmountMode,
): ImportColumnMap {
	const map: ImportColumnMap = { date: columnMap.date };
	if (amountMode === "single") {
		if (columnMap.amount) map.amount = columnMap.amount;
	} else {
		if (columnMap.inflow) map.inflow = columnMap.inflow;
		if (columnMap.outflow) map.outflow = columnMap.outflow;
	}
	if (columnMap.payee) map.payee = columnMap.payee;
	if (columnMap.memo) map.memo = columnMap.memo;
	if (columnMap.importId) map.importId = columnMap.importId;
	return map;
}

export function isCsvColumnMappingCustomized(
	detection: CsvColumnDetectionResult | null,
	columnMap: ImportColumnMap,
	amountMode: ImportAmountMode,
): boolean {
	if (!detection?.detectedPreset) return false;
	if (amountMode !== detection.amountMode) return true;
	const effective = buildEffectiveCsvColumnMap(columnMap, amountMode);
	const expected = detection.columnMap;
	return (
		effective.date !== expected.date ||
		effective.amount !== expected.amount ||
		effective.inflow !== expected.inflow ||
		effective.outflow !== expected.outflow ||
		effective.payee !== expected.payee ||
		effective.memo !== expected.memo ||
		effective.importId !== expected.importId
	);
}

export function detectCsvImportColumns(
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

	const exactDate = findExact(["date"]);
	const exactPayee = findExact(["payee"]);
	const exactMemo = findExact(["memo"]);
	const exactOutflow = findExact(["outflow"]);
	const exactInflow = findExact(["inflow"]);

	const hasYnabCategoryHeaders =
		Boolean(findExact(["category group/category"])) ||
		Boolean(findExact(["category group"]) && findExact(["category"])) ||
		Boolean(findExact(["master category"]) && findExact(["sub category"]));

	const ynabMetadataCount = [
		findExact(["account"]),
		findExact(["flag"]),
		findExact(["cleared"]),
	].filter(Boolean).length;

	if (
		exactDate &&
		exactPayee &&
		exactMemo &&
		exactOutflow &&
		exactInflow &&
		hasYnabCategoryHeaders &&
		ynabMetadataCount >= 2
	) {
		const columnMap: ImportColumnMap = {
			date: exactDate,
			payee: exactPayee,
			memo: exactMemo,
			outflow: exactOutflow,
			inflow: exactInflow,
		};
		return {
			columnMap,
			amountMode: "split",
			detectedPreset: "ynab_register_csv",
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
			"posted",
			"txn date",
			"value date",
			"effective date",
		]) ??
		findContains(["date"]) ??
		columns[0] ??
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

	return {
		columnMap,
		amountMode: getImportAmountMode(columnMap),
		detectedPreset: null,
	};
}
