import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { CreateBudgetDialog } from "@/components/dashboard/create-budget-dialog";

afterEach(() => vi.unstubAllGlobals());

it("shows labeled curated currencies and submits the chosen starter template", async () => {
	const fetchBudget = vi.fn(async () =>
		Response.json({ id: "new" }, { status: 201 }),
	);
	vi.stubGlobal("fetch", fetchBudget);
	await render(
		<QueryClientProvider client={new QueryClient()}>
			<CreateBudgetDialog />
		</QueryClientProvider>,
	);
	await page.getByRole("button", { name: "New Budget" }).click();
	const dialog = page.getByRole("dialog", { name: "Create Budget" });
	await dialog.getByLabelText("Budget Name").fill("  Travel Budget  ");
	const currency = dialog.getByRole("combobox", { name: "Currency" });
	await expect.element(currency).toMatchTextContent(/USD — US Dollar \(\$\)/);
	await currency.click();
	await page.getByRole("option", { name: "EUR — Euro (€)" }).click();
	const template = dialog.getByRole("combobox", { name: "Starter Template" });
	await expect
		.element(template)
		.toMatchTextContent(/Recommended starter categories/);
	await expect
		.element(
			dialog.getByText("Includes Bills, Everyday, Savings category groups."),
		)
		.toBeVisible();
	await template.click();
	await page.getByRole("option", { name: "Empty budget" }).click();
	await expect
		.element(dialog.getByText("Start without any categories and add your own."))
		.toBeVisible();
	await dialog.getByRole("button", { name: "Create Budget" }).click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(fetchBudget).toHaveBeenCalledExactlyOnceWith(
		"/api/budgets",
		expect.objectContaining({
			method: "POST",
			body: JSON.stringify({
				name: "Travel Budget",
				currency: "EUR",
				template: "blank",
			}),
		}),
	);
});
