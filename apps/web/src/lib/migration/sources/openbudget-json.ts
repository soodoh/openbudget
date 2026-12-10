import { z } from "zod";
import {
	ACCOUNT_TYPES,
	BANK_SYNC_PROVIDERS,
	BUDGET_MODES,
	BUDGETING_SCOPES,
	CATEGORY_GROUP_KINDS,
	ENTRY_KINDS,
	FLEX_BUCKETS,
	FORECAST_LAYOUTS,
	FORECAST_PLAN_ENTRY_KINDS,
	FORECAST_PLAN_TARGET_KINDS,
	isValidDay,
	isValidMonth,
	LEGACY_DATED_TARGET_TYPES,
	PAYEE_AUTO_CATEGORY_MODES,
	REVIEW_STATUSES,
	TAG_COLORS,
	TARGET_CADENCES,
	TARGET_INTERVAL_UNITS,
	TARGET_ROLLOVER_BEHAVIORS,
	TRANSACTION_MATCH_STATES,
} from "@/lib/contracts/common";
import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";
import {
	type MigrationWarning,
	NEWER_BACKUP_MESSAGE,
} from "@/lib/contracts/migration";
import { canFundCardPayoff } from "@/lib/planning/target-definition";
import type {
	NormalizedBudgetImport,
	NormalizedPlanTarget,
	NormalizedRollover,
} from "../normalized-import";
import type {
	MigrationParseResult,
	MigrationSourceAdapter,
} from "../source-adapter";

/** Sections formatVersion 3 added: Forecast Mode planning state. */
const FORECAST_PLANNING_SECTIONS = [
	"forecastPlanEntries",
	"forecastRolloverMoves",
	"forecastRolloverResets",
] as const;

/**
 * Sections this build understands. A section missing here means the file came
 * from a newer OpenBudget, so the import is blocked rather than losing data.
 * `deferred` sections are understood but not restored yet; the preview warns.
 */
const RESTORED_SECTIONS = [
	"formatVersion",
	"exportedAt",
	"appVersion",
	"budget",
	"accounts",
	"groups",
	"categories",
	"payees",
	"tags",
	"transactions",
	"transactionTags",
	"splits",
	"transactionSplitTags",
	"monthlyBudgets",
	...FORECAST_PLANNING_SECTIONS,
	"targets",
	"targetSnoozes",
	"syncedTransactionTombstones",
] as const;

/** Sections formatVersion 4 added: Target Snoozes. */
const TARGET_SNOOZE_SECTIONS = ["targetSnoozes"] as const;

const FORECAST_PLANNING_SECTION_LABELS: Record<
	(typeof FORECAST_PLANNING_SECTIONS)[number],
	string
> = {
	forecastPlanEntries: "Planned amounts",
	forecastRolloverMoves: "Move Rollovers",
	forecastRolloverResets: "Reset Rollovers",
};

const DEFERRED_SECTIONS = {
	scheduledTransactions: (n: number) =>
		`${n} ${n === 1 ? "Scheduled Transaction isn't" : "Scheduled Transactions aren't"} restored yet. Set ${n === 1 ? "it" : "them"} up again in the new Budget.`,
	scheduledTransactionTags: null,
	scheduledTransactionSplits: null,
	scheduledTransactionSplitTags: null,
} as const;

const KNOWN_SECTIONS = new Set<string>([
	...RESTORED_SECTIONS,
	...Object.keys(DEFERRED_SECTIONS),
]);

const month = z.string().refine(isValidMonth, "Expected YYYY-MM");
const optionalMonth = month.nullable();
const text = z.string().nullable().default(null);
const id = z.string().min(1);
const minor = z.number().int();

/**
 * The shapes of the JSON columns inside backup rows. Exported so
 * `backup-format-contract.test.ts` can walk them and pin them to the exporter's
 * types.
 */
export const backupRolloverPeriodSchema = z.object({
	startMonth: month,
	startBalance: minor,
	endMonth: month,
});
export const backupMatchSnapshotSchema = z.object({
	previous: z.object({
		cleared: z.boolean(),
		originalStatement: z.string().nullable(),
		reviewStatus: z.enum(REVIEW_STATUSES),
	}),
	imported: z.object({
		externalTransactionId: z.string(),
		date: z.string(),
		amount: minor,
		originalStatement: z.string().nullable(),
		payeeName: z.string().nullable(),
		memo: z.string().nullable(),
	}),
});
export const backupTransferPairSnapshotSchema = z.object({
	categoryId: id.nullable(),
});

