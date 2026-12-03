import type { GridCategory, GridGroup } from "@/lib/contracts/budget";
import type {
	AccountType,
	Day,
	FlagColor,
	Month,
	ScheduleFrequency,
} from "@/lib/contracts/common";
import type { ImportColumnMap } from "@/lib/contracts/planning";

export const FLAG_OPTIONS: ReadonlyArray<{
	value: FlagColor;
	label: string;
	dotClass: string;
	textClass: string;
}> = [
	{
		value: "red",
		label: "Red",
		dotClass: "bg-red-500",
		textClass: "text-red-600 dark:text-red-400",
	},
	{
		value: "orange",
		label: "Orange",
		dotClass: "bg-orange-500",
		textClass: "text-orange-600 dark:text-orange-400",
	},
	{
		value: "yellow",
		label: "Yellow",
		dotClass: "bg-yellow-500",
		textClass: "text-yellow-600 dark:text-yellow-400",
	},
	{
		value: "green",
		label: "Green",
		dotClass: "bg-green-500",
		textClass: "text-green-600 dark:text-green-400",
	},
	{
		value: "blue",
		label: "Blue",
		dotClass: "bg-blue-500",
		textClass: "text-blue-600 dark:text-blue-400",
	},
	{
		value: "purple",
		label: "Purple",
		dotClass: "bg-purple-500",
		textClass: "text-purple-600 dark:text-purple-400",
	},
];

export function getFlagOption(color: FlagColor | null) {
	if (!color) return null;
	return FLAG_OPTIONS.find((f) => f.value === color) ?? null;
}

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
	checking: "Checking",
	savings: "Savings",
	cash: "Cash",
	credit_card: "Credit Card",
	tracking: "Tracking",
};

export const FREQUENCY_LABELS: Record<ScheduleFrequency, string> = {
	once: "Once",
	daily: "Daily",
	weekly: "Weekly",
	biweekly: "Every 2 Weeks",
	monthly: "Monthly",
	yearly: "Yearly",
	custom_days: "Custom Days",
};

export const SCHEDULE_FREQUENCIES: ReadonlyArray<ScheduleFrequency> = [
	"once",
	"daily",
	"weekly",
	"biweekly",
	"monthly",
	"yearly",
	"custom_days",
];

export function getTodayDay(): Day {
	const now = new Date();
	const year = now.getFullYear();
	const month = String(now.getMonth() + 1).padStart(2, "0");
	const day = String(now.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

export function getCurrentMonth(): Month {
	return getTodayDay().slice(0, 7);
}

export function flattenCategories(groups: GridGroup[]): GridCategory[] {
	return groups.flatMap((g) => g.categories);
}

export function findCategoryName(
	groups: GridGroup[],
	categoryId: string | null,
): string | null {
	if (!categoryId) return null;
	for (const group of groups) {
		const found = group.categories.find((c) => c.id === categoryId);
		if (found) return found.name;
	}
	return null;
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

function normalizeHeader(header: string): string {
	return header
		.trim()
		.toLowerCase()
		.replace(/[_-]+/g, " ")
		.replace(/\s+/g, " ");
}

export function guessCsvColumnMapClient(columns: string[]): ImportColumnMap {
	const normalized = columns.map((col) => ({
		original: col,
		norm: normalizeHeader(col),
	}));

	const findExact = (candidates: string[]): string | undefined => {
		for (const candidate of candidates) {
			const match = normalized.find((c) => c.norm === candidate);
			if (match) return match.original;
		}
		return undefined;
	};

	const findContains = (candidates: string[]): string | undefined => {
		for (const candidate of candidates) {
			const match = normalized.find((c) => c.norm.includes(candidate));
			if (match) return match.original;
		}
		return undefined;
	};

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

	const map: ImportColumnMap = { date };
	if (inflow && outflow) {
		map.inflow = inflow;
		map.outflow = outflow;
	} else if (amount) {
		map.amount = amount;
	} else {
		if (inflow) map.inflow = inflow;
		if (outflow) map.outflow = outflow;
	}
	if (payee) map.payee = payee;
	if (memo) map.memo = memo;
	if (importId) map.importId = importId;
	return map;
}
