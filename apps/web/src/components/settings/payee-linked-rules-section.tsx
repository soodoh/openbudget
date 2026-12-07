import { Link } from "@tanstack/react-router";
import { ruleDraft } from "@/components/rules/rule-editor-draft";
import type { PayeeListItem } from "@/lib/contracts/ledger";
import { useTransactionRules } from "@/lib/hooks/use-transaction-rules";
import {
	PAYEE_RULE_LINK_KIND_LABELS,
	payeeRuleLinks,
} from "@/lib/transaction-rule-payee-links";
import { PayeeInspectorSection } from "./payee-inspector-section";

const linkClassName = "text-primary underline-offset-4 hover:underline";

/**
 * The Transaction Rules that reference this Payee, each opening in the rule
 * editor, and a shortcut to a new rule renaming statements to this Payee.
 */
export function PayeeLinkedRulesSection({
	payee,
	readOnly,
}: {
	payee: PayeeListItem;
	readOnly: boolean;
}) {
	const { budgetId } = payee;
	const rules = useTransactionRules(budgetId);
	const links = payeeRuleLinks(rules.data ?? [], payee);
	return (
		<PayeeInspectorSection title="Linked Transaction Rules">
			{rules.isPending ? (
				<p role="status" className="text-sm text-muted-foreground">
					Loading Transaction Rules…
				</p>
			) : rules.isError ? (
				<p role="alert" className="text-sm text-destructive">
					Unable to load Transaction Rules.
				</p>
			) : links.length === 0 ? (
				<p className="text-sm text-muted-foreground">
					No Transaction Rules reference this Payee.
				</p>
			) : (
				<ul className="space-y-1 text-sm">
					{links.map(({ rule, kinds }) => (
						<li key={rule.id} className="flex flex-wrap items-baseline gap-2">
							<Link
								to="/budgets/$budgetId/settings/rules"
								params={{ budgetId }}
								search={{ rule: rule.id }}
								className={linkClassName}
							>
								{rule.name}
							</Link>
							<span className="text-muted-foreground">
								{kinds
									.map((kind) => PAYEE_RULE_LINK_KIND_LABELS[kind])
									.join(" · ")}
							</span>
						</li>
					))}
				</ul>
			)}
			{!readOnly && (
				<Link
					to="/budgets/$budgetId/settings/rules"
					params={{ budgetId }}
					search={{ draft: ruleDraft({ actions: { setPayeeId: payee.id } }) }}
					className={`text-sm ${linkClassName}`}
				>
					+ Add rename rule
				</Link>
			)}
		</PayeeInspectorSection>
	);
}
