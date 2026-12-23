import { sql } from "drizzle-orm";
import {
	type AnySQLiteColumn,
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import {
	type BankExternalAccount,
	DEFAULT_SYNC_INTERVAL_MINUTES,
	type ProviderErrorMessage,
	SYNC_JITTER_MAX_MINUTES,
	type SyncWarning,
	type TransactionMatchSnapshot,
	type TransferPairSnapshot,
} from "@/lib/contracts/bank-sync";
import {
	ACCOUNT_BALANCE_SNAPSHOT_SOURCES,
	ACCOUNT_TYPES,
	ASSET_KINDS,
	ATTACHMENT_MIME_TYPES,
	BANK_CONNECTION_STATUSES,
	BANK_SYNC_PROVIDERS,
	BUDGET_MODES,
	BUDGET_MOVE_KINDS,
	BUDGETING_SCOPES,
	CATEGORY_GROUP_KINDS,
	DASHBOARD_LANDING_TABS,
	type DashboardWidgetId,
	ENTRY_KINDS,
	FLEX_BUCKETS,
	FORECAST_LAYOUTS,
	FORECAST_PLAN_ENTRY_KINDS,
	FORECAST_PLAN_TARGET_KINDS,
	FX_RATE_SOURCES,
	GOAL_ALLOCATION_MODES,
	GOAL_KINDS,
	GOAL_LIABILITY_TRACKING_PATHS,
	GOAL_LINK_KINDS,
	HOLDING_PRICING_SOURCES,
	INVESTMENT_ASSET_CLASSES,
	INVESTMENT_TRANSACTION_KINDS,
	INVESTMENT_VALUATION_MODES,
	INVITE_ROLES,
	LEGACY_DATED_TARGET_TYPES,
	MARKET_DATA_PROVIDERS,
	MARKET_PRICE_SOURCES,
	PAYEE_AUTO_CATEGORY_MODES,
	PERSONAL_ACCESS_TOKEN_CAPABILITIES,
	PERSONAL_ACCESS_TOKEN_SCOPE_MODES,
	REVIEW_STATUSES,
	SCHEDULE_FREQUENCIES,
	SCHEDULE_STATUSES,
	SCHEDULED_OCCURRENCE_STATUSES,
	SYNC_ENTITY_TYPES,
	SYNC_MODES,
	TAG_COLORS,
	TARGET_CADENCES,
	TARGET_INTERVAL_UNITS,
	TARGET_ROLLOVER_BEHAVIORS,
	TRANSACTION_MATCH_STATES,
} from "@/lib/contracts/common";
import type { RolloverPeriod } from "@/lib/contracts/forecast";
import type { ReportFilters } from "@/lib/contracts/report-filters";
import { REPORT_GROUPING_MODES } from "@/lib/contracts/report-grouping";
import {
	REPORT_DATE_PRESETS,
	REPORT_PERIOD_KINDS,
} from "@/lib/contracts/report-period";
import { REPORT_TYPES } from "@/lib/contracts/report-types";
import type {
	RuleActions,
	RuleApplyBatchSnapshot,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";
import { user } from "./auth-schema";

// Re-export auth tables so drizzle can see everything
export { account, session, user, verification } from "./auth-schema";

/**
 * Forecast Mode **Rollover** settings, shared by every table that can hold a
 * Rollover: Categories, Category Groups (used while `By Group`), and the
 * budget (its Flex Budget, whose SQL columns take `sqlPrefix`). The TypeScript
 * keys are the same on every table so one reader and writer serve them all. A
 * target is active from `rollover_start_month` until
 * `rollover_disabled_from_month` (exclusive), and in the closed
 * `rollover_earlier_periods` a re-enable kept. `rollover_configured` stays
 * false until someone sets Rollover explicitly, so Flex Bucket defaults only
 * apply before that.
 */
function rolloverColumns(sqlPrefix = "") {
	return {
		rolloverEnabled: integer(`${sqlPrefix}rollover_enabled`, {
			mode: "boolean",
		})
			.notNull()
			.default(false),
		rolloverConfigured: integer(`${sqlPrefix}rollover_configured`, {
			mode: "boolean",
		})
			.notNull()
			.default(false),
		rolloverStartMonth: text(`${sqlPrefix}rollover_start_month`),
		/** Signed minor units carried into the start month. */
		rolloverStartBalance: integer(`${sqlPrefix}rollover_start_balance`)
			.notNull()
			.default(0),
		rolloverDisabledFromMonth: text(`${sqlPrefix}rollover_disabled_from_month`),
		/** Periods before the start month that a re-enable kept (JSON). */
		rolloverEarlierPeriods: text(`${sqlPrefix}rollover_earlier_periods`, {
			mode: "json",
		})
			.$type<RolloverPeriod[]>()
			.notNull()
			.default([]),
	};
}

/**
 * The **Budget Revision** at which a syncable row last changed (ADR-0008).
 * SQLite triggers stamp it, and bump `budget.revision`, on every write; see
 * `drizzle/0043_budget_revision.sql`. Never write it from application code. A
 * statement's `RETURNING` reports the value from before the trigger ran, so
 * re-read the row to see it. Rebuilding one of these tables drops its triggers,
 * so a migration that does must create them again.
 */
function updatedRevision() {
	return integer("updated_revision").notNull().default(0);
}

/**
 * **Member Attribution**: the member a row is attributed to; `null` is Shared.
 * Attribution never restricts visibility (ADR-0007), so removing the user just
 * reverts the row to Shared.
 */
function attributedUserColumn() {
	return text("attributed_user_id").references(() => user.id, {
		onDelete: "set null",
	});
}

/** The **Goal** a transaction or split line is linked to, in Forecast Mode. */
function goalLinkColumns() {
	return {
		goalId: text("goal_id").references((): AnySQLiteColumn => goal.id, {
			onDelete: "set null",
		}),
		/** Set exactly when `goalId` is; ignore it once `goalId` is null. */
		goalLinkKind: text("goal_link_kind", { enum: GOAL_LINK_KINDS }),
	};
}

/**
 * Which Forecast Mode plan target a row belongs to (see `ForecastPlanTarget`).
 * `target_key` is `forecastPlanTargetKey(target)` and identifies it; the
 * nullable FK columns only cascade deletes from the owning Category or
 * Category Group. Write them with `planTargetColumnValues`.
 */
function planTargetColumns() {
	return {
		targetKind: text("target_kind", {
			enum: FORECAST_PLAN_TARGET_KINDS,
		}).notNull(),
		targetKey: text("target_key").notNull(),
		categoryId: text("category_id").references(() => category.id, {
			onDelete: "cascade",
		}),
		categoryGroupId: text("category_group_id").references(
			() => categoryGroup.id,
			{ onDelete: "cascade" },
		),
	};
}

// --- Budget & Membership ---

export const budget = sqliteTable("budget", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	currency: text("currency").notNull().default("USD"),
	mode: text("mode", { enum: BUDGET_MODES }).notNull().default("zero_based"),
	timezone: text("timezone").notNull().default("UTC"),
	referenceMonthlyIncome: integer("reference_monthly_income"),
	/** Forecast Mode only. */
	forecastLayout: text("forecast_layout", { enum: FORECAST_LAYOUTS })
		.notNull()
		.default("flex"),
	/**
	 * Forecast Mode only: set once the budget has left or entered Flex Layout.
	 * A budget that is in Flex Layout, or has this set, has had its first Flex
	 * Layout entry, so switching to Flex Layout never seeds the Flex Budget.
	 */
	flexLayoutInitialized: integer("flex_layout_initialized", {
		mode: "boolean",
	})
		.notNull()
		.default(false),
	/** Forecast Mode only: the Flex Budget's Rollover, applied in Flex Layout. */
	...rolloverColumns("flex_budget_"),
	/**
	 * **Budget Revision**: bumped by triggers on every syncable change, so it
	 * only increases. See `updatedRevision`.
	 */
	revision: integer("revision").notNull().default(0),
	/**
	 * Delta Sync cursors below this are expired: tombstones up to it were
	 * pruned (`pruneSyncTombstones`).
	 */
	minRetainedRevision: integer("min_retained_revision").notNull().default(0),
	/** Show Member Attribution chrome even while the Budget has one member. */
	showAttributionOnSolo: integer("show_attribution_on_solo", {
		mode: "boolean",
	})
		.notNull()
		.default(false),
	/** Review Queue: flag bank sync, file import and Transaction Match rows. */
	autoFlagImported: integer("auto_flag_imported", { mode: "boolean" })
		.notNull()
		.default(true),
	/** Review Queue: flag auto-posted Scheduled Transactions. */
	autoFlagScheduled: integer("auto_flag_scheduled", { mode: "boolean" })
		.notNull()
		.default(true),
	/** Review Queue: flag uncategorized manual entries. */
	autoFlagUncategorized: integer("auto_flag_uncategorized", {
		mode: "boolean",
	})
		.notNull()
		.default(true),
	/** Review Queue: assign a flagged row's Reviewer from its Member Attribution. */
	autoAssignReviewerFromAttribution: integer(
		"auto_assign_reviewer_from_attribution",
		{ mode: "boolean" },
	)
		.notNull()
		.default(false),
	createdBy: text("created_by")
		.notNull()
		.references(() => user.id, { onDelete: "cascade" }),
	createdAt: integer("created_at", { mode: "timestamp_ms" })
		.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
		.notNull(),
	updatedAt: integer("updated_at", { mode: "timestamp_ms" })
		.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
		.$onUpdate(() => new Date())
		.notNull(),
});

export const budgetMember = sqliteTable(
	"budget_member",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		role: text("role").notNull().default("viewer"),
		invitedAt: integer("invited_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("budget_member_budget_user_idx").on(
			table.budgetId,
			table.userId,
		),
		index("budget_member_userId_idx").on(table.userId),
	],
);

