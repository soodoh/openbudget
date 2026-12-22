import { and, eq, inArray } from "drizzle-orm";
import {
	budgetMember,
	category,
	categoryGroup,
	financialAccount,
	goal,
	payee,
	tag,
	transactionSplitTag,
	transactionTag,
} from "@/db/schema";
import type { FlexBucket } from "@/lib/contracts/common";
import { classifyDashboardAccountFamily } from "@/lib/contracts/dashboard";
import {
	REPORT_FILTER_DIMENSION_FIELDS,
	REPORT_FILTER_ID_FIELDS,
	type ReportFilterDimension,
	type ReportFilterIdField,
	type ReportFilterRule,
	type ReportFilters,
} from "@/lib/contracts/report-filters";
import { flexBucketsByCategory } from "@/lib/planning/forecast-month-engine";
import { requireForecastMode } from "../budget-mode-guard";
import { loadForecastStructure } from "../forecast-structure";
import {
	type EffectiveLedgerLineItem,
	type LedgerReadDb,
	loadBudgetLedgerContext,
} from "../ledger-line-items";
import { ServiceError } from "../payee-service";

/** Which account balances and ledger lines a report covers under its filters. */
export interface ReportFilter {
	/** Whether the report counts **Spend from Goal** purchases as spending. */
	includeSpendFromGoal: boolean;
	/** Whether the filters include or exclude any Goal. */
	namesGoals: boolean;
	/**
	 * A balance has no Category, Flex Bucket, Payee or Tag, so only the account
	 * filters and the account's own Member Attribution apply.
	 */
	matchesAccountBalance(accountId: string): boolean;
	/** Matches a line by its own Member Attribution, not the account's. */
	matchesLine(
		line: Pick<
			EffectiveLedgerLineItem,
			| "transactionId"
			| "splitId"
			| "accountId"
			| "categoryId"
			| "payeeId"
			| "attributedUserId"
			| "goalId"
		>,
	): boolean;
}

/**
 * Checks that everything `filters` names belongs to the Budget and its mode, and
 * returns the one implementation of the filter rules.
 */
export function loadReportFilter(
	db: LedgerReadDb,
	budgetId: string,
	filters: ReportFilters,
): ReportFilter {
	const namesGoals = listedIds(filters, "goalIds").length > 0;
	if (namesGoals || filters.includeSpendFromGoal !== undefined) {
		requireForecastMode(db, budgetId, {
			message:
				"The Goal filter and Include Spend from Goal are only available in Forecast Mode",
			createError: (message, status) => new ServiceError(status, message),
		});
	}
	const { categoryById } = loadBudgetLedgerContext(db, budgetId);
	const accountById = new Map(
		db
			.select({
				id: financialAccount.id,
				type: financialAccount.type,
				onBudget: financialAccount.onBudget,
				attributedUserId: financialAccount.attributedUserId,
			})
			.from(financialAccount)
			.where(eq(financialAccount.budgetId, budgetId))
			.all()
			.map((row) => [
				row.id,
				{
					family: classifyDashboardAccountFamily(row),
					attributedUserId: row.attributedUserId,
				},
			]),
	);
	const known = loadKnownReportReferences(db, budgetId, [filters]);
	for (const field of REPORT_FILTER_ID_FIELDS) {
		if (listedIds(filters, field).some((id) => !known[field].has(id))) {
			throw new ServiceError(404, `${REFERENCE_LABELS[field]} not found`);
		}
	}

	const bucketByCategory = loadFlexBuckets(db, budgetId, filters);

	const account = dimensionMatcher(filters, "account");
	const category = dimensionMatcher(filters, "category");
	const flexBucket = dimensionMatcher(filters, "flexBucket");
	const payeeMatches = dimensionMatcher(filters, "payee");
	const member = dimensionMatcher(filters, "member");
	const goalMatches = dimensionMatcher(filters, "goal");
	const tagsMatch = tagMatcher(db, filters);
	const matchesAccount = (accountId: string) =>
		account({
			accountFamilies: accountById.get(accountId)?.family,
			accountIds: accountId,
		});
	return {
		includeSpendFromGoal: filters.includeSpendFromGoal === true,
		namesGoals,
		matchesAccountBalance: (accountId) =>
			matchesAccount(accountId) &&
			member({
				attributedUserIds: accountById.get(accountId)?.attributedUserId,
			}),
		matchesLine: (line) =>
			matchesAccount(line.accountId) &&
			category({
				categoryGroupIds:
					line.categoryId === null
						? undefined
						: categoryById.get(line.categoryId)?.groupId,
				categoryIds: line.categoryId,
			}) &&
			flexBucket({
				flexBuckets:
					line.categoryId === null
						? undefined
						: bucketByCategory.get(line.categoryId),
			}) &&
			payeeMatches({ payeeIds: line.payeeId }) &&
			member({ attributedUserIds: line.attributedUserId }) &&
			goalMatches({ goalIds: line.goalId }) &&
			tagsMatch(line),
	};
}

