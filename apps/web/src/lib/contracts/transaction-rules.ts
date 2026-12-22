import { z } from "zod";
import {
	AUTO_SPLIT_MODES,
	ENTRY_KINDS,
	type EntryKind,
	GOAL_LINK_KINDS,
	type GoalLinkKind,
	type ReviewStatus,
	RULE_AMOUNT_COMPARISONS,
	RULE_AMOUNT_DIRECTIONS,
	RULE_AMOUNT_RANGE_OPERATORS,
	RULE_CATEGORY_STATE_OPERATORS,
	RULE_CONTAINS_OPERATORS,
	RULE_MEMBERSHIP_OPERATORS,
	RULE_MEMO_MODES,
	RULE_MEMO_STATE_OPERATORS,
	RULE_TAG_OPERATORS,
	RULE_TEXT_OPERATORS,
	type RuleFallbackSkipReason,
	type RuleGuard,
	type RuleTraceStatus,
} from "./common";
import type { GoalLinkFields } from "./goals";

export const TRANSACTION_RULE_NAME_MAX_LENGTH = 100;
export const RULE_TEXT_MAX_LENGTH = 200;

const id = z.string().min(1);
const ids = z.array(id).min(1);
const storedIds = z.array(id);
const needle = z.string().trim().min(1).max(RULE_TEXT_MAX_LENGTH);
/** Positive minor units; the amount condition's direction carries the sign. */
const magnitude = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** Every condition can be switched off without deleting it. */
const enabled = z.boolean().default(true);

const amountCondition = z.discriminatedUnion("operator", [
	z.object({
		field: z.literal("amount"),
		enabled,
		direction: z.enum(RULE_AMOUNT_DIRECTIONS),
		operator: z.enum(RULE_AMOUNT_COMPARISONS),
		amount: magnitude,
	}),
	z
		.object({
			field: z.literal("amount"),
			enabled,
			direction: z.enum(RULE_AMOUNT_DIRECTIONS),
			operator: z.enum(RULE_AMOUNT_RANGE_OPERATORS),
			min: magnitude,
			max: magnitude,
		})
		.refine((value) => value.min <= value.max, {
			message: "Amount between needs a minimum no larger than its maximum",
		}),
]);

function buildRuleConditionSchema(idList: typeof ids | typeof storedIds) {
	return z.union([
		z.object({
			field: z.literal("originalStatement"),
			enabled,
			operator: z.enum(RULE_TEXT_OPERATORS),
			value: needle,
		}),
		z.object({
			field: z.literal("payee"),
			enabled,
			operator: z.enum(RULE_MEMBERSHIP_OPERATORS),
			payeeIds: idList,
		}),
		z.object({
			field: z.literal("payee"),
			enabled,
			operator: z.enum(RULE_CONTAINS_OPERATORS),
			value: needle,
		}),
		amountCondition,
		z.object({
			field: z.literal("account"),
			enabled,
			operator: z.enum(RULE_MEMBERSHIP_OPERATORS),
			accountIds: idList,
		}),
		z.object({
			field: z.literal("category"),
			enabled,
			operator: z.enum(RULE_MEMBERSHIP_OPERATORS),
			categoryIds: idList,
		}),
		z.object({
			field: z.literal("category"),
			enabled,
			operator: z.enum(RULE_CATEGORY_STATE_OPERATORS),
		}),
		z.object({
			field: z.literal("memo"),
			enabled,
			operator: z.enum(RULE_CONTAINS_OPERATORS),
			value: needle,
		}),
		z.object({
			field: z.literal("memo"),
			enabled,
			operator: z.enum(RULE_MEMO_STATE_OPERATORS),
		}),
		z.object({
			field: z.literal("tags"),
			enabled,
			operator: z.enum(RULE_TAG_OPERATORS),
			tagIds: idList,
		}),
		// `userIds` are members of the Budget; the row's Member Attribution is one of them.
		z.object({
			field: z.literal("memberAttribution"),
			enabled,
			operator: z.enum(RULE_MEMBERSHIP_OPERATORS),
			userIds: idList,
		}),
	]);
}

