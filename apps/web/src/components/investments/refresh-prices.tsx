import { RefreshCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { RefreshPricesResult } from "@/lib/contracts/market-data";
import { retryAfterSeconds } from "@/lib/hooks/use-accounts";
import {
	useMarketDataSettings,
	useRefreshPrices,
} from "@/lib/hooks/use-market-data";

const timestamp = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

/** Counts down to `until` (epoch ms), in whole minutes rounded up; 0 once past. */
function useMinutesUntil(until: number): number {
	const [now, setNow] = useState(() => Date.now());
	const msLeft = until - now;
	useEffect(() => {
		// `until` can move while this clock is stale, so catch up first.
		setNow(Date.now());
		if (until <= Date.now()) return;
		const timer = setInterval(() => {
			setNow(Date.now());
			if (until <= Date.now()) clearInterval(timer);
		}, 1000);
		return () => clearInterval(timer);
	}, [until]);
	return msLeft > 0 ? Math.ceil(msLeft / 60_000) : 0;
}

function resultMessage(result: RefreshPricesResult): string {
	if (!result.started) return "A refresh is already running.";
	const problems = result.providerErrors.map(({ message }) => message);
	if (result.unpricedSymbols.length > 0) {
		problems.push(`No price found for ${result.unpricedSymbols.join(", ")}.`);
	}
	return problems.length > 0 ? problems.join(" ") : "Prices are up to date.";
}

/**
 * When the budget's market prices were last updated and, for an Owner or
 * Editor, the Refresh Prices button. The button waits out the server's cooldown.
 */
export function RefreshPrices({
	budgetId,
	readOnly,
}: {
	budgetId: string;
	readOnly: boolean;
}) {
	const { data: settings, dataUpdatedAt } = useMarketDataSettings(budgetId);
	const refresh = useRefreshPrices(budgetId);
	const refusedFor = retryAfterSeconds(refresh.error) ?? 0;
	const minutesLeft = useMinutesUntil(
		Math.max(
			dataUpdatedAt + (settings?.refresh.retryAfterSeconds ?? 0) * 1000,
			refresh.submittedAt + refusedFor * 1000,
		),
	);
	const lastRefreshedAt = settings?.refresh.lastRefreshedAt;
	// A cooldown refusal only repeats what the countdown says.
	const message =
		refusedFor > 0
			? null
			: refresh.error
				? refresh.error.message
				: refresh.data && resultMessage(refresh.data);
	const failed =
		refresh.isError || (refresh.data?.providerErrors.length ?? 0) > 0;

	return (
		<div
			className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
			data-testid="refresh-prices"
		>
			{settings && (
				<p>
					{lastRefreshedAt
						? `Prices last updated ${timestamp.format(new Date(lastRefreshedAt))}`
						: "Prices not updated yet"}
				</p>
			)}
			{!readOnly && (
				<Button
					type="button"
					size="sm"
					variant="outline"
					disabled={refresh.isPending || minutesLeft > 0}
					onClick={() => refresh.mutate()}
				>
					<RefreshCcw aria-hidden="true" className="size-3.5" />
					{refresh.isPending ? "Refreshing…" : "Refresh Prices"}
				</Button>
			)}
			{!readOnly && minutesLeft > 0 && (
				<p>
					Available again in {minutesLeft}{" "}
					{minutesLeft === 1 ? "minute" : "minutes"}
				</p>
			)}
			{message && (
				<p
					role="status"
					className={failed ? "basis-full text-destructive" : "basis-full"}
				>
					{message}
				</p>
			)}
		</div>
	);
}
