import type {
	MigrationWarning,
	YnabImportOptions,
} from "@/lib/contracts/migration";
import type {
	NormalizedBudgetImport,
	NormalizedPlannedEntry,
} from "./normalized-import";
import type { MigrationParseResult } from "./source-adapter";

/** Adapter warnings about Targets and Target Snoozes, moot once all are omitted. */
const TARGET_WARNING_CODES = new Set([
	"ynab_targets_skipped",
	"ynab_cc_target_snoozes_skipped",
	"ynab_target_snoozes_skipped",
]);

export const YNAB_FORECAST_OMISSIONS_WARNING_CODE =
	"ynab_forecast_mode_omissions";

function pluralize(count: number, singular: string, plural: string): string {
	return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * Forecast Mode **Planned** seeded from YNAB **Assigned**: the latest month
 * with non-zero Assigned on an expense Category, then a `from` entry for each
 * expense Category Assigned a positive amount that month.
 */
function seedPlannedFromLatestAssigned(
	data: NormalizedBudgetImport,
	expenseCategoryRefs: ReadonlySet<string>,
): { month: string | null; entries: NormalizedPlannedEntry[] } {
	const expenseAssignments = data.assignments.filter(
		({ categoryRef, assigned }) =>
			expenseCategoryRefs.has(categoryRef) && assigned !== 0,
	);
	let latestMonth: string | null = null;
	for (const { month } of expenseAssignments)
		if (latestMonth === null || month > latestMonth) latestMonth = month;
	if (latestMonth === null) return { month: null, entries: [] };
	const entries = expenseAssignments
		.filter(({ month, assigned }) => month === latestMonth && assigned > 0)
		.map(
			({ categoryRef, month, assigned }): NormalizedPlannedEntry => ({
				target: { kind: "category", categoryRef },
				entryKind: "from",
				month,
				amount: assigned,
			}),
		);
	return { month: latestMonth, entries };
}

/**
 * Converts a staged Zero-Based YNAB import to **Forecast Mode** (ADR-0001: the
 * mode is chosen at creation; ADR-0002: Zero-Based-only metadata never enters
 * a Forecast Budget). Omits every **Credit Card Payment Category** and the
 * `cc_payment` group (so card payments stay plain transfers), **Targets**,
 * **Target Snoozes** and **Assigned**, optionally seeding **Planned** first.
 * Pure: returns a new IR.
 */
function convertToForecast(
	data: NormalizedBudgetImport,
	seedPlanned: boolean,
): { data: NormalizedBudgetImport; warning: MigrationWarning } {
	const groupKindByRef = new Map(
		data.categoryGroups.map(({ ref, kind }) => [ref, kind]),
	);
	const ccCategoryRefs = new Set(
		data.categories
			.filter(
				({ groupRef, linkedAccountRef }) =>
					linkedAccountRef !== null ||
					groupKindByRef.get(groupRef) === "cc_payment",
			)
			.map(({ ref }) => ref),
	);
	const expenseCategoryRefs = new Set(
		data.categories
			.filter(
				({ ref, groupRef }) =>
					!ccCategoryRefs.has(ref) &&
					groupKindByRef.get(groupRef) === "expense",
			)
			.map(({ ref }) => ref),
	);
	const keepCategory = (ref: string | null) =>
		ref !== null && ccCategoryRefs.has(ref) ? null : ref;

	const seeded = seedPlanned
		? seedPlannedFromLatestAssigned(data, expenseCategoryRefs)
		: { month: null, entries: [] };

	const omitted = [
		pluralize(
			ccCategoryRefs.size,
			"Credit Card Payment Category",
			"Credit Card Payment Categories",
		),
		pluralize(data.targets.length, "Target", "Targets"),
		pluralize(data.targetSnoozes.length, "Target Snooze", "Target Snoozes"),
		`Assigned history (${pluralize(new Set(data.assignments.map(({ month }) => month)).size, "month", "months")})`,
	];
	const seededSentence =
		seeded.month === null
			? ""
			: ` Monthly Planned is seeded from ${seeded.month}'s Assigned for ${pluralize(seeded.entries.length, "Category", "Categories")}.`;
	const warning: MigrationWarning = {
		code: YNAB_FORECAST_OMISSIONS_WARNING_CODE,
		message: `Targets and Credit Card Payment Categories are omitted in Forecast Mode: ${omitted.join(", ")} won't be imported, and credit card payments import as plain transfers.${seededSentence}`,
	};

	const converted: NormalizedBudgetImport = {
		...data,
		budget: {
			...data.budget,
			mode: "forecast",
			forecastLayout: "category",
			flexLayoutInitialized: false,
		},
		categoryGroups: data.categoryGroups
			.filter(({ kind }) => kind !== "cc_payment")
			.map((group, sortOrder) => ({ ...group, sortOrder })),
		categories: data.categories
			.filter(({ ref }) => !ccCategoryRefs.has(ref))
			.map((category) => ({ ...category, linkedAccountRef: null })),
		payees: data.payees.map((payee) => ({
			...payee,
			autoCategoryRef: keepCategory(payee.autoCategoryRef),
		})),
		transactions: data.transactions.map((tx) => ({
			...tx,
			categoryRef: keepCategory(tx.categoryRef),
			transferPairSnapshot: tx.transferPairSnapshot && {
				categoryRef: keepCategory(tx.transferPairSnapshot.categoryRef),
			},
			splits: tx.splits.map((split) => ({
				...split,
				categoryRef: keepCategory(split.categoryRef),
			})),
		})),
		scheduledTransactions: data.scheduledTransactions.map((schedule) => ({
			...schedule,
			categoryRef: keepCategory(schedule.categoryRef),
			splits: schedule.splits.map((split) => ({
				...split,
				categoryRef: keepCategory(split.categoryRef),
			})),
		})),
		focusedViews: data.focusedViews.map((view) => ({
			...view,
			categoryRefs: view.categoryRefs.filter((ref) => !ccCategoryRefs.has(ref)),
		})),
		assignments: [],
		plannedEntries: seeded.entries,
		targets: [],
		targetSnoozes: [],
	};
	return { data: converted, warning };
}

/**
 * The YNAB target **Budget Mode** override, shared by the Direct API and
 * Export ZIP adapters so Preview and Commit stage the same IR. Zero-Based
 * Mode (the default) returns `result` unchanged.
 */
export function applyYnabTargetMode(
	result: MigrationParseResult,
	options: YnabImportOptions = {},
): MigrationParseResult {
	if (!result.ok || (options.targetMode ?? "zero_based") === "zero_based")
		return result;
	const { data, warning } = convertToForecast(
		result.data,
		options.seedForecastPlanned === true,
	);
	return {
		...result,
		data,
		warnings: [
			warning,
			...result.warnings.filter(({ code }) => !TARGET_WARNING_CODES.has(code)),
		],
	};
}
