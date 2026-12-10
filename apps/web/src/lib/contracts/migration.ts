import { z } from "zod";
import type { AccountType, BudgetMode, ForecastLayout, Minor } from "./common";

/**
 * Every **Migration Import** source the wizard shows. A source is `available`
 * once its adapter is registered in `lib/migration/sources`; the rest show as
 * "coming soon".
 */
export const MIGRATION_SOURCES = [
	{
		id: "openbudget_json",
		label: "OpenBudget JSON Backup",
		description: "Restore a Budget Backup exported from OpenBudget.",
		status: "available",
	},
	{
		id: "ynab",
		label: "YNAB",
		description: "Direct API or Export ZIP.",
		status: "coming_soon",
	},
	{
		id: "monarch",
		label: "Monarch Money",
		description: "CSV bundle.",
		status: "coming_soon",
	},
] as const;

export type MigrationSourceId = (typeof MIGRATION_SOURCES)[number]["id"];
export const MIGRATION_SOURCE_IDS = MIGRATION_SOURCES.map(({ id }) => id) as [
	MigrationSourceId,
	...MigrationSourceId[],
];

/** The largest upload a Migration Import accepts (the JSON request body). */
export const MAX_MIGRATION_IMPORT_BYTES = 64 * 1024 * 1024;

export const NEWER_BACKUP_MESSAGE =
	"This backup was made by a newer version of OpenBudget. Update OpenBudget, then try again.";

export const migrationPreviewInput = z.object({
	source: z.enum(MIGRATION_SOURCE_IDS),
	contents: z.string(),
});
export type MigrationPreviewInput = z.infer<typeof migrationPreviewInput>;

export const migrationCommitInput = migrationPreviewInput.extend({
	name: z.string().trim().min(1).max(200),
});
export type MigrationCommitInput = z.infer<typeof migrationCommitInput>;

/**
 * A non-blocking note about the import (something left out or changed).
 * Blocking problems are `MigrationPreview.errors` instead.
 */
export interface MigrationWarning {
	code: string;
	message: string;
}

export interface MigrationPreviewAccount {
	name: string;
	type: AccountType;
	family: "budget" | "tracking";
	onBudget: boolean;
	closed: boolean;
	transactionCount: number;
	/** The balance the new Budget will show: the sum of its imported rows. */
	balance: Minor;
	/** The balance the source reports, when it reports one. */
	sourceBalance: Minor | null;
	/** False when `sourceBalance` is known and differs from `balance`. */
	matches: boolean;
}

export interface MigrationPreviewCounts {
	accounts: number;
	budgetAccounts: number;
	trackingAccounts: number;
	closedAccounts: number;
	categoryGroups: number;
	categories: number;
	payees: number;
	tags: number;
	transactions: number;
	splits: number;
	/** Transfer pairs, each counted once (a split transfer line is one). */
	transfers: number;
	assignedMonths: number;
	targets: number;
	targetSnoozes: number;
	scheduledTransactions: number;
	balanceSnapshots: number;
	transactionRules: number;
	focusedViews: number;
	importMappings: number;
}

/**
 * The Parse & Stage result. Building it writes nothing. When `errors` is not
 * empty the import is blocked and the commit refuses it.
 */
export interface MigrationPreview {
	source: MigrationSourceId;
	canCommit: boolean;
	errors: string[];
	warnings: MigrationWarning[];
	/**
	 * How the source read the file when that isn't the current format, such as
	 * "Legacy backup (v0.2.0)". Null for a file in the current format.
	 */
	sourceFormat: string | null;
	budget: {
		name: string;
		currency: string;
		mode: BudgetMode;
		timezone: string;
		forecastLayout: ForecastLayout;
	} | null;
	/** One sentence on the Budget Mode the new Budget gets and why. */
	modeSummary: string | null;
	counts: MigrationPreviewCounts | null;
	accounts: MigrationPreviewAccount[];
}

export interface MigrationCommitResult {
	id: string;
	name: string;
	mode: BudgetMode;
}
