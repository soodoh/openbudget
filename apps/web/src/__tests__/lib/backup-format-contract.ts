import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";

/**
 * What one section of a Budget Backup holds: every field a row carries and,
 * for fields restricted to a fixed set, the values an older reader accepts.
 */
export interface BackupSectionContract {
	fields: readonly string[];
	enums: Readonly<Record<string, readonly string[]>>;
	/**
	 * The fields inside the row's JSON columns, as paths from the row: object
	 * keys joined by "." and array items marked "[]" (for example
	 * `matchedPreviousSnapshot.previous.reviewStatus` or
	 * `rolloverEarlierPeriods[].startMonth`). Only leaves are listed. `enums`
	 * is keyed by the same paths.
	 */
	nested?: BackupNestedContract;
}

/** The fields and enum values inside a section's JSON columns. */
export interface BackupNestedContract {
	fields: readonly string[];
	enums: Readonly<Record<string, readonly string[]>>;
}

/** The sections of a backup file, keyed by section name. */
export type BackupFormatContract = Readonly<
	Record<string, BackupSectionContract>
>;

/**
 * Compare what the exporter writes today with the frozen contract for the
 * current `BACKUP_FORMAT_VERSION`. Returns one message per difference; every
 * message names the section and field or enum, and says what to do.
 */
export function backupContractProblems(
	frozen: BackupFormatContract | undefined,
	actual: BackupFormatContract,
	formatVersion: number = BACKUP_FORMAT_VERSION,
): string[] {
	if (!frozen) {
		return [
			`There is no frozen contract for backup formatVersion ${formatVersion}. Add an entry to BACKUP_FORMAT_CONTRACTS (keep the earlier versions' entries), and teach the OpenBudget JSON adapter this version while it keeps reading the older ones.`,
		];
	}
	const next = `If this is intentional, bump BACKUP_FORMAT_VERSION (currently ${formatVersion}), teach the OpenBudget JSON adapter (sources/openbudget-json.ts) the change while it keeps reading earlier formatVersion files, and update the frozen contract by adding the new version's entry to BACKUP_FORMAT_CONTRACTS. Don't edit an existing version's entry.`;
	const problems: string[] = [];
	const note = (what: string) => problems.push(`${what} ${next}`);
	const missingFrom = (
		values: readonly string[],
		other: readonly string[],
	): string[] => values.filter((value) => !other.includes(value));

	const sections = new Set([...Object.keys(frozen), ...Object.keys(actual)]);
	for (const section of [...sections].sort()) {
		const was = frozen[section];
		const now = actual[section];
		if (!was || !now) {
			note(
				`Backup section "${section}" was ${now ? "added to" : "removed from"} the export, but formatVersion ${formatVersion} didn't change.`,
			);
			continue;
		}
		const wasFields = [...was.fields, ...(was.nested?.fields ?? [])];
		const nowFields = [...now.fields, ...(now.nested?.fields ?? [])];
		const wasEnums = { ...was.enums, ...was.nested?.enums };
		const nowEnums = { ...now.enums, ...now.nested?.enums };
		for (const field of missingFrom(nowFields, wasFields))
			note(
				`Section "${section}" gained the field "${field}", but formatVersion ${formatVersion} didn't change. An older build would silently drop it on restore.`,
			);
		for (const field of missingFrom(wasFields, nowFields))
			note(
				`Section "${section}" lost the field "${field}", but formatVersion ${formatVersion} didn't change.`,
			);
		const enumFields = new Set([
			...Object.keys(wasEnums),
			...Object.keys(nowEnums),
		]);
		for (const field of [...enumFields].sort()) {
			const before = wasEnums[field] ?? [];
			const after = nowEnums[field] ?? [];
			for (const value of missingFrom(after, before))
				note(
					`The value "${value}" was added to ${section}.${field}, but formatVersion ${formatVersion} didn't change. An older build would report the backup as damaged.`,
				);
			for (const value of missingFrom(before, after))
				note(
					`The value "${value}" was removed from ${section}.${field}, but formatVersion ${formatVersion} didn't change.`,
				);
		}
	}
	return problems;
}

