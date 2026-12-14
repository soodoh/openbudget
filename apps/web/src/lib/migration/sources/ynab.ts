import type { MigrationSourceAdapter } from "../source-adapter";
import { fetchYnabPlan, mapYnabPlanToNormalizedImport } from "../ynab-api";
import { parseYnabExportZip } from "../ynab-zip";

/**
 * YNAB **Migration Import** adapter. Supports both the strict pinned YNAB
 * Direct API client (in-memory PAT only) and offline YNAB Export `.zip`
 * archives (Plan + Register CSV/TSV), mapping both into a **Zero-Based Mode**
 * `NormalizedBudgetImport` IR.
 */
export const ynabAdapter: MigrationSourceAdapter<"ynab"> = {
	id: "ynab",
	async load(input) {
		if (input.ynabZip) {
			return parseYnabExportZip(input.ynabZip);
		}
		const plan = await fetchYnabPlan(
			input.ynabApi.accessToken,
			input.ynabApi.planId,
		);
		return mapYnabPlanToNormalizedImport(plan);
	},
};
