import { z } from "zod";
import {
	AUTO_SPLIT_MODES,
	RULE_AMOUNT_COMPARISONS,
	RULE_AMOUNT_DIRECTIONS,
	RULE_CONTAINS_OPERATORS,
	RULE_MEMBERSHIP_OPERATORS,
	RULE_MEMO_MODES,
	RULE_TAG_OPERATORS,
	RULE_TEXT_OPERATORS,
} from "./common";

export const TRANSACTION_RULE_NAME_MAX_LENGTH = 100;
const RULE_TEXT_MAX_LENGTH = 200;

const id = z.string().min(1);
const ids = z.array(id).min(1);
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
			operator: z.literal("between"),
			min: magnitude,
			max: magnitude,
		})
		.refine((value) => value.min <= value.max, {
			message: "Amount between needs a minimum no larger than its maximum",
		}),
]);

/**
 * One IF criterion. Payee `is`/`is_not` compare Payee IDs (stable across
 * renames and repointed by Payee merges); Payee `contains` compares its name.
 */
export const ruleConditionSchema = z.union([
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
		payeeIds: ids,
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
		accountIds: ids,
	}),
	z.object({
		field: z.literal("category"),
		enabled,
		operator: z.enum(RULE_MEMBERSHIP_OPERATORS),
		categoryIds: ids,
	}),
	z.object({
		field: z.literal("category"),
		enabled,
		operator: z.literal("is_uncategorized"),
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
		operator: z.literal("is_empty"),
	}),
	z.object({
		field: z.literal("tags"),
		enabled,
		operator: z.enum(RULE_TAG_OPERATORS),
		tagIds: ids,
	}),
	// Schema hook for Member attribution (v0.6); the rules API rejects it.
	z.object({
		field: z.literal("memberAttribution"),
		enabled,
		operator: z.enum(RULE_MEMBERSHIP_OPERATORS),
		userIds: ids,
	}),
]);
export type RuleCondition = z.infer<typeof ruleConditionSchema>;

/**
 * One Auto-Split line (#131). A `percent` share is in basis points
 * (10000 = 100%) so allocation stays in integer math.
 */
export const autoSplitLineSchema = z.object({
	categoryId: id,
	payeeId: id.nullable().default(null),
	memo: z.string().trim().max(RULE_TEXT_MAX_LENGTH).nullable().default(null),
	tagIds: z.array(id).default([]),
	share: z.discriminatedUnion("type", [
		z.object({ type: z.literal("fixed"), amount: magnitude }),
		z.object({
			type: z.literal("percent"),
			basisPoints: z.number().int().min(0).max(10000),
		}),
	]),
});
export type AutoSplitLine = z.infer<typeof autoSplitLineSchema>;

/** The mutually exclusive ways a rule can classify a row. */
export const ruleClassificationSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("unchanged") }),
	z.object({ type: z.literal("setCategory"), categoryId: id }),
	z.object({ type: z.literal("convertToTransfer"), targetAccountId: id }),
	z.object({
		type: z.literal("autoSplit"),
		mode: z.enum(AUTO_SPLIT_MODES),
		lines: z.array(autoSplitLineSchema).min(2),
	}),
]);
export type RuleClassification = z.infer<typeof ruleClassificationSchema>;

export const ruleActionsSchema = z
	.object({
		setPayeeId: id.optional(),
		setPayeeName: z.string().trim().min(1).max(RULE_TEXT_MAX_LENGTH).optional(),
		classification: ruleClassificationSchema.default({ type: "unchanged" }),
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
		// Schema hooks: Forecast goal link (v0.5) and Member attribution (v0.6).
		// The rules API rejects them until those specs land.
		linkGoalId: id.optional(),
		setMemberAttribution: z.object({ userId: id.nullable() }).optional(),
	})
	.refine(
		(actions) =>
			actions.setPayeeId === undefined || actions.setPayeeName === undefined,
		{ message: "Set the Payee by ID or by name, not both" },
	);
export type RuleActions = z.infer<typeof ruleActionsSchema>;
export type RuleActionsInput = z.input<typeof ruleActionsSchema>;
export type RuleConditionInput = z.input<typeof ruleConditionSchema>;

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

export const createTransactionRuleInput = z.object({
	name: ruleName,
	enabled: z.boolean().default(true),
	stopProcessing: z.boolean().default(false),
	conditions: z.array(ruleConditionSchema).min(1),
	actions: ruleActionsSchema,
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

export const reorderTransactionRulesInput = z.object({
	orderedIds: z.array(id),
});
export type ReorderTransactionRulesInput = z.infer<
	typeof reorderTransactionRulesInput
>;
