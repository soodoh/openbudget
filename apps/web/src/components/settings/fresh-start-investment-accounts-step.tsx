import { FreshStartReviewStep } from "@/components/settings/fresh-start-review-step";
import { INVESTMENT_VALUATION_MODE_LABELS } from "@/lib/contracts/common";
import {
	type FreshStartInvestmentAccount,
	usesHoldingsValuation,
} from "@/lib/contracts/investments";
import { useFormatAmount } from "@/lib/hide-amounts";

/**
 * The Fresh Start summary of carried-over **Investment Accounts**: Holdings and
 * cash settlement for one valued from Holdings, else its opening balance.
 */
export function FreshStartInvestmentAccountsStep({
	accounts,
	budgetName,
	currency,
	error,
}: {
	accounts: readonly FreshStartInvestmentAccount[];
	budgetName: string;
	currency: string;
	error?: string;
}) {
	const formatAmount = useFormatAmount();
	return (
		<FreshStartReviewStep
			title="Investment Accounts"
			description={`Each open Investment Account keeps its valuation mode and what it is worth now. Its past Investment Transactions and Account Balance Snapshots stay archived in ${budgetName}.`}
			error={error}
			emptyMessage="No Investment Accounts carry over."
			rows={accounts.map((account) => {
				const mode = INVESTMENT_VALUATION_MODE_LABELS[account.valuationMode];
				const carried = usesHoldingsValuation(account.valuationMode)
					? `${account.holdingsCount} ${account.holdingsCount === 1 ? "Holding" : "Holdings"} · ${formatAmount(account.cashSettlementBalance, currency)} cash settlement`
					: `${formatAmount(account.openingBalance, currency)} opening balance`;
				return {
					id: account.accountId,
					label: account.name,
					detail: `${mode} · ${carried}`,
				};
			})}
		/>
	);
}
