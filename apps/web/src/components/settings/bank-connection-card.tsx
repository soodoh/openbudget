import { AlertTriangle, Landmark, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import type {
	BankAccountLinkDto,
	BankConnectionDto,
	BankExternalAccount,
	BankSyncPermissions,
} from "@/lib/contracts/bank-sync";
import {
	BANK_CONNECTION_STATUS_LABELS,
	BANK_SYNC_PROVIDER_LABELS,
	BANK_SYNC_REPLACE_CREDENTIALS_LABELS,
	TELLER_DISCONNECT_QUOTA_WARNING,
	type TellerEnvironment,
} from "@/lib/contracts/common";
import { fromMinorUnits } from "@/lib/currency";
import { useFormatAmount } from "@/lib/hide-amounts";
import {
	useCreatePlaidLinkToken,
	useCreateReconnectSession,
	useDisconnectBank,
	useReconnectBank,
	useRefreshBankConnection,
} from "@/lib/hooks/use-bank-sync";
import {
	BankAccountLinkStatus,
	LinkAccountsButton,
	LinkSyncMode,
} from "./bank-account-links";
import {
	ConnectionSchedule,
	SyncAccountButton,
	SyncNowButton,
	type SyncNowController,
	SyncNowMessage,
	useSyncNow,
} from "./bank-connection-sync";
import { BankSyncWarnings } from "./bank-sync-warnings";
import { PlaidConnectDialog } from "./plaid-connect-dialog";
import { openPlaidLink, openTellerConnect } from "./provider-widgets";
import { SetupTokenDialog } from "./setup-token-dialog";
import { TellerConnectDialog } from "./teller-connect-dialog";

/**
 * Health card for one Bank Connection: status, Reconnect banner, the accounts
 * the provider reports, and provider messages. Later tickets add sections
 * (account mapping, Sync Now, schedule) as child components.
 */
export function BankConnectionCard({
	budgetId,
	connection,
	permissions,
	links,
}: {
	budgetId: string;
	connection: BankConnectionDto;
	permissions: BankSyncPermissions;
	/** Every link in the Budget; this card shows its own connection's. */
	links: BankAccountLinkDto[];
}) {
	const ownLinks = links.filter(
		(link) => link.bankConnectionId === connection.id,
	);
	const refresh = useRefreshBankConnection(budgetId);
	const sync = useSyncNow(budgetId, connection.id);
	const provider = BANK_SYNC_PROVIDER_LABELS[connection.provider];

	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex flex-wrap items-center gap-2">
					<h2 className="flex items-center gap-2">
						<Landmark aria-hidden="true" className="size-4" />
						{connection.displayName}
					</h2>
					<Badge
						variant={
							connection.status === "active" ? "secondary" : "destructive"
						}
					>
						{BANK_CONNECTION_STATUS_LABELS[connection.status]}
					</Badge>
				</CardTitle>
				<CardDescription>{provider} Bank Connection</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<ConnectionProblem
					budgetId={budgetId}
					connection={connection}
					permissions={permissions}
				/>
				<ConnectionSchedule
					budgetId={budgetId}
					connection={connection}
					canConfigure={permissions.canConfigure}
					hasLinks={ownLinks.length > 0}
				/>
				<ExternalAccounts
					budgetId={budgetId}
					accounts={connection.externalAccounts}
					links={ownLinks}
					sync={permissions.canSync ? sync : null}
					canConfigure={permissions.canConfigure}
				/>
				<BankSyncWarnings
					links={ownLinks}
					accounts={connection.externalAccounts}
				/>
				{connection.providerErrors.length > 0 && (
					<section className="space-y-1.5">
						<h3 className="text-sm font-medium">Messages from {provider}</h3>
						<ul className="space-y-1 text-sm text-muted-foreground">
							{connection.providerErrors.map((error) => (
								<li
									key={`${error.code}:${error.externalAccountId ?? ""}:${error.message}`}
									className="flex gap-2"
								>
									<AlertTriangle
										aria-hidden="true"
										className="mt-0.5 size-3.5 shrink-0"
									/>
									{error.message}
								</li>
							))}
						</ul>
					</section>
				)}
				{refresh.error && (
					<p className="text-sm text-destructive">{refresh.error.message}</p>
				)}
				{(permissions.canSync || permissions.canConfigure) && (
					<div className="flex flex-wrap gap-2">
						{permissions.canConfigure && (
							<LinkAccountsButton
								budgetId={budgetId}
								connection={connection}
								links={links}
							/>
						)}
						{permissions.canSync && ownLinks.length > 0 && (
							<SyncNowButton sync={sync} />
						)}
						{permissions.canSync && (
							<Button
								type="button"
								variant="outline"
								disabled={refresh.isPending}
								onClick={() => refresh.mutate(connection.id)}
							>
								<RefreshCw aria-hidden="true" />
								{refresh.isPending ? "Checking…" : "Check Connection"}
							</Button>
						)}
						{permissions.canConfigure && (
							<DisconnectButton budgetId={budgetId} connection={connection} />
						)}
						<SyncNowMessage sync={sync} />
					</div>
				)}
			</CardContent>
		</Card>
	);
}

