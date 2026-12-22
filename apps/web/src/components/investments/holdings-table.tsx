import { DollarSign, Link2, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	HOLDING_PRICING_SOURCE_LABELS,
	INVESTMENT_ASSET_CLASS_LABELS,
} from "@/lib/contracts/common";
import {
	type HoldingDto,
	isForeignCurrencyHolding,
} from "@/lib/contracts/investments";
import {
	AMOUNT_MASK,
	useAmountEditsLocked,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import { useDeleteHolding } from "@/lib/hooks/use-investments";
import { FxRateBadge } from "./fx-rate-badge";
import { HoldingFormDialog } from "./holding-form-dialog";
import { HoldingsCsvImportDialog } from "./holdings-csv-import-dialog";
import { UnrealizedGainLoss } from "./unrealized-gain-loss";

interface HoldingsTableProps {
	budgetId: string;
	accountId: string;
	accountName: string;
	budgetCurrency: string;
	holdings: HoldingDto[];
	/** Whether a Bank Connection keeps the account's synced Holdings up to date. */
	linked: boolean;
	closed: boolean;
	readOnly: boolean;
}

export function HoldingsTable({
	budgetId,
	accountId,
	accountName,
	budgetCurrency,
	holdings,
	linked,
	closed,
	readOnly,
}: HoldingsTableProps) {
	const hideAmounts = useHideAmounts();
	const formatAmount = useFormatAmount();
	const editsLocked = useAmountEditsLocked(readOnly) || closed;
	const [importOpen, setImportOpen] = useState(false);
	const deleteHolding = useDeleteHolding(budgetId, accountId);

	const [dialogOpen, setDialogOpen] = useState(false);
	const [editingHolding, setEditingHolding] = useState<HoldingDto | null>(null);
	const [manualPriceFocus, setManualPriceFocus] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);

	function openAdd() {
		setEditingHolding(null);
		setManualPriceFocus(false);
		setDialogOpen(true);
	}

	function openEdit(holding: HoldingDto) {
		setEditingHolding(holding);
		setManualPriceFocus(false);
		setDialogOpen(true);
	}

	function openManualPrice(holding: HoldingDto) {
		setEditingHolding(holding);
		setManualPriceFocus(true);
		setDialogOpen(true);
	}

	function handleDelete(holding: HoldingDto) {
		if (editsLocked) return;
		setActionError(null);
		deleteHolding.mutate(holding.id, {
			onError: (err) =>
				setActionError(
					err instanceof Error ? err.message : "Failed to delete holding",
				),
		});
	}

	return (
		<div className="space-y-3" data-testid="holdings-section">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="text-base font-semibold">Holdings</h2>
				<div className="flex flex-wrap items-center gap-2">
					{!editsLocked && (
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => setImportOpen(true)}
						>
							<Upload className="size-3.5" />
							Import CSV Holdings
						</Button>
					)}
					{!editsLocked && (
						<Button type="button" size="sm" onClick={openAdd}>
							<Plus className="size-3.5" />
							Add Holding
						</Button>
					)}
				</div>
			</div>

			{actionError && (
				<Alert variant="destructive">
					<AlertDescription>{actionError}</AlertDescription>
				</Alert>
			)}

			{holdings.length === 0 ? (
				<div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
					No holdings yet.{" "}
					{!editsLocked
						? "Add a stock, ETF, cryptocurrency, or custom-priced asset to value this account."
						: ""}
				</div>
			) : (
				<div className="overflow-x-auto rounded-lg border">
					<table
						className="w-full text-left text-sm"
						aria-label="Investment holdings"
					>
						<thead className="border-b bg-muted/50 text-xs text-muted-foreground">
							<tr>
								<th className="px-3 py-2 font-medium">Symbol</th>
								<th className="px-3 py-2 font-medium">Name</th>
								<th className="px-3 py-2 font-medium">Asset Class</th>
								<th className="px-3 py-2 text-right font-medium">Qty</th>
								<th className="px-3 py-2 text-right font-medium">Avg Cost</th>
								<th className="px-3 py-2 text-right font-medium">Price</th>
								<th className="px-3 py-2 text-right font-medium">
									Market Value
								</th>
								<th className="px-3 py-2 text-right font-medium">
									Unrealized Gain/Loss
								</th>
								{!editsLocked && (
									<th className="px-3 py-2 text-right font-medium">Actions</th>
								)}
							</tr>
						</thead>
						<tbody className="divide-y">
							{holdings.map((holding) => {
								const gain = holding.unrealizedGainLoss;
								const gainPct = holding.unrealizedGainLossPercent;
								const isForeign = isForeignCurrencyHolding(
									holding,
									budgetCurrency,
								);

								return (
									<tr
										key={holding.id}
										data-testid={`holding-row-${holding.id}`}
										className="hover:bg-muted/30"
									>
										<td className="px-3 py-2.5 font-mono font-medium">
											{holding.symbol ?? (
												<span className="text-xs font-normal text-muted-foreground">
													Custom
												</span>
											)}
										</td>
										<td className="px-3 py-2.5">
											<div className="flex flex-wrap items-center gap-1.5">
												<span className="font-medium">{holding.name}</span>
												{isForeign && (
													<Badge variant="outline" className="text-[10px]">
														{holding.quoteCurrency}
													</Badge>
												)}
												{linked && holding.externalHoldingId !== null && (
													<Badge
														variant="outline"
														className="gap-1 text-[10px]"
														title="Quantity and average cost follow your Bank Connection"
														data-testid={`holding-synced-${holding.id}`}
													>
														<Link2 aria-hidden="true" className="size-2.5" />
														Synced
													</Badge>
												)}
											</div>
										</td>
										<td className="px-3 py-2.5 text-xs text-muted-foreground">
											{INVESTMENT_ASSET_CLASS_LABELS[holding.assetClass]}
										</td>
										<td
											className="px-3 py-2.5 text-right font-mono text-xs tabular-nums"
											data-testid={`holding-qty-${holding.id}`}
										>
											{hideAmounts ? AMOUNT_MASK : holding.quantity}
										</td>
										<td
											className="px-3 py-2.5 text-right font-mono text-xs tabular-nums"
											data-testid={`holding-cost-${holding.id}`}
										>
											{formatAmount(
												holding.averageCostBasis,
												holding.quoteCurrency,
											)}
										</td>
										<td
											className="px-3 py-2.5 text-right font-mono text-xs tabular-nums"
											data-testid={`holding-price-${holding.id}`}
										>
											{holding.priceUnavailable ||
											holding.effectivePrice === null ? (
												<div className="flex flex-col items-end gap-1">
													<Badge
														variant="secondary"
														className="font-sans text-[10px]"
													>
														Price unavailable
													</Badge>
													{isForeign && (
														<FxRateBadge
															holding={holding}
															budgetCurrency={budgetCurrency}
														/>
													)}
												</div>
											) : (
												<div className="flex flex-col items-end">
													<span>
														{formatAmount(
															holding.effectivePrice,
															holding.quoteCurrency,
														)}
													</span>
													<span className="font-sans text-[10px] text-muted-foreground">
														{
															HOLDING_PRICING_SOURCE_LABELS[
																holding.pricingSource
															]
														}
													</span>
													{isForeign && (
														<FxRateBadge
															holding={holding}
															budgetCurrency={budgetCurrency}
														/>
													)}
												</div>
											)}
										</td>
										<td
											className="px-3 py-2.5 text-right font-mono text-xs font-medium tabular-nums"
											data-testid={`holding-value-${holding.id}`}
										>
											{holding.fxUnavailable ? (
												<Badge
													variant="secondary"
													className="font-sans text-[10px]"
												>
													FX unavailable
												</Badge>
											) : holding.marketValue === null ? (
												<span className="text-muted-foreground">—</span>
											) : (
												formatAmount(holding.marketValue, budgetCurrency)
											)}
										</td>
										<td
											className="px-3 py-2.5 text-right font-mono text-xs tabular-nums"
											data-testid={`holding-gain-${holding.id}`}
										>
											<UnrealizedGainLoss
												gain={gain}
												percent={gainPct}
												currency={budgetCurrency}
												layout="stacked"
											/>
										</td>
										{!editsLocked && (
											<td className="px-3 py-2.5 text-right whitespace-nowrap">
												<div className="inline-flex items-center gap-1">
													<Button
														type="button"
														variant="ghost"
														size="icon-xs"
														aria-label={`Set manual price for ${holding.name}`}
														title="Manual price override"
														onClick={() => openManualPrice(holding)}
													>
														<DollarSign className="size-3.5" />
													</Button>
													<Button
														type="button"
														variant="ghost"
														size="icon-xs"
														aria-label={`Edit holding ${holding.name}`}
														title="Edit holding"
														onClick={() => openEdit(holding)}
													>
														<Pencil className="size-3.5" />
													</Button>
													<Button
														type="button"
														variant="ghost"
														size="icon-xs"
														aria-label={`Delete holding ${holding.name}`}
														title="Delete holding"
														disabled={deleteHolding.isPending}
														onClick={() => handleDelete(holding)}
													>
														<Trash2 className="size-3.5 text-destructive" />
													</Button>
												</div>
											</td>
										)}
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}

			{!editsLocked && (
				<HoldingFormDialog
					budgetId={budgetId}
					accountId={accountId}
					budgetCurrency={budgetCurrency}
					holding={editingHolding}
					manualPriceFocus={manualPriceFocus}
					open={dialogOpen}
					onOpenChange={setDialogOpen}
				/>
			)}
			{!editsLocked && (
				<HoldingsCsvImportDialog
					budgetId={budgetId}
					accountId={accountId}
					accountName={accountName}
					open={importOpen}
					onOpenChange={setImportOpen}
				/>
			)}
		</div>
	);
}
