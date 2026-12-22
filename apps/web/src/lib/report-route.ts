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
	compute: (period: ReportPeriod, filters: ReportFilters) => T | Promise<T>,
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
		return Response.json(await compute(period.data, filters));
	} catch (err) {
		if (err instanceof ServiceError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