/**
 * One IF criterion (strict authoring schema). Payee `is`/`is_not` compare Payee
 * IDs (stable across renames and repointed by Payee merges); Payee `contains`
 * compares its name.
 */
export const ruleConditionSchema = buildRuleConditionSchema(ids);
/**
 * Persisted/stored IF criterion schema: permits empty ID lists on list criteria
 * when a disabled+warned rule holds unresolved references.
 */
export const storedRuleConditionSchema = buildRuleConditionSchema(storedIds);
export type RuleCondition = z.infer<typeof ruleConditionSchema>;

function buildAutoSplitLineSchema(categoryIdSchema: z.ZodString) {
	return z.object({
		categoryId: categoryIdSchema,
		payeeId: id.nullable().default(null),
		memo: z.string().trim().max(RULE_TEXT_MAX_LENGTH).nullable().default(null),
		tagIds: z.array(id).default([]),
		/** `null` sets the split line to Shared; omitted inherits the row's Member Attribution. */
		attributedUserId: id.nullable().optional(),
		share: z.discriminatedUnion("type", [
			z.object({ type: z.literal("fixed"), amount: magnitude }),
			z.object({
				type: z.literal("percent"),
				basisPoints: z.number().int().min(0).max(10000),
			}),
		]),
	});
}

/**
 * One Auto-Split line (#131). A `percent` share is in basis points
 * (10000 = 100%) so allocation stays in integer math.
 */
export const autoSplitLineSchema = buildAutoSplitLineSchema(id);
/**
 * Persisted/stored Auto-Split line schema: permits `categoryId: ""` when a
 * disabled+warned rule holds an unresolved split line Category.
 */
export const storedAutoSplitLineSchema = buildAutoSplitLineSchema(z.string());
export type AutoSplitLine = z.infer<typeof autoSplitLineSchema>;

function buildRuleClassificationSchema(
	lineSchema: typeof autoSplitLineSchema | typeof storedAutoSplitLineSchema,
) {
	return z.discriminatedUnion("type", [
		z.object({ type: z.literal("unchanged") }),
		z.strictObject({ type: z.literal("setCategory"), categoryId: id }),
		z.strictObject({
			type: z.literal("convertToTransfer"),
			targetAccountId: id,
		}),
		z.object({
			type: z.literal("autoSplit"),
			mode: z.enum(AUTO_SPLIT_MODES),
			lines: z.array(lineSchema).min(2),
		}),
	]);
}

/**
 * The mutually exclusive ways a rule can classify a row. Set Category and
 * Convert to Transfer are strict, so a rule mixing their fields is rejected
 * instead of having the extra one silently dropped.
 */
export const ruleClassificationSchema =
	buildRuleClassificationSchema(autoSplitLineSchema);
export const storedRuleClassificationSchema = buildRuleClassificationSchema(
	storedAutoSplitLineSchema,
);
export type RuleClassification = z.infer<typeof ruleClassificationSchema>;

