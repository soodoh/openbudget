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
import { tellerPemPairRefusal } from "@/lib/contracts/bank-sync";
import {
	BANK_SYNC_CONNECT_LABELS,
	TELLER_DISCONNECT_QUOTA_WARNING,
	TELLER_ENVIRONMENT_LABELS,
	TELLER_ENVIRONMENTS,
	type TellerEnvironment,
} from "@/lib/contracts/common";
import { openTellerConnect } from "./provider-widgets";

/**
 * Owner wizard for Teller (mTLS): collects Application ID, environment, and
 * PEM client certificate + private key (via file upload or paste), launches
 * Teller Connect, and submits the enrollment payload to the vault.
 */
export function TellerConnectDialog({
	open,
	onOpenChange,
	title = BANK_SYNC_CONNECT_LABELS.teller,
	submitLabel = "Launch Teller Connect",
	initialApplicationId = "",
	initialEnvironment = "development",
	enrollmentId,
	onSubmit,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title?: string;
	submitLabel?: string;
	initialApplicationId?: string;
	initialEnvironment?: TellerEnvironment;
	/** Set when repairing an existing enrollment with a new mTLS certificate/key. */
	enrollmentId?: string;
	onSubmit: (setupPayload: string) => Promise<unknown>;
}) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>
						Upload or paste the mTLS PEM client certificate and private key from
						your Teller Dashboard, then launch Teller Connect to enroll your US
						bank or credit card.
					</DialogDescription>
				</DialogHeader>
				{open && (
					<TellerConnectForm
						submitLabel={submitLabel}
						initialApplicationId={initialApplicationId}
						initialEnvironment={initialEnvironment}
						enrollmentId={enrollmentId}
						onSubmit={onSubmit}
						onDone={() => onOpenChange(false)}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function TellerConnectForm({
	submitLabel,
	initialApplicationId,
	initialEnvironment,
	enrollmentId,
	onSubmit,
	onDone,
}: {
	submitLabel: string;
	initialApplicationId: string;
	initialEnvironment: TellerEnvironment;
	enrollmentId?: string;
	onSubmit: (setupPayload: string) => Promise<unknown>;
	onDone: () => void;
}) {
	const [applicationId, setApplicationId] = useState(initialApplicationId);
	const [environment, setEnvironment] =
		useState<TellerEnvironment>(initialEnvironment);
	const [certificate, setCertificate] = useState("");
	const [privateKey, setPrivateKey] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);

	async function loadPemFile(
		event: React.ChangeEvent<HTMLInputElement>,
		setter: (text: string) => void,
	) {
		const file = event.target.files?.[0];
		if (!file) return;
		try {
			setter((await file.text()).trim());
			setError(null);
		} catch {
			setError("Could not read the selected PEM file.");
		}
	}

	async function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		const appId = applicationId.trim();
		const cert = certificate.trim();
		const key = privateKey.trim();
		if (!appId || !cert || !key) return;
		const pemRefusal = tellerPemPairRefusal(cert, key);
		if (pemRefusal) {
			setError(pemRefusal);
			return;
		}
		setPending(true);
		setError(null);
		try {
			const enrolled = await openTellerConnect({
				applicationId: appId,
				environment,
				enrollmentId,
			});
			if (!enrolled) {
				setPending(false);
				return;
			}
			await onSubmit(
				JSON.stringify({
					applicationId: appId,
					environment,
					certificate: cert,
					privateKey: key,
					accessToken: enrolled.accessToken,
					enrollmentId: enrolled.enrollmentId,
					institutionName: enrolled.institutionName,
				}),
			);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
			setPending(false);
			return;
		}
		onDone();
	}

	const ready = Boolean(
		applicationId.trim() && certificate.trim() && privateKey.trim(),
	);

	return (
		<form className="space-y-4" onSubmit={submit}>
			<div className="grid gap-3 sm:grid-cols-2">
				<div className="space-y-1.5">
					<Label htmlFor="teller-application-id">Application ID</Label>
					<Input
						id="teller-application-id"
						placeholder="app_..."
						value={applicationId}
						onChange={(event) => setApplicationId(event.target.value)}
						autoComplete="off"
						spellCheck={false}
						required
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="teller-environment">Environment</Label>
					<select
						id="teller-environment"
						className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
						value={environment}
						onChange={(event) =>
							setEnvironment(event.target.value as TellerEnvironment)
						}
					>
						{TELLER_ENVIRONMENTS.map((env) => (
							<option key={env} value={env}>
								{TELLER_ENVIRONMENT_LABELS[env]}
							</option>
						))}
					</select>
				</div>
			</div>

			<div className="space-y-1.5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<Label htmlFor="teller-certificate">Client Certificate (PEM)</Label>
					<Label
						htmlFor="teller-certificate-file"
						className="cursor-pointer text-xs text-muted-foreground underline hover:text-foreground"
					>
						Upload certificate file
					</Label>
					<input
						id="teller-certificate-file"
						type="file"
						accept=".pem,.crt,.cer,text/plain"
						className="sr-only"
						onChange={(event) => void loadPemFile(event, setCertificate)}
					/>
				</div>
				<textarea
					id="teller-certificate"
					className="min-h-20 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
					placeholder="-----BEGIN CERTIFICATE-----"
					value={certificate}
					onChange={(event) => setCertificate(event.target.value)}
					autoComplete="off"
					spellCheck={false}
					required
				/>
			</div>

			<div className="space-y-1.5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<Label htmlFor="teller-private-key">Private Key (PEM)</Label>
					<Label
						htmlFor="teller-private-key-file"
						className="cursor-pointer text-xs text-muted-foreground underline hover:text-foreground"
					>
						Upload private key file
					</Label>
					<input
						id="teller-private-key-file"
						type="file"
						accept=".pem,.key,text/plain"
						className="sr-only"
						onChange={(event) => void loadPemFile(event, setPrivateKey)}
					/>
				</div>
				<textarea
					id="teller-private-key"
					className="min-h-20 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
					placeholder="-----BEGIN PRIVATE KEY-----"
					value={privateKey}
					onChange={(event) => setPrivateKey(event.target.value)}
					autoComplete="off"
					spellCheck={false}
					required
				/>
			</div>

			<p className="text-xs text-muted-foreground">
				Note: {TELLER_DISCONNECT_QUOTA_WARNING}. Your PEM certificate and
				private key are encrypted in the vault and never stored in plaintext.
			</p>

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
