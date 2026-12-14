import type { MigrationSourceAdapter } from "../source-adapter";
import { fetchYnabPlan, mapYnabPlanToNormalizedImport } from "../ynab-api";

/**
 * YNAB **Migration Import** adapter. Loads a full plan snapshot through the
 * strict pinned YNAB Direct API client (in-memory PAT only) and maps it into
 * a **Zero-Based Mode** `NormalizedBudgetImport` IR.
 */
export const ynabAdapter: MigrationSourceAdapter<"ynab"> = {
	id: "ynab",
	async load({ ynabApi }) {
		const plan = await fetchYnabPlan(ynabApi.accessToken, ynabApi.planId);
		return mapYnabPlanToNormalizedImport(plan);
	},
};
