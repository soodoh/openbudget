import { Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import type { MarketDataSettings as MarketDataSettingsDto } from "@/lib/contracts/market-data";
import {
	useMarketDataSettings,
	useUpdateFrankfurterSettings,
} from "@/lib/hooks/use-market-data";
import { MarketDataProviderCard } from "./market-data-provider-card";
import { VaultSetupNotice } from "./vault-setup-notice";

/** `Settings > Market Data`: where FX rates and market prices come from. */
export function MarketDataSettings({ budgetId }: { budgetId: string }) {
	const {
		data: settings,
		isPending,
		isError,
	} = useMarketDataSettings(budgetId);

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
				<h1 className="text-2xl font-semibold">Market Data</h1>
				<p className="text-sm text-muted-foreground">
					Choose where market prices and exchange rates for Holdings come from.
				</p>
			</div>
			{isPending ? (
				<p role="status">Loading Market Data…</p>
			) : isError || !settings ? (
				<p role="alert" className="text-destructive">
					Unable to load Market Data settings.
				</p>
			) : (
				<>
					{settings.vault.enabled ? (
						!settings.permissions.canConfigure && (
							<p className="text-sm text-muted-foreground">
								Only the budget Owner can add or change API keys.
							</p>
						)
					) : (
						<VaultSetupNotice
							title="Market prices are not set up"
							message={`${settings.vault.message} Exchange rates work without it.`}
							purpose="Price providers need your own API keys, which are encrypted with a dedicated key that only the server administrator can set:"
							secrets="Saved API keys"
						/>
					)}
					{settings.providers
						// Without the vault no key can be saved, only managed.
						.filter(({ configured }) => settings.vault.enabled || configured)
						.map((provider) => (
							<MarketDataProviderCard
								key={provider.provider}
								budgetId={budgetId}
								provider={provider}
								canConfigure={settings.permissions.canConfigure}
								canSaveKey={settings.vault.enabled}
							/>
						))}
					<FrankfurterSettingsCard budgetId={budgetId} settings={settings} />
				</>
			)}
		</div>
	);
}

function FrankfurterSettingsCard({
	budgetId,
	settings,
}: {
	budgetId: string;
	settings: MarketDataSettingsDto;
}) {
	const { frankfurter, permissions } = settings;
	const update = useUpdateFrankfurterSettings(budgetId);
	const [draft, setDraft] = useState<string>();
	const value = draft ?? frankfurter.customBaseUrl ?? "";
	const trimmed = value.trim();

	function save(baseUrl: string | null) {
		update.mutate({ baseUrl }, { onSuccess: () => setDraft(undefined) });
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>FX Rates (Frankfurter)</h2>
				</CardTitle>
				<CardDescription>
					Holdings quoted in another currency are converted into this budget's
					currency with daily rates from Frankfurter, which needs no API key. If
					Frankfurter fails or does not list a currency, ExchangeRate-API is
					used instead.
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4 text-sm">
				<dl className="grid gap-1">
					<dt className="text-muted-foreground">Rates are fetched from</dt>
					<dd
						className="font-mono break-all"
						data-testid="frankfurter-effective-url"
					>
						{frankfurter.effectiveBaseUrl}
					</dd>
					{frankfurter.customBaseUrl !== null && (
						<dd className="text-xs text-muted-foreground">
							Instance default: {frankfurter.instanceBaseUrl}
						</dd>
					)}
				</dl>
				{permissions.canConfigure ? (
					<form
						className="space-y-2"
						onSubmit={(event) => {
							event.preventDefault();
							save(trimmed === "" ? null : trimmed);
						}}
					>
						<Label htmlFor="frankfurter-base-url">
							Custom Frankfurter base URL
						</Label>
						<Input
							id="frankfurter-base-url"
							type="url"
							inputMode="url"
							placeholder={frankfurter.instanceBaseUrl}
							value={value}
							onChange={(event) => setDraft(event.target.value)}
						/>
						<p className="text-xs text-muted-foreground">
							Point this budget at a self-hosted Frankfurter server. It must be
							a public https:// address; private network and loopback servers
							are refused.
						</p>
						{update.isError && (
							<Alert variant="destructive">
								<AlertDescription>{update.error.message}</AlertDescription>
							</Alert>
						)}
						<div className="flex flex-wrap gap-2">
							<Button
								type="submit"
								size="sm"
								disabled={
									update.isPending ||
									trimmed === (frankfurter.customBaseUrl ?? "")
								}
							>
								Save
							</Button>
							{frankfurter.customBaseUrl !== null && (
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={update.isPending}
									onClick={() => save(null)}
								>
									Reset to default
								</Button>
							)}
						</div>
					</form>
				) : (
					<p className="text-muted-foreground">
						Only the budget Owner can change Market Data settings.
					</p>
				)}
			</CardContent>
		</Card>
	);
}
