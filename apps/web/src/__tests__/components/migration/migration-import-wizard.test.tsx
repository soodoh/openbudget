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
	categoryGroups: [],
	tags: [],
	memberAttribution: [],
	transferPairing: null,
};

const monarchPreview: MigrationPreview = {
	source: "monarch",
	canCommit: true,
	errors: [],
	sourceFormat: null,
	warnings: [
		{
			code: "monarch_owner_attribution_shared",
			message:
				"Monarch Owner labels (Alex) will import as Shared under the importing user because a brand-new Migration Import Budget starts with only you.",
		},
		{
			code: "monarch_unpaired_transfers",
			message:
				"1 Transfer / Credit Card Payment row could not be paired within ±3 days and will import as uncategorized.",
		},
	],
	budget: {
		name: "Monarch Money",
		currency: "USD",
		mode: "forecast",
		timezone: "UTC",
		forecastLayout: "category",
	},
	modeSummary:
		"Forecast Mode (Category Layout) (default for Monarch Money). To switch modes later, use Fresh Start.",
	counts: {
		accounts: 2,
		budgetAccounts: 2,
		trackingAccounts: 0,
		closedAccounts: 0,
		categoryGroups: 2,
		categories: 3,
		payees: 4,
		tags: 2,
		transactions: 6,
		splits: 0,
		transfers: 1,
		assignedMonths: 0,
		targets: 0,
		targetSnoozes: 0,
		scheduledTransactions: 0,
		balanceSnapshots: 0,
	},
	accounts: [
		{
			name: "Checking",
			type: "checking",
			family: "budget",
			onBudget: true,
			closed: false,
			transactionCount: 5,
			balance: -36_130,
			sourceBalance: null,
			matches: true,
		},
		{
			name: "Sapphire",
			type: "checking",
			family: "budget",
			onBudget: true,
			closed: false,
			transactionCount: 1,
			balance: 25_000,
			sourceBalance: null,
			matches: true,
		},
	],
	categoryGroups: [
		{
			name: "Income",
			kind: "income",
			categories: [{ name: "Paychecks", flexBucket: "flex" }],
		},
		{
			name: "Expenses",
			kind: "expense",
			categories: [
				{ name: "Coffee", flexBucket: "flex" },
				{ name: "Transit", flexBucket: "flex" },
			],
		},
	],
	tags: [
		{ name: "Work", color: "red" },
		{ name: "Reimbursable", color: "orange" },
	],
	memberAttribution: [
		{
			sourceOwner: "Alex",
			label: "Alex",
			rowCount: 1,
			mappedTo: "Shared (importing user)",
		},
		{
			sourceOwner: null,
			label: "Unassigned",
			rowCount: 5,
			mappedTo: "Shared (importing user)",
		},
	],
	transferPairing: {
		paired: [
			{
				fromAccount: "Checking",
				toAccount: "Sapphire",
				outflowDate: "2026-02-27",
				inflowDate: "2026-03-01",
				amount: 25_000,
				dayDistance: 2,
				categoryLabel: "Credit Card Payment",
			},
		],
		unpaired: [
			{
				account: "Checking",
				date: "2026-03-05",
				amount: -10_000,
				payee: null,
				categoryLabel: "Transfer",
			},
		],
	},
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
		.toBeEnabled();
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

it("uploads and removes multiple Monarch Transactions CSV files, renders the Monarch preview, and commits", async () => {
	const fetchMock = stubApi(monarchPreview);
	const onCommitted = await renderWizard();

	const monarchRadio = page.getByRole("radio", { name: "Monarch Money" });
	await expect.element(monarchRadio).toBeEnabled();
	await monarchRadio.click();

	const csvInput = page.getByLabelText("Choose Monarch Transactions CSV files");
	const csvA = "Date,Account,Amount\n2026-02-28,Checking,-5.50";
	const csvB = "Date,Account,Amount\n2026-03-01,Sapphire,250.00";
	const csvExtra = "Date,Account,Amount\n2026-03-02,Checking,-1.00";

	await csvInput.upload([
		new File([csvA], "2026-01-02.csv", { type: "text/csv" }),
		new File([csvExtra], "wrong.csv", { type: "text/csv" }),
	]);
	await csvInput.upload(
		new File([csvB], "2026-02-03.csv", { type: "text/csv" }),
	);

	await expect.element(page.getByText("2026-01-02.csv")).toBeVisible();
	await expect.element(page.getByText("wrong.csv")).toBeVisible();
	await expect.element(page.getByText("2026-02-03.csv")).toBeVisible();

	await page.getByRole("button", { name: "Remove wrong.csv" }).click();
	await expect.element(page.getByText("wrong.csv")).not.toBeInTheDocument();

	await page.getByRole("button", { name: "Preview Import" }).click();

	await expect
		.element(page.getByText(/Forecast Mode \(Category Layout\)/))
		.toBeVisible();
	await expect.element(page.getByText("Paychecks")).toBeVisible();
	await expect.element(page.getByText("Coffee")).toBeVisible();
	await expect.element(page.getByText("Work", { exact: true })).toBeVisible();
	await expect
		.element(page.getByText("Reimbursable", { exact: true }))
		.toBeVisible();

	const attributionTable = page.getByRole("table", {
		name: "Member Attribution",
	});
	await expect
		.element(
			attributionTable.getByRole("row", {
				name: /Alex.*1.*Shared \(importing user\)/,
			}),
		)
		.toBeVisible();

	const pairedTable = page.getByRole("table", { name: "Paired transfers" });
	await expect
		.element(
			pairedTable.getByRole("row", {
				name: /Checking.*Sapphire.*\$250\.00.*2 days apart/,
			}),
		)
		.toBeVisible();

	const unpairedTable = page.getByRole("table", { name: "Unpaired transfers" });
	await expect
		.element(
			unpairedTable.getByRole("row", {
				name: /Checking.*2026-03-05.*Transfer.*-\$100\.00/,
			}),
		)
		.toBeVisible();

	const nameInput = page.getByLabelText("Budget Name");
	await expect.element(nameInput).toHaveValue("Monarch Money");
	await nameInput.fill("Household Monarch");
	await page.getByRole("button", { name: "Import Budget" }).click();

	await vi.waitFor(() =>
		expect(onCommitted).toHaveBeenCalledWith("new-budget"),
	);
	expect(fetchMock).toHaveBeenNthCalledWith(
		1,
		"/api/budgets/import/preview",
		expect.objectContaining({
			body: JSON.stringify({
				source: "monarch",
				bundle: {
					transactionsFiles: [
						{ fileName: "2026-01-02.csv", contents: csvA },
						{ fileName: "2026-02-03.csv", contents: csvB },
					],
				},
			}),
		}),
	);
	expect(fetchMock).toHaveBeenNthCalledWith(
		2,
		"/api/budgets/import",
		expect.objectContaining({
			method: "POST",
			body: JSON.stringify({
				source: "monarch",
				bundle: {
					transactionsFiles: [
						{ fileName: "2026-01-02.csv", contents: csvA },
						{ fileName: "2026-02-03.csv", contents: csvB },
					],
				},
				name: "Household Monarch",
			}),
		}),
	);
});

it("blocks Monarch commit when preview reports malformed CSV errors", async () => {
	stubApi({
		...monarchPreview,
		canCommit: false,
		errors: ["bad.csv: missing required column: Account."],
		warnings: [],
		budget: null,
		modeSummary: null,
		counts: null,
		accounts: [],
		categoryGroups: [],
		tags: [],
		memberAttribution: [],
		transferPairing: null,
	});
	const onCommitted = await renderWizard();

	await page.getByRole("radio", { name: "Monarch Money" }).click();
	await page
		.getByLabelText("Choose Monarch Transactions CSV files")
		.upload(new File(["Date,Amount\n"], "bad.csv", { type: "text/csv" }));
	await page.getByRole("button", { name: "Preview Import" }).click();

	await expect
		.element(page.getByText("bad.csv: missing required column: Account."))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Import Budget" }))
		.toBeDisabled();
	expect(onCommitted).not.toHaveBeenCalled();
});

it("preserves and individually removes multiple Monarch CSV files sharing the same fileName", async () => {
	const fetchMock = stubApi(monarchPreview);
	await renderWizard();

	await page.getByRole("radio", { name: "Monarch Money" }).click();
	const csvInput = page.getByLabelText("Choose Monarch Transactions CSV files");
	const csvJan = "Date,Account,Amount\n2026-01-15,Checking,-10.00";
	const csvFeb = "Date,Account,Amount\n2026-02-15,Checking,-20.00";
	const csvMar = "Date,Account,Amount\n2026-03-15,Checking,-30.00";

	await csvInput.upload(
		new File([csvJan], "transactions.csv", { type: "text/csv" }),
	);
	await csvInput.upload(
		new File([csvFeb], "transactions.csv", { type: "text/csv" }),
	);
	await csvInput.upload(
		new File([csvMar], "transactions.csv", { type: "text/csv" }),
	);

	await expect.element(page.getByText("Transactions CSVs (3)")).toBeVisible();
	await page
		.getByRole("button", { name: "Remove transactions.csv (2)" })
		.click();
	await expect.element(page.getByText("Transactions CSVs (2)")).toBeVisible();

	await page.getByRole("button", { name: "Preview Import" }).click();

	expect(fetchMock).toHaveBeenNthCalledWith(
		1,
		"/api/budgets/import/preview",
		expect.objectContaining({
			body: JSON.stringify({
				source: "monarch",
				bundle: {
					transactionsFiles: [
						{ fileName: "transactions.csv", contents: csvJan },
						{ fileName: "transactions.csv", contents: csvMar },
					],
				},
			}),
		}),
	);
});

it("renders OpenBudget backup previews with duplicate Category Group and Category names without key collisions", async () => {
	stubApi({
		...preview,
		categoryGroups: [
			{
				name: "Bills",
				kind: "expense",
				categories: [
					{ name: "Utilities", flexBucket: "flex" },
					{ name: "Utilities", flexBucket: "flex" },
				],
			},
			{
				name: "Bills",
				kind: "expense",
				categories: [{ name: "Rent", flexBucket: "flex" }],
			},
		],
	});
	await renderWizard();

	await uploadBackup();

	await expect.element(page.getByText("Rent")).toBeVisible();
	await expect.element(page.getByText("Utilities").first()).toBeVisible();
});
