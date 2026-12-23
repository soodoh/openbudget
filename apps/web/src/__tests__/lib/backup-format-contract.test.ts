import { getTableColumns, getTableName, is } from "drizzle-orm";
import { SQLiteTable, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import * as schema from "@/db/schema";
import {
	ACCOUNT_BALANCE_SNAPSHOT_SOURCES,
	ACCOUNT_TYPES,
	BUDGET_MODES,
	BUDGETING_SCOPES,
	CATEGORY_GROUP_KINDS,
	ENTRY_KINDS,
	FLEX_BUCKETS,
	FORECAST_LAYOUTS,
	FORECAST_PLAN_ENTRY_KINDS,
	FORECAST_PLAN_TARGET_KINDS,
	INVESTMENT_TRANSACTION_KINDS,
	INVESTMENT_VALUATION_MODES,
	PAYEE_AUTO_CATEGORY_MODES,
	REVIEW_STATUSES,
	SCHEDULE_FREQUENCIES,
	SCHEDULE_STATUSES,
	TAG_COLORS,
	TARGET_TYPES,
	TRANSACTION_MATCH_STATES,
} from "@/lib/contracts/common";
import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";
import { IMPORT_FILE_TYPES } from "@/lib/contracts/planning";
import { generateId } from "@/lib/id";
import {
	backupMatchSnapshotSchema,
	backupRolloverPeriodSchema,
	backupRuleActionsSchema,
	backupRuleConditionsSchema,
	backupTransferPairSnapshotSchema,
} from "@/lib/migration/sources/openbudget-json";
import {
	type BudgetBackup,
	ExportService,
} from "@/lib/services/export-service";
import { createTestDb } from "../test-utils";
import {
	BACKUP_CONTRACT_FINGERPRINTS,
	BACKUP_FORMAT_CONTRACTS,
	type BackupFormatContract,
	backupAtVersion,
	backupContractProblems,
	ENVELOPE_KEYS,
	type EnvelopeKey,
	fingerprintBackupContract,
	fingerprintProblems,
} from "./backup-format-contract";

/** The fields inside a section's JSON columns, built up while walking schemas. */
interface NestedContract {
	fields: string[];
	enums: Record<string, readonly string[]>;
}

/**
 * The table each section is read from. Typed against `BudgetBackup`, so a new
 * section can't be added to the backup without being named here.
 */
const SECTION_TABLES: Record<
	Exclude<keyof BudgetBackup, EnvelopeKey>,
	SQLiteTable
> = {
	budget: schema.budget,
	accounts: schema.financialAccount,
	accountBalanceSnapshots: schema.accountBalanceSnapshot,
	investmentHoldings: schema.investmentHolding,
	investmentTransactions: schema.investmentTransaction,
	loanAccountProfiles: schema.loanAccountProfile,
	groups: schema.categoryGroup,
	categories: schema.category,
	targets: schema.target,
	targetSnoozes: schema.targetSnooze,
	payees: schema.payee,
	tags: schema.tag,
	transactions: schema.transaction,
	transactionTags: schema.transactionTag,
	splits: schema.transactionSplit,
	transactionSplitTags: schema.transactionSplitTag,
	scheduledTransactions: schema.scheduledTransaction,
	scheduledTransactionOccurrences: schema.scheduledTransactionOccurrence,
	scheduledTransactionTags: schema.scheduledTransactionTag,
	scheduledTransactionSplits: schema.scheduledTransactionSplit,
	scheduledTransactionSplitTags: schema.scheduledTransactionSplitTag,
	monthlyBudgets: schema.monthlyBudget,
	forecastPlanEntries: schema.forecastPlanEntry,
	forecastRolloverMoves: schema.forecastRolloverMove,
	forecastRolloverResets: schema.forecastRolloverReset,
	syncedTransactionTombstones: schema.syncedTransactionTombstone,
	transactionRules: schema.transactionRule,
	focusedViews: schema.focusedView,
	focusedViewCategories: schema.focusedViewCategory,
	importMappings: schema.importMapping,
};

/**
 * Tables no section is read from, each with the reason. A table in
 * `@/db/schema` must be here or in `SECTION_TABLES`.
 */
const EXCLUDED_TABLES = new Map<SQLiteTable, string>([
	[schema.user, "Auth: this instance's user accounts, not the Budget's data."],
	[schema.session, "Auth: sign-in sessions and their tokens."],
	[schema.account, "Auth: sign-in passwords and identity provider tokens."],
	[schema.verification, "Auth: short-lived verification values."],
	[
		schema.personalAccessToken,
		"Auth: a user's Personal Access Tokens for this instance.",
	],
	[
		schema.personalAccessTokenBudget,
		"Auth: the Budgets a Personal Access Token reaches.",
	],
	[schema.budgetMember, "A Budget Backup leaves out memberships."],
	[
		schema.budgetInvite,
		"Memberships: single-use invite links into this instance.",
	],
	[
		schema.budgetMoveLog,
		"History naming this instance's users and tokens; the resulting assigned amounts are backed up. No ticket covers it.",
	],
	[
		schema.userStarredAccount,
		"A member's own starred accounts, keyed by this instance's user ids. No ticket covers it.",
	],
	[
		schema.userBudgetDashboardPref,
		"A member's own Dashboard layout, keyed by this instance's user ids. No ticket covers it.",
	],
	[
		schema.savedReport,
		"Saved Reports (#479) are not backed up. No ticket covers backing them up.",
	],
	[
		schema.recurringDetectionDismissal,
		"Dismissed Detected Recurring patterns are not backed up. No ticket covers it.",
	],
	[
		schema.goal,
		"A backup has no Goals (see export-service.ts). No ticket covers it.",
	],
	[schema.goalFundAllocation, "Part of a Goal, which a backup doesn't have."],
	[schema.goalLiabilityLink, "Part of a Goal, which a backup doesn't have."],
	[
		schema.transactionAttachment,
		"A Budget Backup leaves out Attachments; the files live in AttachmentStorage (ADR-0003).",
	],
	[
		schema.attachmentStorageDeletion,
		"This instance's queue of Attachment files still to delete.",
	],
	[
		schema.transactionRuleApplyBatch,
		"Expiring Undo snapshot of the latest retroactive Transaction Rule apply.",
	],
	[
		schema.bankConnection,
		"A Budget Backup leaves out Bank Connections and their encrypted credentials.",
	],
	[schema.bankAccountLink, "Part of a Bank Connection."],
	[
		schema.pendingTransaction,
		"Unsettled Bank Connection authorizations, never ledger rows.",
	],
	[schema.syncTombstone, "Delta Sync state of this instance (ADR-0008)."],
	[schema.fxRateCache, "Cache of fetched FX rates."],
	[schema.marketPriceCache, "Cache of fetched prices, shared by every Budget."],
	[
		schema.marketDataProviderConfig,
		"Secrets: a Budget's encrypted Market Data API keys.",
	],
	[
		schema.budgetMarketDataSetting,
		"The Budget's Frankfurter server URL and price refresh state. No ticket covers it.",
	],
]);

/** Every table `@/db/schema` exports. */
function schemaTables(): SQLiteTable[] {
	return Object.values(schema).filter((value) => is(value, SQLiteTable));
}

/** The tables that are not in exactly one of the two lists, or lack a reason. */
function tableCoverageProblems(tables: SQLiteTable[]): string[] {
	const backedUp = new Set(Object.values(SECTION_TABLES));
	return tables.flatMap((table) => {
		const name = getTableName(table);
		const reason = EXCLUDED_TABLES.get(table);
		if (reason === undefined)
			return backedUp.has(table)
				? []
				: [
						`Table "${name}" is neither backed up nor excluded: add a backup section for it (SECTION_TABLES), or exclude it in EXCLUDED_TABLES with a reason or ticket number`,
					];
		if (backedUp.has(table))
			return [
				`Table "${name}" is both backed up and excluded: remove it from EXCLUDED_TABLES`,
			];
		return reason.trim() ? [] : [`Table "${name}" needs an exclusion reason`];
	});
}

/** A backup with at least one row in every section, so no section is judged by an empty array. */
function exportFullBackup(): BudgetBackup {
	const db = createTestDb();
	const userId = generateId();
	const budgetId = generateId();
	const accountId = generateId();
	const groupId = generateId();
	const categoryId = generateId();
	const payeeId = generateId();
	const tagId = generateId();
	const txId = generateId();
	const splitId = generateId();
	const scheduleId = generateId();
	const scheduleSplitId = generateId();

	db.insert(schema.user)
		.values({
			id: userId,
			name: "Backup User",
			email: "backup@example.com",
			emailVerified: false,
		})
		.run();
	db.insert(schema.budget)
		.values({
			id: budgetId,
			name: "Budget",
			currency: "USD",
			createdBy: userId,
		})
		.run();
	db.insert(schema.financialAccount)
		.values({
			id: accountId,
			budgetId,
			name: "Checking",
			type: "checking",
			onBudget: true,
			sortOrder: 0,
		})
		.run();
	db.insert(schema.categoryGroup)
		.values({ id: groupId, budgetId, name: "Group", sortOrder: 0 })
		.run();
	db.insert(schema.category)
		.values({ id: categoryId, groupId, name: "Category", sortOrder: 0 })
		.run();
	db.insert(schema.payee)
		.values({ id: payeeId, budgetId, name: "Payee" })
		.run();
	db.insert(schema.tag)
		.values({ id: tagId, budgetId, name: "Tag", sortOrder: 0 })
		.run();
	db.insert(schema.target)
		.values({
			id: generateId(),
			categoryId,
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 600,
		})
		.run();
	db.insert(schema.targetSnooze)
		.values({ id: generateId(), categoryId, month: "2026-03" })
		.run();
	db.insert(schema.monthlyBudget)
		.values({ id: generateId(), categoryId, month: "2026-03", assigned: 600 })
		.run();
	db.insert(schema.transaction)
		.values({
			id: txId,
			accountId,
			date: "2026-03-15",
			amount: -1,
			payeeId,
		})
		.run();
	db.insert(schema.transactionTag).values({ transactionId: txId, tagId }).run();
	db.insert(schema.transactionSplit)
		.values({ id: splitId, transactionId: txId, categoryId, amount: -1 })
		.run();
	db.insert(schema.transactionSplitTag).values({ splitId, tagId }).run();
	db.insert(schema.scheduledTransaction)
		.values({
			id: scheduleId,
			accountId,
			frequency: "monthly",
			nextDate: "2026-04-01",
			amount: -1,
		})
		.run();
	db.insert(schema.scheduledTransactionOccurrence)
		.values({
			scheduledTransactionId: scheduleId,
			occurrenceDate: "2026-03-01",
		})
		.run();
	db.insert(schema.accountBalanceSnapshot)
		.values({ id: generateId(), accountId, date: "2026-03-01", balance: 1 })
		.run();
	const investmentAccountId = generateId();
	db.insert(schema.financialAccount)
		.values({
			id: investmentAccountId,
			budgetId,
			name: "Brokerage",
			type: "inv_brokerage",
			onBudget: false,
			sortOrder: 1,
		})
		.run();
	db.insert(schema.investmentHolding)
		.values({
			id: generateId(),
			accountId: investmentAccountId,
			name: "Index Fund",
			quantity: "10",
			pricingSource: "manual",
			manualPrice: 100,
		})
		.run();
	db.insert(schema.investmentTransaction)
		.values({
			id: generateId(),
			accountId: investmentAccountId,
			date: "2026-03-01",
			kind: "contribution",
			totalAmount: 100,
			currency: "USD",
		})
		.run();
	const loanAccountId = generateId();
	db.insert(schema.financialAccount)
		.values({
			id: loanAccountId,
			budgetId,
			name: "Mortgage",
			type: "loan_mortgage",
			onBudget: false,
			sortOrder: 2,
		})
		.run();
	db.insert(schema.loanAccountProfile)
		.values({ accountId: loanAccountId })
		.run();
	db.insert(schema.scheduledTransactionTag)
		.values({ scheduledTransactionId: scheduleId, tagId })
		.run();
	db.insert(schema.scheduledTransactionSplit)
		.values({
			id: scheduleSplitId,
			scheduledTransactionId: scheduleId,
			categoryId,
			amount: -1,
		})
		.run();
	db.insert(schema.scheduledTransactionSplitTag)
		.values({ splitId: scheduleSplitId, tagId })
		.run();
	db.insert(schema.syncedTransactionTombstone)
		.values({
			id: generateId(),
			accountId,
			provider: "simplefin",
			externalTransactionId: "tombstoned",
		})
		.run();
	const categoryTarget = {
		targetKind: "category" as const,
		targetKey: `category:${categoryId}`,
		categoryId,
	};
	db.insert(schema.forecastPlanEntry)
		.values({
			id: generateId(),
			budgetId,
			...categoryTarget,
			entryKind: "from",
			month: "2026-03",
			amount: 600,
		})
		.run();
	db.insert(schema.forecastRolloverMove)
		.values({
			id: generateId(),
			budgetId,
			fromTargetKind: "flex_budget",
			fromTargetKey: "flex_budget",
			toTargetKind: "category",
			toTargetKey: categoryTarget.targetKey,
			toCategoryId: categoryId,
			month: "2026-03",
			amount: 100,
		})
		.run();
	db.insert(schema.forecastRolloverReset)
		.values({
			id: generateId(),
			budgetId,
			...categoryTarget,
			month: "2026-04",
			balance: 0,
		})
		.run();

	db.insert(schema.transactionRule)
		.values({
			id: generateId(),
			budgetId,
			name: "Rule",
			priority: 0,
			conditions: [
				{
					field: "originalStatement",
					enabled: true,
					operator: "contains",
					value: "AMZN",
				},
			],
			actions: {
				classification: { type: "setCategory", categoryId },
				addTagIds: [tagId],
				removeTagIds: [],
			},
		})
		.run();
	const focusedViewId = generateId();
	db.insert(schema.focusedView)
		.values({ id: focusedViewId, budgetId, name: "View", sortOrder: 0 })
		.run();
	db.insert(schema.focusedViewCategory)
		.values({ focusedViewId, categoryId })
		.run();
	db.insert(schema.importMapping)
		.values({
			id: generateId(),
			budgetId,
			name: "Mapping",
			fileType: "csv",
			columnMap: { date: "Date" },
		})
		.run();

	return new ExportService(db).exportBackup(budgetId, userId);
}

/** The enum values a column restricts its field to, if any. */
function enumValuesFor(
	section: string,
	table: SQLiteTable,
	field: string,
): readonly string[] | undefined {
	// A Target's `type` is derived on export, not a column.
	if (section === "targets" && field === "type") return TARGET_TYPES;
	// A plain text column the app and the adapter both restrict.
	if (section === "importMappings" && field === "fileType")
		return IMPORT_FILE_TYPES;
	const column = (
		getTableColumns(table) as Record<string, { enumValues?: string[] }>
	)[field];
	return column?.enumValues;
}

/**
 * The adapter schema for each JSON column a backup section carries, by section
 * then field. A new JSON column must be added here or to
 * `UNFROZEN_JSON_COLUMNS`.
 */
const JSON_COLUMN_SCHEMAS: Record<string, Record<string, z.ZodType>> = {
	budget: { rolloverEarlierPeriods: z.array(backupRolloverPeriodSchema) },
	groups: { rolloverEarlierPeriods: z.array(backupRolloverPeriodSchema) },
	categories: { rolloverEarlierPeriods: z.array(backupRolloverPeriodSchema) },
	transactions: {
		matchedPreviousSnapshot: backupMatchSnapshotSchema,
		transferPairSnapshot: backupTransferPairSnapshotSchema,
	},
	transactionRules: {
		conditions: backupRuleConditionsSchema,
		actions: backupRuleActionsSchema,
	},
};

/**
 * JSON columns in an exported table that the contract deliberately doesn't
 * freeze, as `section.field` with the reason.
 */
const UNFROZEN_JSON_COLUMNS: Record<string, string> = {
	"importMappings.columnMap":
		"A free-form map from a transaction field to a column header in the user's file; the adapter keeps every string entry, and a field it doesn't use is ignored by file import.",
};

/** Drizzle's column type for `text(..., { mode: "json" })`. */
const JSON_COLUMN_TYPE = "SQLiteTextJson";

/** The JSON columns of every exported section's table, as `section.field`. */
function exportedJsonColumns(): string[] {
	return Object.entries(SECTION_TABLES).flatMap(([section, table]) =>
		Object.entries(getTableColumns(table))
			.filter(([, column]) => column.columnType === JSON_COLUMN_TYPE)
			.map(([field]) => `${section}.${field}`),
	);
}

/**
 * Every leaf path of a Zod schema (object keys joined by ".", array items
 * marked "[]"), and the values of each enum or literal leaf. A union's options
 * share its path, so their leaves and enum values merge (a rule condition's
 * `operator` lists every operator any condition accepts). A node it can't
 * walk (a record, a transform) throws, so a schema can't be frozen
 * under-specified.
 */
function walkSchema(node: z.ZodType, path: string, out: NestedContract): void {
	const addEnum = (values: readonly string[]) => {
		out.fields.push(path);
		out.enums[path] = [
			...new Set([...(out.enums[path] ?? []), ...values]),
		].sort();
	};
	if (node instanceof z.ZodUnion) {
		for (const option of node.options as readonly z.ZodType[])
			walkSchema(option, path, out);
	} else if (node instanceof z.ZodLiteral) {
		addEnum([...node.values].map(String));
	} else if (node instanceof z.ZodObject) {
		for (const [key, child] of Object.entries(
			node.shape as Record<string, z.ZodType>,
		))
			walkSchema(child, path ? `${path}.${key}` : key, out);
	} else if (node instanceof z.ZodArray) {
		walkSchema(node.element as z.ZodType, `${path}[]`, out);
	} else if (
		node instanceof z.ZodNullable ||
		node instanceof z.ZodOptional ||
		node instanceof z.ZodDefault
	) {
		walkSchema(node.unwrap() as z.ZodType, path, out);
	} else if (node instanceof z.ZodEnum) {
		addEnum(node.options.map(String));
	} else if (
		node instanceof z.ZodString ||
		node instanceof z.ZodNumber ||
		node instanceof z.ZodBoolean
	) {
		out.fields.push(path);
	} else {
		throw new Error(
			`walkSchema can't walk the ${node.constructor.name} at "${path}": teach it how, so the contract records what is inside`,
		);
	}
}

/** The fields inside one section's JSON columns, from the adapter's schemas. */
function nestedContractFor(section: string): NestedContract | undefined {
	const columns = JSON_COLUMN_SCHEMAS[section];
	if (!columns) return undefined;
	const nested: NestedContract = { fields: [], enums: {} };
	for (const [field, node] of Object.entries(columns))
		walkSchema(node, field, nested);
	nested.fields = [...new Set(nested.fields)].sort();
	return nested;
}

/**
 * What the exporter writes today: the row fields and column enums from a real
 * export, and the fields inside JSON columns from the adapter's schemas (the
 * type check below ties those schemas to the exporter's types).
 */
function currentContract(backup: BudgetBackup): BackupFormatContract {
	const contract: Record<
		string,
		{
			fields: string[];
			enums: Record<string, readonly string[]>;
			nested?: NestedContract;
		}
	> = {};
	for (const [section, table] of Object.entries(SECTION_TABLES)) {
		const value = backup[section as keyof typeof SECTION_TABLES];
		const rows: object[] = Array.isArray(value) ? value : [value];
		expect(
			rows,
			`the seed has no row for section "${section}"`,
		).not.toHaveLength(0);
		const fields = [...new Set(rows.flatMap((row) => Object.keys(row)))].sort();
		const enums: Record<string, readonly string[]> = {};
		for (const field of fields) {
			const values = enumValuesFor(section, table, field);
			if (values) enums[field] = [...values].sort();
		}
		const nested = nestedContractFor(section);
		contract[section] = nested ? { fields, enums, nested } : { fields, enums };
	}
	return contract;
}

describe("backup format contract", () => {
	it("freezes a contract for every formatVersion up to the current one", () => {
		for (let version = 2; version <= BACKUP_FORMAT_VERSION; version++)
			expect(
				BACKUP_FORMAT_CONTRACTS[version],
				`version ${version}`,
			).toBeDefined();
	});

	describe("backupAtVersion", () => {
		const versions = Object.keys(BACKUP_FORMAT_CONTRACTS).map(Number);

		it.each(versions)(
			"keeps the envelope and exactly the sections and row fields of formatVersion %i",
			(version) => {
				const full = exportFullBackup() as unknown as Record<string, unknown>;
				const before = structuredClone(full);

				const older = backupAtVersion(full, version);

				expect(Object.keys(older).sort()).toEqual(
					[
						...ENVELOPE_KEYS,
						...Object.keys(BACKUP_FORMAT_CONTRACTS[version]),
					].sort(),
				);
				expect(older.formatVersion).toBe(version);
				expect(older.exportedAt).toBe(full.exportedAt);
				expect(older.appVersion).toBe(full.appVersion);
				for (const [section, { fields }] of Object.entries(
					BACKUP_FORMAT_CONTRACTS[version],
				)) {
					for (const row of [older[section]].flat() as object[])
						expect(Object.keys(row).sort(), section).toEqual(
							[...fields].sort(),
						);
					// What is left of each row is unchanged.
					expect(full[section]).toMatchObject(older[section] as object);
				}
				expect(full).toEqual(before);
			},
		);

		it("removes newer fields inside JSON columns, and keeps a column the contract doesn't look into whole", () => {
			const line = { categoryId: "c1", attributedUserId: "u1" };
			const full = {
				formatVersion: BACKUP_FORMAT_VERSION,
				transactionRules: [
					{
						actions: {
							addTagIds: ["t1"],
							classification: { type: "autoSplit", lines: [line] },
							goalLinkKind: "contribution",
						},
						conditions: [{ field: "payee", payeeIds: ["p1"] }],
					},
				],
				importMappings: [{ columnMap: { date: "Date", extra: "Extra" } }],
			};
			const before = structuredClone(full);

			const older = backupAtVersion(full, 8);

			expect(older.transactionRules).toEqual([
				{
					actions: {
						addTagIds: ["t1"],
						classification: {
							type: "autoSplit",
							lines: [{ categoryId: "c1" }],
						},
					},
					conditions: [{ field: "payee", payeeIds: ["p1"] }],
				},
			]);
			expect(older.importMappings).toEqual(before.importMappings);
			expect(full).toEqual(before);
		});

		it("returns a copy, so editing it leaves the input alone", () => {
			const full = exportFullBackup() as unknown as Record<string, unknown>;
			const older = backupAtVersion(full, 2);
			older.formatVersion = 99;
			delete older.budget;

			expect(full.formatVersion).toBe(BACKUP_FORMAT_VERSION);
			expect(full.budget).toBeDefined();
		});

		it("throws for a version with no frozen contract", () => {
			const full = exportFullBackup() as unknown as Record<string, unknown>;
			expect(() => backupAtVersion(full, BACKUP_FORMAT_VERSION + 1)).toThrow(
				`No frozen contract for backup formatVersion ${BACKUP_FORMAT_VERSION + 1}`,
			);
			expect(() => backupAtVersion(full, 1)).toThrow(
				"No frozen contract for backup formatVersion 1",
			);
		});
	});

	it("covers every section the exporter writes", () => {
		const backup = exportFullBackup();
		const sections = Object.keys(backup).filter(
			(key) => !(ENVELOPE_KEYS as readonly string[]).includes(key),
		);
		expect(sections.sort()).toEqual(Object.keys(SECTION_TABLES).sort());
	});

	it("backs up or explicitly excludes every table in the schema", () => {
		const problems = tableCoverageProblems(schemaTables());
		if (problems.length > 0)
			throw new Error(
				`The Budget Backup doesn't account for every table:\n- ${problems.join("\n- ")}`,
			);
	});

	it("names a new table that is neither backed up nor excluded", () => {
		const added = sqliteTable("added_table", { id: text("id") });

		expect(tableCoverageProblems([schema.payee, added])).toEqual([
			'Table "added_table" is neither backed up nor excluded: add a backup section for it (SECTION_TABLES), or exclude it in EXCLUDED_TABLES with a reason or ticket number',
		]);
	});

	it("records every enum the OpenBudget JSON adapter validates", () => {
		const frozen = BACKUP_FORMAT_CONTRACTS[BACKUP_FORMAT_VERSION];
		const recorded = Object.values(frozen).flatMap((section) =>
			Object.values(section.enums).map((values) => [...values].sort().join()),
		);
		const validated = {
			ACCOUNT_BALANCE_SNAPSHOT_SOURCES,
			ACCOUNT_TYPES,
			BUDGET_MODES,
			BUDGETING_SCOPES,
			CATEGORY_GROUP_KINDS,
			ENTRY_KINDS,
			FLEX_BUCKETS,
			FORECAST_LAYOUTS,
			FORECAST_PLAN_ENTRY_KINDS,
			FORECAST_PLAN_TARGET_KINDS,
			INVESTMENT_TRANSACTION_KINDS,
			INVESTMENT_VALUATION_MODES,
			PAYEE_AUTO_CATEGORY_MODES,
			REVIEW_STATUSES,
			SCHEDULE_FREQUENCIES,
			SCHEDULE_STATUSES,
			TAG_COLORS,
			TRANSACTION_MATCH_STATES,
			IMPORT_FILE_TYPES,
		};
		for (const [name, values] of Object.entries(validated))
			expect(recorded, `${name} is missing from the frozen contract`).toContain(
				[...values].sort().join(),
			);
	});

	it("freezes or explicitly excepts every JSON column the exporter writes", () => {
		const covered = Object.entries(JSON_COLUMN_SCHEMAS).flatMap(
			([section, columns]) =>
				Object.keys(columns).map((field) => `${section}.${field}`),
		);
		const excepted = Object.keys(UNFROZEN_JSON_COLUMNS);
		const exported = exportedJsonColumns();
		for (const column of exported)
			expect(
				[...covered, ...excepted],
				`${column} is a JSON column in the backup: add its adapter schema to JSON_COLUMN_SCHEMAS (and the type check below), or list it in UNFROZEN_JSON_COLUMNS with a reason`,
			).toContain(column);
		for (const column of [...covered, ...excepted])
			expect(
				exported,
				`${column} is listed but is not a JSON column of an exported table`,
			).toContain(column);
		for (const [column, reason] of Object.entries(UNFROZEN_JSON_COLUMNS))
			expect(reason.trim(), `${column} needs a reason`).not.toBe("");
	});

	it("pins each adapter JSON schema to the type the exporter writes", () => {
		type Row<S extends keyof BudgetBackup> =
			BudgetBackup[S] extends Array<infer R> ? R : BudgetBackup[S];
		type Periods<S extends "budget" | "groups" | "categories"> =
			Row<S> extends { rolloverEarlierPeriods: infer P } ? P : never;
		// A writer-side type change fails `tsc` here until the adapter schema
		// matches; the contract comparison below then demands the version bump.
		expectTypeOf<z.infer<typeof backupMatchSnapshotSchema>>().toEqualTypeOf<
			NonNullable<Row<"transactions">["matchedPreviousSnapshot"]>
		>();
		expectTypeOf<
			z.infer<typeof backupTransferPairSnapshotSchema>
		>().toEqualTypeOf<
			NonNullable<Row<"transactions">["transferPairSnapshot"]>
		>();
		expectTypeOf<
			Array<z.infer<typeof backupRolloverPeriodSchema>>
		>().toEqualTypeOf<Periods<"budget">>();
		expectTypeOf<
			Array<z.infer<typeof backupRolloverPeriodSchema>>
		>().toEqualTypeOf<Periods<"groups">>();
		expectTypeOf<
			Array<z.infer<typeof backupRolloverPeriodSchema>>
		>().toEqualTypeOf<Periods<"categories">>();
		expectTypeOf<z.infer<typeof backupRuleConditionsSchema>>().toEqualTypeOf<
			Row<"transactionRules">["conditions"]
		>();
		expectTypeOf<z.infer<typeof backupRuleActionsSchema>>().toEqualTypeOf<
			Row<"transactionRules">["actions"]
		>();
	});

	it("matches what the exporter writes for the current BACKUP_FORMAT_VERSION", () => {
		const problems = backupContractProblems(
			BACKUP_FORMAT_CONTRACTS[BACKUP_FORMAT_VERSION],
			currentContract(exportFullBackup()),
		);
		if (problems.length > 0)
			throw new Error(
				`The Budget Backup changed without a new formatVersion:\n- ${problems.join("\n- ")}`,
			);
	});

	it("keeps every version's entry exactly as it was when it merged", () => {
		const problems = fingerprintProblems(
			BACKUP_FORMAT_CONTRACTS,
			BACKUP_CONTRACT_FINGERPRINTS,
		);
		if (problems.length > 0)
			throw new Error(
				`The frozen contract changed:\n- ${problems.join("\n- ")}`,
			);
	});

	describe("fingerprintProblems", () => {
		const contract: BackupFormatContract = {
			accounts: {
				fields: ["id", "name", "type"],
				enums: { type: ["checking", "savings"] },
			},
			payees: { fields: ["id", "name"], enums: {} },
		};
		const hash = fingerprintBackupContract(contract);

		it("accepts a contract whose fingerprint is stored", () => {
			expect(fingerprintProblems({ 2: contract }, { 2: hash })).toEqual([]);
		});

		it("changes the fingerprint when a section is added", () => {
			const added = {
				...contract,
				tags: { fields: ["id"], enums: {} },
			};
			expect(fingerprintBackupContract(added)).not.toBe(hash);
		});

		it.each([
			[
				"a field",
				{
					...contract,
					payees: { fields: ["id", "name", "notes"], enums: {} },
				},
			],
			[
				"an enum value",
				{
					...contract,
					accounts: {
						fields: contract.accounts.fields,
						enums: { type: ["checking", "loan", "savings"] },
					},
				},
			],
			[
				"a nested path",
				{
					...contract,
					payees: {
						fields: ["id", "name"],
						enums: {},
						nested: { fields: ["a.b"], enums: {} },
					},
				},
			],
		])("changes the fingerprint when %s changes", (_what, changed) => {
			expect(fingerprintBackupContract(changed)).not.toBe(hash);
		});

		it("keeps the fingerprint when only the order of keys changes", () => {
			const reordered: BackupFormatContract = {
				payees: { enums: {}, fields: ["id", "name"] },
				accounts: {
					enums: { type: ["checking", "savings"] },
					fields: ["id", "name", "type"],
				},
			};
			expect(fingerprintBackupContract(reordered)).toBe(hash);
		});

		it("keeps the fingerprint of a later version that spreads an earlier one in a different key order", () => {
			const later = { ...contract, tags: { fields: ["id"], enums: {} } };
			const reordered = { tags: later.tags, ...contract };
			expect(fingerprintBackupContract(reordered)).toBe(
				fingerprintBackupContract(later),
			);
		});

		it("names the version when its entry no longer matches the stored fingerprint", () => {
			const [problem, ...rest] = fingerprintProblems(
				{ 2: { ...contract, payees: { fields: ["id"], enums: {} } } },
				{ 2: hash },
			);
			expect(rest).toEqual([]);
			expect(problem).toContain("formatVersion 2");
			expect(problem).toContain("never change once merged");
			expect(problem).toContain("add a new version");
			expect(problem).toContain("FORMAT_3");
		});

		it("prints the computed hash when a version has no stored fingerprint", () => {
			const [problem, ...rest] = fingerprintProblems({ 2: contract }, {});
			expect(rest).toEqual([]);
			expect(problem).toContain("formatVersion 2");
			expect(problem).toContain("BACKUP_CONTRACT_FINGERPRINTS");
			expect(problem).toContain(hash);
		});

		it("flags a stored fingerprint with no version", () => {
			const [problem, ...rest] = fingerprintProblems(
				{ 2: contract },
				{ 2: hash, 3: "abc" },
			);
			expect(rest).toEqual([]);
			expect(problem).toContain("formatVersion 3");
			expect(problem).toContain("BACKUP_CONTRACT_FINGERPRINTS");
		});
	});

	describe("backupContractProblems", () => {
		const frozen: BackupFormatContract = {
			accounts: {
				fields: ["id", "name", "type"],
				enums: { type: ["checking", "savings"] },
			},
			payees: { fields: ["id", "name"], enums: {} },
		};

		it("accepts an identical contract", () => {
			expect(backupContractProblems(frozen, structuredClone(frozen))).toEqual(
				[],
			);
		});

		it("names the section and field when a section gains one", () => {
			const [problem, ...rest] = backupContractProblems(frozen, {
				...frozen,
				accounts: {
					fields: ["id", "interestRate", "name", "type"],
					enums: frozen.accounts.enums,
				},
			});
			expect(rest).toEqual([]);
			expect(problem).toContain(
				'Section "accounts" gained the field "interestRate"',
			);
			expect(problem).toContain("bump BACKUP_FORMAT_VERSION");
			expect(problem).toContain("OpenBudget JSON adapter");
			expect(problem).toContain("update the frozen contract");
			expect(problem).toContain("BACKUP_FORMAT_CONTRACTS");
		});

		it("names the section and field when a section loses one", () => {
			const [problem] = backupContractProblems(frozen, {
				...frozen,
				payees: { fields: ["id"], enums: {} },
			});
			expect(problem).toContain('Section "payees" lost the field "name"');
			expect(problem).toContain("bump BACKUP_FORMAT_VERSION");
		});

		it("names the enum and value when a validated enum gains one", () => {
			const [problem, ...rest] = backupContractProblems(frozen, {
				...frozen,
				accounts: {
					fields: frozen.accounts.fields,
					enums: { type: ["checking", "loan", "savings"] },
				},
			});
			expect(rest).toEqual([]);
			expect(problem).toContain('"loan" was added to accounts.type');
			expect(problem).toContain("bump BACKUP_FORMAT_VERSION");
			expect(problem).toContain("OpenBudget JSON adapter");
			expect(problem).toContain("update the frozen contract");
			expect(problem).toContain("BACKUP_FORMAT_CONTRACTS");
		});

		it("flags an enum value that disappears", () => {
			const [problem] = backupContractProblems(frozen, {
				...frozen,
				accounts: {
					fields: frozen.accounts.fields,
					enums: { type: ["checking"] },
				},
			});
			expect(problem).toContain('"savings" was removed from accounts.type');
		});

		describe("fields inside JSON columns", () => {
			const nestedFrozen = {
				fields: [
					"matchedPreviousSnapshot.imported.amount",
					"matchedPreviousSnapshot.previous.reviewStatus",
				],
				enums: {
					"matchedPreviousSnapshot.previous.reviewStatus": [
						"needs_review",
						"reviewed",
					],
				},
			};
			const withNested: BackupFormatContract = {
				transactions: {
					fields: ["id", "matchedPreviousSnapshot"],
					enums: {},
					nested: nestedFrozen,
				},
			};

			it("accepts identical nested paths", () => {
				expect(
					backupContractProblems(withNested, structuredClone(withNested)),
				).toEqual([]);
			});

			it("names the section and full nested path when one is gained", () => {
				const [problem, ...rest] = backupContractProblems(withNested, {
					transactions: {
						...withNested.transactions,
						nested: {
							...nestedFrozen,
							fields: [
								"matchedPreviousSnapshot.imported.amount",
								"matchedPreviousSnapshot.imported.pending",
								"matchedPreviousSnapshot.previous.reviewStatus",
							],
						},
					},
				});
				expect(rest).toEqual([]);
				expect(problem).toContain(
					'Section "transactions" gained the field "matchedPreviousSnapshot.imported.pending"',
				);
				expect(problem).toContain("bump BACKUP_FORMAT_VERSION");
			});

			it("names the section and full nested path when one is lost", () => {
				const [problem, ...rest] = backupContractProblems(withNested, {
					transactions: {
						...withNested.transactions,
						nested: {
							...nestedFrozen,
							fields: ["matchedPreviousSnapshot.previous.reviewStatus"],
						},
					},
				});
				expect(rest).toEqual([]);
				expect(problem).toContain(
					'Section "transactions" lost the field "matchedPreviousSnapshot.imported.amount"',
				);
			});

			it("names the nested path when a nested enum gains a value", () => {
				const [problem, ...rest] = backupContractProblems(withNested, {
					transactions: {
						...withNested.transactions,
						nested: {
							...nestedFrozen,
							enums: {
								"matchedPreviousSnapshot.previous.reviewStatus": [
									"needs_review",
									"reviewed",
									"snoozed",
								],
							},
						},
					},
				});
				expect(rest).toEqual([]);
				expect(problem).toContain(
					'"snoozed" was added to transactions.matchedPreviousSnapshot.previous.reviewStatus',
				);
				expect(problem).toContain("bump BACKUP_FORMAT_VERSION");
			});

			it("reports nested paths a frozen entry never recorded", () => {
				const { nested: _nested, ...bare } = withNested.transactions;
				const problems = backupContractProblems(
					{ transactions: bare },
					withNested,
				);
				expect(problems.join("\n")).toContain(
					'gained the field "matchedPreviousSnapshot.imported.amount"',
				);
			});
		});

		it("flags a section that is added or removed", () => {
			const { payees: _payees, ...withoutPayees } = frozen;
			expect(backupContractProblems(frozen, withoutPayees)[0]).toContain(
				'section "payees" was removed from the export',
			);
			expect(backupContractProblems(withoutPayees, frozen)[0]).toContain(
				'section "payees" was added to the export',
			);
		});

		it("asks for a new entry when the version has no frozen contract", () => {
			const [problem] = backupContractProblems(undefined, frozen, 3);
			expect(problem).toContain(
				"no frozen contract for backup formatVersion 3",
			);
			expect(problem).toContain("FORMAT_3");
			expect(problem).toContain("FORMAT_2");
			expect(problem).toContain("BACKUP_CONTRACT_FINGERPRINTS");
		});
	});
});
