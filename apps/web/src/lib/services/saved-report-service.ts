import { desc, eq } from "drizzle-orm";
import { savedReport } from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { reportFiltersInput } from "@/lib/contracts/report-filters";
import {
	type ReportPeriod,
	reportDateRangeError,
	reportPeriodInput,
} from "@/lib/contracts/report-period";
import {
	reportSetupRefusal,
	type SavedReport,
	type SaveReportInput,
} from "@/lib/contracts/saved-reports";
import { generateId } from "@/lib/id";
import { requireModeAllows } from "./budget-mode-guard";
import { type LedgerDb, requireWriteRole, ServiceError } from "./payee-service";
import { loadReportFilter } from "./reports/report-filter";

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

function toSavedReport(row: SavedReportRow): SavedReport {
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

export class SavedReportService {
	constructor(private readonly db: LedgerDb) {}

	/** The Budget's Saved Reports, in their shared order. */
	list(budgetId: string): SavedReport[] {
		return this.db
			.select()
			.from(savedReport)
			.where(eq(savedReport.budgetId, budgetId))
			.orderBy(savedReport.sortOrder, savedReport.id)
			.all()
			.map(toSavedReport);
	}

	/** Adds a Saved Report after the Budget's others. */
	create(
		budgetId: string,
		input: SaveReportInput,
		actor: { userId: string; role: BudgetRole },
	): SavedReport {
		requireWriteRole(actor.role);
		const { name, reportType, groupingMode, period, filters } = input;
		if (period.kind === "fixed") {
			const error = reportDateRangeError(period.startDate, period.endDate);
			if (error) throw new ServiceError(400, error);
		}
		return this.db.transaction((tx) => {
			requireModeAllows(
				tx,
				budgetId,
				(mode) => reportSetupRefusal(input, mode),
				{ createError: (message, status) => new ServiceError(status, message) },
			);
			// Refuses the filters that running the report would refuse.
			loadReportFilter(tx, budgetId, filters);
			const last = tx
				.select({ sortOrder: savedReport.sortOrder })
				.from(savedReport)
				.where(eq(savedReport.budgetId, budgetId))
				.orderBy(desc(savedReport.sortOrder))
				.get();
			const row = tx
				.insert(savedReport)
				.values({
					id: generateId(),
					budgetId,
					name,
					reportType,
					groupingMode,
					...periodColumns(period),
					filters,
					sortOrder: (last?.sortOrder ?? -1) + 1,
					createdByUserId: actor.userId,
				})
				.returning()
				.get();
			return toSavedReport(row);
		});
	}
}
