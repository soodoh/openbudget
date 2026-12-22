import { Clock, RefreshCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	type BankAccountLinkDto,
	type BankConnectionDto,
	SYNC_INTERVAL_LABELS,
	SYNC_INTERVAL_OPTIONS,
	type SyncIntervalMinutes,
} from "@/lib/contracts/bank-sync";
import { retryAfterSeconds } from "@/lib/hooks/use-accounts";
import {
	useSyncBankConnection,
	useUpdateBankConnectionSchedule,
} from "@/lib/hooks/use-bank-sync";

/** "Dec 1, 2025, 12:00 PM", for sync times. */
export const syncTimestamp = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

const intervalLabel = (minutes: number) =>
	SYNC_INTERVAL_LABELS[minutes as SyncIntervalMinutes] ??
	`Every ${minutes} minutes`;

/**
 * Sync Now for one connection and its linked accounts. They share one
 * cooldown, so a refusal disables every Sync Now of the connection until the
 * server's `Retry-After` passes.
 */
export function useSyncNow(
	budgetId: string,
	connectionId: string,
	startedMessage = "Sync started. New transactions appear when it finishes.",
) {
	const sync = useSyncBankConnection(budgetId);
	const [blocked, setBlocked] = useState(false);
	const wait = retryAfterSeconds(sync.error);
	useEffect(() => {
		if (wait === null) return;
		setBlocked(true);
		const timer = setTimeout(() => setBlocked(false), wait * 1000);
		return () => clearTimeout(timer);
	}, [wait]);

	const message = sync.error
		? sync.error.message
		: sync.data
			? sync.data.started
				? startedMessage
				: "A sync is already running."
			: null;
	return {
		start: (linkId?: string) => sync.mutate({ connectionId, linkId }),
		disabled: sync.isPending || blocked,
		pending: sync.isPending,
		message,
		failed: Boolean(sync.error),
	};
}

export type SyncNowController = ReturnType<typeof useSyncNow>;

/**
 * Owner or Editor: syncs every linked account of the connection, or only the
 * one `linkId` names.
 */
export function SyncNowButton({
	sync,
	linkId,
	size,
}: {
	sync: SyncNowController;
	linkId?: string;
	size?: "sm";
}) {
	return (
		<Button
			type="button"
			variant="outline"
			size={size}
			disabled={sync.disabled}
			onClick={() => sync.start(linkId)}
		>
			<RefreshCcw aria-hidden="true" />
			{sync.pending ? "Starting…" : "Sync Now"}
		</Button>
	);
}

/** Owner or Editor: syncs one linked account. */
export function SyncAccountButton({
	sync,
	link,
}: {
	sync: SyncNowController;
	link: BankAccountLinkDto;
}) {
	return (
		<Button
			type="button"
			size="icon-sm"
			variant="ghost"
			aria-label={`Sync ${link.accountName} now`}
			title={`Sync ${link.accountName} now`}
			disabled={sync.disabled}
			onClick={() => sync.start(link.id)}
		>
			<RefreshCcw aria-hidden="true" />
		</Button>
	);
}

export function SyncNowMessage({ sync }: { sync: SyncNowController }) {
	if (!sync.message) return null;
	return (
		<p
			role="status"
			className={
				sync.failed
					? "basis-full text-sm text-destructive"
					: "basis-full text-sm text-muted-foreground"
			}
		>
			{sync.message}
		</p>
	);
}

/**
 * Last synced, Next sync (or Syncing…) and the sync frequency, which only
 * the Owner can change.
 */
export function ConnectionSchedule({
	budgetId,
	connection,
	canConfigure,
	hasLinks,
}: {
	budgetId: string;
	connection: BankConnectionDto;
	canConfigure: boolean;
	hasLinks: boolean;
}) {
	const update = useUpdateBankConnectionSchedule(budgetId);
	const selectId = `sync-frequency-${connection.id}`;
	return (
		<section className="space-y-1.5 text-sm">
			<div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
				<p>
					{connection.lastSyncedAt
						? `Last synced ${syncTimestamp.format(new Date(connection.lastSyncedAt))}`
						: "Not synced yet"}
				</p>
				{connection.syncing ? (
					<p role="status" className="flex items-center gap-1">
						<RefreshCcw aria-hidden="true" className="size-3.5 animate-spin" />
						Syncing…
					</p>
				) : (
					hasLinks && (
						<p className="flex items-center gap-1">
							<Clock aria-hidden="true" className="size-3.5" />
							{connection.nextSyncAt
								? `Next sync ${syncTimestamp.format(new Date(connection.nextSyncAt))}`
								: "Next sync soon"}
						</p>
					)
				)}
			</div>
			{canConfigure ? (
				<div className="flex items-center gap-2">
					<label htmlFor={selectId} className="font-medium">
						Sync frequency
					</label>
					<select
						id={selectId}
						className="h-8 rounded-md border border-input bg-background px-2 text-sm disabled:cursor-not-allowed disabled:opacity-60"
						value={connection.syncIntervalMinutes}
						disabled={update.isPending}
						onChange={(event) =>
							update.mutate({
								connectionId: connection.id,
								syncIntervalMinutes: Number(
									event.target.value,
								) as SyncIntervalMinutes,
							})
						}
					>
						{SYNC_INTERVAL_OPTIONS.map((minutes) => (
							<option key={minutes} value={minutes}>
								{SYNC_INTERVAL_LABELS[minutes]}
							</option>
						))}
					</select>
				</div>
			) : (
				<p className="text-muted-foreground">
					{`Sync frequency: ${intervalLabel(connection.syncIntervalMinutes)}`}
				</p>
			)}
			{update.error && (
				<p role="alert" className="text-destructive">
					{update.error.message}
				</p>
			)}
		</section>
	);
}