/**
 * A Shareable Invite Link: single use, 14 days, redeemable by an existing or a
 * newly registered user. Only the SHA-256 of the token is stored; the raw
 * token is shown once, when the Owner creates the link.
 */
export const budgetInvite = sqliteTable(
	"budget_invite",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		tokenHash: text("token_hash").notNull(),
		role: text("role", { enum: INVITE_ROLES }).notNull(),
		createdByUserId: text("created_by_user_id").references(() => user.id, {
			onDelete: "set null",
		}),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		redeemedByUserId: text("redeemed_by_user_id").references(() => user.id, {
			onDelete: "set null",
		}),
		redeemedAt: integer("redeemed_at", { mode: "timestamp_ms" }),
		revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("budget_invite_token_hash_idx").on(table.tokenHash),
		index("budget_invite_budgetId_idx").on(table.budgetId),
	],
);

export const budgetMoveLog = sqliteTable(
	"budget_move_log",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		month: text("month").notNull(),
		batchId: text("batch_id").notNull(),
		kind: text("kind", { enum: BUDGET_MOVE_KINDS }).notNull(),
		// Keep historical endpoint and actor IDs even after a Category or user is deleted.
		sourceCategoryId: text("source_category_id"),
		targetCategoryId: text("target_category_id"),
		amount: integer("amount").notNull(),
		actorUserId: text("actor_user_id").notNull(),
		actorNameSnapshot: text("actor_name_snapshot").notNull(),
		// Set when a Personal Access Token made the move over /api/v1 (ADR-0008).
		// Snapshots with no foreign key, so the history outlives the token.
		sourceTokenId: text("source_token_id"),
		sourceTokenName: text("source_token_name"),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		index("budget_move_log_budget_created_idx").on(
			table.budgetId,
			table.createdAt,
		),
	],
);

// --- Categories ---

export const categoryGroup = sqliteTable(
	"category_group",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		kind: text("kind", { enum: CATEGORY_GROUP_KINDS })
			.notNull()
			.default("expense"),
		sortOrder: integer("sort_order").notNull().default(0),
		isHidden: integer("is_hidden", { mode: "boolean" })
			.notNull()
			.default(false),
		/** Forecast Mode expense groups only; income groups stay By Category. */
		budgetingScope: text("budgeting_scope", { enum: BUDGETING_SCOPES })
			.notNull()
			.default("by_category"),
		/** The group's own Flex Bucket, used while it is By Group. */
		flexBucket: text("flex_bucket", { enum: FLEX_BUCKETS })
			.notNull()
			.default("flex"),
		/** The group's own Rollover, used while it is By Group. */
		...rolloverColumns(),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index("category_group_budgetId_idx").on(table.budgetId)],
);

export const category = sqliteTable(
	"category",
	{
		id: text("id").primaryKey(),
		groupId: text("group_id")
			.notNull()
			.references(() => categoryGroup.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		sortOrder: integer("sort_order").notNull().default(0),
		isHidden: integer("is_hidden", { mode: "boolean" })
			.notNull()
			.default(false),
		notes: text("notes"),
		/** Forecast Mode expense Categories only; income Categories have none. */
		flexBucket: text("flex_bucket", { enum: FLEX_BUCKETS })
			.notNull()
			.default("flex"),
		...rolloverColumns(),
		linkedAccountId: text("linked_account_id").references(
			() => financialAccount.id,
			{ onDelete: "set null" },
		),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("category_groupId_idx").on(table.groupId),
		uniqueIndex("category_linked_account_id_unique").on(table.linkedAccountId),
	],
);

export const focusedView = sqliteTable(
	"focused_view",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		sortOrder: integer("sort_order").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("focused_view_budget_order_idx").on(table.budgetId, table.sortOrder),
	],
);

export const focusedViewCategory = sqliteTable(
	"focused_view_category",
	{
		focusedViewId: text("focused_view_id")
			.notNull()
			.references(() => focusedView.id, { onDelete: "cascade" }),
		categoryId: text("category_id")
			.notNull()
			.references(() => category.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.focusedViewId, table.categoryId] }),
		index("focused_view_category_category_idx").on(table.categoryId),
	],
);

/**
 * A **Saved Report**. A `relative` one has a `datePreset` and no dates; a `fixed`
 * one has both dates and no preset.
 */
