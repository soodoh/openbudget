import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { MigrationImportWizard } from "@/components/migration/migration-import-wizard";
import type { MigrationPreview } from "@/lib/contracts/migration";

afterEach(() => {
	vi.unstubAllGlobals();
});

const BACKUP = JSON.stringify({ formatVersion: 2, budget: { name: "Home" } });

const preview: MigrationPreview = {
	source: "openbudget_json",
	canCommit: true,
	errors: [],
	sourceFormat: null,
	warnings: [
		{
			code: "targets_not_restored",
			message:
				"2 Targets aren't restored yet. Set them up again in the new Budget.",
		},
	],
	budget: {
		name: "Home",
		currency: "USD",
		mode: "zero_based",
		timezone: "UTC",
		forecastLayout: "flex",
	},
	modeSummary:
		"Zero-Based Mode, as in the imported file. To switch modes later, use Fresh Start.",
	counts: {
		accounts: 2,
		budgetAccounts: 2,
		trackingAccounts: 0,
		closedAccounts: 0,
		categoryGroups: 1,
		categories: 2,
		payees: 1,
		tags: 0,
		transactions: 4,
		splits: 2,
		transfers: 1,
		assignedMonths: 2,
		targets: 1,
		targetSnoozes: 0,
		scheduledTransactions: 1,
		balanceSnapshots: 0,
		transactionRules: 0,
		focusedViews: 0,
		importMappings: 0,
	},
	accounts: [
		{
			name: "Checking",
			type: "checking",
			family: "budget",
			onBudget: true,
			closed: false,
			transactionCount: 2,
			balance: 88_000,
			sourceBalance: 88_000,
			matches: true,
		},
		{
			name: "Visa",
			type: "credit_card",
			family: "budget",
			onBudget: true,
			closed: false,
			transactionCount: 2,
			balance: -15_000,
			sourceBalance: -15_000,
			matches: true,
		},
	],
};

function stubApi(previewBody: MigrationPreview) {
	const fetchMock = vi.fn(async (url: string) =>
		url === "/api/budgets/import/preview"
			? Response.json(previewBody)
			: Response.json(
					{ id: "new-budget", name: "Home (restored)", mode: "zero_based" },
					{ status: 201 },
				),
	);
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

async function renderWizard() {
	const onCommitted = vi.fn();
	await render(
		<QueryClientProvider client={new QueryClient()}>
			<MigrationImportWizard onCommitted={onCommitted} />
		</QueryClientProvider>,
	);
	return onCommitted;
}

async function uploadBackup() {
	await page
		.getByLabelText("Choose backup file")
		.upload(new File([BACKUP], "home.json", { type: "application/json" }));
}

it("uploads a backup, previews it without a mode choice, and restores it under the chosen name", async () => {
	const fetchMock = stubApi(preview);
	const onCommitted = await renderWizard();

	await expect
		.element(page.getByRole("radio", { name: "OpenBudget JSON Backup" }))
		.toBeChecked();
	await expect
		.element(page.getByRole("radio", { name: "YNAB" }))
		.toBeDisabled();
	await expect
		.element(page.getByRole("radio", { name: "Monarch Money" }))
		.toBeDisabled();
	await expect
		.element(page.getByRole("radio", { name: "YNAB" }))
		.toHaveAccessibleDescription(/^Coming soon\./);

	await uploadBackup();

	await expect
		.element(page.getByText(/Zero-Based Mode, as in the imported file/))
		.toBeVisible();
	await expect.element(page.getByRole("radio")).not.toBeInTheDocument();
	await expect
		.element(page.getByText(/2 Targets aren't restored yet/))
		.toBeVisible();
	const counts = page.getByRole("table", { name: "Import counts" });
	await expect
		.element(counts.getByRole("row", { name: "Transactions 4" }))
		.toBeVisible();
	const balances = page.getByRole("table", { name: "Account balances" });
	await expect
		.element(balances.getByRole("row", { name: /Visa.*-\$150\.00.*Matches/ }))
		.toBeVisible();
	const nameInput = page.getByLabelText("Budget Name");
	await expect.element(nameInput).toHaveValue("Home");

	await nameInput.fill("Home (restored)");
	await page.getByRole("button", { name: "Restore Budget" }).click();

	await vi.waitFor(() =>
		expect(onCommitted).toHaveBeenCalledWith("new-budget"),
	);
	expect(fetchMock).toHaveBeenNthCalledWith(
		1,
		"/api/budgets/import/preview",
		expect.objectContaining({
			body: JSON.stringify({ source: "openbudget_json", contents: BACKUP }),
		}),
	);
	expect(fetchMock).toHaveBeenNthCalledWith(
		2,
		"/api/budgets/import",
		expect.objectContaining({
			method: "POST",
			body: JSON.stringify({
				source: "openbudget_json",
				contents: BACKUP,
				name: "Home (restored)",
			}),
		}),
	);
});

it("shows the newer-OpenBudget error and blocks the restore", async () => {
	stubApi({
		...preview,
		canCommit: false,
		errors: [
			"This backup was made by a newer version of OpenBudget. Update OpenBudget, then try again.",
		],
		warnings: [],
		sourceFormat: null,
		budget: null,
		modeSummary: null,
		counts: null,
		accounts: [],
	});
	const onCommitted = await renderWizard();

	await uploadBackup();

	await expect
		.element(page.getByText(/made by a newer version of OpenBudget/))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Restore Budget" }))
		.toBeDisabled();
	await page.getByRole("button", { name: "Choose another file" }).click();
	await expect
		.element(page.getByRole("button", { name: "Choose File" }))
		.toBeVisible();
	expect(onCommitted).not.toHaveBeenCalled();
});

it("names the legacy format an unversioned export was read as", async () => {
	stubApi({ ...preview, sourceFormat: "Legacy backup (v0.2.0)" });
	await renderWizard();

	await uploadBackup();

	await expect.element(page.getByText("Legacy backup (v0.2.0)")).toBeVisible();
});

it("shows no format label for a current backup", async () => {
	stubApi(preview);
	await renderWizard();

	await uploadBackup();

	await expect
		.element(page.getByText(/Zero-Based Mode, as in the imported file/))
		.toBeVisible();
	await expect.element(page.getByText(/Legacy backup/)).not.toBeInTheDocument();
});