/**
 * The Flex Bucket of each expense Category, or none when the filters list no
 * bucket. Throws 422 for a listed bucket outside Forecast Mode.
 */
function loadFlexBuckets(
	db: LedgerReadDb,
	budgetId: string,
	{ include, exclude }: ReportFilters,
): Map<string, FlexBucket> {
	if (include.flexBuckets.length + exclude.flexBuckets.length === 0) {
		return new Map();
	}
	requireForecastMode(db, budgetId, {
		message: "The Flex Bucket filter is only available in Forecast Mode",
		createError: (message, status) => new ServiceError(status, message),
	});
	const { groups, categories } = loadForecastStructure(db, budgetId);
	return flexBucketsByCategory(groups, categories);
}

/**
 * Tests the Tag filters against a line's Tags. A split line carries its own and
 * its parent transaction's. Any excluded Tag removes the line.
 */
function tagMatcher(
	db: LedgerReadDb,
	filters: ReportFilters,
): (
	line: Pick<EffectiveLedgerLineItem, "transactionId" | "splitId">,
) => boolean {
	const included = filters.include.tagIds;
	const excluded = filters.exclude.tagIds;
	const listed = listedIds(filters, "tagIds");
	if (listed.length === 0) return () => true;

	const byTransaction = tagsByRow(
		db
			.select({ id: transactionTag.transactionId, tagId: transactionTag.tagId })
			.from(transactionTag)
			.where(inArray(transactionTag.tagId, listed))
			.all(),
	);
	const bySplit = tagsByRow(
		db
			.select({
				id: transactionSplitTag.splitId,
				tagId: transactionSplitTag.tagId,
			})
			.from(transactionSplitTag)
			.where(inArray(transactionSplitTag.tagId, listed))
			.all(),
	);

	return ({ transactionId, splitId }) => {
		const has = (tagId: string) =>
			byTransaction.get(transactionId)?.has(tagId) === true ||
			(splitId !== null && bySplit.get(splitId)?.has(tagId) === true);
		if (excluded.some(has)) return false;
		if (included.length === 0) return true;
		return filters.tagMatch === "all"
			? included.every(has)
			: included.some(has);
	};
}

function tagsByRow(
	rows: { id: string; tagId: string }[],
): Map<string, Set<string>> {
	const tags = new Map<string, Set<string>>();
	for (const { id, tagId } of rows) {
		tags.set(id, (tags.get(id) ?? new Set()).add(tagId));
	}
	return tags;
}

const REFERENCE_LABELS: Record<ReportFilterIdField, string> = {
	accountIds: "Account",
	categoryGroupIds: "Category Group",
	categoryIds: "Category",
	payeeIds: "Payee",
	tagIds: "Tag",
	attributedUserIds: "Member",
	goalIds: "Goal",
};

/** Which of the records that any of `filtersList` names are in the Budget. */
export function loadKnownReportReferences(
	db: LedgerReadDb,
	budgetId: string,
	filtersList: readonly ReportFilters[],
): Record<ReportFilterIdField, ReadonlySet<string>> {
	const listed = (field: ReportFilterIdField) => [
		...new Set(filtersList.flatMap((filters) => listedIds(filters, field))),
	];
	const inBudget = (
		table:
			| typeof financialAccount
			| typeof categoryGroup
			| typeof payee
			| typeof tag
			| typeof goal,
		field: ReportFilterIdField,
	) => {
		const ids = listed(field);
		if (ids.length === 0) return new Set<string>();
		const rows = db
			.select({ id: table.id })
			.from(table)
			.where(and(eq(table.budgetId, budgetId), inArray(table.id, ids)))
			.all();
		return new Set(rows.map(({ id }) => id));
	};
	const categoryIds = listed("categoryIds");
	const categories =
		categoryIds.length === 0
			? []
			: db
					.select({ id: category.id })
					.from(category)
					.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
					.where(
						and(
							eq(categoryGroup.budgetId, budgetId),
							inArray(category.id, categoryIds),
						),
					)
					.all();
	const members = db
		.select({ userId: budgetMember.userId })
		.from(budgetMember)
		.where(eq(budgetMember.budgetId, budgetId))
		.all();
	return {
		accountIds: inBudget(financialAccount, "accountIds"),
		categoryGroupIds: inBudget(categoryGroup, "categoryGroupIds"),
		categoryIds: new Set(categories.map(({ id }) => id)),
		payeeIds: inBudget(payee, "payeeIds"),
		tagIds: inBudget(tag, "tagIds"),
		attributedUserIds: new Set(members.map(({ userId }) => userId)),
		// Archived Goals too: they have history.
		goalIds: inBudget(goal, "goalIds"),
	};
}

function listedIds(
	filters: ReportFilters,
	field: ReportFilterIdField,
): string[] {
	return [...filters.include[field], ...filters.exclude[field]].filter(
		(id) => id !== null,
	);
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