function buildRuleActionsSchema(
	classificationSchema:
		| typeof ruleClassificationSchema
		| typeof storedRuleClassificationSchema,
) {
	return z
		.object({
			setPayeeId: id.optional(),
			setPayeeName: z
				.string()
				.trim()
				.min(1)
				.max(RULE_TEXT_MAX_LENGTH)
				.optional(),
			classification: classificationSchema.default({ type: "unchanged" }),
			addTagIds: z.array(id).default([]),
			removeTagIds: z.array(id).default([]),
			setMemo: z
				.object({
					mode: z.enum(RULE_MEMO_MODES),
					text: z.string().trim().min(1).max(RULE_TEXT_MAX_LENGTH),
				})
				.optional(),
			setHidden: z.boolean().optional(),
			setReviewStatus: z
				.discriminatedUnion("status", [
					z.object({
						status: z.literal("needs_review"),
						/** `null` means Anyone. */
						reviewerId: id.nullable().default(null),
					}),
					z.object({ status: z.literal("reviewed") }),
				])
				.optional(),
			/** Link to Goal (Forecast Mode only): the Goal and how to link to it. */
			linkGoalId: id.optional(),
			goalLinkKind: z.enum(GOAL_LINK_KINDS).optional(),
			/** `userId: null` sets Member Attribution to Shared. */
			setMemberAttribution: z.object({ userId: id.nullable() }).optional(),
		})
		.refine(
			(actions) =>
				actions.setPayeeId === undefined || actions.setPayeeName === undefined,
			{ message: "Set the Payee by ID or by name, not both" },
		)
		.refine(
			(actions) =>
				(actions.linkGoalId === undefined) ===
				(actions.goalLinkKind === undefined),
			{ message: "Provide linkGoalId and goalLinkKind together" },
		);
}

export const ruleActionsSchema = buildRuleActionsSchema(
	ruleClassificationSchema,
);
export const storedRuleActionsSchema = buildRuleActionsSchema(
	storedRuleClassificationSchema,
);
export type RuleActions = z.infer<typeof ruleActionsSchema>;
export type RuleActionsInput = z.input<typeof ruleActionsSchema>;
export type RuleConditionInput = z.input<typeof ruleConditionSchema>;

/**
 * Whether a rule holds any explicit unresolved blank reference slot: an empty
 * ID list on a list criterion or a blank `categoryId: ""` on an Auto-Split line.
 * Shared by services, validation, and Migration Import.
 */
export function hasUnresolvedRuleReferences(rule: {
	conditions: readonly RuleCondition[];
	actions: RuleActions;
}): boolean {
	for (const condition of rule.conditions) {
		if ("payeeIds" in condition && condition.payeeIds.length === 0) return true;
		if ("accountIds" in condition && condition.accountIds.length === 0)
			return true;
		if ("categoryIds" in condition && condition.categoryIds.length === 0)
			return true;
		if ("tagIds" in condition && condition.tagIds.length === 0) return true;
		if ("userIds" in condition && condition.userIds.length === 0) return true;
	}
	if (
		rule.actions.classification.type === "autoSplit" &&
		rule.actions.classification.lines.some((line) => line.categoryId === "")
	) {
		return true;
	}
	return false;
}

/**
 * Whether a saved Transaction Rule must be fixed and saved before it can be
 * enabled or applied: it is disabled with a warning or holds unresolved blank
 * reference slots.
 */
export function ruleRequiresRepair(rule: {
	enabled: boolean;
	hasWarning: boolean;
	conditions: readonly RuleCondition[];
	actions: RuleActions;
}): boolean {
	return (
		(!rule.enabled && rule.hasWarning) || hasUnresolvedRuleReferences(rule)
	);
}

/** What the cascade needs from a stored Transaction Rule. */
export interface TransactionRuleDefinition {
	id: string;
	name: string;
	priority: number;
	enabled: boolean;
	stopProcessing: boolean;
	conditions: RuleCondition[];
	actions: RuleActions;
}

export interface TransactionRuleDto extends TransactionRuleDefinition {
	budgetId: string;
	hasWarning: boolean;
	warningMessage: string | null;
	createdAt: string;
	updatedAt: string;
}

const ruleName = z.string().trim().min(1).max(TRANSACTION_RULE_NAME_MAX_LENGTH);

/** 0-based index in the cascade; 0 is priority #1. */
const cascadePosition = z.number().int().nonnegative();

const ruleFields = {
	name: ruleName,
	enabled: z.boolean().default(true),
	stopProcessing: z.boolean().default(false),
	conditions: z.array(ruleConditionSchema).min(1),
	actions: ruleActionsSchema,
};