const rollover = {
	rolloverEnabled: z.boolean().default(false),
	rolloverConfigured: z.boolean().default(false),
	rolloverStartMonth: optionalMonth.default(null),
	rolloverStartBalance: z.number().int().default(0),
	rolloverDisabledFromMonth: optionalMonth.default(null),
	rolloverEarlierPeriods: z.array(backupRolloverPeriodSchema).default([]),
};
const day = z.string().refine(isValidDay, "Expected YYYY-MM-DD");

/**
 * A plan target's columns (`planTargetColumns`). `targetKey` embeds the
 * source's ids, so the target is rebuilt from the kind and the owning id.
 */
const planTarget = {
	targetKind: z.enum(FORECAST_PLAN_TARGET_KINDS),
	categoryId: id.nullable().default(null),
	categoryGroupId: id.nullable().default(null),
};

const backupSchema = z.object({
	formatVersion: z.literal(BACKUP_FORMAT_VERSION),
	appVersion: z.string().nullable().default(null),
	budget: z.object({
		name: z.string().min(1),
		currency: z.string().min(1),
		mode: z.enum(BUDGET_MODES),
		timezone: z.string().min(1),
		referenceMonthlyIncome: minor.nullable().default(null),
		forecastLayout: z.enum(FORECAST_LAYOUTS).default("flex"),
		flexLayoutInitialized: z.boolean().default(false),
		...rollover,
	}),
	accounts: z.array(
		z.object({
			id,
			name: z.string(),
			type: z.enum(ACCOUNT_TYPES),
			onBudget: z.boolean(),
			closed: z.boolean().default(false),
			notes: text,
			sortOrder: z.number().int().default(0),
		}),
	),
	groups: z.array(
		z.object({
			id,
			name: z.string(),
			kind: z.enum(CATEGORY_GROUP_KINDS).default("expense"),
			sortOrder: z.number().int().default(0),
			isHidden: z.boolean().default(false),
			budgetingScope: z.enum(BUDGETING_SCOPES).default("by_category"),
			flexBucket: z.enum(FLEX_BUCKETS).default("flex"),
			...rollover,
		}),
	),
	categories: z.array(
		z.object({
			id,
			groupId: id,
			name: z.string(),
			sortOrder: z.number().int().default(0),
			isHidden: z.boolean().default(false),
			notes: text,
			flexBucket: z.enum(FLEX_BUCKETS).default("flex"),
			linkedAccountId: id.nullable().default(null),
			...rollover,
		}),
	),
	payees: z.array(
		z.object({
			id,
			name: z.string(),
			autoCategoryId: id.nullable().default(null),
			autoCategoryMode: z.enum(PAYEE_AUTO_CATEGORY_MODES).default("auto_learn"),
			isHidden: z.boolean().default(false),
		}),
	),
	tags: z.array(
		z.object({
			id,
			name: z.string(),
			color: z.enum(TAG_COLORS).default("slate"),
			isArchived: z.boolean().default(false),
			sortOrder: z.number().int().default(0),
		}),
	),
	transactions: z.array(
		z.object({
			id,
			accountId: id,
			date: z.string(),
			amount: minor,
			payeeId: id.nullable().default(null),
			categoryId: id.nullable().default(null),
			memo: text,
			originalStatement: text,
			cleared: z.boolean().default(false),
			reconciled: z.boolean().default(false),
			transferTransactionId: id.nullable().default(null),
			reviewStatus: z.enum(REVIEW_STATUSES).default("reviewed"),
			reviewNote: text,
			importId: text,
			externalTransactionId: text,
			entryKind: z.enum(ENTRY_KINDS).default("normal"),
			isHidden: z.boolean().default(false),
			matchState: z.enum(TRANSACTION_MATCH_STATES).default("none"),
			matchedPreviousSnapshot: backupMatchSnapshotSchema
				.nullable()
				.default(null),
			transferPairSnapshot: backupTransferPairSnapshotSchema
				.nullable()
				.default(null),
			transferPairUnlinked: z.boolean().default(false),
			createdAt: z.iso.datetime().nullable().default(null),
		}),
	),
	transactionTags: z.array(z.object({ transactionId: id, tagId: id })),
	splits: z.array(
		z.object({
			id,
			transactionId: id,
			categoryId: id.nullable().default(null),
			payeeId: id.nullable().default(null),
			transferTransactionId: id.nullable().default(null),
			amount: minor,
			memo: text,
		}),
	),
	transactionSplitTags: z.array(z.object({ splitId: id, tagId: id })),
	monthlyBudgets: z.array(
		z.object({ categoryId: id, month: z.string(), assigned: minor }),
	),
	forecastPlanEntries: z.array(
		z.object({
			...planTarget,
			entryKind: z.enum(FORECAST_PLAN_ENTRY_KINDS),
			month: z.string(),
			amount: minor,
		}),
	),
	forecastRolloverMoves: z.array(
		z.object({
			fromTargetKind: planTarget.targetKind,
			fromCategoryId: planTarget.categoryId,
			fromCategoryGroupId: planTarget.categoryGroupId,
			toTargetKind: planTarget.targetKind,
			toCategoryId: planTarget.categoryId,
			toCategoryGroupId: planTarget.categoryGroupId,
			month: z.string(),
			amount: minor,
		}),
	),
	forecastRolloverResets: z.array(
		z.object({ ...planTarget, month: z.string(), balance: minor }),
	),
	syncedTransactionTombstones: z
		.array(
			z.object({
				accountId: id,
				provider: z.enum(BANK_SYNC_PROVIDERS),
				externalTransactionId: z.string(),
			}),
		)
		.default([]),
	targets: z
		.array(
			z.object({
				categoryId: id,
				cadence: z.enum(TARGET_CADENCES),
				rolloverBehavior: z.enum(TARGET_ROLLOVER_BEHAVIORS),
				amount: minor,
				dayOfWeek: z.number().int().nullable().default(null),
				dayOfMonth: z.number().int().nullable().default(null),
				intervalCount: z.number().int().nullable().default(null),
				intervalUnit: z.enum(TARGET_INTERVAL_UNITS).nullable().default(null),
				targetDate: day.nullable().default(null),
				startMonth: optionalMonth.default(null),
				nextResetDate: day.nullable().default(null),
				legacyType: z.enum(LEGACY_DATED_TARGET_TYPES).nullable().default(null),
				monthlyContribution: minor.nullable().default(null),
			}),
		)
		.default([]),
	targetSnoozes: z.array(z.object({ categoryId: id, month })),
	scheduledTransactions: z.array(z.unknown()).default([]),
});

