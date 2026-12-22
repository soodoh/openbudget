import {
	type SavedReport,
	saveReportInput,
} from "@/lib/contracts/saved-reports";

/**
 * Lists `initial`, and adds what is posted, as the server does. An `error`
 * refuses every request.
 */
export function savedReportsStub(
	initial: readonly SavedReport[] = [],
	error?: string,
) {
	const reports = [...initial];
	return (init?: RequestInit): Response => {
		if (error) return Response.json({ error }, { status: 422 });
		if (init?.method !== "POST") return Response.json(reports);
		const saved = {
			...saveReportInput.parse(JSON.parse(String(init.body))),
			id: `saved-${reports.length + 1}`,
		};
		reports.push(saved);
		return Response.json(saved, { status: 201 });
	};
}
