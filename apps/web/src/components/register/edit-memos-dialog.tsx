import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function EditMemosDialog({
	count,
	readOnly,
	pending,
	onCancel,
	onConfirm,
}: {
	count: number;
	readOnly: boolean;
	pending: boolean;
	onCancel: () => void;
	onConfirm: (memo: string | null) => void;
}) {
	const [memo, setMemo] = useState("");
	const memoId = useId();
	if (readOnly) return null;
	const trimmedMemo = memo.trim();

	return (
		<Dialog open onOpenChange={(open) => !open && !pending && onCancel()}>
			<DialogContent showCloseButton={!pending}>
				<DialogHeader>
					<DialogTitle>Edit Memo</DialogTitle>
					<DialogDescription>
						Replace the memo on {count} selected{" "}
						{count === 1 ? "transaction" : "transactions"}.
					</DialogDescription>
				</DialogHeader>
				<form
					className="grid gap-4"
					onSubmit={(event) => {
						event.preventDefault();
						if (!pending && trimmedMemo) onConfirm(trimmedMemo);
					}}
				>
					<div className="grid gap-2">
						<Label htmlFor={memoId}>Memo</Label>
						<Input
							id={memoId}
							value={memo}
							onChange={(event) => setMemo(event.target.value)}
							disabled={pending}
						/>
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={onCancel}
							disabled={pending}
						>
							Cancel
						</Button>
						<Button
							type="button"
							variant="outline"
							onClick={() => onConfirm(null)}
							disabled={pending}
						>
							Clear Memo
						</Button>
						<Button type="submit" disabled={pending || !trimmedMemo}>
							Save Memo
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