type Backup = z.infer<typeof backupSchema>;

function pickRollover(row: NormalizedRollover): NormalizedRollover {
	return {
		rolloverEnabled: row.rolloverEnabled,
		rolloverConfigured: row.rolloverConfigured,
		rolloverStartMonth: row.rolloverStartMonth,
		rolloverStartBalance: row.rolloverStartBalance,
		rolloverDisabledFromMonth: row.rolloverDisabledFromMonth,
		rolloverEarlierPeriods: row.rolloverEarlierPeriods,
	};
}

/**
 * The target a row's plan-target columns name. A Category or group target
 * without its id keeps an empty ref, which validation reports as missing.
 */
function toPlanTarget(row: {
	targetKind: (typeof FORECAST_PLAN_TARGET_KINDS)[number];
	categoryId: string | null;
	categoryGroupId: string | null;
}): NormalizedPlanTarget {
	switch (row.targetKind) {
		case "category":
			return { kind: "category", categoryRef: row.categoryId ?? "" };
		case "category_group":
			return { kind: "category_group", groupRef: row.categoryGroupId ?? "" };
		case "flex_budget":
			return { kind: "flex_budget" };
	}
}

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const row of rows) {
		const list = groups.get(key(row));
		if (list) list.push(row);
		else groups.set(key(row), [row]);
	}
	return groups;
}