export const savedReport = sqliteTable(
	"saved_report",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		reportType: text("report_type", { enum: REPORT_TYPES }).notNull(),
		/** Null for a report that has no grouping. */
		groupingMode: text("grouping_mode", { enum: REPORT_GROUPING_MODES }),
		dateRangeKind: text("date_range_kind", {
			enum: REPORT_PERIOD_KINDS,
		}).notNull(),
		datePreset: text("date_preset", { enum: REPORT_DATE_PRESETS }),
		startDate: text("start_date"),
		endDate: text("end_date"),
		/** Read through `reportFiltersInput`, which fills in fields added since. */
		filters: text("filters", { mode: "json" }).$type<ReportFilters>().notNull(),
		sortOrder: integer("sort_order").notNull(),
		createdByUserId: text("created_by_user_id").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("saved_report_budget_order_idx").on(table.budgetId, table.sortOrder),
	],
);

export const monthlyBudget = sqliteTable(
	"monthly_budget",
	{
		id: text("id").primaryKey(),
		categoryId: text("category_id")
			.notNull()
			.references(() => category.id, { onDelete: "cascade" }),
		month: text("month").notNull(),
		assigned: integer("assigned").notNull().default(0),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("monthly_budget_category_month_idx").on(
			table.categoryId,
			table.month,
		),
	],
);

/**
 * Forecast Mode **Planned** amounts (ADR-0002: never stored in
 * `monthly_budget`). Sparse: a target's Planned for a month is its `month`
 * override, else its latest `from` entry at or before that month, else 0.
 */
export const forecastPlanEntry = sqliteTable(
	"forecast_plan_entry",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		...planTargetColumns(),
		entryKind: text("entry_kind", {
			enum: FORECAST_PLAN_ENTRY_KINDS,
		}).notNull(),
		month: text("month").notNull(),
		amount: integer("amount").notNull(),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("forecast_plan_entry_target_month_unique").on(
			table.budgetId,
			table.targetKey,
			table.entryKind,
			table.month,
		),
		index("forecast_plan_entry_category_idx").on(table.categoryId),
		index("forecast_plan_entry_category_group_idx").on(table.categoryGroupId),
	],
);

/**
 * Forecast Mode **Move Rollover**: `amount` (signed) moved in `month` from one
 * Rollover target's Remaining to another's. One row holds both legs so they
 * always apply together: a Move applies only in a Forecast Layout where both
 * targets are rows with Rollover active in its month, and deleting either
 * target's Category or Category Group deletes the whole Move. Moves never
 * change Actual, Left to Budget, or the ledger. Target columns follow
 * `planTargetColumns`, prefixed `from_` and `to_`.
 */
export const forecastRolloverMove = sqliteTable(
	"forecast_rollover_move",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		fromTargetKind: text("from_target_kind", {
			enum: FORECAST_PLAN_TARGET_KINDS,
		}).notNull(),
		fromTargetKey: text("from_target_key").notNull(),
		fromCategoryId: text("from_category_id").references(() => category.id, {
			onDelete: "cascade",
		}),
		fromCategoryGroupId: text("from_category_group_id").references(
			() => categoryGroup.id,
			{ onDelete: "cascade" },
		),
		toTargetKind: text("to_target_kind", {
			enum: FORECAST_PLAN_TARGET_KINDS,
		}).notNull(),
		toTargetKey: text("to_target_key").notNull(),
		toCategoryId: text("to_category_id").references(() => category.id, {
			onDelete: "cascade",
		}),
		toCategoryGroupId: text("to_category_group_id").references(
			() => categoryGroup.id,
			{ onDelete: "cascade" },
		),
		month: text("month").notNull(),
		/** Signed minor units taken from the `from` target, given to `to`. */
		amount: integer("amount").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("forecast_rollover_move_budget_idx").on(table.budgetId),
		index("forecast_rollover_move_from_category_idx").on(table.fromCategoryId),
		index("forecast_rollover_move_from_category_group_idx").on(
			table.fromCategoryGroupId,
		),
		index("forecast_rollover_move_to_category_idx").on(table.toCategoryId),
		index("forecast_rollover_move_to_category_group_idx").on(
			table.toCategoryGroupId,
		),
	],
);

/**
 * Forecast Mode **Reset Rollover**: from `month`, the target's prior Rollover
 * is the signed `balance` whatever the month before left, at most one per
 * target and month. Applies while the target's Rollover is active; never
 * changes Actual, Left to Budget, or the ledger.
 */
export const forecastRolloverReset = sqliteTable(
	"forecast_rollover_reset",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		...planTargetColumns(),
		month: text("month").notNull(),
		/** Signed minor units: the prior Rollover from `month`. */
		balance: integer("balance").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("forecast_rollover_reset_target_month_unique").on(
			table.budgetId,
			table.targetKey,
			table.month,
		),
		index("forecast_rollover_reset_category_idx").on(table.categoryId),
		index("forecast_rollover_reset_category_group_idx").on(
			table.categoryGroupId,
		),
	],
);

// --- Accounts & Transactions ---

export const financialAccount = sqliteTable(
	"financial_account",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		type: text("type", { enum: ACCOUNT_TYPES }).notNull(),
		onBudget: integer("on_budget", { mode: "boolean" }).notNull().default(true),
		closed: integer("closed", { mode: "boolean" }).notNull().default(false),
		/** The day (`YYYY-MM-DD`) a closed account closed; `null` while open. */
		closedDate: text("closed_date"),
		notes: text("notes"),
		valuationMode: text("valuation_mode", { enum: INVESTMENT_VALUATION_MODES })
			.notNull()
			.default("holdings"),
		cashSettlementBalance: integer("cash_settlement_balance")
			.notNull()
			.default(0),
		sortOrder: integer("sort_order").notNull().default(0),
		/**
		 * A credit card **Budget Account**'s optional terms: both set, or both
		 * null as on every other account.
		 */
		cardAprBasisPoints: integer("card_apr_basis_points"),
		cardMinimumPayment: integer("card_minimum_payment"),
		/** Member Attribution: `null` is Shared. */
		attributedUserId: attributedUserColumn(),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("financial_account_budgetId_idx").on(table.budgetId),
		index("financial_account_attributedUserId_idx").on(table.attributedUserId),
	],
);

/**
 * A **Loan Account**'s terms and auto-interest state, 1:1 with its `loan_*`
 * account: every one has a row and no other account does (`openLoanProfile`).
 */
