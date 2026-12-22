import {
	REPORT_COMPARISON_KINDS,
	type ReportComparisonKind,
} from "@/lib/contracts/report-comparison";
import { parseReportDrillDownParams } from "@/lib/contracts/report-drill-down";
import {
	parseReportFiltersParam,
	type ReportFilters,
} from "@/lib/contracts/report-filters";
import {
	parseReportPeriodParams,
	type ReportPeriod,
} from "@/lib/contracts/report-period";
import { ServiceError } from "@/lib/services/payee-service";

/**
 * Answers an in-app report request: reads the period from the query string
 * (`preset`, or `startDate` and `endDate`) and the `filters` JSON, and sends the
 * report `compute` builds for them. Callers check Budget access first.
 */
export async function respondWithReport<T>(
	request: Request,
	compute: (
		period: ReportPeriod,
		filters: ReportFilters,
		searchParams: URLSearchParams,
	) => T | Promise<T>,
): Promise<Response> {
	const { searchParams } = new URL(request.url);
	const period = parseReportPeriodParams(searchParams);
	if (!period.success) {
		return Response.json(
			{ error: period.error.issues[0].message },
			{ status: 400 },
		);
	}
	const filters = parseReportFiltersParam(searchParams);
	if (!filters) {
		return Response.json({ error: "Invalid report filters" }, { status: 400 });
	}
	try {
		return Response.json(await compute(period.data, filters, searchParams));
	} catch (err) {
		if (err instanceof ServiceError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}

/** The drill-down a request asks for, refusing a malformed target. */
export function readReportDrillDown(searchParams: URLSearchParams) {
	const query = parseReportDrillDownParams(searchParams);
	if (!query) throw new ServiceError(400, "Invalid drill-down target");
	return query;
}

/** The `comparison` a request asks for, if any. */
export function readReportComparison(
	searchParams: URLSearchParams,
): ReportComparisonKind | undefined {
	const value = searchParams.get("comparison");
	if (value === null) return undefined;
	const kind = REPORT_COMPARISON_KINDS.find((known) => known === value);
	if (!kind) throw new ServiceError(400, "Unknown comparison");
	return kind;
}
