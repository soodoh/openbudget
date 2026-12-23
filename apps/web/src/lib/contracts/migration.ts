import { z } from "zod";
import {
	ACCOUNT_TYPE_LABELS,
	ACCOUNT_TYPES,
	type AccountType,
	BUDGET_MODES,
	type BudgetMode,
	type CategoryGroupKind,
	type Day,
	FLEX_BUCKETS,
	type FlexBucket,
	type ForecastLayout,
	type Minor,
	type TagColor,
} from "./common";
import { PLANNING_GROUP_KINDS } from "./forecast";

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
		status: "available",
	},
	{
		id: "monarch",
		label: "Monarch Money",
		description: "CSV bundle.",
		status: "available",
	},
] as const;

export type MigrationSourceId = (typeof MIGRATION_SOURCES)[number]["id"];
export const MIGRATION_SOURCE_IDS = MIGRATION_SOURCES.map(({ id }) => id) as [
	MigrationSourceId,
	...MigrationSourceId[],
];

/** The largest upload a Migration Import accepts (the JSON request body). */
export const MAX_MIGRATION_IMPORT_BYTES = 64 * 1024 * 1024;

/** Maximum request body for small control endpoints like listing YNAB plans. */
export const MAX_YNAB_PLANS_REQUEST_BYTES = 16 * 1024;

export const NEWER_BACKUP_MESSAGE =
	"This backup was made by a newer version of OpenBudget. Update OpenBudget, then try again.";

export const migrationNamedFileSchema = z.object({
	fileName: z.string().trim().min(1).max(255),
	contents: z.string(),
});
export type MigrationNamedFile = z.infer<typeof migrationNamedFileSchema>;

/**
 * Preview overrides for a Monarch Money **Migration Import**. Preview and
 * Commit both stage with the same overrides, so the commit writes exactly what
 * the preview showed. Records are keyed by the preview row's `ref`; refs the
 * bundle doesn't have are ignored.
 */
export const monarchImportOverridesSchema = z.strictObject({
	/**
	 * The balance each account should end at, or null to import it without a
	 * Starting Balance. An account left out is anchored to its latest **Account
	 * Balance Snapshot**, if it has one.
	 */
	currentBalances: z.record(z.string(), z.int().nullable()).optional(),
	/** Each account's type, which also decides whether it is on-budget. */
	accountTypes: z.record(z.string(), z.enum(ACCOUNT_TYPES)).optional(),
	/** Whether each **Category Group** is income or expense. */
	groupKinds: z.record(z.string(), z.enum(PLANNING_GROUP_KINDS)).optional(),
	/** Each expense **Category**'s **Flex Bucket**; Forecast Mode only. */
	flexBuckets: z.record(z.string(), z.enum(FLEX_BUCKETS)).optional(),
	/** The new Budget's **Budget Mode**; defaults to Forecast Mode. */
	targetMode: z.enum(BUDGET_MODES).optional(),
});
export type MonarchImportOverrides = z.infer<
	typeof monarchImportOverridesSchema
>;

/**
 * Structured multi-file Monarch Money CSV bundle payload.
 * `balanceHistoryFile` adds **Account Balance Snapshots**, and `budgetFile` the
 * **Category Group** hierarchy and monthly **Planned** amounts.
 */
export const monarchBundlePayloadSchema = z.object({
	transactionsFiles: z.array(migrationNamedFileSchema).min(1),
	balanceHistoryFile: migrationNamedFileSchema.nullable().optional(),
	budgetFile: migrationNamedFileSchema.nullable().optional(),
	overrides: monarchImportOverridesSchema.optional(),
});
export type MonarchBundlePayload = z.infer<typeof monarchBundlePayloadSchema>;

export const YNAB_LOAN_SUBTYPE_LABELS = {
	mortgage: "Mortgage",
	autoLoan: "Auto Loan",
	studentLoan: "Student Loan",
	personalLoan: "Personal Loan",
	medicalDebt: "Medical Debt",
	otherDebt: "Other Debt",
} as const;

export type YnabLoanAccountType = keyof typeof YNAB_LOAN_SUBTYPE_LABELS;