export const createTransactionRuleInput = z.object({
	...ruleFields,
	/** Where to insert the rule; it goes to the bottom when omitted. */
	position: cascadePosition.optional(),
});
export type CreateTransactionRuleInput = z.input<
	typeof createTransactionRuleInput
>;

export const updateTransactionRuleInput = z.object({
	name: ruleName.optional(),
	enabled: z.boolean().optional(),
	stopProcessing: z.boolean().optional(),
	conditions: z.array(ruleConditionSchema).min(1).optional(),
	actions: ruleActionsSchema.optional(),
});
export type UpdateTransactionRuleInput = z.input<
	typeof updateTransactionRuleInput
>;

/** Strict authoring schema for the combined IF/THEN logic of a rule. */
export const authoringRuleLogicSchema = z.object({
	conditions: z.array(ruleConditionSchema).min(1),
	actions: ruleActionsSchema,
});

/**
 * Stored/persisted Transaction Rule schema used by Budget Backup and Migration
 * Import: permits unresolved blank slots only when `enabled === false` and
 * `hasWarning === true`.
 */
export const storedTransactionRuleSchema = z
	.object({
		name: ruleName,
		enabled: z.boolean().default(true),
		stopProcessing: z.boolean().default(false),
		conditions: z.array(storedRuleConditionSchema).min(1),
		actions: storedRuleActionsSchema,
		hasWarning: z.boolean().default(false),
		warningMessage: z.string().nullable().default(null),
	})
	.refine(
		(rule) =>
			!hasUnresolvedRuleReferences(rule) || (!rule.enabled && rule.hasWarning),
		{
			message:
				"Transaction Rules with unresolved references must be disabled and flagged with a warning",
		},
	);

export const reorderTransactionRulesInput = z.object({
	orderedIds: z.array(id),
});
export type ReorderTransactionRulesInput = z.infer<
	typeof reorderTransactionRulesInput
>;

/**
 * A rule being edited, before it is valid enough to save. The editor and
 * links that open it pre-filled (Quick Rule, Payee settings) use this shape.
 */
export const transactionRuleDraftSchema = z.object({
	name: z.string().max(TRANSACTION_RULE_NAME_MAX_LENGTH).default(""),
	enabled: z.boolean().default(true),
	stopProcessing: z.boolean().default(false),
	conditions: z.array(ruleConditionSchema).default([]),
	actions: ruleActionsSchema.default({
		classification: { type: "unchanged" },
		addTagIds: [],
		removeTagIds: [],
	}),
});
export type TransactionRuleDraft = z.output<typeof transactionRuleDraftSchema>;

/**
 * Dry-runs a draft at `position` in the full cascade. With `ruleId`, the draft
 * stands in for that saved rule instead of being added.
 */
export const previewTransactionRuleInput = z.object({
	ruleId: id.nullable().default(null),
	rule: z.object(ruleFields),
	position: cascadePosition,
});
export type PreviewTransactionRuleInput = z.input<
	typeof previewTransactionRuleInput
>;

/**
 * The parts of a row a preview card shows, before or after the cascade. A row
 * an Auto-Split rule split holds its Goal links on `splitLines`.
 */
export interface RulePreviewSnapshot extends GoalLinkFields {
	accountId: string;
	amount: number;
	payeeName: string | null;
	categoryId: string | null;
	isSplit: boolean;
	transferAccountId: string | null;
	memo: string | null;
	tagIds: string[];
	isHidden: boolean;
	reviewStatus: ReviewStatus;
	reviewerId: string | null;
	/** Member Attribution: a member's user ID, or null for Shared. */
	attributedUserId?: string | null;
	/** Only on an After snapshot whose row an Auto-Split rule split. */
	splitLines?: RulePreviewSplitLine[];
}

/** One line an Auto-Split rule would give the row. */
export interface RulePreviewSplitLine extends GoalLinkFields {
	categoryId: string;
	payeeName: string | null;
	memo: string | null;
	tagIds: string[];
	/** Per-split Member Attribution override (`null` = Shared), omitted when inherited. */
	attributedUserId?: string | null;
	/** Signed like the row. */
	amount: number;
	/** Rounding leftover added to this line (shown as `+1¢`), else 0. */
	residual: number;
}

