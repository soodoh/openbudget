import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	MARKET_DATA_PROVIDER_LABELS,
	type MarketDataProviderId,
} from "@/lib/contracts/common";
import type { MarketDataProviderDto } from "@/lib/contracts/market-data";
import {
	useRemoveMarketDataProvider,
	useUpdateMarketDataProvider,
} from "@/lib/hooks/use-market-data";

const PROVIDER_DESCRIPTIONS: Record<MarketDataProviderId, string> = {
	tiingo: "End-of-day prices for US stocks, ETFs and mutual funds.",
	twelve_data:
		"End-of-day prices for stocks and ETFs worldwide. Add an exchange to a symbol to pick a listing, such as TRP:TSX.",
	coingecko_demo:
		"Cryptocurrency prices, for Holdings with the Cryptocurrency asset class.",
};

const timestamp = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

/**
 * One provider: its status for every member, and for the Owner its API key. A
 * saved key is never shown again, only replaced or removed.
 */
export function MarketDataProviderCard({
	budgetId,
	provider,
	canConfigure,
	canSaveKey,
}: {
	budgetId: string;
	provider: MarketDataProviderDto;
	canConfigure: boolean;
	/** False while the credential vault is not set up. */
	canSaveKey: boolean;
}) {
	const label = MARKET_DATA_PROVIDER_LABELS[provider.provider];
	return (
		<Card data-testid={`market-data-provider-${provider.provider}`}>
			<CardHeader>
				<CardTitle>
					<h2 className="flex flex-wrap items-center gap-2">
						{label}
						<Badge variant={provider.enabled ? "secondary" : "outline"}>
							{!provider.configured
								? "Not configured"
								: provider.enabled
									? "Enabled"
									: "Disabled"}
						</Badge>
					</h2>
				</CardTitle>
				<CardDescription>
					{PROVIDER_DESCRIPTIONS[provider.provider]}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4 text-sm">
				{provider.configured && (
					<p className="text-muted-foreground">
						{provider.lastRefreshAt
							? `Last refreshed ${timestamp.format(new Date(provider.lastRefreshAt))}`
							: "Not refreshed yet"}
					</p>
				)}
				{provider.lastError && (
					<Alert variant="destructive">
						<AlertDescription>{provider.lastError}</AlertDescription>
					</Alert>
				)}
				{canConfigure && (
					<ProviderKeyControls
						budgetId={budgetId}
						provider={provider}
						label={label}
						canSaveKey={canSaveKey}
					/>
				)}
			</CardContent>
		</Card>
	);
}

function ProviderKeyControls({
	budgetId,
	provider: { provider, configured, enabled },
	label,
	canSaveKey,
}: {
	budgetId: string;
	provider: MarketDataProviderDto;
	label: string;
	canSaveKey: boolean;
}) {
	const update = useUpdateMarketDataProvider(budgetId, provider);
	const remove = useRemoveMarketDataProvider(budgetId, provider);
	const [apiKey, setApiKey] = useState("");
	const inputId = `market-data-key-${provider}`;
	const busy = update.isPending || remove.isPending;
	const error = update.error ?? remove.error;

	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				remove.reset();
				update.mutate({ apiKey }, { onSuccess: () => setApiKey("") });
			}}
		>
			{canSaveKey && (
				<>
					<Label htmlFor={inputId}>
						{configured ? `New ${label} API key` : `${label} API key`}
					</Label>
					<Input
						id={inputId}
						type="password"
						autoComplete="off"
						spellCheck={false}
						placeholder={
							configured ? "Saved. Enter a new key to replace it." : ""
						}
						value={apiKey}
						onChange={(event) => setApiKey(event.target.value)}
					/>
				</>
			)}
			{error && (
				<Alert variant="destructive">
					<AlertDescription>{error.message}</AlertDescription>
				</Alert>
			)}
			<div className="flex flex-wrap gap-2">
				{canSaveKey && (
					<Button
						type="submit"
						size="sm"
						disabled={busy || apiKey.trim() === ""}
					>
						{configured ? "Replace key" : "Save key"}
					</Button>
				)}
				{configured && (
					<>
						<Button
							type="button"
							size="sm"
							variant="outline"
							aria-label={`${enabled ? "Disable" : "Enable"} ${label}`}
							disabled={busy}
							onClick={() => {
								remove.reset();
								update.mutate({ enabled: !enabled });
							}}
						>
							{enabled ? "Disable" : "Enable"}
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							aria-label={`Remove ${label} key`}
							disabled={busy}
							onClick={() => {
								update.reset();
								remove.mutate();
							}}
						>
							Remove key
						</Button>
					</>
				)}
			</div>
		</form>
	);
}
