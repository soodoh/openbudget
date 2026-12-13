import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import type { TransactionDto } from "@/lib/contracts/ledger";
import { AttachmentsPanel } from "./attachments-panel";

/** The right-side panel that lists and manages one transaction's Attachments. */
export function AttachmentsSheet({
	budgetId,
	transaction,
	readOnly,
	onClose,
}: {
	budgetId: string;
	transaction: TransactionDto;
	readOnly: boolean;
	onClose: () => void;
}) {
	return (
		<Sheet open onOpenChange={(open) => !open && onClose()}>
			<SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md">
				<SheetHeader>
					<SheetTitle>Attachments</SheetTitle>
					<SheetDescription>
						{transaction.payeeName ?? "No Payee"} · {transaction.date}
					</SheetDescription>
				</SheetHeader>
				<div className="px-4 pb-4">
					<AttachmentsPanel
						budgetId={budgetId}
						transactionId={transaction.id}
						readOnly={readOnly}
					/>
				</div>
			</SheetContent>
		</Sheet>
	);
}
