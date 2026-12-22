import { and, eq, inArray } from "drizzle-orm";
import { categoryGroup, financialAccount, payee } from "@/db/schema";
import { classifyDashboardAccountFamily } from "@/lib/contracts/dashboard";
import {
	REPORT_FILTER_DIMENSION_FIELDS,
	type ReportFilterDimension,
	type ReportFilterRule,
	type ReportFilters,
} from "@/lib/contracts/report-filters";
import {
	type EffectiveLedgerLineItem,
	type LedgerReadDb,
	loadBudgetLedgerContext,
} from "../ledger-line-items";
import { ServiceError } from "../payee-service";

/** Which accounts and ledger lines a report covers under its filters. */
export interface ReportFilter {
	matchesAccount(accountId: string): boolean;
	matchesLine(
		line: Pick<EffectiveLedgerLineItem, "accountId" | "categoryId" | "payeeId">,
	): boolean;
}

/**
 * Checks that everything `filters` names belongs to the Budget, and returns the
 * one implementation of the filter rules.
 */
export function loadReportFilter(
	db: LedgerReadDb,
	budgetId: string,
	filters: ReportFilters,
): ReportFilter {
	const { categoryById } = loadBudgetLedgerContext(db, budgetId);
	const familyByAccountId = new Map(
		db
			.select({
				id: financialAccount.id,
				type: financialAccount.type,
				onBudget: financialAccount.onBudget,
			})
			.from(financialAccount)
			.where(eq(financialAccount.budgetId, budgetId))
			.all()
			.map((row) => [row.id, classifyDashboardAccountFamily(row)]),
	);
	requireKnown(filters, "accountIds", familyByAccountId, "Account");
	requireKnown(filters, "categoryIds", categoryById, "Category");
	requireKnown(
		filters,
		"categoryGroupIds",
		idsInBudget(db, categoryGroup, budgetId, filters, "categoryGroupIds"),
		"Category Group",
	);
	requireKnown(
		filters,
		"payeeIds",
		idsInBudget(db, payee, budgetId, filters, "payeeIds"),
		"Payee",
	);

	const account = dimensionMatcher(filters, "account");
	const category = dimensionMatcher(filters, "category");
	const payeeMatches = dimensionMatcher(filters, "payee");
	const matchesAccount = (accountId: string) =>
		account({
			accountFamilies: familyByAccountId.get(accountId),
			accountIds: accountId,
		});
	return {
		matchesAccount,
		matchesLine: ({ accountId, categoryId, payeeId }) =>
			matchesAccount(accountId) &&
			category({
				categoryGroupIds:
					categoryId === null
						? undefined
						: categoryById.get(categoryId)?.groupId,
				categoryIds: categoryId,
			}) &&
			payeeMatches({ payeeIds: payeeId }),
	};
}

type IdField = "accountIds" | "categoryGroupIds" | "categoryIds" | "payeeIds";

function listedIds(filters: ReportFilters, field: IdField): string[] {
	return [...filters.include[field], ...filters.exclude[field]].filter(
		(id) => id !== null,
	);
}

function idsInBudget(
	db: LedgerReadDb,
	table: typeof categoryGroup | typeof payee,
	budgetId: string,
	filters: ReportFilters,
	field: IdField,
): Set<string> {
	const ids = listedIds(filters, field);
	if (ids.length === 0) return new Set();
	const rows = db
		.select({ id: table.id })
		.from(table)
		.where(and(eq(table.budgetId, budgetId), inArray(table.id, ids)))
		.all();
	return new Set(rows.map(({ id }) => id));
}

function requireKnown(
	filters: ReportFilters,
	field: IdField,
	known: { has(id: string): boolean },
	label: string,
): void {
	if (listedIds(filters, field).some((id) => !known.has(id))) {
		throw new ServiceError(404, `${label} not found`);
	}
}

/**
 * Tests one dimension's fields together. A value left `undefined` matches
 * nothing, such as the Category Group of an uncategorized line.
 */
function dimensionMatcher<Dimension extends ReportFilterDimension>(
	filters: ReportFilters,
	dimension: Dimension,
) {
	type Field = (typeof REPORT_FILTER_DIMENSION_FIELDS)[Dimension][number];
	const fields: readonly Field[] = REPORT_FILTER_DIMENSION_FIELDS[dimension];
	const listed = (rule: ReportFilterRule) =>
		fields.map((field) => ({
			field,
			values: new Set<string | null | undefined>(filters[rule][field]),
		}));
	const included = listed("include");
	const excluded = listed("exclude");
	const includesAll = included.every(({ values }) => values.size === 0);

	return (line: Record<Field, string | null | undefined>): boolean => {
		const isIn = (lists: typeof included) =>
			lists.some(({ field, values }) => values.has(line[field]));
		return !isIn(excluded) && (includesAll || isIn(included));
	};
}
