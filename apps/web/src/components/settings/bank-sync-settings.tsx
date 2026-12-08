import { Link } from "@tanstack/react-router";
import { ChevronLeft, KeyRound, Landmark } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import type {
	BankSyncPermissions,
	BankSyncStatus,
} from "@/lib/contracts/bank-sync";
import { useBankSyncOverview } from "@/lib/hooks/use-bank-sync";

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
				<BankConnectionsEmptyState permissions={overview.permissions} />
			) : (
				<BankSyncSetupNotice status={overview.status} />
			)}
		</div>
	);
}

function BankSyncSetupNotice({
	status,
}: {
	status: Extract<BankSyncStatus, { enabled: false }>;
}) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2 className="flex items-center gap-2">
						<KeyRound aria-hidden="true" className="size-4" />
						Bank Sync is not set up
					</h2>
				</CardTitle>
				<CardDescription>{status.message}</CardDescription>
			</CardHeader>
			<CardContent className="space-y-3 text-sm">
				<p>
					Bank Sync encrypts bank credentials with a dedicated key that only the
					server administrator can set:
				</p>
				<ol className="list-decimal space-y-2 pl-5">
					<li>
						Generate a key: <code>openssl rand -base64 32</code>
					</li>
					<li>
						Add it to the server environment:{" "}
						<code>OPENBUDGET_ENCRYPTION_KEY=&lt;your key&gt;</code>
					</li>
					<li>Restart OpenBudget.</li>
				</ol>
				<p className="text-muted-foreground">
					Keep the key backed up. Saved bank credentials cannot be opened
					without it. To rotate it, move the old key to{" "}
					<code>OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS</code> and set the new one.
				</p>
			</CardContent>
		</Card>
	);
}

function BankConnectionsEmptyState({
	permissions,
}: {
	permissions: BankSyncPermissions;
}) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>Bank Connections</h2>
				</CardTitle>
			</CardHeader>
			<CardContent className="flex flex-col items-center gap-3 py-6 text-center">
				<Landmark aria-hidden="true" className="size-8 text-muted-foreground" />
				<p className="font-medium">No bank connections yet</p>
				{permissions.canConfigure ? (
					<Button type="button">Connect SimpleFIN</Button>
				) : (
					<p className="text-sm text-muted-foreground">
						Only the budget Owner can connect banks.
					</p>
				)}
			</CardContent>
		</Card>
	);
}
