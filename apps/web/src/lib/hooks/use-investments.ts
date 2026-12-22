import { useMutation, useQuery } from "@tanstack/react-query";
import type {
	CreateHoldingInput,
	CreateInvestmentTransactionInput,
	HoldingDto,
	HoldingsCsvImportResult,
	HoldingsCsvInput,
	HoldingsCsvPreview,
	InvestmentAccountDetail,
	InvestmentPortfolioSummary,
	InvestmentTransactionDto,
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
const transactionsUrl = (budgetId: string, accountId: string) =>
	`${investmentAccountUrl(budgetId, accountId)}/transactions`;
const holdingsImportUrl = (budgetId: string, accountId: string) =>
	`${investmentAccountUrl(budgetId, accountId)}/holdings-import`;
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

export function useInvestmentTransactions(budgetId: string, accountId: string) {
	return useQuery({
		queryKey: queryKeys.investmentTransactions(budgetId, accountId),
		queryFn: () =>
			ledgerRequest<InvestmentTransactionDto[]>(
				transactionsUrl(budgetId, accountId),
			),
		enabled: Boolean(budgetId && accountId),
	});
}

export function useCreateInvestmentTransaction(
	budgetId: string,
	accountId: string,
) {
	return useLedgerMutation(
		budgetId,
		(input: CreateInvestmentTransactionInput) =>
			ledgerRequest<InvestmentTransactionDto>(
				transactionsUrl(budgetId, accountId),
				"POST",
				input,
			),
	);
}

export function useDeleteInvestmentTransaction(
	budgetId: string,
	accountId: string,
) {
	return useLedgerMutation(budgetId, (transactionId: string) =>
		ledgerRequest<{ ok: true }>(
			`${transactionsUrl(budgetId, accountId)}/${encodeURIComponent(transactionId)}`,
			"DELETE",
		),
	);
}

/** Validates a Holdings CSV without writing anything. */
export function usePreviewHoldingsCsv(budgetId: string, accountId: string) {
	return useMutation({
		mutationFn: (input: HoldingsCsvInput) =>
			ledgerRequest<HoldingsCsvPreview>(
				`${holdingsImportUrl(budgetId, accountId)}/preview`,
				"POST",
				input,
			),
	});
}

export function useImportHoldingsCsv(budgetId: string, accountId: string) {
	return useLedgerMutation(budgetId, (input: HoldingsCsvInput) =>
		ledgerRequest<HoldingsCsvImportResult>(
			holdingsImportUrl(budgetId, accountId),
			"POST",
			input,
		),
	);
}