function normalize(backup: Backup): NormalizedBudgetImport {
	const sourceBalances = new Map<string, number>();
	for (const { accountId, amount } of backup.transactions)
		sourceBalances.set(
			accountId,
			(sourceBalances.get(accountId) ?? 0) + amount,
		);
	const tagsByTransaction = groupBy(
		backup.transactionTags,
		(r) => r.transactionId,
	);
	const tagsBySplit = groupBy(backup.transactionSplitTags, (r) => r.splitId);
	const splitsByTransaction = groupBy(backup.splits, (r) => r.transactionId);
	const { budget } = backup;

	return {
		budget: {
			name: budget.name,
			currency: budget.currency,
			mode: budget.mode,
			timezone: budget.timezone,
			referenceMonthlyIncome: budget.referenceMonthlyIncome,
			forecastLayout: budget.forecastLayout,
			flexLayoutInitialized: budget.flexLayoutInitialized,
			flexBudgetRollover: pickRollover(budget),
		},
		accounts: backup.accounts.map((a) => ({
			ref: a.id,
			name: a.name,
			type: a.type,
			onBudget: a.onBudget,
			closed: a.closed,
			notes: a.notes,
			sortOrder: a.sortOrder,
			sourceBalance: sourceBalances.get(a.id) ?? 0,
		})),
		categoryGroups: backup.groups.map((g) => ({
			ref: g.id,
			name: g.name,
			kind: g.kind,
			sortOrder: g.sortOrder,
			isHidden: g.isHidden,
			budgetingScope: g.budgetingScope,
			flexBucket: g.flexBucket,
			rollover: pickRollover(g),
		})),
		categories: backup.categories.map((c) => ({
			ref: c.id,
			groupRef: c.groupId,
			name: c.name,
			sortOrder: c.sortOrder,
			isHidden: c.isHidden,
			notes: c.notes,
			flexBucket: c.flexBucket,
			rollover: pickRollover(c),
			linkedAccountRef: c.linkedAccountId,
		})),
		payees: backup.payees.map((p) => ({
			ref: p.id,
			name: p.name,
			autoCategoryRef: p.autoCategoryId,
			autoCategoryMode: p.autoCategoryMode,
			isHidden: p.isHidden,
		})),
		tags: backup.tags.map((t) => ({
			ref: t.id,
			name: t.name,
			color: t.color,
			isArchived: t.isArchived,
			sortOrder: t.sortOrder,
		})),
		transactions: backup.transactions.map((t) => ({
			ref: t.id,
			accountRef: t.accountId,
			date: t.date,
			amount: t.amount,
			payeeRef: t.payeeId,
			categoryRef: t.categoryId,
			memo: t.memo,
			originalStatement: t.originalStatement,
			cleared: t.cleared,
			reconciled: t.reconciled,
			transferRef: t.transferTransactionId,
			reviewStatus: t.reviewStatus,
			reviewNote: t.reviewNote,
			isHidden: t.isHidden,
			entryKind: t.entryKind,
			importId: t.importId,
			externalTransactionId: t.externalTransactionId,
			matchState: t.matchState,
			matchedPreviousSnapshot: t.matchedPreviousSnapshot,
			transferPairSnapshot: t.transferPairSnapshot && {
				categoryRef: t.transferPairSnapshot.categoryId,
			},
			transferPairUnlinked: t.transferPairUnlinked,
			createdAt: t.createdAt === null ? null : new Date(t.createdAt),
			tagRefs: (tagsByTransaction.get(t.id) ?? []).map(({ tagId }) => tagId),
			splits: (splitsByTransaction.get(t.id) ?? []).map((s) => ({
				ref: s.id,
				categoryRef: s.categoryId,
				payeeRef: s.payeeId,
				transferRef: s.transferTransactionId,
				amount: s.amount,
				memo: s.memo,
				tagRefs: (tagsBySplit.get(s.id) ?? []).map(({ tagId }) => tagId),
			})),
		})),
		assignments: backup.monthlyBudgets.map((m) => ({
			categoryRef: m.categoryId,
			month: m.month,
			assigned: m.assigned,
		})),
		plannedEntries: backup.forecastPlanEntries.map((p) => ({
			target: toPlanTarget(p),
			entryKind: p.entryKind,
			month: p.month,
			amount: p.amount,
		})),
		rolloverMoves: backup.forecastRolloverMoves.map((m) => ({
			from: toPlanTarget({
				targetKind: m.fromTargetKind,
				categoryId: m.fromCategoryId,
				categoryGroupId: m.fromCategoryGroupId,
			}),
			to: toPlanTarget({
				targetKind: m.toTargetKind,
				categoryId: m.toCategoryId,
				categoryGroupId: m.toCategoryGroupId,
			}),
			month: m.month,
			amount: m.amount,
		})),
		rolloverResets: backup.forecastRolloverResets.map((r) => ({
			target: toPlanTarget(r),
			month: r.month,
			balance: r.balance,
		})),
		targets: backup.targets.map(({ categoryId, ...definition }) => ({
			categoryRef: categoryId,
			...definition,
		})),
		targetSnoozes: backup.targetSnoozes.map(({ categoryId, month }) => ({
			categoryRef: categoryId,
			month,
		})),
		syncedTransactionTombstones: backup.syncedTransactionTombstones.map(
			(t) => ({
				accountRef: t.accountId,
				provider: t.provider,
				externalTransactionId: t.externalTransactionId,
			}),
		),
	};
}

