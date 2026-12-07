import type { PayeeListItem } from "@/lib/contracts/ledger";
import { PayeeInspectorSection } from "./payee-inspector-section";
import {
	formatPayeeUseBreakdown,
	formatPayeeUses,
	PayeeRegisterLink,
} from "./payee-uses";

export function PayeeUsageSection({ payee }: { payee: PayeeListItem }) {
	const { total } = payee.references;
	return (
		<PayeeInspectorSection title="Usage">
			{total === 0 ? (
				<p className="text-sm text-muted-foreground">
					Not used by any transactions or scheduled transactions.
				</p>
			) : (
				<>
					<p className="text-sm">{formatPayeeUseBreakdown(payee.references)}</p>
					<PayeeRegisterLink payee={payee}>
						<span className="text-sm">
							View {formatPayeeUses(total)} in register
						</span>
					</PayeeRegisterLink>
				</>
			)}
		</PayeeInspectorSection>
	);
}
