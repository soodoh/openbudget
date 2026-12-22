import {
	parseReportPeriodParams,
	type ReportPeriod,
} from "@/lib/contracts/report-period";
import { ServiceError } from "@/lib/services/payee-service";

/**
 * Answers an in-app report request: reads the period from the query string
 * (`preset`, or `startDate` and `endDate`) and sends the report `compute` builds
 * for it. Callers check Budget access first.
 */
export async function respondWithReport<T>(
	request: Request,
	compute: (period: ReportPeriod) => T | Promise<T>,
): Promise<Response> {
	const period = parseReportPeriodParams(new URL(request.url).searchParams);
	if (!period.success) {
		return Response.json(
			{ error: period.error.issues[0].message },
			{ status: 400 },
		);
	}
	try {
		return Response.json(await compute(period.data));
	} catch (err) {
		if (err instanceof ServiceError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