export const loanAccountProfile = sqliteTable(
	"loan_account_profile",
	{
		accountId: text("account_id")
			.primaryKey()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		/**
		 * Zero-Based Mode only: the loan's **Paired Category**, whose Target
		 * `loan-category-pairing.ts` keeps in line with the terms.
		 */
		pairedCategoryId: text("paired_category_id").references(() => category.id, {
			onDelete: "set null",
		}),
		aprBasisPoints: integer("apr_basis_points").notNull().default(0),
		/** Everything due each month, `monthlyEscrowFees` included. */
		minimumPayment: integer("minimum_payment").notNull().default(0),
		monthlyEscrowFees: integer("monthly_escrow_fees").notNull().default(0),
		/** Day of the month, 1 to 31. */
		paymentDueDay: integer("payment_due_day").notNull().default(1),
		/** Whether each due date posts that month's interest, escrow and fees. */
		autoInterestEnabled: integer("auto_interest_enabled", { mode: "boolean" })
			.notNull()
			.default(true),
		/**
		 * `YYYY-MM-DD`: only due dates after this day post. Null only for a loan
		 * older than this column, which starts after the day of `updatedAt`.
		 */
		interestStartsAfter: text("interest_starts_after"),
		/**
		 * `YYYY-MM`: the last month catch-up handled, by posting or by finding
		 * nothing to post. It is never posted again. Null until the first one.
		 */
		lastInterestPostedMonth: text("last_interest_posted_month"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("loan_account_profile_paired_category_id_unique").on(
			table.pairedCategoryId,
		),
	],
);

export const userStarredAccount = sqliteTable(
	"user_starred_account",
	{
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.accountId] }),
		index("user_starred_account_account_id_idx").on(table.accountId),
	],
);

export const accountBalanceSnapshot = sqliteTable(
	"account_balance_snapshot",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		date: text("date").notNull(),
		balance: integer("balance").notNull(),
		source: text("source", { enum: ACCOUNT_BALANCE_SNAPSHOT_SOURCES })
			.notNull()
			.default("manual"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("account_balance_snapshot_account_date_unique").on(
			table.accountId,
			table.date,
		),
	],
);

export const investmentHolding = sqliteTable(
	"investment_holding",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		symbol: text("symbol"),
		name: text("name").notNull(),
		assetClass: text("asset_class", { enum: INVESTMENT_ASSET_CLASSES })
			.notNull()
			.default("other"),
		quantity: text("quantity").notNull(),
		averageCostBasis: integer("average_cost_basis").notNull().default(0),
		quoteCurrency: text("quote_currency").notNull().default("USD"),
		pricingSource: text("pricing_source", { enum: HOLDING_PRICING_SOURCES })
			.notNull()
			.default("manual"),
		manualPrice: integer("manual_price"),
		externalHoldingId: text("external_holding_id"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("investment_holding_account_id_idx").on(table.accountId),
		index("investment_holding_symbol_idx").on(table.symbol),
	],
);

/**
 * Off-budget **Investment Transactions**. These never write the budget
 * `transaction` table, so they never reach Activity, Actual or reports.
 * Amounts are integer minor units of `currency`; `quantity` is an exact
 * decimal string (the split factor for a `split`).
 */
export const investmentTransaction = sqliteTable(
	"investment_transaction",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		holdingId: text("holding_id").references(() => investmentHolding.id, {
			onDelete: "set null",
		}),
		date: text("date").notNull(),
		kind: text("kind", { enum: INVESTMENT_TRANSACTION_KINDS }).notNull(),
		quantity: text("quantity").notNull().default("0"),
		unitPrice: integer("unit_price").notNull().default(0),
		totalAmount: integer("total_amount").notNull().default(0),
		fees: integer("fees").notNull().default(0),
		currency: text("currency").notNull(),
		memo: text("memo"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("investment_transaction_account_date_idx").on(
			table.accountId,
			table.date,
		),
		index("investment_transaction_holding_id_idx").on(table.holdingId),
	],
);

/**
 * Daily FX rates: one row per `(customFrankfurterBaseUrl, baseCurrency,
 * quoteCurrency, rateDate)`, where `rate` is the exact decimal number of
 * `quoteCurrency` major units one `baseCurrency` major unit buys and
 * `rateDate` is the valuation date the rate was fetched for.
 *
 * Rows with an empty `customFrankfurterBaseUrl` came from the instance's
 * servers and are shared by every budget that uses them. A budget pointed at
 * its own Frankfurter server (`budget_market_data_setting`) reads and writes
 * only rows carrying that server's URL, so it can never change the rates
 * other budgets are valued with.
 */
export const fxRateCache = sqliteTable(
	"fx_rate_cache",
	{
		id: text("id").primaryKey(),
		customFrankfurterBaseUrl: text("custom_frankfurter_base_url")
			.notNull()
			.default(""),
		baseCurrency: text("base_currency").notNull(),
		quoteCurrency: text("quote_currency").notNull(),
		rateDate: text("rate_date").notNull(),
		rate: text("rate").notNull(),
		/** The day the provider says `rate` is for (often an earlier working day), if it said. */
		providerDate: text("provider_date"),
		source: text("source", { enum: FX_RATE_SOURCES }).notNull(),
		fetchedAt: integer("fetched_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("fx_rate_cache_server_pair_date_idx").on(
			table.customFrankfurterBaseUrl,
			table.baseCurrency,
			table.quoteCurrency,
			table.rateDate,
		),
	],
);

/**
 * End-of-day prices fetched from Market Data providers. Every Budget on the
 * instance reads the same rows, so a symbol two Budgets hold is fetched once a
 * day. `priceDate` is the valuation date the price was fetched for;
 * `providerDate` is the trading day the provider says it is from.
 *
 * Bank Sync also keeps the institution's own price of each synced Holding here
 * (`provider` is then the Bank Sync provider). Such a row belongs to that one
 * Holding: its `symbol` is the `externalHoldingId`, never a ticker (ADR-0010).
 */
export const marketPriceCache = sqliteTable(
	"market_price_cache",
	{
		id: text("id").primaryKey(),
		symbol: text("symbol").notNull(),
		assetKind: text("asset_kind", { enum: ASSET_KINDS }).notNull(),
		provider: text("provider", { enum: MARKET_PRICE_SOURCES }).notNull(),
		priceDate: text("price_date").notNull(),
		providerDate: text("provider_date"),
		/** Exact decimal price of one unit, in major units of `currency`. */
		closePrice: text("close_price").notNull(),
		currency: text("currency").notNull(),
		fetchedAt: integer("fetched_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("market_price_cache_symbol_provider_date_idx").on(
			table.symbol,
			table.assetKind,
			table.provider,
			table.priceDate,
		),
	],
);

/**
 * A Budget's own API key for one Market Data provider, sealed by the
 * credential vault (ADR-0004). Never part of a **Budget Backup**.
 */
export const marketDataProviderConfig = sqliteTable(
	"market_data_provider_config",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		provider: text("provider", { enum: MARKET_DATA_PROVIDERS }).notNull(),
		encryptedApiKey: text("encrypted_api_key").notNull(),
		enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
		/** When the provider last answered every request of a refresh. */
		lastRefreshAt: integer("last_refresh_at", { mode: "timestamp_ms" }),
		/** Why the latest refresh failed; one of our own messages, never the provider's. */
		lastError: text("last_error"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("market_data_provider_config_budget_provider_idx").on(
			table.budgetId,
			table.provider,
		),
	],
);

/**
 * A budget's Market Data settings and price refresh state.
 * `frankfurterBaseUrl` points the budget at a self-hosted Frankfurter
 * instance; null uses the instance default.
 */
