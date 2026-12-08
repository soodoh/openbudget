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
import {
	allowedSyncModes,
	type BankConnectionDto,
	type BankExternalAccount,
	type LinkBankAccountInput,
} from "@/lib/contracts/bank-sync";
import {
	ACCOUNT_TYPE_LABELS,
	ACCOUNT_TYPES,
	type AccountType,
	SYNC_MODE_LABELS,
	type SyncMode,
} from "@/lib/contracts/common";
import { useAccounts } from "@/lib/hooks/use-accounts";
import { useLinkBankAccounts } from "@/lib/hooks/use-bank-sync";

const selectClass =
	"h-8 w-full rounded-md border border-input bg-background px-2 text-sm disabled:cursor-not-allowed disabled:opacity-60";

type Choice =
	| { kind: "skip" }
	| { kind: "existing"; accountId: string }
	| { kind: "new"; name: string; type: AccountType };

interface Draft {
	choice: Choice;
	syncStartDate: string;
	/** The Owner's pick; null keeps the account type's default. */
	syncMode: SyncMode | null;
}

/**
 * The account mapping wizard (Owner only): for each unlinked external
 * account, Link to Existing or Create New, with its Sync Mode and, when it
 * imports transactions, a Sync Start Date.
 */
export function LinkBankAccountsDialog({
	budgetId,
	connection,
	unlinked,
	linkedAccountIds,
	open,
	onOpenChange,
}: {
	budgetId: string;
	connection: BankConnectionDto;
	unlinked: BankExternalAccount[];
	/** Accounts already linked anywhere; each account links only once. */
	linkedAccountIds: ReadonlySet<string>;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Link accounts from {connection.displayName}</DialogTitle>
					<DialogDescription>
						Choose where each bank account&apos;s transactions go. Imported
						transactions are cleared and wait in the Review Queue.
					</DialogDescription>
				</DialogHeader>
				{open && (
					<LinkForm
						budgetId={budgetId}
						connectionId={connection.id}
						unlinked={unlinked}
						linkedAccountIds={linkedAccountIds}
						onDone={() => onOpenChange(false)}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function LinkForm({
	budgetId,
	connectionId,
	unlinked,
	linkedAccountIds,
	onDone,
}: {
	budgetId: string;
	connectionId: string;
	unlinked: BankExternalAccount[];
	linkedAccountIds: ReadonlySet<string>;
	onDone: () => void;
}) {
	const { data: accounts = [] } = useAccounts(budgetId);
	const link = useLinkBankAccounts(budgetId);
	const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
		Object.fromEntries(
			unlinked.map((account) => [
				account.externalAccountId,
				{ choice: { kind: "skip" }, syncStartDate: "", syncMode: null },
			]),
		),
	);
	const available = accounts.filter(
		(account) => !account.closed && !linkedAccountIds.has(account.id),
	);
	const chosenExisting = new Set(
		Object.values(drafts).flatMap(({ choice }) =>
			choice.kind === "existing" && choice.accountId ? [choice.accountId] : [],
		),
	);

	/** The chosen account's type, once there is one. */
	const typeOf = (choice: Choice): AccountType | undefined =>
		choice.kind === "new"
			? choice.type
			: choice.kind === "existing"
				? accounts.find((account) => account.id === choice.accountId)?.type
				: undefined;
	const syncModeOf = ({ choice, syncMode }: Draft): SyncMode | undefined => {
		const type = typeOf(choice);
		if (!type) return undefined;
		const allowed = allowedSyncModes(type);
		return syncMode && allowed.includes(syncMode) ? syncMode : allowed[0];
	};

	const input: LinkBankAccountInput[] = unlinked.flatMap((external) => {
		const draft = drafts[external.externalAccountId];
		const { choice, syncStartDate } = draft;
		const syncMode = syncModeOf(draft);
		if (choice.kind === "skip" || !syncMode) return [];
		if (choice.kind === "new" && !choice.name.trim()) return [];
		return [
			{
				externalAccountId: external.externalAccountId,
				target:
					choice.kind === "existing"
						? { kind: "existing", accountId: choice.accountId }
						: { kind: "new", name: choice.name.trim(), type: choice.type },
				...(syncStartDate && syncMode !== "balance_only"
					? { syncStartDate }
					: {}),
				syncMode,
			},
		];
	});
	const incomplete = unlinked.some((external) => {
		const { choice } = drafts[external.externalAccountId];
		return (
			(choice.kind === "existing" && !choice.accountId) ||
			(choice.kind === "new" && !choice.name.trim())
		);
	});

	const update = (externalAccountId: string, patch: Partial<Draft>) =>
		setDrafts((current) => ({
			...current,
			[externalAccountId]: { ...current[externalAccountId], ...patch },
		}));

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (input.length === 0 || incomplete) return;
		link.mutate(
			{ connectionId, input: { links: input } },
			{ onSuccess: onDone },
		);
	}

	return (
		<form className="space-y-4" onSubmit={submit}>
			{unlinked.map((external) => {
				const id = external.externalAccountId;
				const { choice, syncStartDate } = drafts[id];
				const name = external.name;
				const type = typeOf(choice);
				const syncMode = syncModeOf(drafts[id]);
				return (
					<fieldset key={id} className="space-y-2 rounded-lg border p-3">
						<legend className="px-1 text-sm font-medium">{name}</legend>
						<select
							aria-label={`How to link ${name}`}
							className={selectClass}
							value={choice.kind}
							onChange={(event) => {
								const kind = event.target.value as Choice["kind"];
								update(id, {
									choice:
										kind === "existing"
											? { kind, accountId: "" }
											: kind === "new"
												? { kind, name, type: "checking" }
												: { kind },
								});
							}}
						>
							<option value="skip">Don&apos;t link</option>
							<option value="existing">Link to Existing</option>
							<option value="new">Create New</option>
						</select>
						{choice.kind === "existing" && (
							<select
								aria-label={`Account for ${name}`}
								className={selectClass}
								value={choice.accountId}
								onChange={(event) =>
									update(id, {
										choice: { kind: "existing", accountId: event.target.value },
									})
								}
							>
								<option value="">Choose an account</option>
								{available.map((account) => (
									<option
										key={account.id}
										value={account.id}
										disabled={
											chosenExisting.has(account.id) &&
											account.id !== choice.accountId
										}
									>
										{account.name}
									</option>
								))}
							</select>
						)}
						{choice.kind === "new" && (
							<div className="grid gap-2 sm:grid-cols-2">
								<Input
									aria-label={`New account name for ${name}`}
									value={choice.name}
									onChange={(event) =>
										update(id, {
											choice: { ...choice, name: event.target.value },
										})
									}
								/>
								<select
									aria-label={`Account type for ${name}`}
									className={selectClass}
									value={choice.type}
									onChange={(event) =>
										update(id, {
											choice: {
												...choice,
												type: event.target.value as AccountType,
											},
										})
									}
								>
									{ACCOUNT_TYPES.map((type) => (
										<option key={type} value={type}>
											{ACCOUNT_TYPE_LABELS[type]}
										</option>
									))}
								</select>
							</div>
						)}
						{type && syncMode && (
							<div className="space-y-1">
								<select
									aria-label={`Sync Mode for ${name}`}
									className={selectClass}
									value={syncMode}
									disabled={allowedSyncModes(type).length === 1}
									onChange={(event) =>
										update(id, { syncMode: event.target.value as SyncMode })
									}
								>
									{allowedSyncModes(type).map((mode) => (
										<option key={mode} value={mode}>
											{SYNC_MODE_LABELS[mode]}
										</option>
									))}
								</select>
								<p className="text-xs text-muted-foreground">
									{syncMode === "balance_only"
										? "Follows the bank's balance with one Balance Sync Adjustment a day. No transactions are imported."
										: allowedSyncModes(type).length === 1
											? "Budget Accounts always import transactions."
											: "Imports transactions and keeps the bank's balance."}
								</p>
							</div>
						)}
						{choice.kind !== "skip" && syncMode !== "balance_only" && (
							<div className="space-y-1">
								<Input
									type="date"
									aria-label={`Sync Start Date for ${name}`}
									value={syncStartDate}
									onChange={(event) =>
										update(id, { syncStartDate: event.target.value })
									}
								/>
								<p className="text-xs text-muted-foreground">
									{choice.kind === "existing"
										? "Leave blank to start the day after the account's latest transaction. The Starting Balance is not changed."
										: "Leave blank to import the last 90 days. The Starting Balance is set so the cleared balance matches the bank's."}
								</p>
							</div>
						)}
					</fieldset>
				);
			})}
			{link.error && (
				<p role="alert" className="text-sm text-destructive">
					{link.error.message}
				</p>
			)}
			<DialogFooter showCloseButton>
				<Button
					type="submit"
					disabled={input.length === 0 || incomplete || link.isPending}
				>
					{link.isPending ? "Importing…" : "Link and Import"}
				</Button>
			</DialogFooter>
		</form>
	);
}
