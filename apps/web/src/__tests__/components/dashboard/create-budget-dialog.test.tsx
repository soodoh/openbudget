import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { CreateBudgetDialog } from "@/components/dashboard/create-budget-dialog";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function stubBrowserTimezone(timeZone: string) {
	vi.spyOn(Intl, "DateTimeFormat").mockReturnValue({
		resolvedOptions: () => ({ timeZone }) as Intl.ResolvedDateTimeFormatOptions,
	} as Intl.DateTimeFormat);
}

it("shows labeled curated currencies, mode descriptions, and submits Zero-Based Mode with detected timezone", async () => {
	stubBrowserTimezone("Europe/Berlin");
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

	const zeroBasedOption = dialog.getByRole("radio", {
		name: /Zero-Based Mode/,
	});
	const forecastOption = dialog.getByRole("radio", { name: /Forecast Mode/ });
	await expect.element(zeroBasedOption).toBeChecked();
	await expect.element(forecastOption).not.toBeChecked();
	await expect
		.element(dialog.getByText(/cash you have on hand/i))
		.toBeVisible();
	await expect.element(dialog.getByText(/Expected Income/i)).toBeVisible();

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
				mode: "zero_based",
				timezone: "Europe/Berlin",
				template: "blank",
			}),
		}),
	);
});

it("previews Forecast Mode starter groups and submits Forecast Mode with detected timezone", async () => {
	stubBrowserTimezone("America/Chicago");
	const fetchBudget = vi.fn(async () =>
		Response.json({ id: "forecast-id" }, { status: 201 }),
	);
	vi.stubGlobal("fetch", fetchBudget);
	await render(
		<QueryClientProvider client={new QueryClient()}>
			<CreateBudgetDialog />
		</QueryClientProvider>,
	);
	await page.getByRole("button", { name: "New Budget" }).click();
	const dialog = page.getByRole("dialog", { name: "Create Budget" });
	await dialog.getByLabelText("Budget Name").fill("Household Forecast");

	const forecastOption = dialog.getByRole("radio", { name: /Forecast Mode/ });
	await forecastOption.click();
	await expect.element(forecastOption).toBeChecked();
	await expect
		.element(
			dialog.getByText(
				"Includes Income, Bills & Housing, Everyday Spending, Non-Monthly & Sinking Funds category groups.",
			),
		)
		.toBeVisible();

	await dialog.getByRole("button", { name: "Create Budget" }).click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(fetchBudget).toHaveBeenCalledExactlyOnceWith(
		"/api/budgets",
		expect.objectContaining({
			method: "POST",
			body: JSON.stringify({
				name: "Household Forecast",
				currency: "USD",
				mode: "forecast",
				timezone: "America/Chicago",
				template: "standard",
			}),
		}),
	);
});

it("falls back to UTC when browser timezone is unavailable", async () => {
	stubBrowserTimezone("");
	const fetchBudget = vi.fn(async () =>
		Response.json({ id: "utc-id" }, { status: 201 }),
	);
	vi.stubGlobal("fetch", fetchBudget);
	await render(
		<QueryClientProvider client={new QueryClient()}>
			<CreateBudgetDialog />
		</QueryClientProvider>,
	);
	await page.getByRole("button", { name: "New Budget" }).click();
	const dialog = page.getByRole("dialog", { name: "Create Budget" });
	await dialog.getByLabelText("Budget Name").fill("UTC Fallback");
	await dialog.getByRole("button", { name: "Create Budget" }).click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(fetchBudget).toHaveBeenCalledExactlyOnceWith(
		"/api/budgets",
		expect.objectContaining({
			method: "POST",
			body: JSON.stringify({
				name: "UTC Fallback",
				currency: "USD",
				mode: "zero_based",
				timezone: "UTC",
				template: "standard",
			}),
		}),
	);
});