/** Display labels for source-platform account types shown in Migration Preview. */
export const MIGRATION_SOURCE_ACCOUNT_TYPE_LABELS: Record<string, string> = {
	checking: ACCOUNT_TYPE_LABELS.checking,
	savings: ACCOUNT_TYPE_LABELS.savings,
	cash: ACCOUNT_TYPE_LABELS.cash,
	creditCard: ACCOUNT_TYPE_LABELS.credit_card,
	lineOfCredit: "Line of Credit",
	otherAsset: ACCOUNT_TYPE_LABELS.other_asset,
	otherLiability: ACCOUNT_TYPE_LABELS.other_liability,
	...YNAB_LOAN_SUBTYPE_LABELS,
};

/**
 * Strict allowlist for YNAB `plan_id` path segments (UUIDs or YNAB aliases like
 * `last-used` / `default`). Blocks path traversal, slashes, percent-encoding,
 * query strings, and fragments.
 */
export const YNAB_PLAN_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function isValidYnabPlanId(planId: string): boolean {
	return YNAB_PLAN_ID_PATTERN.test(planId);
}

export const ynabListPlansInput = z.object({
	accessToken: z.string().trim().min(1).max(4096),
});
export type YnabListPlansInput = z.infer<typeof ynabListPlansInput>;

/** Sanitized YNAB plan summary returned by `POST /api/budgets/import/ynab/plans`. */
export interface YnabPlanSummary {
	id: string;
	name: string;
	lastModifiedOn: string | null;
	currencyCode: string | null;
}

export const ynabApiSourceInput = z.object({
	accessToken: z.string().trim().min(1).max(4096),
	planId: z
		.string()
		.trim()
		.refine(isValidYnabPlanId, "Invalid YNAB plan identifier"),
});
export type YnabApiSourceInput = z.infer<typeof ynabApiSourceInput>;

export const ynabZipSourceInput = z.object({
	fileName: z.string().trim().min(1).max(255).optional(),
	/** Base64-encoded bytes of an uploaded YNAB Export `.zip` archive. */
	zipBase64: z.string(),
});
export type YnabZipSourceInput = z.infer<typeof ynabZipSourceInput>;

/** The **Budget Modes** a YNAB Migration Import can target. */
export const YNAB_IMPORT_TARGET_MODES = [
	"zero_based",
	"forecast",
] as const satisfies readonly BudgetMode[];

/**
 * Preview overrides for a YNAB **Migration Import** (Direct API or Export
 * ZIP). Preview and Commit both stage with the same options, so the commit
 * writes exactly what the preview showed.
 */
export const ynabImportOptionsSchema = z.object({
	/**
	 * Refs (`MigrationPreviewAccount.ref`) of `lineOfCredit` accounts to import
	 * as Credit Card **Budget Accounts** instead of the default Other Liability
	 * **Tracking Account**. Refs of other accounts are ignored.
	 */
	lineOfCreditAsCreditCard: z
		.array(z.string().min(1).max(256))
		.max(1000)
		.optional(),
	/** The new Budget's **Budget Mode**; defaults to Zero-Based Mode. */
	targetMode: z.enum(YNAB_IMPORT_TARGET_MODES).optional(),
	/**
	 * Forecast Mode only: seed monthly **Planned** from the latest month's
	 * positive expense **Assigned**.
	 */
	seedForecastPlanned: z.boolean().optional(),
});
export type YnabImportOptions = z.infer<typeof ynabImportOptionsSchema>;

const openBudgetJsonPreviewInput = z.object({
	source: z.literal("openbudget_json"),
	contents: z.string(),
});

const ynabApiPreviewInput = z.object({
	source: z.literal("ynab"),
	ynabApi: ynabApiSourceInput,
	ynabZip: z.undefined().optional(),
	ynabOptions: ynabImportOptionsSchema.optional(),
});

const ynabZipPreviewInput = z.object({
	source: z.literal("ynab"),
	ynabZip: ynabZipSourceInput,
	ynabApi: z.undefined().optional(),
	ynabOptions: ynabImportOptionsSchema.optional(),
});

const monarchPreviewInput = z.object({
	source: z.literal("monarch"),
	bundle: monarchBundlePayloadSchema,
});

