import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { invalidateBudgetFinancialQueries, queryKeys } from "@/lib/contracts";

describe("budget query keys", () => {
	it("preserves the existing grid and budget list keys", () => {
		expect(queryKeys.budgetGrid("budget-1", "2026-03")).toEqual([
			"budget-grid",
			"budget-1",
			"2026-03",
		]);
		expect(queryKeys.budgets()).toEqual(["budgets"]);
	});

	it("invalidates financial query variants only for the selected budget", async () => {
		const client = new QueryClient();
		const budgetId = "budget-1";
		const otherBudget = "budget-2";
		const affected = [
			queryKeys.budgetGrid(budgetId, "2026-03"),
			queryKeys.budgetGrid(budgetId, "2026-04"),
			queryKeys.forecastMonth(budgetId, "2026-03"),
			queryKeys.forecastCalendar(budgetId, 2026),
			queryKeys.forecastStructure(budgetId, "2026-03"),
			queryKeys.accounts(budgetId),
			queryKeys.payees(budgetId),
			queryKeys.tags(budgetId),
			queryKeys.transactionList(budgetId, { accountId: "checking" }),
			queryKeys.transactionList(budgetId, { cleared: false }),
			queryKeys.targets(budgetId),
			queryKeys.goals(budgetId),
			queryKeys.forecastMonth(budgetId, "2026-03"),
			queryKeys.forecastCalendar(budgetId, 2026),
			queryKeys.scheduledTransactions(budgetId),
			queryKeys.recurringMonth(budgetId, "2026-03"),
			queryKeys.recurringLinkCandidates(budgetId, "schedule", "2026-03-03"),
			queryKeys.recurringScheduleHistory(budgetId, "schedule"),
			queryKeys.spendingBreakdown(budgetId, {
				kind: "relative",
				preset: "ytd",
			}),
			queryKeys.incomeExpense(budgetId, {
				kind: "relative",
				preset: "ytd",
			}),
			queryKeys.netWorth(budgetId, {
				kind: "relative",
				preset: "ytd",
			}),
			queryKeys.transactionRuleMatches(budgetId),
			queryKeys.transactionRulePreview(budgetId, { position: 0 }),
			queryKeys.transactionRuleXRay(budgetId, { source: "sandbox" }),
		];
		const unaffected = [
			queryKeys.transactionRules(budgetId),
			queryKeys.budgets(),
			queryKeys.members(budgetId),
			queryKeys.importMappings(budgetId),
			queryKeys.accounts(otherBudget),
			queryKeys.tags(otherBudget),
			queryKeys.budgetGrid(otherBudget, "2026-03"),
			queryKeys.forecastMonth(otherBudget, "2026-03"),
			queryKeys.forecastCalendar(otherBudget, 2026),
			queryKeys.forecastStructure(otherBudget, "2026-03"),
			queryKeys.transactionList(otherBudget),
			queryKeys.netWorth(otherBudget, {
				kind: "relative",
				preset: "ytd",
			}),
			queryKeys.recurringMonth(otherBudget, "2026-03"),
			queryKeys.goals(otherBudget),
			queryKeys.forecastMonth(otherBudget, "2026-03"),
		];
		for (const key of [...affected, ...unaffected]) {
			client.setQueryData(key, {});
		}

		await invalidateBudgetFinancialQueries(client, budgetId);

		for (const key of affected)
			expect(client.getQueryState(key)?.isInvalidated).toBe(true);
		for (const key of unaffected)
			expect(client.getQueryState(key)?.isInvalidated).toBe(false);
	});
});