/** The oldest backup this build restores (OpenBudget 0.7). */
const OLDEST_FORMAT_VERSION = 2;

/**
 * Reads a formatVersion 2 file (OpenBudget 0.7 to 0.13) as version 3. Version
 * 2 had no Forecast planning sections, so they restore empty; the caller
 * rejects a version 2 file that has them. `upgradeFromVersion3` then carries it
 * on to the version this build writes.
 */
function upgradeFromVersion2(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return {
		...record,
		...Object.fromEntries(
			FORECAST_PLANNING_SECTIONS.map((section) => [section, []]),
		),
		formatVersion: 3,
	};
}

/**
 * Reads a formatVersion 3 file as version 4. Version 3 had no Target Snoozes
 * section, so it restores with none; the caller rejects a version 3 file that
 * has one. The next bump chains this through an `upgradeFromVersion4`.
 */
function upgradeFromVersion3(
	record: Record<string, unknown>,
): Record<string, unknown> {
	return { ...record, targetSnoozes: [], formatVersion: 4 };
}

/**
 * The app can leave a card payoff Target behind when its Category stops paying
 * a credit card (the account is deleted, or changes type with no
 * transactions). Its planning ignores such a Target, so restore drops it,
 * and its Snoozes, with a warning rather than refusing the backup.
 */
function dropStalePayoffTargets(backup: Backup): {
	backup: Backup;
	warnings: MigrationWarning[];
} {
	const accounts = new Map(backup.accounts.map((a) => [a.id, a]));
	const categories = new Map(backup.categories.map((c) => [c.id, c]));
	const stale = new Set<string>();
	for (const { categoryId, rolloverBehavior } of backup.targets) {
		if (rolloverBehavior !== "cc_payoff_by_date") continue;
		const linked = categories.get(categoryId)?.linkedAccountId;
		const card = linked ? accounts.get(linked) : undefined;
		if (categories.has(categoryId) && !(card && canFundCardPayoff(card)))
			stale.add(categoryId);
	}
	if (stale.size === 0) return { backup, warnings: [] };
	const names = [...stale].map((id) => `"${categories.get(id)?.name}"`);
	return {
		backup: {
			...backup,
			targets: backup.targets.filter((t) => !stale.has(t.categoryId)),
			targetSnoozes: backup.targetSnoozes.filter(
				(t) => !stale.has(t.categoryId),
			),
		},
		warnings: [
			{
				code: "stale_payoff_targets_dropped",
				message: `${stale.size === 1 ? "A card payoff Target wasn't" : `${stale.size} card payoff Targets weren't`} restored: ${new Intl.ListFormat("en", { type: "conjunction" }).format(names)} no longer ${stale.size === 1 ? "pays" : "pay"} a credit card.`,
			},
		],
	};
}

