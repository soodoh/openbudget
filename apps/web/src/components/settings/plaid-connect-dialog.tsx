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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
	CreatePlaidLinkTokenInput,
	PlaidLinkTokenDto,
} from "@/lib/contracts/bank-sync";
import {
	BANK_SYNC_CONNECT_LABELS,
	PLAID_ENVIRONMENT_LABELS,
	PLAID_ENVIRONMENTS,
	type PlaidEnvironment,
} from "@/lib/contracts/common";
import { openPlaidLink } from "./provider-widgets";

/**
 * Owner wizard for BYO Plaid: collects user-supplied `client_id`, `secret`,
 * and environment (`sandbox` / `production`), requests a server-created Plaid
 * Link token, opens Plaid Link, and seals the exchanged Item credentials.
 */
export function PlaidConnectDialog({
	open,
	onOpenChange,
	title = BANK_SYNC_CONNECT_LABELS.plaid,
	submitLabel = "Launch Plaid Link",
	onCreateLinkToken,
	onSubmit,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title?: string;
	submitLabel?: string;
	onCreateLinkToken: (
		input: CreatePlaidLinkTokenInput,
	) => Promise<PlaidLinkTokenDto>;
	onSubmit: (setupPayload: string) => Promise<unknown>;
}) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>
						Enter your own Plaid API keys from the Plaid Dashboard (Sandbox or
						Trial / Pay-as-you-go Production). Keys are encrypted in your local
						vault — no centralized proxy is used.
					</DialogDescription>
				</DialogHeader>
				{open && (
					<PlaidConnectForm
						submitLabel={submitLabel}
						onCreateLinkToken={onCreateLinkToken}
						onSubmit={onSubmit}
						onDone={() => onOpenChange(false)}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function PlaidConnectForm({
	submitLabel,
	onCreateLinkToken,
	onSubmit,
	onDone,
}: {
	submitLabel: string;
	onCreateLinkToken: (
		input: CreatePlaidLinkTokenInput,
	) => Promise<PlaidLinkTokenDto>;
	onSubmit: (setupPayload: string) => Promise<unknown>;
	onDone: () => void;
}) {
	const [clientId, setClientId] = useState("");
	const [secret, setSecret] = useState("");
	const [environment, setEnvironment] = useState<PlaidEnvironment>("sandbox");
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);

	async function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		const trimmedClientId = clientId.trim();
		const trimmedSecret = secret.trim();
		if (!trimmedClientId || !trimmedSecret) return;
		setPending(true);
		setError(null);
		try {
			const { linkToken } = await onCreateLinkToken({
				clientId: trimmedClientId,
				secret: trimmedSecret,
				environment,
			});
			const linked = await openPlaidLink(linkToken);
			if (!linked) {
				setPending(false);
				return;
			}
			await onSubmit(
				JSON.stringify({
					clientId: trimmedClientId,
					secret: trimmedSecret,
					environment,
					publicToken: linked.publicToken,
					institutionName: linked.institutionName,
				}),
			);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
			setPending(false);
			return;
		}
		onDone();
	}

	const ready = Boolean(clientId.trim() && secret.trim());

	return (
		<form className="space-y-4" onSubmit={submit}>
			<div className="space-y-1.5">
				<Label htmlFor="plaid-client-id">Client ID</Label>
				<Input
					id="plaid-client-id"
					value={clientId}
					onChange={(event) => setClientId(event.target.value)}
					autoComplete="off"
					spellCheck={false}
					required
				/>
			</div>

			<div className="space-y-1.5">
				<Label htmlFor="plaid-secret">Secret</Label>
				<Input
					id="plaid-secret"
					type="password"
					value={secret}
					onChange={(event) => setSecret(event.target.value)}
					autoComplete="off"
					spellCheck={false}
					required
				/>
			</div>

			<div className="space-y-1.5">
				<Label htmlFor="plaid-environment">Environment</Label>
				<select
					id="plaid-environment"
					className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
					value={environment}
					onChange={(event) =>
						setEnvironment(event.target.value as PlaidEnvironment)
					}
				>
					{PLAID_ENVIRONMENTS.map((env) => (
						<option key={env} value={env}>
							{PLAID_ENVIRONMENT_LABELS[env]}
						</option>
					))}
				</select>
			</div>

			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}

			<DialogFooter showCloseButton>
				<Button type="submit" disabled={!ready || pending}>
					{pending ? "Connecting…" : submitLabel}
				</Button>
			</DialogFooter>
		</form>
	);
}
