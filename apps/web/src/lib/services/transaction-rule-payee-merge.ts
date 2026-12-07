import { and, eq } from "drizzle-orm";
import { payee, transactionRule } from "@/db/schema";
import { foldPayeeName } from "@/lib/contracts/common";
import {
	RULE_TEXT_MAX_LENGTH,
	type RuleActions,
	type RuleCondition,
	TRANSACTION_RULE_NAME_MAX_LENGTH,
} from "@/lib/contracts/transaction-rules";
import type {
	PayeeMergedContext,
	PayeeMergeHooks,
} from "@/lib/services/payee-merge";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";

interface MergedPayees {
	sourceIds: ReadonlySet<string>;
	/** Folded source names, matched against a rule's Set Payee by name. */
	sourceNames: ReadonlySet<string>;
	survivorId: string;
}

function repointIds(ids: string[], merged: MergedPayees) {
	if (!ids.some((id) => merged.sourceIds.has(id))) return ids;
	return [
		...new Set(
			ids.map((id) => (merged.sourceIds.has(id) ? merged.survivorId : id)),
		),
	];
}

function repointConditions(
	conditions: RuleCondition[],
	merged: MergedPayees,
): RuleCondition[] {
	return conditions.map((condition) =>
		"payeeIds" in condition
			? { ...condition, payeeIds: repointIds(condition.payeeIds, merged) }
			: condition,
	);
}

function repointActions(actions: RuleActions, merged: MergedPayees) {
	const next: RuleActions = { ...actions };
	if (next.setPayeeId && merged.sourceIds.has(next.setPayeeId)) {
		next.setPayeeId = merged.survivorId;
	}
	if (
		next.setPayeeName !== undefined &&
		merged.sourceNames.has(foldPayeeName(next.setPayeeName))
	) {
		delete next.setPayeeName;
		next.setPayeeId = merged.survivorId;
	}
	if (next.classification.type === "autoSplit") {
		next.classification = {
			...next.classification,
			lines: next.classification.lines.map((line) =>
				line.payeeId && merged.sourceIds.has(line.payeeId)
					? { ...line, payeeId: merged.survivorId }
					: line,
			),
		};
	}
	return next;
}

/** Points every Payee reference in the Budget's rules from the sources to the survivor. */
function repointRules({
	tx,
	budgetId,
	survivorId,
	sourceIds,
	sourceNames,
}: PayeeMergedContext) {
	const merged: MergedPayees = {
		sourceIds: new Set(sourceIds),
		sourceNames: new Set(sourceNames.map(foldPayeeName)),
		survivorId,
	};
	const rows = tx
		.select()
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, budgetId))
		.all();
	for (const rule of rows) {
		const conditions = repointConditions(rule.conditions, merged);
		const actions = repointActions(rule.actions, merged);
		if (
			JSON.stringify({ conditions, actions }) ===
			JSON.stringify({ conditions: rule.conditions, actions: rule.actions })
		) {
			continue;
		}
		tx.update(transactionRule)
			.set({ conditions, actions, updatedAt: new Date() })
			.where(eq(transactionRule.id, rule.id))
			.run();
	}
}

function clip(text: string, length: number) {
	return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

/** "Rename <source> to <survivor>", shortening the source name to fit. */
function renameRuleName(sourceName: string, survivorName: string) {
	const suffix = ` to ${survivorName}`;
	const room =
		TRANSACTION_RULE_NAME_MAX_LENGTH - "Rename ".length - suffix.length;
	return clip(
		`Rename ${clip(sourceName, Math.max(room, 1))}${suffix}`,
		TRANSACTION_RULE_NAME_MAX_LENGTH,
	);
}

/** Matches the statements the source Payee was named after; very long names match by prefix. */
function statementCondition(sourceName: string): RuleCondition {
	return sourceName.length > RULE_TEXT_MAX_LENGTH
		? {
				field: "originalStatement",
				enabled: true,
				operator: "starts_with",
				value: sourceName.slice(0, RULE_TEXT_MAX_LENGTH),
			}
		: {
				field: "originalStatement",
				enabled: true,
				operator: "equals",
				value: sourceName,
			};
}

/** Adds one rule per source at the top of the cascade renaming its statements to the survivor. */
function createRenameRules({
	tx,
	budgetId,
	survivorId,
	sourceNames,
	actorRole,
}: PayeeMergedContext) {
	const survivor = tx
		.select({ name: payee.name })
		.from(payee)
		.where(and(eq(payee.budgetId, budgetId), eq(payee.id, survivorId)))
		.get();
	const rules = new TransactionRuleService(tx);
	sourceNames.forEach((sourceName, position) => {
		rules.create(
			budgetId,
			{
				name: renameRuleName(sourceName, survivor?.name ?? ""),
				position,
				conditions: [statementCondition(sourceName)],
				actions: { setPayeeId: survivorId },
			},
			actorRole,
		);
	});
}

/**
 * Keeps Transaction Rules in step with a Payee merge. Rules that referenced a
 * merged-away Payee now reference the survivor. When the merge dialog's
 * "Create Rename Payee rule" box is ticked, a rule at the top of the cascade
 * renames each merged-away Payee's statements to the survivor.
 */
export const transactionRulePayeeMergeHooks: PayeeMergeHooks = {
	onMerged(context) {
		repointRules(context);
		if (context.createRenameRule) createRenameRules(context);
	},
};