export const budgetMarketDataSetting = sqliteTable(
	"budget_market_data_setting",
	{
		budgetId: text("budget_id")
			.primaryKey()
			.references(() => budget.id, { onDelete: "cascade" }),
		frankfurterBaseUrl: text("frankfurter_base_url"),
		/** When a refresh last updated the budget's prices. */
		pricesRefreshedAt: integer("prices_refreshed_at", { mode: "timestamp_ms" }),
		/** The valuation date the daily refresh last completed for. */
		pricesRefreshedFor: text("prices_refreshed_for"),
		/** Start of the latest Refresh Prices, for its cooldown. */
		lastManualRefreshAt: integer("last_manual_refresh_at", {
			mode: "timestamp_ms",
		}),
		/** When the scheduler may retry after a failed refresh. */
		nextRefreshAt: integer("next_refresh_at", { mode: "timestamp_ms" }),
		/** Failed refreshes since prices last arrived; drives the retry backoff. */
		refreshFailures: integer("refresh_failures").notNull().default(0),
		/** Lease held by the run refreshing now; expired leases are free. */
		refreshLockedUntil: integer("refresh_locked_until", {
			mode: "timestamp_ms",
		}),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
);

export const payee = sqliteTable(
	"payee",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		autoCategoryId: text("auto_category_id").references(() => category.id, {
			onDelete: "set null",
		}),
		autoCategoryMode: text("auto_category_mode", {
			enum: PAYEE_AUTO_CATEGORY_MODES,
		})
			.notNull()
			.default("auto_learn"),
		isHidden: integer("is_hidden", { mode: "boolean" })
			.notNull()
			.default(false),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index("payee_budgetId_idx").on(table.budgetId)],
);

export const tag = sqliteTable(
	"tag",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		color: text("color", { enum: TAG_COLORS }).notNull().default("slate"),
		isArchived: integer("is_archived", { mode: "boolean" })
			.notNull()
			.default(false),
		sortOrder: integer("sort_order").notNull().default(0),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("tag_budgetId_idx").on(table.budgetId),
		uniqueIndex("tag_budget_name_unique").on(table.budgetId, table.name),
	],
);

export const transaction = sqliteTable(
	"transaction",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		date: text("date").notNull(),
		amount: integer("amount").notNull(),
		payeeId: text("payee_id").references(() => payee.id, {
			onDelete: "set null",
		}),
		categoryId: text("category_id").references(() => category.id, {
			onDelete: "set null",
		}),
		memo: text("memo"),
		originalStatement: text("original_statement"),
		cleared: integer("cleared", { mode: "boolean" }).notNull().default(false),
		reconciled: integer("reconciled", { mode: "boolean" })
			.notNull()
			.default(false),
		transferTransactionId: text("transfer_transaction_id"),
		/**
		 * The schedule that posted this row. Only a posting's primary row has it,
		 * never a transfer or split-transfer counterpart.
		 */
		scheduledTransactionId: text("scheduled_transaction_id").references(
			() => scheduledTransaction.id,
			{ onDelete: "set null" },
		),
		reviewStatus: text("review_status", {
			enum: REVIEW_STATUSES,
		})
			.notNull()
			.default("reviewed"),
		reviewerId: text("reviewer_id").references(() => user.id, {
			onDelete: "set null",
		}),
		reviewNote: text("review_note"),
		/** Member Attribution: `null` is Shared. Inherited from the account. */
		attributedUserId: attributedUserColumn(),
		...goalLinkColumns(),
		importId: text("import_id"),
		/** The Bank Connection that imported this row; kept when it is removed. */
		bankConnectionId: text("bank_connection_id").references(
			(): AnySQLiteColumn => bankConnection.id,
			{ onDelete: "set null" },
		),
		/** The provider's id for a synced row; unique per account. */
		externalTransactionId: text("external_transaction_id"),
		entryKind: text("entry_kind", { enum: ENTRY_KINDS })
			.notNull()
			.default("normal"),
		isHidden: integer("is_hidden", { mode: "boolean" })
			.notNull()
			.default(false),
		/** How Bank Sync paired this row (Transaction Match, transfer). */
		matchState: text("match_state", { enum: TRANSACTION_MATCH_STATES })
			.notNull()
			.default("none"),
		/**
		 * The Pending Transaction this row was promoted from (Enter Now). Kept
		 * after the pending row resolves, so the posting matches it first.
		 */
		matchedFromPendingId: text("matched_from_pending_id"),
		/** What Unmatch restores; set while `matchState` is `matched`. */
		matchedPreviousSnapshot: text("matched_previous_snapshot", {
			mode: "json",
		}).$type<TransactionMatchSnapshot>(),
		/** What Unlink restores; set while `matchState` is `transfer_auto_paired`. */
		transferPairSnapshot: text("transfer_pair_snapshot", {
			mode: "json",
		}).$type<TransferPairSnapshot>(),
		/** Set by Unlink: transfer auto-pairing never pairs this row again. */
		transferPairUnlinked: integer("transfer_pair_unlinked", {
			mode: "boolean",
		})
			.notNull()
			.default(false),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("transaction_accountId_idx").on(table.accountId),
		index("transaction_date_idx").on(table.date),
		index("transaction_categoryId_idx").on(table.categoryId),
		index("transaction_payeeId_idx").on(table.payeeId),
		index("transaction_reviewStatus_idx").on(table.reviewStatus),
		index("transaction_reviewerId_idx").on(table.reviewerId),
		index("transaction_scheduledTransactionId_idx").on(
			table.scheduledTransactionId,
		),
		uniqueIndex("transaction_account_import_id_unique").on(
			table.accountId,
			table.importId,
		),
		uniqueIndex("transaction_account_external_id_unique").on(
			table.accountId,
			table.externalTransactionId,
		),
		index("transaction_bank_connection_id_idx").on(table.bankConnectionId),
		index("transaction_goal_id_idx").on(table.goalId),
	],
);

export const transactionSplit = sqliteTable(
	"transaction_split",
	{
		id: text("id").primaryKey(),
		transactionId: text("transaction_id")
			.notNull()
			.references(() => transaction.id, { onDelete: "cascade" }),
		categoryId: text("category_id").references(() => category.id, {
			onDelete: "set null",
		}),
		payeeId: text("payee_id").references(() => payee.id, {
			onDelete: "set null",
		}),
		transferTransactionId: text("transfer_transaction_id").references(
			() => transaction.id,
			{ onDelete: "set null" },
		),
		amount: integer("amount").notNull(),
		memo: text("memo"),
		/** Member Attribution: `null` is Shared. Inherits the parent, overridable. */
		attributedUserId: attributedUserColumn(),
		...goalLinkColumns(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("transaction_split_transactionId_idx").on(table.transactionId),
		index("transaction_split_transferTransactionId_idx").on(
			table.transferTransactionId,
		),
		index("transaction_split_goal_id_idx").on(table.goalId),
	],
);

export const scheduledTransaction = sqliteTable(
	"scheduled_transaction",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		transferAccountId: text("transfer_account_id").references(
			() => financialAccount.id,
			{ onDelete: "set null" },
		),
		frequency: text("frequency", { enum: SCHEDULE_FREQUENCIES }).notNull(),
		intervalDays: integer("interval_days"),
		nextDate: text("next_date").notNull(),
		endDate: text("end_date"),
		anchorDay: integer("anchor_day"),
		autoPost: integer("auto_post", { mode: "boolean" }).notNull().default(true),
		status: text("status", { enum: SCHEDULE_STATUSES })
			.notNull()
			.default("active"),
		amount: integer("amount").notNull(),
		payeeId: text("payee_id").references(() => payee.id, {
			onDelete: "set null",
		}),
		categoryId: text("category_id").references(() => category.id, {
			onDelete: "set null",
		}),
		memo: text("memo"),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("scheduled_transaction_accountId_idx").on(table.accountId),
		index("scheduled_transaction_status_idx").on(table.status),
	],
);

