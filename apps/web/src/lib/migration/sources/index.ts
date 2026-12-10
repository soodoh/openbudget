import type { MigrationSourceId } from "@/lib/contracts/migration";
import type { MigrationSourceAdapter } from "../source-adapter";
import { openBudgetJsonAdapter } from "./openbudget-json";

/**
 * The registered **Migration Import** adapters. A source with no adapter here
 * is "coming soon": its preview reports that and its commit is refused.
 */
export const MIGRATION_SOURCE_ADAPTERS: Partial<
	Record<MigrationSourceId, MigrationSourceAdapter>
> = {
	openbudget_json: openBudgetJsonAdapter,
};
