import {
	reorderSavedReportsInput,
	type SavedReport,
	saveReportInput,
	updateSavedReportInput,
} from "@/lib/contracts/saved-reports";

/**
 * Lists `initial`, and adds, changes, reorders and deletes them, as the server
 * does. An `error` refuses every request, and a `writeError` every change.
 */
export function savedReportsStub(
	initial: readonly SavedReport[] = [],
	error?: string,
	{ writeError }: { writeError?: string } = {},
) {
	let reports = [...initial];
	return (url: string, init?: RequestInit): Response => {
		const method = init?.method ?? "GET";
		const refusal = error ?? (method === "GET" ? undefined : writeError);
		if (refusal) return Response.json({ error: refusal }, { status: 422 });
		const id = url.split("/saved-reports/")[1];
		const body = () => JSON.parse(String(init?.body));
		if (method === "POST") {
			const saved = {
				...saveReportInput.parse(body()),
				id: `saved-${reports.length + 1}`,
				removedFilters: [],
			};
			reports.push(saved);
			return Response.json(saved, { status: 201 });
		}
		if (method === "PUT") {
			const { reportIds } = reorderSavedReportsInput.parse(body());
			reports = reportIds.flatMap((each) =>
				reports.filter((report) => report.id === each),
			);
			return Response.json({ ok: true });
		}
		if (method === "DELETE") {
			reports = reports.filter((report) => report.id !== id);
			return Response.json({ ok: true });
		}
		if (method === "PATCH") {
			const changes = updateSavedReportInput.parse(body());
			const index = reports.findIndex((report) => report.id === id);
			const updated = {
				...reports[index],
				...changes,
				// Saving a setup stores the cleaned filters.
				...("filters" in changes && { removedFilters: [] }),
			};
			reports[index] = updated;
			return Response.json(updated);
		}
		return Response.json(reports);
	};
}
