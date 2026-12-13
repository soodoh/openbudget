import type { MigrationSourceId } from "@/lib/contracts/migration";
import type { MigrationSourceAdapter } from "../source-adapter";
import { monarchCsvAdapter } from "./monarch-csv";
import { openBudgetJsonAdapter } from "./openbudget-json";

export type MigrationSourceAdapterMap = {
	[S in MigrationSourceId]?: MigrationSourceAdapter<S>;
};

/**
 * The registered **Migration Import** adapters. A source with no adapter here
 * is "coming soon": its preview reports that and its commit is refused.
 */
export const MIGRATION_SOURCE_ADAPTERS: MigrationSourceAdapterMap = {
	openbudget_json: openBudgetJsonAdapter,
	monarch: monarchCsvAdapter,
};