function ConnectionProblem({
	budgetId,
	connection,
	permissions,
}: {
	budgetId: string;
	connection: BankConnectionDto;
	permissions: BankSyncPermissions;
}) {
	const reconnect = useReconnectBank(budgetId);
	const createSession = useCreateReconnectSession(budgetId);
	const createPlaidToken = useCreatePlaidLinkToken(budgetId);
	const [open, setOpen] = useState(false);
	const [tellerDefaults, setTellerDefaults] = useState<{
		applicationId: string;
		environment: TellerEnvironment;
		enrollmentId?: string;
	} | null>(null);
	const [reconnectError, setReconnectError] = useState<string | null>(null);
	const [launchingUpdate, setLaunchingUpdate] = useState(false);

	const replaceCredentialsLabel =
		BANK_SYNC_REPLACE_CREDENTIALS_LABELS[connection.provider];

	async function openReplaceCredentialsDialog() {
		setReconnectError(null);
		if (connection.provider === "teller") {
			setLaunchingUpdate(true);
			try {
				const session = await createSession.mutateAsync(connection.id);
				if (session.provider === "teller") {
					setTellerDefaults({
						applicationId: session.applicationId ?? "",
						environment: session.environment,
						enrollmentId: session.enrollmentId,
					});
				}
			} catch {
				setTellerDefaults((prev) => prev);
			} finally {
				setLaunchingUpdate(false);
			}
		}
		setOpen(true);
	}

	async function startReconnect() {
		if (connection.provider === "simplefin") {
			setOpen(true);
			return;
		}
		setLaunchingUpdate(true);
		setReconnectError(null);
		try {
			const session = await createSession.mutateAsync(connection.id);
			if (session.provider === "plaid") {
				const linked = await openPlaidLink(session.linkToken);
				if (linked) {
					await reconnect.mutateAsync({ connectionId: connection.id });
				}
			} else {
				setTellerDefaults({
					applicationId: session.applicationId ?? "",
					environment: session.environment,
					enrollmentId: session.enrollmentId,
				});
				if (session.applicationId) {
					const enrolled = await openTellerConnect({
						applicationId: session.applicationId,
						environment: session.environment,
						enrollmentId: session.enrollmentId,
					});
					if (enrolled) {
						await reconnect.mutateAsync({
							connectionId: connection.id,
							setupToken: JSON.stringify({
								accessToken: enrolled.accessToken,
								enrollmentId: enrolled.enrollmentId,
							}),
						});
					}
				} else {
					setOpen(true);
				}
			}
		} catch (cause) {
			setReconnectError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setLaunchingUpdate(false);
		}
	}

	if (connection.status === "reconnect_required") {
		return (
			<Alert variant="destructive">
				<AlertTriangle aria-hidden="true" />
				<AlertTitle>Reconnect required</AlertTitle>
				<AlertDescription className="space-y-2">
					<p>{connection.lastError}</p>
					{reconnectError && <p>{reconnectError}</p>}
					{permissions.canConfigure ? (
						<>
							<div className="flex flex-wrap gap-2">
								<Button
									type="button"
									size="sm"
									disabled={launchingUpdate || reconnect.isPending}
									onClick={() => void startReconnect()}
								>
									{launchingUpdate ? "Opening…" : "Reconnect"}
								</Button>
								{replaceCredentialsLabel && (
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={launchingUpdate || reconnect.isPending}
										onClick={() => void openReplaceCredentialsDialog()}
									>
										{replaceCredentialsLabel}
									</Button>
								)}
							</div>
							{connection.provider === "simplefin" && (
								<SetupTokenDialog
									open={open}
									onOpenChange={setOpen}
									title={`Reconnect ${connection.displayName}`}
									submitLabel="Reconnect"
									onSubmit={(setupToken) =>
										reconnect.mutateAsync({
											connectionId: connection.id,
											setupToken,
										})
									}
								/>
							)}
							{connection.provider === "teller" && (
								<TellerConnectDialog
									open={open}
									onOpenChange={setOpen}
									title={`Reconnect ${connection.displayName}`}
									initialApplicationId={tellerDefaults?.applicationId ?? ""}
									initialEnvironment={
										tellerDefaults?.environment ?? "development"
									}
									enrollmentId={tellerDefaults?.enrollmentId}
									onSubmit={(setupToken) =>
										reconnect.mutateAsync({
											connectionId: connection.id,
											setupToken,
										})
									}
								/>
							)}
							{connection.provider === "plaid" && (
								<PlaidConnectDialog
									open={open}
									onOpenChange={setOpen}
									title={`Reconnect ${connection.displayName}`}
									onCreateLinkToken={(input) =>
										createPlaidToken.mutateAsync(input)
									}
									onSubmit={(setupToken) =>
										reconnect.mutateAsync({
											connectionId: connection.id,
											setupToken,
										})
									}
								/>
							)}
						</>
					) : (
						<p>Ask the budget Owner to reconnect.</p>
					)}
				</AlertDescription>
			</Alert>
		);
	}
	if (connection.status === "error" && connection.lastError) {
		return (
			<Alert variant="destructive">
				<AlertTriangle aria-hidden="true" />
				<AlertTitle>Connection problem</AlertTitle>
				<AlertDescription>{connection.lastError}</AlertDescription>
			</Alert>
		);
	}
	return null;
}

