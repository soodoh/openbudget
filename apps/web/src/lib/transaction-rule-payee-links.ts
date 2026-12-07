import { foldPayeeName } from "@/lib/contracts/common";
import type { TransactionRuleDto } from "@/lib/contracts/transaction-rules";
import { listRuleReferences } from "@/lib/transaction-rule-references";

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
		const sites = new Set(
			listRuleReferences(rule)
				.filter((ref) => ref.kind === "payee" && ref.id === payee.id)
				.map((ref) => ref.site),
		);
		const sets =
			sites.has("action") ||
			sites.has("splitLine") ||
			(rule.actions.setPayeeName !== undefined &&
				foldPayeeName(rule.actions.setPayeeName) === name);
		const kinds: PayeeRuleLinkKind[] = [];
		if (sets) kinds.push("sets");
		if (sites.has("condition")) kinds.push("matches");
		return kinds.length ? [{ rule, kinds }] : [];
	});
}