/** A rule that matched the row, as a `#2` or `#2 ⛔ STOP` pill. */
export interface RulePreviewFiredRule {
	/** `null` for a new rule that is not saved yet. */
	ruleId: string | null;
	ruleName: string;
	/** 1-based cascade position. */
	order: number;
	/** Whether this is the rule being edited. */
	isDraft: boolean;
	/** Whether its stop gate ended the cascade. */
	stopped: boolean;
	/** What the rule left alone on this row; absent when it left nothing. */
	guards?: RuleGuard[];
}

/**
 * The other side of a row Convert to Transfer turns into a transfer: an
 * existing row it links, or a counterpart it creates.
 */
export type TransferCounterpartPlan =
	| { action: "link"; transactionId: string; date: string }
	| { action: "create" };

/** One existing ledger row the draft matches, Before → After. */
export interface TransactionRulePreviewRow {
	transactionId: string;
	date: string;
	originalStatement: string | null;
	reconciled: boolean;
	/** The row was split before the cascade, so category changes skip it. */
	alreadySplit: boolean;
	before: RulePreviewSnapshot;
	after: RulePreviewSnapshot;
	firedRules: RulePreviewFiredRule[];
	/** Set when the rules convert the row into a transfer. */
	transferCounterpart: TransferCounterpartPlan | null;
}

export interface TransactionRulePreview {
	/** Every matched row; `rows` may hold only the newest of them. */
	total: number;
	rows: TransactionRulePreviewRow[];
}

/**
 * Which rules a retroactive apply runs: one saved rule on its own, or the
 * full cascade of enabled rules when `ruleId` is null (Run All).
 */
export const previewTransactionRuleApplyInput = z.object({
	ruleId: id.nullable().default(null),
});
export type PreviewTransactionRuleApplyInput = z.input<
	typeof previewTransactionRuleApplyInput
>;

/** What a retroactive apply would do, shown in its confirmation dialog. */
export interface TransactionRuleApplyPreview {
	ruleId: string | null;
	/** Unreconciled rows the apply changes. */
	willUpdate: number;
	/** Reconciled rows the rules would change; skipped unless opted in. */
	reconciledMatched: number;
	/** Split rows whose Category or Split the rules leave alone. */
	alreadySplitGuarded: number;
	/** Fingerprint of the previewed rows; apply rejects the batch if it moved. */
	previewVersion: string;
}

export const applyTransactionRulesInput =
	previewTransactionRuleApplyInput.extend({
		includeReconciled: z.boolean().default(false),
		previewVersion: z.string().min(1),
	});
export type ApplyTransactionRulesInput = z.input<
	typeof applyTransactionRulesInput
>;

export interface TransactionRuleApplyResult {
	/** Pass to Undo; null when nothing changed and no batch was kept. */
	batchId: string | null;
	updatedCount: number;
	/** When Undo stops being available, unless a newer apply replaces it. */
	expiresAt: string | null;
}

export const undoTransactionRuleApplyInput = z.object({ batchId: id });
export type UndoTransactionRuleApplyInput = z.input<
	typeof undoTransactionRuleApplyInput
>;

export interface TransactionRuleUndoResult {
	restoredCount: number;
}

/** A split line as a retroactive apply found it, for Undo. */
export interface RuleApplySplitState {
	id: string;
	categoryId: string | null;
	payeeId: string | null;
	transferTransactionId: string | null;
	amount: number;
	memo: string | null;
	/** Absent in snapshots saved before Member Attribution. */
	attributedUserId?: string | null;
	/** Present only on a line linked to a Goal. */
	goalId?: string;
	goalLinkKind?: GoalLinkKind;
	tagIds: string[];
}

