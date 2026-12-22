import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ReviewPreferencesSettings } from "@/components/settings/review-preferences-settings";
import type { BudgetSummary } from "@/lib/contracts/budget";
import type { BudgetRole } from "@/lib/contracts/common";

function makeBudget(
	role: BudgetRole,
	overrides: Partial<BudgetSummary> = {},
): BudgetSummary {
	return {
		id: "budget-1",
		name: "Household",
		currency: "USD",
		mode: "zero_based",
		timezone: "UTC",
		role,
		showAttributionOnSolo: false,
		autoFlagImported: true,
		autoFlagScheduled: true,
		autoFlagUncategorized: true,
		autoAssignReviewerFromAttribution: false,
		...overrides,
	};
}

function renderSettings(budget: BudgetSummary) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<ReviewPreferencesSettings budget={budget} />
		</QueryClientProvider>,
	);
}

afterEach(() => vi.unstubAllGlobals());

it("lets an Owner or Editor toggle review and Member Attribution preferences", async () => {
	const writes = vi.fn();
	const budget = makeBudget("editor");
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/api/budgets/budget-1" && init?.method === "PATCH") {
				const body = JSON.parse(String(init.body));
				writes(body);
				return Response.json({ ...budget, ...body });
			}
			throw new Error(`Unexpected request ${init?.method ?? "GET"} ${url}`);
		}),
	);

	await renderSettings(budget);
	await expect
		.element(
			page.getByText(
				"Choose which new transactions need review and when Member Attribution shows.",
			),
		)
		.toBeVisible();

	const assignFromAttribution = page.getByRole("checkbox", {
		name: "Assign the Reviewer from Member Attribution",
	});
	await expect.element(assignFromAttribution).toBeEnabled();
	await expect.element(assignFromAttribution).not.toBeChecked();
	await assignFromAttribution.click();

	await vi.waitFor(() =>
		expect(writes).toHaveBeenCalledWith({
			autoAssignReviewerFromAttribution: true,
		}),
	);
});

it("renders read-only with all checkboxes disabled for a Viewer", async () => {
	const fetchSpy = vi.fn();
	vi.stubGlobal("fetch", fetchSpy);

	await renderSettings(makeBudget("viewer"));
	await expect
		.element(page.getByText("Only owners and editors can change these."))
		.toBeVisible();

	for (const label of [
		"Flag imported transactions for review",
		"Flag auto-posted scheduled transactions",
		"Flag uncategorized transactions",
		"Assign the Reviewer from Member Attribution",
		"Show Member Attribution on a single-member Budget",
	]) {
		await expect
			.element(page.getByRole("checkbox", { name: label }))
			.toBeDisabled();
	}
	expect(fetchSpy).not.toHaveBeenCalled();
});
