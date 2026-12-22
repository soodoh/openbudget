import { useEffect, useState } from "react";
import { getTodayDay } from "@/components/register/register-constants";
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
	INVESTMENT_TRANSACTION_KIND_LABELS,
	INVESTMENT_TRANSACTION_KIND_TRAITS,
	INVESTMENT_TRANSACTION_KINDS,
	type InvestmentTransactionKind,
	isValidDay,
} from "@/lib/contracts/common";
import {
	type CreateInvestmentTransactionInput,
	cashSettlementCurrencyRefusal,
	type HoldingDto,
	isPositiveHoldingQuantity,
} from "@/lib/contracts/investments";
import { useCreateInvestmentTransaction } from "@/lib/hooks/use-investments";
import { evaluateMinorExpression } from "@/lib/math-expression";

const NO_HOLDING = "__none__";

const KIND_HINTS: Record<InvestmentTransactionKind, string> = {
	buy: "Adds shares and recalculates the weighted average cost (fees included).",
	sell: "Removes shares at the current average cost; net proceeds go to cash.",
	split:
		"Multiplies shares by the factor (2 for 2-for-1, 0.5 for 1-for-2) and divides average cost by it.",
	dividend: "Credits the amount less fees to the cash settlement balance.",
	interest: "Credits the amount less fees to the cash settlement balance.",
	contribution: "Adds the amount less fees to the cash settlement balance.",
	withdrawal: "Removes the amount plus fees from the cash settlement balance.",
};

export function holdingOptionLabel(holding: HoldingDto): string {
	return holding.symbol ? `${holding.symbol} — ${holding.name}` : holding.name;
}