/** Everything Undo restores about a ledger row. */
export interface RuleApplyRowState {
	id: string;
	accountId: string;
	date: string;
	amount: number;
	payeeId: string | null;
	categoryId: string | null;
	memo: string | null;
	cleared: boolean;
	reconciled: boolean;
	transferTransactionId: string | null;
	reviewStatus: ReviewStatus;
	reviewerId: string | null;
	reviewNote: string | null;
	/** Absent in snapshots saved before Member Attribution. */
	attributedUserId?: string | null;
	/** Present only on a row linked to a Goal. */
	goalId?: string;
	goalLinkKind?: GoalLinkKind;
	isHidden: boolean;
	tagIds: string[];
	splits: RuleApplySplitState[];
}

/**
 * The server's record of the latest retroactive apply, for Undo. `rows` hold
 * every row the batch changed (including linked transfer counterparts) as it
 * was before; `createdTransactionIds` are rows the batch inserted. Each entry
 * keeps the fingerprint of its post-apply state so Undo can refuse when any
 * of them changed since.
 */
export interface RuleApplyBatchSnapshot {
	rows: { before: RuleApplyRowState; afterVersion: string }[];
	createdTransactions: { id: string; afterVersion: string }[];
}

/**
 * A made-up transaction for Transaction X-Ray's Custom Sandbox. The Payee is a
 * name, matched to the Budget's Payees the way an import would.
 */
export const xraySandboxTransactionSchema = z.object({
	originalStatement: z.string().trim().max(RULE_TEXT_MAX_LENGTH).nullable(),
	payeeName: z.string().trim().max(RULE_TEXT_MAX_LENGTH).nullable(),
	/** Signed minor units; negative is an outflow. */
	amount: z
		.number()
		.int()
		.min(-Number.MAX_SAFE_INTEGER)
		.max(Number.MAX_SAFE_INTEGER),
	accountId: id,
	categoryId: id.nullable(),
	memo: z.string().trim().max(RULE_TEXT_MAX_LENGTH).nullable(),
	tagIds: z.array(id),
	reconciled: z.boolean(),
	alreadySplit: z.boolean(),
	entryKind: z.enum(ENTRY_KINDS),
});
export type XRaySandboxTransaction = z.infer<
	typeof xraySandboxTransactionSchema
>;

/** Explain a real ledger row, or a Custom Sandbox one, through the cascade. */
export const transactionXRayInput = z.discriminatedUnion("source", [
	z.object({ source: z.literal("transaction"), transactionId: id }),
	z.object({
		source: z.literal("sandbox"),
		transaction: xraySandboxTransactionSchema,
	}),
]);
export type TransactionXRayInput = z.input<typeof transactionXRayInput>;

/** One rule's step in an X-Ray trace, #1 to #N. */
export interface TransactionXRayStep {
	ruleId: string;
	ruleName: string;
	/** 1-based cascade position. */
	order: number;
	status: RuleTraceStatus;
	/** On `halted` steps: the stop gate that ended the cascade. */
	haltedByRuleName: string | null;
	haltedByOrder: number | null;
	/** Safety guards a matched rule hit, e.g. an already-split row. */
	guards: RuleGuard[];
	/** On `condition_not_met` steps: 1-based position of the failing condition. */
	failedCondition: number | null;
}

/** The terminal Payee Auto-Category step. */
export type TransactionXRayFallback =
	| { status: "applied"; payeeName: string; categoryId: string }
	| { status: "skipped"; reason: RuleFallbackSkipReason };

/** How the cascade treats one transaction, Before → After, step by step. */
export interface TransactionXRay {
	/** `null` for a Custom Sandbox transaction. */
	transactionId: string | null;
	date: string | null;
	originalStatement: string | null;
	reconciled: boolean;
	alreadySplit: boolean;
	entryKind: EntryKind;
	before: RulePreviewSnapshot;
	after: RulePreviewSnapshot;
	steps: TransactionXRayStep[];
	fallback: TransactionXRayFallback;
}