function ExternalAccounts({
	budgetId,
	accounts,
	links,
	sync,
	canConfigure,
}: {
	budgetId: string;
	accounts: BankExternalAccount[];
	/** Owner only: change a linked account's Sync Mode. */
	canConfigure: boolean;
	links: BankAccountLinkDto[];
	/** Per-account Sync Now, for members who may sync. */
	sync: SyncNowController | null;
}) {
	const formatAmount = useFormatAmount();
	const format = (account: BankExternalAccount) => {
		try {
			return formatAmount(account.balance, account.currency);
		} catch {
			// Custom (non-ISO) currencies cannot be formatted by Intl.
			return `${fromMinorUnits(account.balance, account.currency)} ${account.currency}`;
		}
	};
	if (accounts.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				The provider has not reported any accounts yet.
			</p>
		);
	}
	return (
		<section className="space-y-1.5">
			<h3 className="text-sm font-medium">Accounts at this connection</h3>
			<ul className="divide-y rounded-lg border text-sm">
				{accounts.map((account) => {
					const link = links.find(
						(entry) => entry.externalAccountId === account.externalAccountId,
					);
					return (
						<li
							key={account.externalAccountId}
							className="flex items-center justify-between gap-3 px-3 py-2"
						>
							<div>
								<p className="font-medium">{account.name}</p>
								{account.institution && (
									<p className="text-xs text-muted-foreground">
										{account.institution}
									</p>
								)}
								<BankAccountLinkStatus link={link} />
								{link && (
									<LinkSyncMode
										budgetId={budgetId}
										link={link}
										externalName={account.name}
										canConfigure={canConfigure}
									/>
								)}
							</div>
							<div className="flex items-center gap-1">
								<span className="tabular-nums">{format(account)}</span>
								{sync && link && <SyncAccountButton sync={sync} link={link} />}
							</div>
						</li>
					);
				})}
			</ul>
		</section>
	);
}

function DisconnectButton({
	budgetId,
	connection,
}: {
	budgetId: string;
	connection: BankConnectionDto;
}) {
	const disconnect = useDisconnectBank(budgetId);
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button type="button" variant="outline" onClick={() => setOpen(true)}>
				Disconnect
			</Button>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Disconnect {connection.displayName}?</DialogTitle>
						<DialogDescription>
							OpenBudget stops syncing from this Bank Connection and forgets its
							saved credentials. Transactions already imported stay in your
							accounts.
						</DialogDescription>
					</DialogHeader>
					{connection.provider === "teller" && (
						<Alert variant="destructive">
							<AlertTriangle aria-hidden="true" />
							<AlertTitle>Teller enrollment quota warning</AlertTitle>
							<AlertDescription>
								{TELLER_DISCONNECT_QUOTA_WARNING}
							</AlertDescription>
						</Alert>
					)}
					{disconnect.error && (
						<p role="alert" className="text-sm text-destructive">
							{disconnect.error.message}
						</p>
					)}
					<DialogFooter showCloseButton>
						<Button
							type="button"
							variant="destructive"
							disabled={disconnect.isPending}
							onClick={() =>
								disconnect.mutate(connection.id, {
									onSuccess: () => setOpen(false),
								})
							}
						>
							Disconnect
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
