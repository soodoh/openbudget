import type { MigrationSourceAdapter } from "../source-adapter";
import { fetchYnabPlan, mapYnabPlanToNormalizedImport } from "../ynab-api";
import { applyYnabTargetMode } from "../ynab-target-mode";
import { parseYnabExportZip } from "../ynab-zip";

/**
 * YNAB **Migration Import** adapter. Supports both the strict pinned YNAB
 * Direct API client (in-memory PAT only) and offline YNAB Export `.zip`
 * archives (Plan + Register CSV/TSV). Both map into a **Zero-Based Mode**
 * IR, then share `applyYnabTargetMode` for the Preview's **Budget Mode**
 * override, so Preview and Commit stage the same result.
 */
export const ynabAdapter: MigrationSourceAdapter<"ynab"> = {
	id: "ynab",
	async load(input) {
		const options = input.ynabOptions ?? {};
		if (input.ynabZip) {
			return applyYnabTargetMode(parseYnabExportZip(input.ynabZip), options);
		}
		const plan = await fetchYnabPlan(
			input.ynabApi.accessToken,
			input.ynabApi.planId,
		);
		return applyYnabTargetMode(
			mapYnabPlanToNormalizedImport(plan, options),
			options,
		);
	},
};