/**
 * The items of `rolloverEarlierPeriods`, on the Budget, Groups and Categories.
 * Frozen with version 2: a later version defines its own entry, never edits
 * this one.
 */
const ROLLOVER_PERIODS = {
	fields: [
		"rolloverEarlierPeriods[].endMonth",
		"rolloverEarlierPeriods[].startBalance",
		"rolloverEarlierPeriods[].startMonth",
	],
	enums: {},
} as const;

/**
 * The backup contract each `formatVersion` promised, frozen. A future bump adds
 * a new key; it never edits an existing one, because older files keep that
 * shape. `backup-format-contract.test.ts` checks the current version's entry
 * against the real exporter.
 */
export const BACKUP_FORMAT_CONTRACTS: Readonly<
	Record<number, BackupFormatContract>
> = {
	2: {
		budget: {
			fields: [
				"createdAt",
				"currency",
				"flexLayoutInitialized",
				"forecastLayout",
				"id",
				"mode",
				"name",
				"referenceMonthlyIncome",
				"rolloverConfigured",
				"rolloverDisabledFromMonth",
				"rolloverEarlierPeriods",
				"rolloverEnabled",
				"rolloverStartBalance",
				"rolloverStartMonth",
				"timezone",
				"updatedAt",
			],
			enums: {
				forecastLayout: ["category", "flex"],
				mode: ["forecast", "zero_based"],
			},
			nested: ROLLOVER_PERIODS,
		},
		accounts: {
			fields: [
				"budgetId",
				"closed",
				"createdAt",
				"id",
				"name",
				"notes",
				"onBudget",
				"sortOrder",
				"type",
				"updatedAt",
			],
			enums: {
				type: [
					"cash",
					"checking",
					"credit_card",
					"other_asset",
					"other_liability",
					"real_estate",
					"savings",
					"valuable",
					"vehicle",
				],
			},
		},
		groups: {
			fields: [
				"budgetId",
				"budgetingScope",
				"createdAt",
				"flexBucket",
				"id",
				"isHidden",
				"kind",
				"name",
				"rolloverConfigured",
				"rolloverDisabledFromMonth",
				"rolloverEarlierPeriods",
				"rolloverEnabled",
				"rolloverStartBalance",
				"rolloverStartMonth",
				"sortOrder",
				"updatedAt",
			],
			enums: {
				budgetingScope: ["by_category", "by_group"],
				flexBucket: ["fixed", "flex", "non_monthly"],
				kind: ["cc_payment", "expense", "income"],
			},
			nested: ROLLOVER_PERIODS,
		},
		categories: {
			fields: [
				"createdAt",
				"flexBucket",
				"groupId",
				"id",
				"isHidden",
				"linkedAccountId",
				"name",
				"notes",
				"rolloverConfigured",
				"rolloverDisabledFromMonth",
				"rolloverEarlierPeriods",
				"rolloverEnabled",
				"rolloverStartBalance",
				"rolloverStartMonth",
				"sortOrder",
				"updatedAt",
			],
			enums: { flexBucket: ["fixed", "flex", "non_monthly"] },
			nested: ROLLOVER_PERIODS,
		},
		targets: {
			fields: [
				"amount",
				"cadence",
				"categoryId",
				"createdAt",
				"dayOfMonth",
				"dayOfWeek",
				"id",
				"intervalCount",
				"intervalUnit",
				"legacyType",
				"monthlyContribution",
				"nextResetDate",
				"rolloverBehavior",
				"startMonth",
				"targetDate",
				"type",
				"updatedAt",
			],
			enums: {
				cadence: ["custom", "monthly", "weekly", "yearly"],
				intervalUnit: ["months", "years"],
				legacyType: ["balance_by_date", "debt_payoff"],
				rolloverBehavior: [
					"cc_payoff_by_date",
					"have_balance",
					"refill_up_to",
					"set_aside",
				],
				type: [
					"balance",
					"balance_by_date",
					"debt_payoff",
					"monthly_funding",
					"refill_up_to",
				],
			},
		},
		payees: {
			fields: [
				"autoCategoryId",
				"autoCategoryMode",
				"budgetId",
				"createdAt",
				"id",
				"isHidden",
				"name",
				"updatedAt",
			],
			enums: { autoCategoryMode: ["always", "auto_learn", "off"] },
		},
		tags: {
			fields: [
				"budgetId",
				"color",
				"createdAt",
				"id",
				"isArchived",
				"name",
				"sortOrder",
				"updatedAt",
			],
			enums: {
				color: [
					"blue",
					"green",
					"orange",
					"pink",
					"purple",
					"red",
					"slate",
					"teal",
					"yellow",
				],
			},
		},
		transactions: {
			fields: [
				"accountId",
				"amount",
				"categoryId",
				"cleared",
				"createdAt",
				"date",
				"entryKind",
				"externalTransactionId",
				"id",
				"importId",
				"isHidden",
				"matchState",
				"matchedFromPendingId",
				"matchedPreviousSnapshot",
				"memo",
				"originalStatement",
				"payeeId",
				"reconciled",
				"reviewNote",
				"reviewStatus",
				"scheduledTransactionId",
				"transferPairSnapshot",
				"transferPairUnlinked",
				"transferTransactionId",
				"updatedAt",
			],
			enums: {
				entryKind: ["adjustment", "normal", "opening"],
				matchState: ["matched", "none", "transfer_auto_paired"],
				reviewStatus: ["needs_review", "reviewed"],
			},
			nested: {
				fields: [
					"matchedPreviousSnapshot.imported.amount",
					"matchedPreviousSnapshot.imported.date",
					"matchedPreviousSnapshot.imported.externalTransactionId",
					"matchedPreviousSnapshot.imported.memo",
					"matchedPreviousSnapshot.imported.originalStatement",
					"matchedPreviousSnapshot.imported.payeeName",
					"matchedPreviousSnapshot.previous.cleared",
					"matchedPreviousSnapshot.previous.originalStatement",
					"matchedPreviousSnapshot.previous.reviewStatus",
					"transferPairSnapshot.categoryId",
				],
				enums: {
					"matchedPreviousSnapshot.previous.reviewStatus": [
						"needs_review",
						"reviewed",
					],
				},
			},
		},
		transactionTags: {
			fields: ["tagId", "transactionId"],
			enums: {},
		},
		splits: {
			fields: [
				"amount",
				"categoryId",
				"createdAt",
				"id",
				"memo",
				"payeeId",
				"transactionId",
				"transferTransactionId",
				"updatedAt",
			],
			enums: {},
		},
		transactionSplitTags: {
			fields: ["splitId", "tagId"],
			enums: {},
		},
		scheduledTransactions: {
			fields: [
				"accountId",
				"amount",
				"anchorDay",
				"autoPost",
				"categoryId",
				"createdAt",
				"endDate",
				"frequency",
				"id",
				"intervalDays",
				"memo",
				"nextDate",
				"payeeId",
				"status",
				"transferAccountId",
				"updatedAt",
			],
			enums: {
				frequency: [
					"biweekly",
					"custom_days",
					"daily",
					"every_3_months",
					"every_4_months",
					"every_4_weeks",
					"every_other_month",
					"every_other_year",
					"monthly",
					"once",
					"twice_a_month",
					"twice_a_year",
					"weekly",
					"yearly",
				],
				status: ["active", "ended", "paused"],
			},
		},
		scheduledTransactionTags: {
			fields: ["scheduledTransactionId", "tagId"],
			enums: {},
		},
		scheduledTransactionSplits: {
			fields: [
				"amount",
				"categoryId",
				"createdAt",
				"id",
				"memo",
				"payeeId",
				"scheduledTransactionId",
				"transferAccountId",
				"updatedAt",
			],
			enums: {},
		},
		scheduledTransactionSplitTags: {
			fields: ["splitId", "tagId"],
			enums: {},
		},
		monthlyBudgets: {
			fields: [
				"assigned",
				"categoryId",
				"createdAt",
				"id",
				"month",
				"updatedAt",
			],
			enums: {},
		},
		syncedTransactionTombstones: {
			fields: [
				"accountId",
				"createdAt",
				"externalTransactionId",
				"id",
				"provider",
			],
			enums: { provider: ["plaid", "simplefin", "teller"] },
		},
	},
};