interface InvestmentTransactionFormDialogProps {
	budgetId: string;
	accountId: string;
	budgetCurrency: string;
	holdings: HoldingDto[];
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export function InvestmentTransactionFormDialog({
	budgetId,
	accountId,
	budgetCurrency,
	holdings,
	open,
	onOpenChange,
}: InvestmentTransactionFormDialogProps) {
	const createTransaction = useCreateInvestmentTransaction(budgetId, accountId);
	const [kind, setKind] = useState<InvestmentTransactionKind>("buy");
	const [date, setDate] = useState(getTodayDay());
	const [holdingId, setHoldingId] = useState(NO_HOLDING);
	const [quantity, setQuantity] = useState("");
	const [unitPrice, setUnitPrice] = useState("");
	const [amount, setAmount] = useState("");
	const [fees, setFees] = useState("0");
	const [adjustCash, setAdjustCash] = useState(true);
	const [memo, setMemo] = useState("");
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setKind("buy");
		setDate(getTodayDay());
		setHoldingId(NO_HOLDING);
		setQuantity("");
		setUnitPrice("");
		setAmount("");
		setFees("0");
		setAdjustCash(true);
		setMemo("");
		setError(null);
	}, [open]);

	const traits = INVESTMENT_TRANSACTION_KIND_TRAITS[kind];
	const needsHolding = traits.holding === "required";
	const allowsHolding = traits.holding !== "none";
	const isSplitFactor = traits.quantity === "split_factor";
	// A Holding picked under another type stays selected but hidden, so ignore it here.
	const holding = allowsHolding
		? (holdings.find((h) => h.id === holdingId) ?? null)
		: null;
	const currency = holding?.quoteCurrency ?? budgetCurrency;
	// Cash settlement is kept in the budget currency, so foreign amounts never move it.
	const foreignCurrency =
		cashSettlementCurrencyRefusal(currency, budgetCurrency) !== null;
	const settlesCash = adjustCash && !foreignCurrency;
	const holdingItems: Record<string, string> = {
		[NO_HOLDING]: needsHolding ? "Select a holding" : "None",
		...Object.fromEntries(holdings.map((h) => [h.id, holdingOptionLabel(h)])),
	};

	function parseAmount(value: string, label: string): number | null {
		const parsed = evaluateMinorExpression(value, currency);
		if (parsed === null || parsed < 0) {
			setError(`Enter a valid non-negative ${label}.`);
			return null;
		}
		return parsed;
	}

	function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!isValidDay(date)) {
			setError("Enter a valid date.");
			return;
		}
		if (needsHolding && !holding) {
			setError("Select a holding.");
			return;
		}
		const payload: CreateInvestmentTransactionInput = { kind, date };
		if (allowsHolding) payload.holdingId = holding?.id ?? null;
		if (traits.quantity) {
			const trimmed = quantity.trim();
			if (!isPositiveHoldingQuantity(trimmed)) {
				setError(
					isSplitFactor
						? "Split factor must be a positive decimal (for example 2 or 0.5)."
						: "Quantity must be a positive decimal.",
				);
				return;
			}
			payload.quantity = trimmed;
		}
		if (traits.unitPrice) {
			const price = parseAmount(unitPrice, "unit price");
			if (price === null) return;
			payload.unitPrice = price;
		}
		if (traits.amount) {
			const total = parseAmount(amount, "amount");
			if (total === null) return;
			payload.totalAmount = total;
		}
		if (traits.fees) {
			const parsedFees = parseAmount(fees || "0", "fee");
			if (parsedFees === null) return;
			payload.fees = parsedFees;
		}
		if (traits.cashSettlementOptional)
			payload.adjustCashSettlement = settlesCash;
		payload.memo = memo.trim() || null;

		setError(null);
		createTransaction.mutate(payload, {
			onSuccess: () => onOpenChange(false),
			onError: (err) =>
				setError(
					err instanceof Error ? err.message : "Failed to record transaction",
				),
		});
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>Record Transaction</DialogTitle>
					<DialogDescription>{KIND_HINTS[kind]}</DialogDescription>
				</DialogHeader>

				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				<form onSubmit={handleSubmit} className="space-y-4">
					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="investment-transaction-kind">Type</Label>
							<Select
								value={kind}
								onValueChange={(value) => value && setKind(value)}
								items={INVESTMENT_TRANSACTION_KIND_LABELS}
							>
								<SelectTrigger
									id="investment-transaction-kind"
									className="w-full"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{INVESTMENT_TRANSACTION_KINDS.map((value) => (
										<SelectItem key={value} value={value}>
											{INVESTMENT_TRANSACTION_KIND_LABELS[value]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="investment-transaction-date">Date</Label>
							<Input
								id="investment-transaction-date"
								type="date"
								value={date}
								onChange={(e) => setDate(e.target.value)}
								required
							/>
						</div>
					</div>

					{allowsHolding && (
						<div className="space-y-1.5">
							<Label htmlFor="investment-transaction-holding">Holding</Label>
							<Select
								value={holdingId}
								onValueChange={(value) => value && setHoldingId(value)}
								items={holdingItems}
							>
								<SelectTrigger
									id="investment-transaction-holding"
									className="w-full"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{!needsHolding && (
										<SelectItem value={NO_HOLDING}>None</SelectItem>
									)}
									{holdings.map((h) => (
										<SelectItem key={h.id} value={h.id}>
											{holdingOptionLabel(h)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					)}

					<div className="grid gap-3 sm:grid-cols-2">
						{traits.quantity && (
							<div className="space-y-1.5">
								<Label htmlFor="investment-transaction-quantity">
									{isSplitFactor ? "Split Factor" : "Quantity"}
								</Label>
								<Input
									id="investment-transaction-quantity"
									value={quantity}
									onChange={(e) => setQuantity(e.target.value)}
									placeholder={isSplitFactor ? "e.g. 2 or 0.5" : "e.g. 10"}
									required
								/>
							</div>
						)}
						{traits.unitPrice && (
							<div className="space-y-1.5">
								<Label htmlFor="investment-transaction-unit-price">
									Unit Price ({currency})
								</Label>
								<Input
									id="investment-transaction-unit-price"
									value={unitPrice}
									onChange={(e) => setUnitPrice(e.target.value)}
									placeholder="0.00"
									required
								/>
							</div>
						)}
						{traits.amount && (
							<div className="space-y-1.5">
								<Label htmlFor="investment-transaction-amount">
									Amount ({currency})
								</Label>
								<Input
									id="investment-transaction-amount"
									value={amount}
									onChange={(e) => setAmount(e.target.value)}
									placeholder="0.00"
									required
								/>
							</div>
						)}
						{traits.fees && (
							<div className="space-y-1.5">
								<Label htmlFor="investment-transaction-fees">
									Fees ({currency})
								</Label>
								<Input
									id="investment-transaction-fees"
									value={fees}
									onChange={(e) => setFees(e.target.value)}
									placeholder="0.00"
								/>
							</div>
						)}
					</div>

					{traits.cashSettlementOptional && (
						<div className="space-y-1">
							<label className="flex items-center gap-2 text-sm">
								<input
									type="checkbox"
									checked={settlesCash}
									disabled={foreignCurrency}
									onChange={(e) => setAdjustCash(e.target.checked)}
								/>
								Settle through the cash settlement balance
							</label>
							{foreignCurrency && (
								<p
									className="text-xs text-muted-foreground"
									data-testid="investment-transaction-foreign-note"
								>
									Cash settlement is in {budgetCurrency}, so this {currency}{" "}
									entry is recorded without moving it.
								</p>
							)}
						</div>
					)}

					<div className="space-y-1.5">
						<Label htmlFor="investment-transaction-memo">Memo (Optional)</Label>
						<Input
							id="investment-transaction-memo"
							value={memo}
							onChange={(e) => setMemo(e.target.value)}
						/>
					</div>

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={createTransaction.isPending}>
							{createTransaction.isPending ? "Recording..." : "Record"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