export const scheduledTransactionOccurrence = sqliteTable(
	"scheduled_transaction_occurrence",
	{
		scheduledTransactionId: text("scheduled_transaction_id")
			.notNull()
			.references(() => scheduledTransaction.id, { onDelete: "cascade" }),
		occurrenceDate: text("occurrence_date").notNull(),
		status: text("status", { enum: SCHEDULED_OCCURRENCE_STATUSES })
			.notNull()
			.default("posted"),
		/** For a `linked` occurrence; set null when that transaction is deleted. */
		linkedTransactionId: text("linked_transaction_id").references(
			() => transaction.id,
			{ onDelete: "set null" },
		),
	},
	(table) => [
		primaryKey({
			columns: [table.scheduledTransactionId, table.occurrenceDate],
		}),
		index("scheduled_transaction_occurrence_linked_transaction_id_idx").on(
			table.linkedTransactionId,
		),
	],
);

/**
 * A **Detected Recurring** pattern a user dismissed, so it never resurfaces.
 * Keyed by the candidate's `patternKey` fingerprint, not its Payee row: the
 * dismissal outlives the Payee (`payeeId` is only a hint and is set null when
 * the Payee is deleted or merged away).
 */
export const recurringDetectionDismissal = sqliteTable(
	"recurring_detection_dismissal",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		payeeId: text("payee_id").references(() => payee.id, {
			onDelete: "set null",
		}),
		patternKey: text("pattern_key").notNull(),
		dismissedBy: text("dismissed_by").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("recurring_detection_dismissal_budget_pattern_idx").on(
			table.budgetId,
			table.patternKey,
		),
		index("recurring_detection_dismissal_payee_id_idx").on(table.payeeId),
	],
);

export const scheduledTransactionSplit = sqliteTable(
	"scheduled_transaction_split",
	{
		id: text("id").primaryKey(),
		scheduledTransactionId: text("scheduled_transaction_id")
			.notNull()
			.references(() => scheduledTransaction.id, { onDelete: "cascade" }),
		categoryId: text("category_id").references(() => category.id, {
			onDelete: "set null",
		}),
		payeeId: text("payee_id").references(() => payee.id, {
			onDelete: "set null",
		}),
		transferAccountId: text("transfer_account_id").references(
			() => financialAccount.id,
			{ onDelete: "set null" },
		),
		amount: integer("amount").notNull(),
		memo: text("memo"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("scheduled_transaction_split_scheduledTransactionId_idx").on(
			table.scheduledTransactionId,
		),
	],
);

export const transactionTag = sqliteTable(
	"transaction_tag",
	{
		transactionId: text("transaction_id")
			.notNull()
			.references(() => transaction.id, { onDelete: "cascade" }),
		tagId: text("tag_id")
			.notNull()
			.references(() => tag.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.transactionId, table.tagId] }),
		index("transaction_tag_tagId_idx").on(table.tagId),
	],
);

export const transactionSplitTag = sqliteTable(
	"transaction_split_tag",
	{
		splitId: text("split_id")
			.notNull()
			.references(() => transactionSplit.id, { onDelete: "cascade" }),
		tagId: text("tag_id")
			.notNull()
			.references(() => tag.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.splitId, table.tagId] }),
		index("transaction_split_tag_tagId_idx").on(table.tagId),
	],
);

/**
 * Attachment metadata only: the file itself lives in `AttachmentStorage`
 * under `storageKey`, never in SQLite (ADR-0003).
 */
export const transactionAttachment = sqliteTable(
	"transaction_attachment",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		transactionId: text("transaction_id")
			.notNull()
			.references(() => transaction.id, { onDelete: "cascade" }),
		filename: text("filename").notNull(),
		/** Detected from the file's bytes, never taken from the client. */
		mimeType: text("mime_type", { enum: ATTACHMENT_MIME_TYPES }).notNull(),
		sizeBytes: integer("size_bytes").notNull(),
		storageKey: text("storage_key").notNull(),
		sha256: text("sha256").notNull(),
		uploadedByUserId: text("uploaded_by_user_id").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("transaction_attachment_budget_id_idx").on(table.budgetId),
		index("transaction_attachment_transaction_id_idx").on(table.transactionId),
		uniqueIndex("transaction_attachment_storage_key_unique").on(
			table.storageKey,
		),
	],
);

/**
 * Storage keys of deleted Attachments whose files may still exist. A trigger
 * on `transaction_attachment` (`drizzle/0045_attachment_storage_deletion.sql`)
 * queues the key of every removed row, FK cascades included, so no delete path
 * collects keys itself. `drainAttachmentDeletionQueue` deletes the files after
 * the delete commits. No FK: a queued key outlives its Budget.
 */
export const attachmentStorageDeletion = sqliteTable(
	"attachment_storage_deletion",
	{
		storageKey: text("storage_key").primaryKey(),
		queuedAt: integer("queued_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
);

export const scheduledTransactionTag = sqliteTable(
	"scheduled_transaction_tag",
	{
		scheduledTransactionId: text("scheduled_transaction_id")
			.notNull()
			.references(() => scheduledTransaction.id, { onDelete: "cascade" }),
		tagId: text("tag_id")
			.notNull()
			.references(() => tag.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.scheduledTransactionId, table.tagId] }),
		index("scheduled_transaction_tag_tagId_idx").on(table.tagId),
	],
);

export const scheduledTransactionSplitTag = sqliteTable(
	"scheduled_transaction_split_tag",
	{
		splitId: text("split_id")
			.notNull()
			.references(() => scheduledTransactionSplit.id, { onDelete: "cascade" }),
		tagId: text("tag_id")
			.notNull()
			.references(() => tag.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.splitId, table.tagId] }),
		index("scheduled_transaction_split_tag_tagId_idx").on(table.tagId),
	],
);

// --- Targets ---

