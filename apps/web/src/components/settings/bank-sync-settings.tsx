import { Link } from "@tanstack/react-router";
import { ChevronLeft, Landmark } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { BankSyncOverview } from "@/lib/contracts/bank-sync";
import {
	BANK_SYNC_CONNECT_LABELS,
	BANK_SYNC_PROVIDERS,
	type BankSyncProviderId,
} from "@/lib/contracts/common";
import {
	useBankSyncOverview,
	useConnectBank,
	useCreatePlaidLinkToken,
} from "@/lib/hooks/use-bank-sync";
import { BankConnectionCard } from "./bank-connection-card";
import { PlaidConnectDialog } from "./plaid-connect-dialog";
import { SetupTokenDialog } from "./setup-token-dialog";
import { TellerConnectDialog } from "./teller-connect-dialog";
import { VaultSetupNotice } from "./vault-setup-notice";

export function BankSyncSettings({ budgetId }: { budgetId: string }) {
	const { data: overview, isPending, isError } = useBankSyncOverview(budgetId);

	return (
		<div className="mx-auto max-w-4xl space-y-5">
			<div className="space-y-1">
				<Link
					to="/budgets/$budgetId/settings"
					params={{ budgetId }}
					className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
				>
					<ChevronLeft aria-hidden="true" className="size-4" />
					Budget Settings
				</Link>
				<h1 className="text-2xl font-semibold">Bank Sync</h1>
				<p className="text-sm text-muted-foreground">
					Connect banks to import balances and transactions into this budget
					automatically.
				</p>
			</div>
			{isPending ? (
				<p role="status">Loading Bank Sync…</p>
			) : isError || !overview ? (
				<p role="alert" className="text-destructive">
					Unable to load Bank Sync.
				</p>
			) : overview.status.enabled ? (
				<BankConnections budgetId={budgetId} overview={overview} />
			) : (
				<VaultSetupNotice
					title="Bank Sync is not set up"
					message={overview.status.message}
					purpose="Bank Sync encrypts bank credentials with a dedicated key that only the server administrator can set:"
					secrets="Saved bank credentials"
				/>
			)}
		</div>
	);
}

function BankConnections({
	budgetId,
	overview,
}: {
	budgetId: string;
	overview: BankSyncOverview;
}) {
	const { connections, permissions } = overview;
	return (
		<div className="space-y-4">
			{connections.length === 0 ? (
				<Card>
					<CardHeader>
						<CardTitle>
							<h2>Bank Connections</h2>
						</CardTitle>
					</CardHeader>
					<CardContent className="flex flex-col items-center gap-3 py-6 text-center">
						<Landmark
							aria-hidden="true"
							className="size-8 text-muted-foreground"
						/>
						<p className="font-medium">No bank connections yet</p>
						{permissions.canConfigure ? (
							<ConnectProviderButtons budgetId={budgetId} />
						) : (
							<p className="text-sm text-muted-foreground">
								Only the budget Owner can connect banks.
							</p>
						)}
					</CardContent>
				</Card>
			) : (
				<>
					{permissions.canConfigure && (
						<div className="flex flex-wrap justify-end gap-2">
							<ConnectProviderButtons budgetId={budgetId} />
						</div>
					)}
					{connections.map((connection) => (
						<BankConnectionCard
							key={connection.id}
							budgetId={budgetId}
							connection={connection}
							permissions={permissions}
							links={overview.links}
						/>
					))}
				</>
			)}
		</div>
	);
}

function ConnectProviderButtons({ budgetId }: { budgetId: string }) {
	const connect = useConnectBank(budgetId);
	const createPlaidToken = useCreatePlaidLinkToken(budgetId);
	const [activeDialog, setActiveDialog] = useState<BankSyncProviderId | null>(
		null,
	);

	return (
		<>
			<div className="flex flex-wrap justify-center gap-2">
				{BANK_SYNC_PROVIDERS.map((provider, index) => (
					<Button
						key={provider}
						type="button"
						variant={index === 0 ? "default" : "outline"}
						onClick={() => setActiveDialog(provider)}
					>
						{BANK_SYNC_CONNECT_LABELS[provider]}
					</Button>
				))}
			</div>
			<SetupTokenDialog
				open={activeDialog === "simplefin"}
				onOpenChange={(open) => {
					if (!open) setActiveDialog(null);
				}}
				title={BANK_SYNC_CONNECT_LABELS.simplefin}
				submitLabel="Connect"
				onSubmit={(setupToken) =>
					connect.mutateAsync({ provider: "simplefin", setupToken })
				}
			/>
			<TellerConnectDialog
				open={activeDialog === "teller"}
				onOpenChange={(open) => {
					if (!open) setActiveDialog(null);
				}}
				onSubmit={(setupToken) =>
					connect.mutateAsync({ provider: "teller", setupToken })
				}
			/>
			<PlaidConnectDialog
				open={activeDialog === "plaid"}
				onOpenChange={(open) => {
					if (!open) setActiveDialog(null);
				}}
				onCreateLinkToken={(input) => createPlaidToken.mutateAsync(input)}
				onSubmit={(setupToken) =>
					connect.mutateAsync({ provider: "plaid", setupToken })
				}
			/>
		</>
	);
}
