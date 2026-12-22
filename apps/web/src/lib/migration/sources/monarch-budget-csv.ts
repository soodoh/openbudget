import {
	isValidMonth,
	type Minor,
	type Month,
	monthFromDay,
} from "@/lib/contracts/common";
import {
	type PlanningGroupKind,
	setForecastPlannedInput,
} from "@/lib/contracts/forecast";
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
	isRecognizedIncomeName,
	MONARCH_CURRENCY,
	normalizeKeyPart,
} from "./monarch-shared";

const MONTH_NAMES = [
	"january",
	"february",
	"march",
	"april",
	"may",
	"june",
	"july",
	"august",
	"september",
	"october",
	"november",
	"december",
];
const NON_BUDGET_GROUPS = new Set(["transfer", "transfers"]);

export interface MonarchBudgetCategory {
	name: string;
	/** One per month with an amount; a blank cell plans nothing. */
	planned: { month: Month; amount: Minor }[];
}

export interface MonarchBudgetGroup {
	name: string;
	kind: PlanningGroupKind;
	categories: MonarchBudgetCategory[];
}

/** A Budget CSV's **Category Groups**, in the order the file lists them. */
export interface MonarchBudget {
	groups: MonarchBudgetGroup[];
	/** The latest month with a **Planned** amount, or null when none has one. */
	latestMonth: Month | null;
	/** `normalizeKeyPart` of each Category in the skipped `Transfers` group. */
	transferCategoryKeys: Set<string>;
}

interface BudgetColumns {
	group: number;
	category: number;
	months: { index: number; month: Month; header: string }[];
	/** Columns with a header; a value in any other column is misplaced. */
	named: Set<number>;
}

/** Reads `2026-01`, `2026-01-01`, `Jan 2026` or `January 2026` as a month. */
function parseMonthHeader(header: string): Month | null {
	if (isValidMonth(header)) return header;
	const day = parseImportDate(header);
	if (day) return monthFromDay(day);
	const named = /^([a-z]+)\.?\s+(\d{4})$/i.exec(header);
	const name = named?.[1]?.toLowerCase();
	const index = MONTH_NAMES.findIndex(
		(full) => name === full || name === full.slice(0, 3),
	);
	if (index === -1) return null;
	const month = `${named?.[2]}-${String(index + 1).padStart(2, "0")}`;
	return isValidMonth(month) ? month : null;
}

function resolveBudgetColumns(
	headerRow: string[],
	fileName: string,
	errors: string[],
	warnings: MigrationWarning[],
): BudgetColumns | null {
	const problems: string[] = [];
	const skipped: string[] = [];
	const named = new Set<number>();
	const months: BudgetColumns["months"] = [];
	let group: number | undefined;
	let category: number | undefined;

	for (let index = 0; index < headerRow.length; index++) {
		const header = cell(headerRow, index);
		if (!header) continue;
		named.add(index);
		const normalized = normalizeHeader(header);
		const month = parseMonthHeader(header);
		if (month) {
			if (months.some((column) => column.month === month))
				problems.push(`${fileName}: more than one column is for ${month}.`);
			months.push({ index, month, header });
		} else if (
			group === undefined &&
			(normalized === "category group" || normalized === "group")
		) {
			group = index;
		} else if (category === undefined && normalized === "category") {
			category = index;
		} else if (/\d{4}/.test(header)) {
			problems.push(
				`${fileName}: "${header}" isn't a month header OpenBudget can read. Use one such as 2026-01 or Jan 2026.`,
			);
		} else {
			skipped.push(header);
		}
	}

	const missing: string[] = [];
	if (group === undefined) missing.push("Category Group");
	if (category === undefined) missing.push("Category");
	if (missing.length > 0)
		problems.push(
			`${fileName}: missing required column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.`,
		);
	else if (months.length === 0 && problems.length === 0)
		problems.push(
			`${fileName}: no monthly Planned columns found. Each one needs a month header, such as 2026-01 or Jan 2026.`,
		);

	if (problems.length > 0 || group === undefined || category === undefined) {
		errors.push(...problems);
		return null;
	}
	if (skipped.length > 0)
		warnings.push({
			code: "monarch_budget_columns_skipped",
			message: `Budget CSV columns that aren't a month of Planned amounts were skipped: ${skipped.join(", ")}.`,
		});
	return { group, category, months, named };
}

