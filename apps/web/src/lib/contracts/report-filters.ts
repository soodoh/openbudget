import { z } from "zod";
import {
	DASHBOARD_ACCOUNT_FAMILIES,
	FLEX_BUCKETS,
	type TagFilterMode,
} from "./common";

/** How a line must match the included Tags: any one of them, or all of them. */
export const REPORT_TAG_MATCH_MODES = [
	"any",
	"all",
] as const satisfies readonly TagFilterMode[];

/**
 * The values one side of the filters lists. A `null` Category is Uncategorized,
 * a `null` Payee is No Payee, and a `null` Member Attribution is Shared.
 */
const reportFilterValues = z.strictObject({
	accountFamilies: z.array(z.enum(DASHBOARD_ACCOUNT_FAMILIES)).default([]),
	accountIds: z.array(z.string()).default([]),
	categoryGroupIds: z.array(z.string()).default([]),
	categoryIds: z.array(z.string().nullable()).default([]),
	/** Forecast Mode only. */
	flexBuckets: z.array(z.enum(FLEX_BUCKETS)).default([]),
	payeeIds: z.array(z.string().nullable()).default([]),
	tagIds: z.array(z.string()).default([]),
	attributedUserIds: z.array(z.string().nullable()).default([]),
	/** The Goal a line is itself linked to. Forecast Mode only. */
	goalIds: z.array(z.string()).default([]),
});

/**
 * What narrows a report, for every report type; Saved Reports store this shape.
 * Within a dimension, included values are alternatives, except that `tagMatch`
 * `all` asks for every included Tag. Different dimensions must all match, and an
 * exclusion wins over an inclusion. The rules apply to each effective ledger
 * line, before refunds are netted. It checks the shape only; the server checks
 * that every ID belongs to the Budget, and that its mode has Flex Buckets and
 * Goals.
 */
export const reportFiltersInput = z.strictObject({
	include: reportFilterValues.prefault({}),
	exclude: reportFilterValues.prefault({}),
	tagMatch: z.enum(REPORT_TAG_MATCH_MODES).default("any"),
	/**
	 * Counts **Spend from Goal** purchases as spending; off when left out. It
	 * narrows nothing, so it isn't one of the listed filters. Forecast Mode only,
	 * and left out rather than `false` so Zero-Based Mode can refuse either.
	 */
	includeSpendFromGoal: z.boolean().optional(),
});
export type ReportFilters = z.output<typeof reportFiltersInput>;
/** Filters as callers may write them, leaving out empty lists. */
export type ReportFiltersInput = z.input<typeof reportFiltersInput>;
export type ReportFilterField = keyof ReportFilters["include"];
export type ReportFilterRule = "include" | "exclude";

export const NO_REPORT_FILTERS: ReportFilters = reportFiltersInput.parse({});

/** The fields that count as one dimension, so their values are alternatives. */
export const REPORT_FILTER_DIMENSION_FIELDS = {
	account: ["accountFamilies", "accountIds"],
	category: ["categoryGroupIds", "categoryIds"],
	flexBucket: ["flexBuckets"],
	payee: ["payeeIds"],
	tag: ["tagIds"],
	member: ["attributedUserIds"],
	goal: ["goalIds"],
} as const satisfies Record<string, readonly ReportFilterField[]>;
export type ReportFilterDimension = keyof typeof REPORT_FILTER_DIMENSION_FIELDS;
export const REPORT_FILTER_DIMENSIONS = Object.keys(
	REPORT_FILTER_DIMENSION_FIELDS,
) as ReportFilterDimension[];

/**
 * One value a filter lists: an ID, an account family, or `null` for none
 * (Uncategorized, No Payee or Shared).
 */
export interface ReportFilterValue {
	field: ReportFilterField;
	value: string | null;
}

export interface ReportFilterEntry extends ReportFilterValue {
	dimension: ReportFilterDimension;
	rule: ReportFilterRule;
}

