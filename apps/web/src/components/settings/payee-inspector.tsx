import { useId } from "react";
import type { PayeeListItem, PayeeSummary } from "@/lib/contracts/ledger";
import { PayeeAutoCategorizationSection } from "./payee-auto-categorization-section";
import { PayeeBadges } from "./payee-badges";
import { PayeeHideSection } from "./payee-hide-section";
import { PayeeLinkedRulesSection } from "./payee-linked-rules-section";
import { PayeeRenameSection } from "./payee-rename-section";
import { PayeeUsageSection } from "./payee-usage-section";

/**
 * Per-Payee details. Each concern is its own section component (see
 * `PayeeInspectorSection`), rendered as siblings below; add new ones (such as
 * Linked Transaction Rules) the same way. Sections receive `readOnly` and must
 * hide their mutation controls when it is set.
 */
export function PayeeInspector({
	payee,
	readOnly,
	onMerged,
}: {
	payee: PayeeListItem;
	readOnly: boolean;
	/** Called after this Payee is merged into another (rename collision). */
	onMerged?: (survivor: PayeeSummary) => void;
}) {
	const headingId = useId();
	return (
		<section
			aria-labelledby={headingId}
			className="space-y-4 rounded-lg border bg-card p-4"
		>
			<div className="flex flex-wrap items-center gap-2">
				<h2 id={headingId} className="text-lg font-semibold break-words">
					{payee.name}
				</h2>
				<PayeeBadges payee={payee} />
			</div>
			<PayeeUsageSection payee={payee} />
			<PayeeRenameSection
				key={payee.id}
				payee={payee}
				readOnly={readOnly}
				onMerged={onMerged}
			/>
			<PayeeAutoCategorizationSection
				key={`auto-category-${payee.id}`}
				payee={payee}
				readOnly={readOnly}
			/>
			<PayeeHideSection
				key={`hide-${payee.id}`}
				payee={payee}
				readOnly={readOnly}
			/>
			<PayeeLinkedRulesSection payee={payee} readOnly={readOnly} />
		</section>
	);
}