/**
 * Parses a Monarch Budget CSV: one row per **Category**, with a
 * `Category Group` column, a `Category` column and one column of **Planned**
 * amounts per month. Monarch's `Transfers` group isn't budgeted, so its rows
 * are skipped with a warning.
 *
 * Pushes what blocks the import onto `errors`, and returns null if anything
 * did.
 */
export function parseMonarchBudgetCsv(
	file: MigrationNamedFile,
	errors: string[],
	warnings: MigrationWarning[],
): MonarchBudget | null {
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
	const columns = resolveBudgetColumns(headerRow, fileName, errors, warnings);
	if (!columns) return null;

	const errorsBefore = errors.length;
	const groups = new Map<
		string,
		MonarchBudgetGroup & { categoryKeys: Set<string> }
	>();
	const transferCategoryKeys = new Set<string>();
	let latestMonth: Month | null = null;
	let transferRows = 0;
	let rowsWithoutCategory = 0;

	for (let i = 1; i < rows.length; i++) {
		const row = rows[i] ?? [];
		if (row.every((value) => !value.trim())) continue;
		const at = `${fileName} row ${i + 1}`;
		// An unquoted "3,800" splits in two and shifts every later amount. The
		// extra field can be blank, when the row's last month is.
		if (
			row.length > headerRow.length ||
			row.some((value, index) => value.trim() && !columns.named.has(index))
		) {
			errors.push(
				`${at}: has a value outside the named columns. Amounts with commas must be in quotes.`,
			);
			continue;
		}

		const groupName = cell(row, columns.group);
		const categoryName = cell(row, columns.category);
		const groupKey = normalizeKeyPart(groupName);
		const categoryKey = normalizeKeyPart(categoryName);
		if (NON_BUDGET_GROUPS.has(groupKey)) {
			transferRows += 1;
			if (categoryKey) transferCategoryKeys.add(categoryKey);
			continue;
		}
		if (!categoryName) {
			rowsWithoutCategory += 1;
			continue;
		}
		if (!groupName) {
			errors.push(`${at}: missing Category Group.`);
			continue;
		}

		const planned: MonarchBudgetCategory["planned"] = [];
		for (const { index, month, header } of columns.months) {
			const raw = cell(row, index);
			if (!raw) continue;
			const amount = parseImportAmount(raw, MONARCH_CURRENCY);
			if (amount === null) {
				errors.push(`${at}: invalid ${header} amount "${raw}".`);
				continue;
			}
			if (!setForecastPlannedInput.shape.amount.safeParse(amount).success) {
				errors.push(
					`${at}: ${header} amount "${raw}" is negative. Planned amounts can't be negative.`,
				);
				continue;
			}
			planned.push({ month, amount });
			if (latestMonth === null || month > latestMonth) latestMonth = month;
		}

		let group = groups.get(groupKey);
		if (!group) {
			group = {
				name: groupName,
				kind: isRecognizedIncomeName(groupName) ? "income" : "expense",
				categories: [],
				categoryKeys: new Set(),
			};
			groups.set(groupKey, group);
		}
		if (group.categoryKeys.has(categoryKey)) {
			errors.push(
				`${at}: Category "${categoryName}" is listed twice in ${group.name}.`,
			);
			continue;
		}
		group.categoryKeys.add(categoryKey);
		group.categories.push({ name: categoryName, planned });
	}

	if (errors.length > errorsBefore) return null;
	if (groups.size === 0) {
		errors.push(`${fileName}: no budget Categories found.`);
		return null;
	}

	if (transferRows > 0)
		warnings.push({
			code: "monarch_budget_transfers_skipped",
			message: `The Budget CSV's Transfers group (${transferRows} ${transferRows === 1 ? "row" : "rows"}) was skipped because transfers don't have Planned amounts.`,
		});
	if (rowsWithoutCategory > 0)
		warnings.push({
			code: "monarch_budget_rows_skipped",
			message: `${rowsWithoutCategory} Budget CSV ${rowsWithoutCategory === 1 ? "row" : "rows"} without a Category (such as a group total) ${rowsWithoutCategory === 1 ? "was" : "were"} skipped.`,
		});

	return {
		groups: [...groups.values()].map(({ name, kind, categories }) => ({
			name,
			kind,
			categories,
		})),
		latestMonth,
		transferCategoryKeys,
	};
}