export const migrationPreviewInput = z.union([
	openBudgetJsonPreviewInput,
	ynabApiPreviewInput,
	ynabZipPreviewInput,
	monarchPreviewInput,
]);
export type MigrationPreviewInput = z.infer<typeof migrationPreviewInput>;

const commitNameField = { name: z.string().trim().min(1).max(200) };

export const migrationCommitInput = z.union([
	openBudgetJsonPreviewInput.extend(commitNameField),
	ynabApiPreviewInput.extend(commitNameField),
	ynabZipPreviewInput.extend(commitNameField),
	monarchPreviewInput.extend(commitNameField),
]);
export type MigrationCommitInput = z.infer<typeof migrationCommitInput>;

/**
 * A non-blocking note about the import (something left out or changed).
 * Blocking problems are `MigrationPreview.errors` instead.
 */
export interface MigrationWarning {
	code: string;
	message: string;
}

/** How Preview worked out an account's opening entry. */
export interface MigrationPreviewOpeningAnchor {
	/** The latest imported **Account Balance Snapshot**, the default anchor. */
	latestSnapshot: { date: Day; balance: Minor } | null;
	/** The Starting Balance entry to import, or null when none is needed. */
	opening: { date: Day; amount: Minor } | null;
}

export interface MigrationPreviewAccount {
	ref: string;
	name: string;
	type: AccountType;
	/** Source platform's raw account type (e.g. "lineOfCredit", "mortgage"), if known. */
	sourceAccountType: string | null;
	/** True when this account can be overridden to a Credit Card Budget Account in Preview. */
	canOverrideAsCreditCard: boolean;
	/** Null when the source has no Starting Balance to anchor. */
	openingAnchor: MigrationPreviewOpeningAnchor | null;
	family: "budget" | "tracking" | "investment" | "loan";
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

export interface MigrationPreviewCategory {
	ref: string;
	name: string;
	flexBucket: FlexBucket;
}

export interface MigrationPreviewCategoryGroup {
	ref: string;
	name: string;
	kind: CategoryGroupKind;
	categories: MigrationPreviewCategory[];
}

export interface MigrationPreviewTag {
	name: string;
	color: TagColor;
}

export interface MigrationPreviewMemberAttribution {
	/** Source Owner label, or null for blank/unassigned rows. */
	sourceOwner: string | null;
	/** Display label shown in Preview (e.g. "Alex" or "Unassigned"). */
	label: string;
	rowCount: number;
	/** How rows map in the brand-new Budget (e.g. "Shared (importing user)"). */
	mappedTo: string;
}

export interface MigrationPreviewPairedTransfer {
	fromAccount: string;
	toAccount: string;
	outflowDate: Day;
	inflowDate: Day;
	/** Positive minor-unit amount transferred between accounts. */
	amount: Minor;
	dayDistance: number;
	categoryLabel: string;
}

export interface MigrationPreviewUnpairedTransfer {
	account: string;
	date: Day;
	amount: Minor;
	payee: string | null;
	categoryLabel: string;
}

export interface MigrationPreviewTransferPairing {
	paired: MigrationPreviewPairedTransfer[];
	unpaired: MigrationPreviewUnpairedTransfer[];
}

/** Preview entry showing how a source flag color/name maps to an OpenBudget **Tag**. */
export interface MigrationFlagTagMapping {
	flagColor: string;
	flagName: string | null;
	tagName: string;
	tagColor: TagColor;
	transactionCount: number;
}

export interface MigrationPreviewCounts {
	accounts: number;
	budgetAccounts: number;
	trackingAccounts: number;
	investmentAccounts: number;
	loanAccounts: number;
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
	/** Months with at least one stored **Planned** entry. */
	plannedMonths: number;
	plannedEntries: number;
	targets: number;
	targetSnoozes: number;
	investmentHoldings: number;
	investmentTransactions: number;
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
	categoryGroups: MigrationPreviewCategoryGroup[];
	tags: MigrationPreviewTag[];
	memberAttribution: MigrationPreviewMemberAttribution[];
	transferPairing: MigrationPreviewTransferPairing | null;
	/** Source Flag → OpenBudget **Tag** mapping preview. */
	flagTagMappings: MigrationFlagTagMapping[];
}

export interface MigrationCommitResult {
	id: string;
	name: string;
	mode: BudgetMode;
}
