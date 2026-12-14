import type { PayeeListItem } from "@/lib/contracts/ledger";
import { PayeeInspectorSection } from "./payee-inspector-section";
import {
	formatPayeeUseBreakdown,
	formatPayeeUses,
	PayeeRegisterLink,
	payeeLedgerUseCount,
} from "./payee-uses";

export function PayeeUsageSection({ payee }: { payee: PayeeListItem }) {
	const { total } = payee.references;
	const ledgerUses = payeeLedgerUseCount(payee.references);
	return (
		<PayeeInspectorSection title="Usage">
			{total === 0 ? (
				<p className="text-sm text-muted-foreground">
					Not used by any transactions, scheduled transactions, or Transaction
					Rules.
				</p>
			) : (
				<>
					<p className="text-sm">{formatPayeeUseBreakdown(payee.references)}</p>
					{ledgerUses > 0 && (
						<PayeeRegisterLink payee={payee}>
							<span className="text-sm">
								View {formatPayeeUses(ledgerUses)} in register
							</span>
						</PayeeRegisterLink>
					)}
				</>
			)}
		</PayeeInspectorSection>
	);
}
