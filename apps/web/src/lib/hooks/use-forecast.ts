import { useMutation, useQuery } from "@tanstack/react-query";
import type { Month } from "@/lib/contracts/common";
import type {
	BudgetingScopeResult,
	FlexBucketResult,
	ForecastLayoutResult,
	ForecastMonthSummary,
	ForecastPlannedPreview,
	ForecastPlannedResult,
	ForecastQuickFillInput,
	ForecastQuickFillResult,
	ForecastStructure,
	ForecastYearlyCalendar,
	MoveRolloverInput,
	MoveRolloverResult,
	ResetRolloverInput,
	ResetRolloverResult,
	RolloverResult,
	SetBudgetingScopeInput,
	SetFlexBucketInput,
	SetForecastLayoutInput,
	SetForecastPlannedInput,
	SetRolloverInput,
} from "@/lib/contracts/forecast";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest, useLedgerMutation } from "./use-accounts";

function forecastRequest<T>(
	budgetId: string,
	path: string,
	method: "GET" | "POST" | "PUT" = "GET",
	body?: unknown,
): Promise<T> {
	return ledgerRequest<T>(
		`/api/budgets/${encodeURIComponent(budgetId)}/forecast${path}`,
		method,
		body,
	);
}

export function useForecastMonth(
	budgetId: string,
	month: Month,
	enabled = true,
) {
	return useQuery({
		queryKey: queryKeys.forecastMonth(budgetId, month),
		queryFn: () =>
			forecastRequest<ForecastMonthSummary>(
				budgetId,
				`/month?${new URLSearchParams({ month })}`,
			),
		enabled: Boolean(budgetId) && enabled,
	});
}

export function useForecastStructure(
	budgetId: string,
	month?: Month,
	enabled = true,
) {
	return useQuery({
		queryKey: queryKeys.forecastStructure(budgetId, month),
		queryFn: () =>
			forecastRequest<ForecastStructure>(
				budgetId,
				month === undefined
					? "/structure"
					: `/structure?${new URLSearchParams({ month })}`,
			),
		enabled: Boolean(budgetId) && enabled,
	});
}

export function useForecastCalendar(
	budgetId: string,
	year: number,
	enabled = true,
) {
	return useQuery({
		queryKey: queryKeys.forecastCalendar(budgetId, year),
		queryFn: () =>
			forecastRequest<ForecastYearlyCalendar>(
				budgetId,
				`/calendar?${new URLSearchParams({ year: String(year) })}`,
			),
		enabled: Boolean(budgetId) && enabled,
	});
}

export function usePreviewForecastPlanned(budgetId: string) {
	return useMutation({
		mutationFn: (input: SetForecastPlannedInput) =>
			forecastRequest<ForecastPlannedPreview>(
				budgetId,
				"/plans/preview",
				"POST",
				input,
			),
	});
}

export function useSetForecastPlanned(budgetId: string) {
	return useLedgerMutation(budgetId, (input: SetForecastPlannedInput) =>
		forecastRequest<ForecastPlannedResult>(budgetId, "/plans", "PUT", input),
	);
}

export function useSetForecastLayout(budgetId: string) {
	return useLedgerMutation(budgetId, (input: SetForecastLayoutInput) =>
		forecastRequest<ForecastLayoutResult>(budgetId, "/layout", "PUT", input),
	);
}

export function useSetFlexBucket(budgetId: string) {
	return useLedgerMutation(budgetId, (input: SetFlexBucketInput) =>
		forecastRequest<FlexBucketResult>(budgetId, "/flex-buckets", "PUT", input),
	);
}

export function useSetBudgetingScope(budgetId: string) {
	return useLedgerMutation(budgetId, (input: SetBudgetingScopeInput) =>
		forecastRequest<BudgetingScopeResult>(
			budgetId,
			"/budgeting-scope",
			"PUT",
			input,
		),
	);
}

export function usePreviewForecastQuickFill(budgetId: string) {
	return useMutation({
		mutationFn: (input: ForecastQuickFillInput) =>
			forecastRequest<ForecastQuickFillResult>(
				budgetId,
				"/quick-fill/preview",
				"POST",
				input,
			),
	});
}

export function useForecastQuickFill(budgetId: string) {
	return useLedgerMutation(budgetId, (input: ForecastQuickFillInput) =>
		forecastRequest<ForecastQuickFillResult>(
			budgetId,
			"/quick-fill",
			"POST",
			input,
		),
	);
}

export function useSetForecastRollover(budgetId: string) {
	return useLedgerMutation(budgetId, (input: SetRolloverInput) =>
		forecastRequest<RolloverResult>(budgetId, "/rollover", "PUT", input),
	);
}

export function useMoveForecastRollover(budgetId: string) {
	return useLedgerMutation(budgetId, (input: MoveRolloverInput) =>
		forecastRequest<MoveRolloverResult>(
			budgetId,
			"/rollover/move",
			"POST",
			input,
		),
	);
}

export function useResetForecastRollover(budgetId: string) {
	return useLedgerMutation(budgetId, (input: ResetRolloverInput) =>
		forecastRequest<ResetRolloverResult>(
			budgetId,
			"/rollover/reset",
			"POST",
			input,
		),
	);
}
