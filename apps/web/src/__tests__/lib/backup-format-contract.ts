import { createHash } from "node:crypto";
import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";

/**
 * The steps that add backup formatVersion `version`, in the words every message
 * about the contract uses.
 */
function addVersionSteps(version: number): string {
	return `define FORMAT_${version} by spreading FORMAT_${version - 1} and listing only what changed, add \`${version}: FORMAT_${version}\` to BACKUP_FORMAT_CONTRACTS, and record its fingerprint in BACKUP_CONTRACT_FINGERPRINTS`;
}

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
			`There is no frozen contract for backup formatVersion ${formatVersion}. Add one: ${addVersionSteps(formatVersion)}. Leave the earlier versions' entries alone, and teach the OpenBudget JSON adapter this version while it keeps reading the older ones.`,
		];
	}
	const next = `Any formatVersion on main counts as released: every merge with a changeset ships at once, so there is no unreleased version to edit. Parallel PRs that each change the backup format bump in merge order: whichever merges second rebases onto the new version and adds the next one. If this is intentional, bump BACKUP_FORMAT_VERSION (currently ${formatVersion}), teach the OpenBudget JSON adapter (sources/openbudget-json.ts) the change while it keeps reading earlier formatVersion files, and update the frozen contract: ${addVersionSteps(formatVersion + 1)}. Don't edit an existing version's entry.`;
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
 * The contract of backup `formatVersion` 2. Frozen: never edit this constant. A
 * later version defines its own `FORMAT_<n>` that spreads this one.
 */
const FORMAT_2 = {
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
		fields: ["assigned", "categoryId", "createdAt", "id", "month", "updatedAt"],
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
} satisfies BackupFormatContract;

const PLAN_TARGET_KINDS = ["category", "category_group", "flex_budget"];

/**
 * The contract of backup `formatVersion` 3: version 2 plus Forecast Mode
 * planning state (Planned, Move Rollover, Reset Rollover). Frozen: never edit
 * this constant.
 */
