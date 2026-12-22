import { and, eq } from "drizzle-orm";
import { payee } from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import {
	RULE_TEXT_MAX_LENGTH,
	type RuleCondition,
	TRANSACTION_RULE_NAME_MAX_LENGTH,
} from "@/lib/contracts/transaction-rules";
import type { DbExecutor } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";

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

/**
 * Matches the statements that contain the merged-away Payee's name; a very
 * long name matches by its first part.
 */
function statementCondition(sourceName: string): RuleCondition {
	return {
		field: "originalStatement",
		enabled: true,
		operator: "contains",
		value: sourceName.slice(0, RULE_TEXT_MAX_LENGTH),
	};
}

/**
 * Adds one rule per merged-away Payee at the top of the cascade, renaming its
 * statements to the survivor. Runs inside the merge transaction.
 */
export function createRenamePayeeRules(
	tx: DbExecutor,
	{
		budgetId,
		survivorId,
		sourceNames,
		actorRole,
	}: {
		budgetId: string;
		survivorId: string;
		/** Names of the merged-away Payees, in the order their rules should run. */
		sourceNames: readonly string[];
		actorRole: BudgetRole;
	},
): void {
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
