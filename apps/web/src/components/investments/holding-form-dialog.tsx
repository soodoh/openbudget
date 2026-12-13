import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	HOLDING_PRICING_SOURCE_LABELS,
	HOLDING_PRICING_SOURCES,
	type HoldingPricingSource,
	INVESTMENT_ASSET_CLASS_LABELS,
	INVESTMENT_ASSET_CLASSES,
	type InvestmentAssetClass,
} from "@/lib/contracts/common";
import {
	type HoldingDto,
	isValidHoldingQuantity,
} from "@/lib/contracts/investments";
import { CURATED_CURRENCIES, formatMinorForInput } from "@/lib/currency";
import {
	useCreateHolding,
	useUpdateHolding,
} from "@/lib/hooks/use-investments";
import { evaluateMinorExpression } from "@/lib/math-expression";

interface HoldingFormDialogProps {
	budgetId: string;
	accountId: string;
	budgetCurrency: string;
	holding?: HoldingDto | null;
	manualPriceFocus?: boolean;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export function HoldingFormDialog({
	budgetId,
	accountId,
	budgetCurrency,
	holding,
	manualPriceFocus = false,
	open,
	onOpenChange,
}: HoldingFormDialogProps) {
	const isEdit = Boolean(holding);
	const createHolding = useCreateHolding(budgetId, accountId);
	const updateHolding = useUpdateHolding(budgetId, accountId);

	const [symbol, setSymbol] = useState("");
	const [name, setName] = useState("");
	const [assetClass, setAssetClass] =
		useState<InvestmentAssetClass>("us_equity");
	const [quantity, setQuantity] = useState("");
	const [quoteCurrency, setQuoteCurrency] = useState(budgetCurrency);
	const [avgCost, setAvgCost] = useState("0");
	const [pricingSource, setPricingSource] =
		useState<HoldingPricingSource>("manual");
	const [manualPrice, setManualPrice] = useState("");
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		if (holding) {
			setSymbol(holding.symbol ?? "");
			setName(holding.name);
			setAssetClass(holding.assetClass);
			setQuantity(holding.quantity);
			setQuoteCurrency(holding.quoteCurrency);
			setAvgCost(
				formatMinorForInput(holding.averageCostBasis, holding.quoteCurrency),
			);
			setPricingSource(manualPriceFocus ? "manual" : holding.pricingSource);
			setManualPrice(
				holding.manualPrice !== null
					? formatMinorForInput(holding.manualPrice, holding.quoteCurrency)
					: "",
			);
		} else {
			setSymbol("");
			setName("");
			setAssetClass("us_equity");
			setQuantity("");
			setQuoteCurrency(budgetCurrency);
			setAvgCost("0");
			setPricingSource("manual");
			setManualPrice("");
		}
		setError(null);
	}, [open, holding, budgetCurrency, manualPriceFocus]);

	const isPending = createHolding.isPending || updateHolding.isPending;

	function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const trimmedName = name.trim();
		if (!trimmedName) {
			setError("Holding name is required.");
			return;
		}
		const trimmedQty = quantity.trim();
		if (!isValidHoldingQuantity(trimmedQty)) {
			setError(
				"Quantity must be a non-negative decimal (for example, 12.345678 or 0.00000001).",
			);
			return;
		}
		const parsedCost = evaluateMinorExpression(avgCost, quoteCurrency);
		if (parsedCost === null || parsedCost < 0) {
			setError("Enter a valid non-negative average cost basis.");
			return;
		}
		let parsedManualPrice: number | null = null;
		if (pricingSource === "manual") {
			const evaluated = evaluateMinorExpression(manualPrice, quoteCurrency);
			if (evaluated === null || evaluated < 0) {
				setError("Enter a valid non-negative manual price.");
				return;
			}
			parsedManualPrice = evaluated;
		} else if (manualPrice.trim()) {
			const evaluated = evaluateMinorExpression(manualPrice, quoteCurrency);
			if (evaluated === null || evaluated < 0) {
				setError("Enter a valid non-negative manual price or leave it blank.");
				return;
			}
			parsedManualPrice = evaluated;
		}

		setError(null);
		const normalizedSymbol = symbol.trim() ? symbol.trim().toUpperCase() : null;

		if (holding) {
			updateHolding.mutate(
				{
					holdingId: holding.id,
					symbol: normalizedSymbol,
					name: trimmedName,
					assetClass,
					quantity: trimmedQty,
					quoteCurrency,
					averageCostBasis: parsedCost,
					pricingSource,
					manualPrice: parsedManualPrice,
				},
				{
					onSuccess: () => onOpenChange(false),
					onError: (err) =>
						setError(
							err instanceof Error ? err.message : "Failed to update holding",
						),
				},
			);
		} else {
			createHolding.mutate(
				{
					symbol: normalizedSymbol,
					name: trimmedName,
					assetClass,
					quantity: trimmedQty,
					quoteCurrency,
					averageCostBasis: parsedCost,
					pricingSource,
					manualPrice: parsedManualPrice,
				},
				{
					onSuccess: () => onOpenChange(false),
					onError: (err) =>
						setError(
							err instanceof Error ? err.message : "Failed to add holding",
						),
				},
			);
		}
	}

	const currencyOptions = CURATED_CURRENCIES.includes(
		quoteCurrency as (typeof CURATED_CURRENCIES)[number],
	)
		? CURATED_CURRENCIES
		: [quoteCurrency, ...CURATED_CURRENCIES];

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>
						{manualPriceFocus
							? "Manual Price Override"
							: isEdit
								? "Edit Holding"
								: "Add Holding"}
					</DialogTitle>
					<DialogDescription>
						Track stocks, ETFs, crypto (up to 8+ decimals), or custom-priced
						assets without a ticker symbol.
					</DialogDescription>
				</DialogHeader>

				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				<form onSubmit={handleSubmit} className="space-y-4">
					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="holding-symbol">Symbol (Optional)</Label>
							<Input
								id="holding-symbol"
								value={symbol}
								onChange={(e) => setSymbol(e.target.value)}
								placeholder="e.g. VTI, BTC (leave blank for custom)"
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="holding-name">Holding Name</Label>
							<Input
								id="holding-name"
								value={name}
								onChange={(e) => setName(e.target.value)}
								placeholder="Vanguard Total Stock Market"
								required
							/>
						</div>
					</div>

					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="holding-asset-class">Asset Class</Label>
							<Select
								value={assetClass}
								onValueChange={(value) => value && setAssetClass(value)}
								items={INVESTMENT_ASSET_CLASS_LABELS}
							>
								<SelectTrigger id="holding-asset-class" className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{INVESTMENT_ASSET_CLASSES.map((value) => (
										<SelectItem key={value} value={value}>
											{INVESTMENT_ASSET_CLASS_LABELS[value]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1.5">
							<Label htmlFor="holding-currency">Quote Currency</Label>
							<Select
								value={quoteCurrency}
								onValueChange={(value) => value && setQuoteCurrency(value)}
							>
								<SelectTrigger id="holding-currency" className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{currencyOptions.map((code) => (
										<SelectItem key={code} value={code}>
											{code}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					</div>

					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="holding-quantity">Quantity</Label>
							<Input
								id="holding-quantity"
								value={quantity}
								onChange={(e) => setQuantity(e.target.value)}
								placeholder="e.g. 12.345678 or 0.12345678"
								required
							/>
						</div>

						<div className="space-y-1.5">
							<Label htmlFor="holding-avg-cost">
								Average Cost Basis ({quoteCurrency})
							</Label>
							<Input
								id="holding-avg-cost"
								value={avgCost}
								onChange={(e) => setAvgCost(e.target.value)}
								placeholder="0.00"
								required
							/>
						</div>
					</div>

					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="holding-pricing-source">Pricing Source</Label>
							<Select
								value={pricingSource}
								onValueChange={(value) => value && setPricingSource(value)}
								items={HOLDING_PRICING_SOURCE_LABELS}
							>
								<SelectTrigger id="holding-pricing-source" className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{HOLDING_PRICING_SOURCES.map((source) => (
										<SelectItem key={source} value={source}>
											{HOLDING_PRICING_SOURCE_LABELS[source]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1.5">
							<Label htmlFor="holding-manual-price">
								Manual Price ({quoteCurrency})
							</Label>
							<Input
								id="holding-manual-price"
								value={manualPrice}
								onChange={(e) => setManualPrice(e.target.value)}
								placeholder={
									pricingSource === "manual" ? "Required" : "Optional override"
								}
								required={pricingSource === "manual"}
							/>
						</div>
					</div>

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={isPending}>
							{isPending
								? "Saving..."
								: isEdit
									? "Save Holding"
									: "Add Holding"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
