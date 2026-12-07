import { foldPayeeName } from "@/lib/contracts/common";
import type { TransactionRuleDto } from "@/lib/contracts/transaction-rules";

export type PayeeRuleLinkKind = "sets" | "matches";

export const PAYEE_RULE_LINK_KIND_LABELS: Record<PayeeRuleLinkKind, string> = {
	sets: "Sets Payee",
	matches: "Matches Payee",
};

export interface PayeeRuleLink {
	rule: TransactionRuleDto;
	kinds: PayeeRuleLinkKind[];
}

/**
 * The rules that reference a Payee, in cascade order: in a Payee `is`/`is not`
 * condition, or in a Set Payee action (by ID, by its name, or on an
 * Auto-Split line).
 */
export function payeeRuleLinks(
	rules: readonly TransactionRuleDto[],
	payee: { id: string; name: string },
): PayeeRuleLink[] {
	const name = foldPayeeName(payee.name);
	return rules.flatMap((rule) => {
		const { actions } = rule;
		const sets =
			actions.setPayeeId === payee.id ||
			(actions.setPayeeName !== undefined &&
				foldPayeeName(actions.setPayeeName) === name) ||
			(actions.classification.type === "autoSplit" &&
				actions.classification.lines.some((line) => line.payeeId === payee.id));
		const matches = rule.conditions.some(
			(condition) =>
				"payeeIds" in condition && condition.payeeIds.includes(payee.id),
		);
		const kinds: PayeeRuleLinkKind[] = [];
		if (sets) kinds.push("sets");
		if (matches) kinds.push("matches");
		return kinds.length ? [{ rule, kinds }] : [];
	});
}