/** A Forecast budget restored without its planning shows other Remaining. */
function planningNotRestoredWarnings(backup: Backup): MigrationWarning[] {
	if (backup.budget.mode !== "forecast") return [];
	return [
		{
			code: "forecast_planning_not_restored",
			message:
				"This backup was made before OpenBudget saved Forecast planning, so Planned amounts, Move Rollovers and Reset Rollovers aren't restored. Set Planned again in the new Budget.",
		},
	];
}

function deferredWarnings(raw: Record<string, unknown>): MigrationWarning[] {
	const warnings: MigrationWarning[] = [];
	for (const [section, message] of Object.entries(DEFERRED_SECTIONS)) {
		const rows = raw[section];
		if (message && Array.isArray(rows) && rows.length > 0)
			warnings.push({
				code: `${section}_not_restored`,
				message: message(rows.length),
			});
	}
	return warnings;
}

/** The first schema problem, phrased for the preview. */
function describeSchemaError(error: z.ZodError): string {
	const [issue] = error.issues;
	const path = issue?.path.join(".") || "file";
	return `This backup is damaged: ${path} is invalid (${issue?.message ?? "unknown problem"}).`;
}

export function parseOpenBudgetBackup(contents: string): MigrationParseResult {
	let raw: unknown;
	try {
		raw = JSON.parse(contents);
	} catch {
		return { ok: false, errors: ["This file isn't valid JSON."] };
	}
	if (raw === null || typeof raw !== "object" || Array.isArray(raw))
		return { ok: false, errors: ["This file isn't an OpenBudget backup."] };
	const record = raw as Record<string, unknown>;
	const { formatVersion } = record;
	if (formatVersion === undefined)
		return {
			ok: false,
			errors: [
				"This backup has no formatVersion. Restoring backups from OpenBudget 0.3 and earlier isn't supported yet.",
			],
		};
	if (typeof formatVersion !== "number" || !Number.isInteger(formatVersion))
		return { ok: false, errors: ["This backup's formatVersion is invalid."] };
	if (formatVersion > BACKUP_FORMAT_VERSION)
		return { ok: false, errors: [NEWER_BACKUP_MESSAGE] };
	if (formatVersion < OLDEST_FORMAT_VERSION)
		return {
			ok: false,
			errors: [`Backup formatVersion ${formatVersion} isn't supported.`],
		};
	if (Object.keys(record).some((key) => !KNOWN_SECTIONS.has(key)))
		return { ok: false, errors: [NEWER_BACKUP_MESSAGE] };

	const fromVersion2 = formatVersion === 2;
	const unexpected = FORECAST_PLANNING_SECTIONS.filter((s) => s in record);
	if (fromVersion2 && unexpected.length > 0)
		return {
			ok: false,
			errors: [
				`This backup is damaged: formatVersion 2 backups can't have ${new Intl.ListFormat("en", { type: "conjunction" }).format(unexpected.map((s) => FORECAST_PLANNING_SECTION_LABELS[s]))}.`,
			],
		};
	if (formatVersion < 4 && TARGET_SNOOZE_SECTIONS.some((s) => s in record))
		return {
			ok: false,
			errors: [
				`This backup is damaged: formatVersion ${formatVersion} backups can't have Target Snoozes.`,
			],
		};
	const parsed = backupSchema.safeParse(
		formatVersion === 2
			? upgradeFromVersion3(upgradeFromVersion2(record))
			: formatVersion === 3
				? upgradeFromVersion3(record)
				: record,
	);
	if (!parsed.success)
		return { ok: false, errors: [describeSchemaError(parsed.error)] };
	const { backup, warnings: payoffWarnings } = dropStalePayoffTargets(
		parsed.data,
	);
	return {
		ok: true,
		data: normalize(backup),
		warnings: [
			...(formatVersion === 2 ? planningNotRestoredWarnings(backup) : []),
			...payoffWarnings,
			...deferredWarnings(record),
		],
	};
}

/**
 * Restores an OpenBudget **Budget Backup** (`formatVersion` 2, 3 or 4, written by
 * `ExportService.exportBackup`). The restored Budget keeps the backup's own
 * **Budget Mode** (ADR-0001): switching goes through Fresh Start.
 */
export const openBudgetJsonAdapter: MigrationSourceAdapter = {
	id: "openbudget_json",
	parse: parseOpenBudgetBackup,
};
