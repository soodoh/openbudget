import { and, desc, eq } from "drizzle-orm";
import { savedReport } from "@/db/schema";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import {
	mapReportFilterReferences,
	type ReportFilterIdField,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import {
	type ReportPeriod,
	reportDateRangeError,
	reportPeriodInput,
} from "@/lib/contracts/report-period";
import { effectiveReportGrouping } from "@/lib/contracts/report-types";
import {
	type ReportSetup,
	reportSetupRefusal,
	type SavedReport,
	type SaveReportInput,
	type UpdateSavedReportInput,
} from "@/lib/contracts/saved-reports";
import { generateId } from "@/lib/id";
import { requireModeAllows } from "./budget-mode-guard";
import {
	type DbExecutor,
	type LedgerDb,
	requireWriteRole,
	ServiceError,
} from "./payee-service";
import {
	loadKnownReportReferences,
	loadReportFilter,
} from "./reports/report-filter";

type SavedReportRow = typeof savedReport.$inferSelect;

function periodColumns(period: ReportPeriod) {
	return period.kind === "relative"
		? {
				dateRangeKind: period.kind,
				datePreset: period.preset,
				startDate: null,
				endDate: null,
			}
		: {
				dateRangeKind: period.kind,
				datePreset: null,
				startDate: period.startDate,
				endDate: period.endDate,
			};
}

/** The saved copy, before anything it names is checked. */
function toStoredReport(row: SavedReportRow) {
	return {
		id: row.id,
		name: row.name,
		reportType: row.reportType,
		groupingMode: row.groupingMode,
		period: reportPeriodInput.parse({
			kind: row.dateRangeKind,
			preset: row.datePreset,
			startDate: row.startDate,
			endDate: row.endDate,
		}),
		filters: reportFiltersInput.parse(row.filters),
	};
}

/**
 * The rows as they load now: without the filter values that name records no
 * longer in the Budget. The saved copies are left as they are.
 */
function toSavedReports(
	db: DbExecutor,
	budgetId: string,
	rows: SavedReportRow[],
): SavedReport[] {
	const reports = rows.map(toStoredReport);
	const known = loadKnownReportReferences(
		db,
		budgetId,
		reports.map(({ filters }) => filters),
	);
	return reports.map((report) => {
		const { filters, removedFields } = mapReportFilterReferences(
			report.filters,
			(field, id) => (known[field].has(id) ? id : undefined),
		);
		return { ...report, filters, removedFilters: removedFields };
	});
}

/** The columns that store `setup`, or a `ServiceError` for why it can't be saved. */
function setupColumns(
	db: DbExecutor,
	budgetId: string,
	{ reportType, groupingMode, period, filters }: ReportSetup,
) {
	if (period.kind === "fixed") {
		const error = reportDateRangeError(period.startDate, period.endDate);
		if (error) throw new ServiceError(400, error);
	}
	requireModeAllows(
		db,
		budgetId,
		(mode) => reportSetupRefusal({ reportType, groupingMode, filters }, mode),
		{ createError: (message, status) => new ServiceError(status, message) },
	);
	// Refuses the filters that running the report would refuse.
	loadReportFilter(db, budgetId, filters);
	return { reportType, groupingMode, ...periodColumns(period), filters };
}

function inBudget(budgetId: string, reportId: string) {
	return and(eq(savedReport.budgetId, budgetId), eq(savedReport.id, reportId));
}

/**
 * Points the Payee filters of the Budget's Saved Reports from merged-away Payees
 * to the survivor. Runs inside the merge transaction.
 */
export function repointSavedReportPayees(
	tx: DbExecutor,
	budgetId: string,
	sourceIds: readonly string[],
	survivorId: string,
): void {
	const merged = new Set(sourceIds);
	const rows = tx
		.select({ id: savedReport.id, filters: savedReport.filters })
		.from(savedReport)
		.where(eq(savedReport.budgetId, budgetId))
		.all();
	for (const row of rows) {
		const stored = reportFiltersInput.parse(row.filters);
		if (
			![...stored.include.payeeIds, ...stored.exclude.payeeIds].some(
				(id) => id !== null && merged.has(id),
			)
		) {
			continue;
		}
		const { filters } = mapReportFilterReferences(stored, (field, id) =>
			field === "payeeIds" && merged.has(id) ? survivorId : id,
		);
		tx.update(savedReport)
			.set({ filters })
			.where(eq(savedReport.id, row.id))
			.run();
	}
}

/** What Fresh Start carried into the new Budget, for copying Saved Reports. */
export interface SavedReportCloneContext {
	sourceBudgetId: string;
	targetBudgetId: string;
	targetMode: BudgetMode;
	/** The members carried over, by user ID. */
	carriedMembers: ReadonlyMap<string, unknown>;
	/** False when the Fresh Start reset Member Attribution to Shared. */
	keepMemberAttribution: boolean;
	accountIds: ReadonlyMap<string, string>;
	groupIds: ReadonlyMap<string, string>;
	categoryIds: ReadonlyMap<string, string>;
	payeeIds: ReadonlyMap<string, string>;
	tagIds: ReadonlyMap<string, string>;
}

/**
 * Copies the source Budget's Saved Reports into a Fresh Start, in their order
 * and with their creators. Filters point at the copied records and lose what
 * was not carried over or what the new Budget Mode does not support; a report
 * stays even when that leaves it unfiltered. Runs inside the Fresh Start
 * transaction.
 */
export function cloneSavedReports(
	tx: DbExecutor,
	context: SavedReportCloneContext,
): void {
	const { targetBudgetId, targetMode, carriedMembers } = context;
	const copiedIds: Record<
		ReportFilterIdField,
		(id: string) => string | undefined
	> = {
		accountIds: (id) => context.accountIds.get(id),
		categoryGroupIds: (id) => context.groupIds.get(id),
		categoryIds: (id) => context.categoryIds.get(id),
		payeeIds: (id) => context.payeeIds.get(id),
		tagIds: (id) => context.tagIds.get(id),
		// Goal filters don't follow their Goals into a Fresh Start.
		goalIds: () => undefined,
		// A member keeps their ID; after a reset nothing is attributed to one.
		attributedUserIds: (id) =>
			context.keepMemberAttribution && carriedMembers.has(id) ? id : undefined,
	};
	const rows = tx
		.select()
		.from(savedReport)
		.where(eq(savedReport.budgetId, context.sourceBudgetId))
		.orderBy(savedReport.sortOrder, savedReport.id)
		.all();
	// Renumbered, so tied rows can't swap places under their new IDs.
	for (const [sortOrder, row] of rows.entries()) {
		const { filters } = mapReportFilterReferences(
			reportFiltersInput.parse(row.filters),
			(field, id) => copiedIds[field](id),
		);
		if (targetMode !== "forecast") {
			filters.include.flexBuckets = [];
			filters.exclude.flexBuckets = [];
			delete filters.includeSpendFromGoal;
		}
		tx.insert(savedReport)
			.values({
				...row,
				id: generateId(),
				budgetId: targetBudgetId,
				groupingMode:
					row.groupingMode &&
					effectiveReportGrouping(row.reportType, targetMode, row.groupingMode),
				filters,
				sortOrder,
				createdAt: undefined,
				updatedAt: undefined,
			})
			.run();
	}
}

export class SavedReportService {
	constructor(private readonly db: LedgerDb) {}

	/** The Budget's Saved Reports, in their shared order. */
	list(budgetId: string): SavedReport[] {
		const rows = this.db
			.select()
			.from(savedReport)
			.where(eq(savedReport.budgetId, budgetId))
			.orderBy(savedReport.sortOrder, savedReport.id)
			.all();
		return toSavedReports(this.db, budgetId, rows);
	}

	/** Adds a Saved Report after the Budget's others. */
	create(
		budgetId: string,
		input: SaveReportInput,
		actor: { userId: string; role: BudgetRole },
	): SavedReport {
		requireWriteRole(actor.role);
		return this.db.transaction((tx) => {
			const columns = setupColumns(tx, budgetId, input);
			const last = tx
				.select({ sortOrder: savedReport.sortOrder })
				.from(savedReport)
				.where(eq(savedReport.budgetId, budgetId))
				.orderBy(desc(savedReport.sortOrder))
				.get();
			const row = tx
				.insert(savedReport)
				.values({
					...columns,
					id: generateId(),
					budgetId,
					name: input.name,
					sortOrder: (last?.sortOrder ?? -1) + 1,
					createdByUserId: actor.userId,
				})
				.returning()
				.get();
			return toSavedReports(tx, budgetId, [row])[0];
		});
	}

	/** Renames a Saved Report, or saves a new setup over it. */
	update(
		budgetId: string,
		reportId: string,
		input: UpdateSavedReportInput,
		role: BudgetRole,
	): SavedReport {
		requireWriteRole(role);
		return this.db.transaction((tx) => {
			const row = tx
				.update(savedReport)
				.set(
					"name" in input
						? { name: input.name }
						: setupColumns(tx, budgetId, input),
				)
				.where(inBudget(budgetId, reportId))
				.returning()
				.get();
			if (!row) throw new ServiceError(404, "Saved Report not found");
			return toSavedReports(tx, budgetId, [row])[0];
		});
	}

	reorder(budgetId: string, reportIds: string[], role: BudgetRole): void {
		requireWriteRole(role);
		this.db.transaction((tx) => {
			const existing = tx
				.select({ id: savedReport.id })
				.from(savedReport)
				.where(eq(savedReport.budgetId, budgetId))
				.all();
			const requested = new Set(reportIds);
			if (
				requested.size !== reportIds.length ||
				existing.length !== requested.size ||
				existing.some(({ id }) => !requested.has(id))
			) {
				throw new ServiceError(
					409,
					"Reorder must include each Saved Report in this Budget exactly once",
				);
			}
			for (const [sortOrder, id] of reportIds.entries()) {
				tx.update(savedReport)
					.set({ sortOrder })
					.where(inBudget(budgetId, id))
					.run();
			}
		});
	}

	delete(budgetId: string, reportId: string, role: BudgetRole): void {
		requireWriteRole(role);
		const result = this.db
			.delete(savedReport)
			.where(inBudget(budgetId, reportId))
			.returning({ id: savedReport.id })
			.get();
		if (!result) throw new ServiceError(404, "Saved Report not found");
	}
}