/** Every value the filters list, by dimension. */
export function listReportFilters(filters: ReportFilters): ReportFilterEntry[] {
	return REPORT_FILTER_DIMENSIONS.flatMap((dimension) =>
		(["include", "exclude"] as const).flatMap((rule) =>
			REPORT_FILTER_DIMENSION_FIELDS[dimension].flatMap((field) =>
				filters[rule][field].map((value) => ({
					dimension,
					rule,
					field,
					value,
				})),
			),
		),
	);
}

/** `filters` with one value included, excluded, or (`null`) not listed at all. */
export function withReportFilter(
	filters: ReportFilters,
	{ field, value }: ReportFilterValue,
	rule: ReportFilterRule | null,
): ReportFilters {
	const side = (name: ReportFilterRule) => {
		const others = (filters[name][field] as (string | null)[]).filter(
			(listed) => listed !== value,
		);
		return {
			...filters[name],
			[field]: rule === name ? [...others, value] : others,
		};
	};
	return { ...filters, include: side("include"), exclude: side("exclude") };
}

/** `filters` with Include Spend from Goal turned on, or off by leaving it out. */
export function withSpendFromGoal(
	{ includeSpendFromGoal: _, ...filters }: ReportFilters,
	include: boolean,
): ReportFilters {
	return include ? { ...filters, includeSpendFromGoal: true } : filters;
}

/** The fields that name records. Account families and Flex Buckets are fixed lists. */
export const REPORT_FILTER_ID_FIELDS = [
	"accountIds",
	"categoryGroupIds",
	"categoryIds",
	"payeeIds",
	"tagIds",
	"attributedUserIds",
	"goalIds",
] as const satisfies readonly ReportFilterField[];
export type ReportFilterIdField = (typeof REPORT_FILTER_ID_FIELDS)[number];

/**
 * `filters` with every record ID replaced by what `map` returns for it, without
 * duplicates; an ID it returns `undefined` for is dropped, and its field is
 * listed in `removedFields`. `null` values name no record, so they stay.
 */
export function mapReportFilterReferences(
	filters: ReportFilters,
	map: (field: ReportFilterIdField, id: string) => string | undefined,
): { filters: ReportFilters; removedFields: ReportFilterIdField[] } {
	const removed = new Set<ReportFilterIdField>();
	const side = (rule: ReportFilterRule) => ({
		...filters[rule],
		...Object.fromEntries(
			REPORT_FILTER_ID_FIELDS.map((field) => {
				const values: readonly (string | null)[] = filters[rule][field];
				const mapped = values.flatMap((value) => {
					if (value === null) return [null];
					const next = map(field, value);
					if (next !== undefined) return [next];
					removed.add(field);
					return [];
				});
				return [field, [...new Set(mapped)]];
			}),
		),
	});
	return {
		filters: {
			...filters,
			include: side("include"),
			exclude: side("exclude"),
		},
		removedFields: REPORT_FILTER_ID_FIELDS.filter((field) =>
			removed.has(field),
		),
	};
}

/**
 * Adds the filters and Include Spend from Goal to a report request's
 * parameters, when there are any.
 */
export function setReportFiltersParam(
	params: URLSearchParams,
	filters: ReportFilters,
): void {
	if (
		listReportFilters(filters).length === 0 &&
		!filters.includeSpendFromGoal
	) {
		return;
	}
	const nonEmpty = (values: ReportFilters["include"]) =>
		Object.fromEntries(
			Object.entries(values).filter(([, list]) => list.length > 0),
		);
	params.set(
		"filters",
		JSON.stringify({
			include: nonEmpty(filters.include),
			exclude: nonEmpty(filters.exclude),
			...(filters.tagMatch !== "any" && { tagMatch: filters.tagMatch }),
			...(filters.includeSpendFromGoal && { includeSpendFromGoal: true }),
		} satisfies ReportFiltersInput),
	);
}

/** Reads `setReportFiltersParam` back, or `null` when the filters are malformed. */
export function parseReportFiltersParam(
	params: URLSearchParams,
): ReportFilters | null {
	const json = params.get("filters");
	if (json === null) return NO_REPORT_FILTERS;
	try {
		return reportFiltersInput.safeParse(JSON.parse(json)).data ?? null;
	} catch {
		return null;
	}
}