export const target = sqliteTable(
	"target",
	{
		id: text("id").primaryKey(),
		categoryId: text("category_id")
			.notNull()
			.references(() => category.id, { onDelete: "cascade" }),
		cadence: text("cadence", { enum: TARGET_CADENCES }).notNull(),
		rolloverBehavior: text("rollover_behavior", {
			enum: TARGET_ROLLOVER_BEHAVIORS,
		}).notNull(),
		amount: integer("amount").notNull(),
		dayOfWeek: integer("day_of_week"),
		dayOfMonth: integer("day_of_month"),
		intervalCount: integer("interval_count"),
		intervalUnit: text("interval_unit", { enum: TARGET_INTERVAL_UNITS }),
		targetDate: text("target_date"),
		startMonth: text("start_month"),
		nextResetDate: text("next_reset_date"),
		legacyType: text("legacy_type", { enum: LEGACY_DATED_TARGET_TYPES }),
		monthlyContribution: integer("monthly_contribution"),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [uniqueIndex("target_categoryId_unique").on(table.categoryId)],
);

export const targetSnooze = sqliteTable(
	"target_snooze",
	{
		id: text("id").primaryKey(),
		categoryId: text("category_id")
			.notNull()
			.references(() => target.categoryId, { onDelete: "cascade" }),
		month: text("month").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("target_snooze_categoryId_month_unique").on(
			table.categoryId,
			table.month,
		),
	],
);

// --- Import ---

export const importMapping = sqliteTable(
	"import_mapping",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		fileType: text("file_type").notNull(),
		columnMap: text("column_map", { mode: "json" })
			.$type<Record<string, string>>()
			.notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index("import_mapping_budgetId_idx").on(table.budgetId)],
);

// --- Transaction Rules ---

export const transactionRule = sqliteTable(
	"transaction_rule",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		/** Cascade order: lower runs first. */
		priority: integer("priority").notNull(),
		enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
		stopProcessing: integer("stop_processing", { mode: "boolean" })
			.notNull()
			.default(false),
		conditions: text("conditions", { mode: "json" })
			.$type<RuleCondition[]>()
			.notNull(),
		actions: text("actions", { mode: "json" }).$type<RuleActions>().notNull(),
		hasWarning: integer("has_warning", { mode: "boolean" })
			.notNull()
			.default(false),
		warningMessage: text("warning_message"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("transaction_rule_budget_priority_idx").on(
			table.budgetId,
			table.priority,
		),
	],
);

/**
 * The latest retroactive Transaction Rule apply per Budget, kept for Undo
 * until it expires or the next apply replaces it.
 */
export const transactionRuleApplyBatch = sqliteTable(
	"transaction_rule_apply_batch",
	{
		budgetId: text("budget_id")
			.primaryKey()
			.references(() => budget.id, { onDelete: "cascade" }),
		id: text("id").notNull(),
		snapshot: text("snapshot", { mode: "json" })
			.$type<RuleApplyBatchSnapshot>()
			.notNull(),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
);

// --- Bank Sync ---

/**
 * A Budget's authenticated link to a Bank Sync provider (ADR-0004).
 * `encryptedCredentials` is a vault envelope and `syncState` is the
 * provider's opaque cursor; neither ever leaves the server.
 */
export const bankConnection = sqliteTable(
	"bank_connection",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		provider: text("provider", { enum: BANK_SYNC_PROVIDERS }).notNull(),
		displayName: text("display_name").notNull(),
		encryptedCredentials: text("encrypted_credentials").notNull(),
		syncState: text("sync_state", { mode: "json" }).$type<unknown>(),
		status: text("status", { enum: BANK_CONNECTION_STATUSES })
			.notNull()
			.default("active"),
		lastError: text("last_error"),
		/** Accounts the provider reported on the latest successful fetch. */
		externalAccounts: text("external_accounts", { mode: "json" })
			.$type<BankExternalAccount[]>()
			.notNull()
			.default([]),
		/** Provider-reported problems (SimpleFIN `errlist`) from that fetch. */
		providerErrors: text("provider_errors", { mode: "json" })
			.$type<ProviderErrorMessage[]>()
			.notNull()
			.default([]),
		/** Minutes between scheduled syncs (Owner-configurable). */
		syncIntervalMinutes: integer("sync_interval_minutes")
			.notNull()
			.default(DEFAULT_SYNC_INTERVAL_MINUTES),
		/**
		 * A random offset fixed per connection, added to every scheduled sync so
		 * connections created together do not all poll at the same moment.
		 */
		jitterOffsetMinutes: integer("jitter_offset_minutes")
			.notNull()
			.default(0)
			.$defaultFn(() => Math.floor(Math.random() * SYNC_JITTER_MAX_MINUTES)),
		/** When the scheduler next syncs it; null means as soon as it can. */
		nextSyncAt: integer("next_sync_at", { mode: "timestamp_ms" }),
		/** Lease held by the run syncing it now; expired leases are free. */
		lockedUntil: integer("locked_until", { mode: "timestamp_ms" }),
		/** Start of the latest successful sync of every linked account. */
		lastSyncedAt: integer("last_synced_at", { mode: "timestamp_ms" }),
		/** Start of the latest Sync Now, for its cooldown. */
		lastManualSyncAt: integer("last_manual_sync_at", { mode: "timestamp_ms" }),
		/** Failed syncs since the last success; drives the retry backoff. */
		consecutiveFailures: integer("consecutive_failures").notNull().default(0),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index("bank_connection_budget_id_idx").on(table.budgetId)],
);

/**
 * Maps one external account of a Bank Connection to one OpenBudget account.
 * An account has at most one link and an external account maps to at most
 * one account. Rows dated before `syncStartDate` are never imported.
 */
export const bankAccountLink = sqliteTable(
	"bank_account_link",
	{
		id: text("id").primaryKey(),
		bankConnectionId: text("bank_connection_id")
			.notNull()
			.references(() => bankConnection.id, { onDelete: "cascade" }),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		externalAccountId: text("external_account_id").notNull(),
		syncMode: text("sync_mode", { enum: SYNC_MODES })
			.notNull()
			.default("transactions_and_balance"),
		syncStartDate: text("sync_start_date").notNull(),
		/** The bank's reported balance on the latest sync, in minor units. */
		lastSyncedBalance: integer("last_synced_balance"),
		lastSyncedBalanceAt: integer("last_synced_balance_at", {
			mode: "timestamp_ms",
		}),
		/** Provider changes sync refused to apply to reconciled rows. */
		syncWarnings: text("sync_warnings", { mode: "json" })
			.$type<SyncWarning[]>()
			.notNull()
			.default([]),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("bank_account_link_account_id_unique").on(table.accountId),
		uniqueIndex("bank_account_link_external_account_unique").on(
			table.bankConnectionId,
			table.externalAccountId,
		),
	],
);

/**
 * A synced row the user deleted. Bank Sync never imports that provider id
 * into the account again, however often overlapping windows report it.
 */
export const syncedTransactionTombstone = sqliteTable(
	"synced_transaction_tombstone",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		provider: text("provider", { enum: BANK_SYNC_PROVIDERS }).notNull(),
		externalTransactionId: text("external_transaction_id").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("synced_transaction_tombstone_unique").on(
			table.accountId,
			table.provider,
			table.externalTransactionId,
		),
	],
);

/**
 * An unsettled authorization from a Bank Connection, shown in the Register's
 * Pending section only: never a ledger row, so it changes no balance, Ready to
 * Assign, Actual or Report. It resolves when its posted row arrives and
 * expires at `expiresAt` (14 days after the bank last reported it).
 * Disconnecting the connection removes it.
 */