const FORMAT_3 = {
	...FORMAT_2,
	forecastPlanEntries: {
		fields: [
			"amount",
			"budgetId",
			"categoryGroupId",
			"categoryId",
			"createdAt",
			"entryKind",
			"id",
			"month",
			"targetKey",
			"targetKind",
			"updatedAt",
		],
		enums: { entryKind: ["from", "month"], targetKind: PLAN_TARGET_KINDS },
	},
	forecastRolloverMoves: {
		fields: [
			"amount",
			"budgetId",
			"createdAt",
			"fromCategoryGroupId",
			"fromCategoryId",
			"fromTargetKey",
			"fromTargetKind",
			"id",
			"month",
			"toCategoryGroupId",
			"toCategoryId",
			"toTargetKey",
			"toTargetKind",
		],
		enums: {
			fromTargetKind: PLAN_TARGET_KINDS,
			toTargetKind: PLAN_TARGET_KINDS,
		},
	},
	forecastRolloverResets: {
		fields: [
			"balance",
			"budgetId",
			"categoryGroupId",
			"categoryId",
			"createdAt",
			"id",
			"month",
			"targetKey",
			"targetKind",
		],
		enums: { targetKind: PLAN_TARGET_KINDS },
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 4: version 3 plus Target Snoozes.
 * Frozen: never edit this constant.
 */
const FORMAT_4 = {
	...FORMAT_3,
	targetSnoozes: {
		fields: ["categoryId", "createdAt", "id", "month", "updatedAt"],
		enums: {},
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 5: version 4 plus the sections a
 * restore needs to bring Scheduled Transactions' posting history and Account
 * Balance Snapshots back. Frozen: never edit this constant.
 */
const FORMAT_5 = {
	...FORMAT_4,
	accountBalanceSnapshots: {
		fields: [
			"accountId",
			"balance",
			"createdAt",
			"date",
			"id",
			"source",
			"updatedAt",
		],
		enums: { source: ["csv", "manual", "migration", "sync", "valuation"] },
	},
	scheduledTransactionOccurrences: {
		fields: [
			"linkedTransactionId",
			"occurrenceDate",
			"scheduledTransactionId",
			"status",
		],
		enums: { status: ["linked", "posted", "skipped"] },
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 6: version 5 plus Transaction Rules
 * (with the fields inside their `conditions` and `actions`), saved Focused
 * Views and import mappings. Frozen: never edit this constant.
 */
const FORMAT_6 = {
	...FORMAT_5,
	focusedViewCategories: {
		fields: ["categoryId", "focusedViewId"],
		enums: {},
	},
	focusedViews: {
		fields: ["budgetId", "createdAt", "id", "name", "sortOrder", "updatedAt"],
		enums: {},
	},
	importMappings: {
		fields: [
			"budgetId",
			"columnMap",
			"createdAt",
			"fileType",
			"id",
			"name",
			"updatedAt",
		],
		enums: {
			fileType: ["csv", "ofx"],
		},
	},
	transactionRules: {
		fields: [
			"actions",
			"budgetId",
			"conditions",
			"createdAt",
			"enabled",
			"hasWarning",
			"id",
			"name",
			"priority",
			"stopProcessing",
			"updatedAt",
			"warningMessage",
		],
		enums: {},
		nested: {
			fields: [
				"actions.addTagIds[]",
				"actions.classification.categoryId",
				"actions.classification.lines[].categoryId",
				"actions.classification.lines[].memo",
				"actions.classification.lines[].payeeId",
				"actions.classification.lines[].share.amount",
				"actions.classification.lines[].share.basisPoints",
				"actions.classification.lines[].share.type",
				"actions.classification.lines[].tagIds[]",
				"actions.classification.mode",
				"actions.classification.targetAccountId",
				"actions.classification.type",
				"actions.linkGoalId",
				"actions.removeTagIds[]",
				"actions.setHidden",
				"actions.setMemberAttribution.userId",
				"actions.setMemo.mode",
				"actions.setMemo.text",
				"actions.setPayeeId",
				"actions.setPayeeName",
				"actions.setReviewStatus.reviewerId",
				"actions.setReviewStatus.status",
				"conditions[].accountIds[]",
				"conditions[].amount",
				"conditions[].categoryIds[]",
				"conditions[].direction",
				"conditions[].enabled",
				"conditions[].field",
				"conditions[].max",
				"conditions[].min",
				"conditions[].operator",
				"conditions[].payeeIds[]",
				"conditions[].tagIds[]",
				"conditions[].userIds[]",
				"conditions[].value",
			],
			enums: {
				"actions.classification.lines[].share.type": ["fixed", "percent"],
				"actions.classification.mode": [
					"fixed",
					"fixed_plus_percent_remainder",
					"percent",
				],
				"actions.classification.type": [
					"autoSplit",
					"convertToTransfer",
					"setCategory",
					"unchanged",
				],
				"actions.setMemo.mode": ["append", "replace", "set_if_empty"],
				"actions.setReviewStatus.status": ["needs_review", "reviewed"],
				"conditions[].direction": ["any", "inflow", "outflow"],
				"conditions[].field": [
					"account",
					"amount",
					"category",
					"memberAttribution",
					"memo",
					"originalStatement",
					"payee",
					"tags",
				],
				"conditions[].operator": [
					"<",
					"<=",
					"=",
					">",
					">=",
					"between",
					"contains",
					"equals",
					"has_all",
					"has_any",
					"has_none",
					"is",
					"is_empty",
					"is_not",
					"is_uncategorized",
					"not_contains",
					"not_equals",
					"starts_with",
				],
			},
		},
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 7: version 6 plus explicit unresolved
 * blank reference slots (`[]` criterion ID lists and Auto-Split line
 * `categoryId: ""`) on disabled+warned Transaction Rules. Frozen: never edit
 * this constant.
 */
const FORMAT_7 = {
	...FORMAT_6,
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 8: version 7 plus off-budget
 * Investment Account subtypes, per-account valuation fields (`valuationMode`,
 * `cashSettlementBalance`) and the Holdings behind them (`investmentHoldings`).
 * Frozen: never edit this constant.
 */
const FORMAT_8 = {
	...FORMAT_7,
	accounts: {
		fields: [
			"budgetId",
			"cashSettlementBalance",
			"closed",
			"createdAt",
			"id",
			"name",
			"notes",
			"onBudget",
			"sortOrder",
			"type",
			"updatedAt",
			"valuationMode",
		],
		enums: {
			type: [
				"cash",
				"checking",
				"credit_card",
				"inv_401k_403b",
				"inv_529",
				"inv_brokerage",
				"inv_crypto",
				"inv_hsa",
				"inv_ira",
				"inv_other",
				"other_asset",
				"other_liability",
				"real_estate",
				"savings",
				"valuable",
				"vehicle",
			],
			valuationMode: ["balance_only", "holdings"],
		},
	},
	investmentHoldings: {
		fields: [
			"accountId",
			"assetClass",
			"averageCostBasis",
			"createdAt",
			"externalHoldingId",
			"id",
			"manualPrice",
			"name",
			"pricingSource",
			"quantity",
			"quoteCurrency",
			"symbol",
			"updatedAt",
		],
		enums: {
			assetClass: [
				"cash_equiv",
				"commodity",
				"crypto",
				"fixed_income",
				"intl_equity",
				"other",
				"real_estate",
				"us_equity",
			],
			pricingSource: ["manual", "market"],
		},
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 9: version 8 plus per-split Member
 * Attribution (`attributedUserId`) on Auto-Split Transaction Rule lines.
 * Frozen: never edit this constant.
 */
const FORMAT_9 = {
	...FORMAT_8,
	transactionRules: {
		...FORMAT_8.transactionRules,
		nested: {
			...FORMAT_8.transactionRules.nested,
			fields: [
				"actions.addTagIds[]",
				"actions.classification.categoryId",
				"actions.classification.lines[].attributedUserId",
				...FORMAT_8.transactionRules.nested.fields.slice(2),
			],
		},
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 10: version 9 plus how a Transaction
 * Rule's Link to Goal action links rows (`goalLinkKind`). Frozen: never edit
 * this constant.
 */
const FORMAT_10 = {
	...FORMAT_9,
	transactionRules: {
		...FORMAT_9.transactionRules,
		nested: {
			fields: [
				...FORMAT_9.transactionRules.nested.fields,
				"actions.goalLinkKind",
			].sort(),
			enums: {
				...FORMAT_9.transactionRules.nested.enums,
				"actions.goalLinkKind": ["contribution", "spend_from_goal"],
			},
		},
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 11: version 10 plus Investment
 * Transactions (`investmentTransactions`). Frozen: never edit this constant.
 */
const FORMAT_11 = {
	...FORMAT_10,
	investmentTransactions: {
		fields: [
			"accountId",
			"createdAt",
			"currency",
			"date",
			"fees",
			"holdingId",
			"id",
			"kind",
			"memo",
			"quantity",
			"totalAmount",
			"unitPrice",
			"updatedAt",
		],
		enums: {
			kind: [
				"buy",
				"contribution",
				"dividend",
				"interest",
				"sell",
				"split",
				"withdrawal",
			],
		},
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 12: version 11 plus the six Loan
 * Account types and their terms (`loanAccountProfiles`). Frozen: never edit
 * this constant.
 */
const FORMAT_12 = {
	...FORMAT_11,
	accounts: {
		...FORMAT_11.accounts,
		enums: {
			...FORMAT_11.accounts.enums,
			type: [
				...FORMAT_11.accounts.enums.type,
				"loan_auto",
				"loan_medical",
				"loan_mortgage",
				"loan_other_debt",
				"loan_personal",
				"loan_student",
			].sort(),
		},
	},
	loanAccountProfiles: {
		fields: [
			"accountId",
			"aprBasisPoints",
			"createdAt",
			"minimumPayment",
			"monthlyEscrowFees",
			"paymentDueDay",
			"updatedAt",
		],
		enums: {},
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 13: version 12 plus each Loan
 * Account's auto-interest (`autoInterestEnabled`, `interestStartsAfter`,
 * `lastInterestPostedMonth`).
 * Frozen: never edit this constant.
 */
const FORMAT_13 = {
	...FORMAT_12,
	loanAccountProfiles: {
		...FORMAT_12.loanAccountProfiles,
		fields: [
			...FORMAT_12.loanAccountProfiles.fields,
			"autoInterestEnabled",
			"interestStartsAfter",
			"lastInterestPostedMonth",
		].sort(),
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 14: version 13 plus each credit card's
 * terms (`cardAprBasisPoints`, `cardMinimumPayment`).
 * Frozen: never edit this constant.
 */
const FORMAT_14 = {
	...FORMAT_13,
	accounts: {
		...FORMAT_13.accounts,
		fields: [
			...FORMAT_13.accounts.fields,
			"cardAprBasisPoints",
			"cardMinimumPayment",
		].sort(),
	},
} satisfies BackupFormatContract;

/**
 * The contract of backup `formatVersion` 15: version 14 plus each Loan
 * Account's Paired Category (`pairedCategoryId`).
 * Frozen: never edit this constant.
 */
const FORMAT_15 = {
	...FORMAT_14,
	loanAccountProfiles: {
		...FORMAT_14.loanAccountProfiles,
		fields: [
			...FORMAT_14.loanAccountProfiles.fields,
			"pairedCategoryId",
		].sort(),
	},
} satisfies BackupFormatContract;

/**
 * The backup contract each `formatVersion` promised, frozen. A new version adds
 * a `FORMAT_<n>` constant (spreading `FORMAT_<n-1>`, listing only what changed)
 * and one line here; it never edits an existing constant, because older files
 * keep that shape. `BACKUP_CONTRACT_FINGERPRINTS` fails the test run if an
 * existing entry changes. `backup-format-contract.test.ts` checks the current
 * version's entry against the real exporter.
 */
export const BACKUP_FORMAT_CONTRACTS: Readonly<
	Record<number, BackupFormatContract>
> = {
	2: FORMAT_2,
	3: FORMAT_3,
	4: FORMAT_4,
	5: FORMAT_5,
	6: FORMAT_6,
	7: FORMAT_7,
	8: FORMAT_8,
	9: FORMAT_9,
	10: FORMAT_10,
	11: FORMAT_11,
	12: FORMAT_12,
	13: FORMAT_13,
	14: FORMAT_14,
	15: FORMAT_15,
};

/**
 * The top-level keys of a Budget Backup that describe the file rather than the
 * budget. Every other key is a section.
 */
export const ENVELOPE_KEYS = [
	"formatVersion",
	"exportedAt",
	"appVersion",
] as const;
export type EnvelopeKey = (typeof ENVELOPE_KEYS)[number];

/**
 * `value`, found at `path` in a row, with only the object keys `known` lists
 * under that path.
 */
function pruneJson(
	value: unknown,
	path: string,
	known: ReadonlySet<string>,
): unknown {
	if (Array.isArray(value))
		return value.map((item) => pruneJson(item, `${path}[]`, known));
	if (value === null || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.entries(value).flatMap(([key, child]) => {
			const childPath = `${path}.${key}`;
			return known.has(childPath)
				? [[key, pruneJson(child, childPath, known)]]
				: [];
		}),
	);
}

/** `row` with only the fields `section` froze, inside its JSON columns too. */
function rowAtContract(
	row: object,
	{ fields, nested }: BackupSectionContract,
): Record<string, unknown> {
	// Each nested leaf path and its parents: `actions.addTagIds[]` also gives
	// `actions` and `actions.addTagIds`.
	const inside = new Set(
		nested?.fields.flatMap((path) =>
			[...path.matchAll(/\.|\[\]|$/g)].map(({ index }) => path.slice(0, index)),
		),
	);
	return Object.fromEntries(
		Object.entries(row)
			.filter(([field]) => fields.includes(field))
			.map(([field, value]) => [
				field,
				inside.has(field) ? pruneJson(value, field, inside) : value,
			]),
	);
}

/**
 * `backup`, a parsed current Budget Backup, as a `formatVersion` `version` file:
 * the envelope plus only the sections `BACKUP_FORMAT_CONTRACTS[version]`
 * promised, each row with only the fields that version had, and `formatVersion`
 * set to `version`. Fields newer than `version` are removed inside JSON columns
 * too; a JSON column the contract lists no `nested` paths for (such as
 * `importMappings.columnMap`) is kept whole. Enum values are kept as they are.
 * Doesn't change `backup`.
 *
 * Build every older-version restore fixture with this, then make at most one
 * deliberate change for a damaged file, so a new version never means editing
 * the fixtures. Throws for a version with no frozen contract.
 */
export function backupAtVersion(
	backup: Record<string, unknown>,
	version: number,
): Record<string, unknown> {
	const contract = BACKUP_FORMAT_CONTRACTS[version];
	if (!contract)
		throw new Error(
			`No frozen contract for backup formatVersion ${version}, so a fixture can't be built at it. Known versions: ${Object.keys(BACKUP_FORMAT_CONTRACTS).join(", ")}.`,
		);
	const envelope: readonly string[] = ENVELOPE_KEYS;
	return {
		...Object.fromEntries(
			Object.entries(backup).flatMap(([key, value]) => {
				if (envelope.includes(key)) return [[key, value]];
				const section = contract[key];
				if (!section) return [];
				const rows = Array.isArray(value)
					? value.map((row: object) => rowAtContract(row, section))
					: rowAtContract(value as object, section);
				return [[key, rows]];
			}),
		),
		formatVersion: version,
	};
}

/** `value` as JSON with every object's keys sorted, so key order never shows. */
function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	if (value !== null && typeof value === "object")
		return `{${Object.entries(value)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
			.join(",")}}`;
	return JSON.stringify(value);
}

/**
 * A SHA-256 hash of a contract's canonical serialization: object keys sorted
 * (so the order of a spread doesn't matter), array order kept.
 */
export function fingerprintBackupContract(
	contract: BackupFormatContract,
): string {
	return createHash("sha256").update(canonicalJson(contract)).digest("hex");
}

/**
 * The fingerprint of each version's entry in `BACKUP_FORMAT_CONTRACTS`, recorded
 * when that version merged. Add a line when you add a version; never change one.
 * `fingerprintProblems` prints the hash to copy.
 */
export const BACKUP_CONTRACT_FINGERPRINTS: Readonly<Record<number, string>> = {
	2: "53e14811f710f02d532898860428be4e6b00e82e38805054a3c036a83afb7c00",
	3: "46379afad9ad779e410463911c025959a094281dace0ded8b5627f95a02bd822",
	4: "1d60bac0705bd4c2c8d8f7748315d55a280263eca4b06e50aaa0399b2322bee3",
	5: "0ae1b4adab2742715df23eeaad950368f6c48ffe150c14ef4a01a2587a26be53",
	6: "9d9faafa54f0aa7ff1f4b86da5a17926a8ddf0ad2ea93813338616ba3a61fccb",
	7: "9d9faafa54f0aa7ff1f4b86da5a17926a8ddf0ad2ea93813338616ba3a61fccb",
	8: "e36ac3e7a2d49d9747753744467534c2d659182241e2142b977bbbd03078704a",
	9: "65df930bdef3ee8dac4662071f066a2ca2c574902b73aba186ff31d8ab796080",
	10: "1ef43da52ebc1ce472fc2e0acd7f0ae99f140a7fa76d7f181757b35513f0b926",
	11: "bc9669836d3241a704122e6507d3581bf402f1f4f0264853668d649d4e65a178",
	12: "1b7e3e75da1fdc2d6a0dfd99105eb94eaf6195418f5ba983e305450c8b9dcb82",
	13: "eb32503136752673045f94bf760dcb661d29003a7ef160d923a16f7f1a20d2aa",
	14: "14cefd88d0acade0804123ca8f52a368cd331e52cbaeca6879831c2fdb746cf5",
	15: "fb0dc02394cec1904c91d99a84e5d4f482b5c67d1e748f9f3da0b29c90a7086b",
};

/**
 * Compare each version's entry with its stored fingerprint. Returns one message
 * per version whose entry changed, has no fingerprint, or whose fingerprint has
 * no entry.
 */
export function fingerprintProblems(
	contracts: Readonly<Record<number, BackupFormatContract>>,
	fingerprints: Readonly<Record<number, string>>,
): string[] {
	const problems: string[] = [];
	const versions = new Set(
		[...Object.keys(contracts), ...Object.keys(fingerprints)].map(Number),
	);
	const latest = Math.max(
		...Object.keys(contracts).map(Number),
		...Object.keys(fingerprints).map(Number),
	);
	for (const version of [...versions].sort((a, b) => a - b)) {
		const contract = contracts[version];
		const stored = fingerprints[version];
		if (!contract) {
			problems.push(
				`BACKUP_CONTRACT_FINGERPRINTS has a fingerprint for formatVersion ${version}, but BACKUP_FORMAT_CONTRACTS has no entry for it. Entries never change once merged, so don't remove one.`,
			);
			continue;
		}
		const computed = fingerprintBackupContract(contract);
		if (stored === undefined) {
			problems.push(
				`The frozen contract for formatVersion ${version} has no fingerprint. Add \`${version}: "${computed}"\` to BACKUP_CONTRACT_FINGERPRINTS.`,
			);
		} else if (stored !== computed) {
			problems.push(
				`The frozen contract for formatVersion ${version} changed (fingerprint ${computed}, expected ${stored}). Entries never change once merged, because older backup files keep that shape: revert the edit, and if the backup format needs to change, add a new version instead (${addVersionSteps(latest + 1)}).`,
			);
		}
	}
	return problems;
}
