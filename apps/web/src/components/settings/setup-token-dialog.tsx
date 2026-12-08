import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

/** Collects a SimpleFIN Setup Token for Connect and Reconnect. */
export function SetupTokenDialog({
	open,
	onOpenChange,
	title,
	submitLabel,
	onSubmit,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	submitLabel: string;
	/** Rejects with an Error whose message is shown in the dialog. */
	onSubmit: (setupToken: string) => Promise<unknown>;
}) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>
						Create a Setup Token in your SimpleFIN bridge (for example SimpleFIN
						Bridge or a self-hosted SimpleFIN server) and paste it here. Each
						token works once.
					</DialogDescription>
				</DialogHeader>
				{open && (
					<SetupTokenForm
						submitLabel={submitLabel}
						onSubmit={onSubmit}
						onDone={() => onOpenChange(false)}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function SetupTokenForm({
	submitLabel,
	onSubmit,
	onDone,
}: {
	submitLabel: string;
	onSubmit: (setupToken: string) => Promise<unknown>;
	onDone: () => void;
}) {
	const [token, setToken] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);

	async function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		const setupToken = token.trim();
		if (!setupToken) return;
		setPending(true);
		setError(null);
		try {
			await onSubmit(setupToken);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
			setPending(false);
			return;
		}
		onDone();
	}

	return (
		<form className="space-y-4" onSubmit={submit}>
			<div className="space-y-1.5">
				<Label htmlFor="simplefin-setup-token">Setup Token</Label>
				<textarea
					id="simplefin-setup-token"
					className="min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
					value={token}
					onChange={(event) => setToken(event.target.value)}
					autoComplete="off"
					spellCheck={false}
					required
				/>
			</div>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
			<DialogFooter showCloseButton>
				<Button type="submit" disabled={!token.trim() || pending}>
					{pending ? "Connecting…" : submitLabel}
				</Button>
			</DialogFooter>
		</form>
	);
}
