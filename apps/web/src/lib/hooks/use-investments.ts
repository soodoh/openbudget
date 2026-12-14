import { useQuery } from "@tanstack/react-query";
import type {
	CreateHoldingInput,
	HoldingDto,
	InvestmentAccountDetail,
	InvestmentPortfolioSummary,
	UpdateHoldingInput,
	UpdateInvestmentAccountSettingsInput,
} from "@/lib/contracts/investments";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest, useLedgerMutation } from "./use-accounts";

const investmentsUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/investments`;
const investmentAccountUrl = (budgetId: string, accountId: string) =>
	`${investmentsUrl(budgetId)}/${encodeURIComponent(accountId)}`;
const holdingsUrl = (budgetId: string, accountId: string) =>
	`${investmentAccountUrl(budgetId, accountId)}/holdings`;
const holdingUrl = (budgetId: string, accountId: string, holdingId: string) =>
	`${holdingsUrl(budgetId, accountId)}/${encodeURIComponent(holdingId)}`;

export function useInvestmentPortfolio(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.investmentPortfolio(budgetId),
		queryFn: () =>
			ledgerRequest<InvestmentPortfolioSummary>(investmentsUrl(budgetId)),
		enabled: Boolean(budgetId),
	});
}

export function useInvestmentAccountDetail(
	budgetId: string,
	accountId: string,
) {
	return useQuery({
		queryKey: queryKeys.investmentAccount(budgetId, accountId),
		queryFn: () =>
			ledgerRequest<InvestmentAccountDetail>(
				investmentAccountUrl(budgetId, accountId),
			),
		enabled: Boolean(budgetId && accountId),
	});
}

export function useUpdateInvestmentAccountSettings(
	budgetId: string,
	accountId: string,
) {
	return useLedgerMutation(
		budgetId,
		(input: UpdateInvestmentAccountSettingsInput) =>
			ledgerRequest<InvestmentAccountDetail>(
				investmentAccountUrl(budgetId, accountId),
				"PATCH",
				input,
			),
	);
}

export function useCreateHolding(budgetId: string, accountId: string) {
	return useLedgerMutation(budgetId, (input: CreateHoldingInput) =>
		ledgerRequest<HoldingDto>(holdingsUrl(budgetId, accountId), "POST", input),
	);
}

export function useUpdateHolding(budgetId: string, accountId: string) {
	return useLedgerMutation(
		budgetId,
		({ holdingId, ...input }: UpdateHoldingInput & { holdingId: string }) =>
			ledgerRequest<HoldingDto>(
				holdingUrl(budgetId, accountId, holdingId),
				"PATCH",
				input,
			),
	);
}

export function useDeleteHolding(budgetId: string, accountId: string) {
	return useLedgerMutation(budgetId, (holdingId: string) =>
		ledgerRequest<{ ok: true }>(
			holdingUrl(budgetId, accountId, holdingId),
			"DELETE",
		),
	);
}