export const pendingTransaction = sqliteTable(
	"pending_transaction",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		bankConnectionId: text("bank_connection_id")
			.notNull()
			.references(() => bankConnection.id, { onDelete: "cascade" }),
		externalTransactionId: text("external_transaction_id").notNull(),
		date: text("date").notNull(),
		amount: integer("amount").notNull(),
		originalStatement: text("original_statement"),
		payeeName: text("payee_name"),
		firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).notNull(),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("pending_transaction_account_external_id_unique").on(
			table.accountId,
			table.externalTransactionId,
		),
		index("pending_transaction_bank_connection_id_idx").on(
			table.bankConnectionId,
		),
	],
);

// --- Personal Access Tokens (ADR-0008) ---

/**
 * A user-owned bearer credential for `/api/v1`. The raw `ob_pat_…` secret is
 * shown once on creation and never stored: only its SHA-256 hex digest and a
 * short display prefix are kept.
 */
export const personalAccessToken = sqliteTable(
	"personal_access_token",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		tokenPrefix: text("token_prefix").notNull(),
		tokenHash: text("token_hash").notNull().unique(),
		capability: text("capability", {
			enum: PERSONAL_ACCESS_TOKEN_CAPABILITIES,
		}).notNull(),
		scopeMode: text("scope_mode", {
			enum: PERSONAL_ACCESS_TOKEN_SCOPE_MODES,
		}).notNull(),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
		lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
		revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [index("personal_access_token_user_id_idx").on(table.userId)],
);

/** The **Budgets** a `selected_budgets` **Personal Access Token** reaches. */
export const personalAccessTokenBudget = sqliteTable(
	"personal_access_token_budget",
	{
		tokenId: text("token_id")
			.notNull()
			.references(() => personalAccessToken.id, { onDelete: "cascade" }),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.tokenId, table.budgetId] }),
		index("personal_access_token_budget_budget_id_idx").on(table.budgetId),
	],
);

/**
 * A syncable entity deleted at `deletedRevision`, so Delta Sync can report it
 * (ADR-0008). Triggers write these; `pruneSyncTombstones` removes them after
 * 90 days. Not to be confused with `synced_transaction_tombstone`, which
 * stops Bank Sync re-importing a row.
 */
export const syncTombstone = sqliteTable(
	"sync_tombstone",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		entityType: text("entity_type", { enum: SYNC_ENTITY_TYPES }).notNull(),
		entityId: text("entity_id").notNull(),
		deletedRevision: integer("deleted_revision").notNull(),
		deletedAt: integer("deleted_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("sync_tombstone_budget_revision_idx").on(
			table.budgetId,
			table.deletedRevision,
		),
		index("sync_tombstone_deleted_at_idx").on(table.deletedAt),
	],
);

// --- Dashboard Preferences ---

/** Per-user per-**Budget** **Dashboard** layout and default landing tab preferences. */
export const userBudgetDashboardPref = sqliteTable(
	"user_budget_dashboard_pref",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		defaultLandingTab: text("default_landing_tab", {
			enum: DASHBOARD_LANDING_TABS,
		})
			.notNull()
			.default("auto"),
		widgetOrder: text("widget_order", { mode: "json" })
			.$type<DashboardWidgetId[]>()
			.notNull()
			.default([]),
		hiddenWidgetIds: text("hidden_widget_ids", { mode: "json" })
			.$type<DashboardWidgetId[]>()
			.notNull()
			.default([]),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("user_budget_dashboard_pref_user_budget_idx").on(
			table.userId,
			table.budgetId,
		),
		index("user_budget_dashboard_pref_budget_id_idx").on(table.budgetId),
	],
);

// --- Forecast Mode Goals (ADR-0005) ---

/**
 * Account-backed **Save Up** or **Pay Down** **Goal** in **Forecast Mode**.
 * Active (non-archived, non-completed) rows contribute `monthlyPlanned` to the
 * Forecast planning engine's `Planned Goals` and `Left to Budget`.
 */
export const goal = sqliteTable(
	"goal",
	{
		id: text("id").primaryKey(),
		budgetId: text("budget_id")
			.notNull()
			.references(() => budget.id, { onDelete: "cascade" }),
		kind: text("kind", { enum: GOAL_KINDS }).notNull(),
		name: text("name").notNull(),
		/** 0 for a Pay Down Goal, whose target is its live liability balances. */
		targetAmount: integer("target_amount").notNull(),
		targetDate: text("target_date"),
		monthlyPlanned: integer("monthly_planned").notNull().default(0),
		expectedAnnualGrowthBps: integer("expected_annual_growth_bps"),
		sortOrder: integer("sort_order").notNull().default(0),
		isCompleted: integer("is_completed", { mode: "boolean" })
			.notNull()
			.default(false),
		isArchived: integer("is_archived", { mode: "boolean" })
			.notNull()
			.default(false),
		updatedRevision: updatedRevision(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("goal_budget_sort_idx").on(table.budgetId, table.sortOrder),
	],
);

/**
 * **Fund Allocation**: the part of one account's balance set aside for one
 * **Save Up** **Goal**. A `full_balance` row claims the account's live working
 * balance, so its `allocatedAmount` is stored as 0 and never read.
 */
export const goalFundAllocation = sqliteTable(
	"goal_fund_allocation",
	{
		id: text("id").primaryKey(),
		goalId: text("goal_id")
			.notNull()
			.references(() => goal.id, { onDelete: "cascade" }),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		allocationMode: text("allocation_mode", {
			enum: GOAL_ALLOCATION_MODES,
		}).notNull(),
		allocatedAmount: integer("allocated_amount").notNull().default(0),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("goal_fund_allocation_goal_account_unique").on(
			table.goalId,
			table.accountId,
		),
		index("goal_fund_allocation_account_id_idx").on(table.accountId),
	],
);

/**
 * One liability account a **Pay Down** **Goal** links to, and how its payments
 * are planned. The nullable terms are used only while the account has no
 * **Loan Account** profile (see `liability-terms.ts`).
 */
export const goalLiabilityLink = sqliteTable(
	"goal_liability_link",
	{
		id: text("id").primaryKey(),
		goalId: text("goal_id")
			.notNull()
			.references(() => goal.id, { onDelete: "cascade" }),
		accountId: text("account_id")
			.notNull()
			.references(() => financialAccount.id, { onDelete: "cascade" }),
		trackingPath: text("tracking_path", {
			enum: GOAL_LIABILITY_TRACKING_PATHS,
		}).notNull(),
		/** The expense Category that also pays this liability. */
		expenseCategoryId: text("expense_category_id").references(
			() => category.id,
			{ onDelete: "set null" },
		),
		aprBasisPoints: integer("apr_basis_points"),
		minimumPayment: integer("minimum_payment"),
		monthlyEscrowFees: integer("monthly_escrow_fees"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("goal_liability_link_goal_account_unique").on(
			table.goalId,
			table.accountId,
		),
		index("goal_liability_link_account_id_idx").on(table.accountId),
		index("goal_liability_link_expense_category_id_idx").on(
			table.expenseCategoryId,
		),
	],
);
