import { Badge } from "@/components/ui/badge";
import type { PayeeListItem } from "@/lib/contracts/ledger";

/** The System and Hidden pills shown beside a Payee's name. */
export function PayeeBadges({
	payee,
}: {
	payee: Pick<PayeeListItem, "isSystem" | "isHidden">;
}) {
	return (
		<>
			{payee.isSystem && <Badge variant="secondary">System</Badge>}
			{payee.isHidden && <Badge variant="outline">Hidden</Badge>}
		</>
	);
}
