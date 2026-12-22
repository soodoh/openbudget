/** What every report's stub file shares. */
export const MAY = { startDate: "2026-05-01", endDate: "2026-05-31" };

/** Answers one report's request, given its query and the dates it covers. */
export type ReportHandler = (
	params: URLSearchParams,
	range: typeof MAY,
) => unknown;
