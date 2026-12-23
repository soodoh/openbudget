import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { type Locator, page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { MigrationImportWizard } from "@/components/migration/migration-import-wizard";
import { ACCOUNT_TYPE_LABELS } from "@/lib/contracts/common";
import type {
	MigrationCommitResult,
	MigrationPreview,
	MigrationPreviewCounts,
	MonarchImportOverrides,
	YnabImportOptions,
	YnabPlanSummary,
} from "@/lib/contracts/migration";
import balanceHistoryCsv from "../../fixtures/monarch/balance-history.csv?raw";
import budgetCsv from "../../fixtures/monarch/budget.csv?raw";
import olderTransactionsCsv from "../../fixtures/monarch/transactions-2026-07-to-08.csv?raw";
import newerTransactionsCsv from "../../fixtures/monarch/transactions-2026-08-to-09.csv?raw";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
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
		loanAccounts: 0,
		investmentAccounts: 0,
		closedAccounts: 0,
		categoryGroups: 1,
		categories: 2,
		payees: 1,
		tags: 0,
		transactions: 4,
		splits: 2,
		transfers: 1,
		assignedMonths: 2,
		plannedMonths: 0,
		plannedEntries: 0,
		targets: 1,
		targetSnoozes: 0,
		investmentHoldings: 0,
		investmentTransactions: 0,
		scheduledTransactions: 1,
		balanceSnapshots: 0,
		transactionRules: 0,
		focusedViews: 0,
		importMappings: 0,
	},
	accounts: [
		{
			ref: "acc-checking",
			name: "Checking",
			type: "checking",
			sourceAccountType: null,
			canOverrideAsCreditCard: false,
			openingAnchor: null,
			family: "budget",
			onBudget: true,
			closed: false,
			transactionCount: 2,
			balance: 88_000,
			sourceBalance: 88_000,
			matches: true,
		},
		{
			ref: "acc-visa",
			name: "Visa",
			type: "credit_card",
			sourceAccountType: null,
			canOverrideAsCreditCard: false,
			openingAnchor: null,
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
	tags: [
		{ name: "Tax Deductible", color: "red" },
		{ name: "Blue", color: "blue" },
	],
	memberAttribution: [],
	transferPairing: null,
	flagTagMappings: [],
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
		loanAccounts: 0,
		investmentAccounts: 0,
		closedAccounts: 0,
		categoryGroups: 2,
		categories: 3,
		payees: 4,
		tags: 2,
		transactions: 6,
		splits: 0,
		transfers: 1,
		assignedMonths: 0,
		plannedMonths: 0,
		plannedEntries: 0,
		targets: 0,
		targetSnoozes: 0,
		investmentHoldings: 0,
		investmentTransactions: 0,
		scheduledTransactions: 0,
		balanceSnapshots: 0,
		transactionRules: 0,
		focusedViews: 0,
		importMappings: 0,
	},
	accounts: [
		{
			ref: "account-1",
			name: "Checking",
			type: "checking",
			sourceAccountType: null,
			canOverrideAsCreditCard: false,
			openingAnchor: null,
			family: "budget",
			onBudget: true,
			closed: false,
			transactionCount: 5,
			balance: -36_130,
			sourceBalance: null,
			matches: true,
		},
		{
			ref: "account-2",
			name: "Sapphire",
			type: "checking",
			sourceAccountType: null,
			canOverrideAsCreditCard: false,
			openingAnchor: null,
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
			ref: "group:income",
			name: "Income",
			kind: "income",
			categories: [
				{ ref: "category:paychecks", name: "Paychecks", flexBucket: "flex" },
			],
		},
		{
			ref: "group:expenses",
			name: "Expenses",
			kind: "expense",
			categories: [
				{ ref: "category:coffee", name: "Coffee", flexBucket: "flex" },
				{ ref: "category:transit", name: "Transit", flexBucket: "flex" },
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
	flagTagMappings: [],
};

const ynabPreview: MigrationPreview = {
	source: "ynab",
	canCommit: true,
	errors: [],
	sourceFormat: null,
	warnings: [
		{
			code: "ynab_loan_accounts_mapped_to_tracking",
			message:
				"1 YNAB loan account (Home Mortgage) will be imported as Tracking Accounts (Other Liability) with loan subtype, APR, and minimum monthly payment saved in account notes.",
		},
	],
	budget: {
		name: "YNAB Household",
		currency: "USD",
		mode: "zero_based",
		timezone: "UTC",
		forecastLayout: "flex",
	},
	modeSummary:
		"Zero-Based Mode (default for YNAB imports). To switch modes later, use Fresh Start.",
	counts: {
		accounts: 3,
		budgetAccounts: 1,
		trackingAccounts: 2,
		loanAccounts: 0,
		investmentAccounts: 0,
		closedAccounts: 1,
		categoryGroups: 2,
		categories: 4,
		payees: 3,
		tags: 2,
		transactions: 10,
		splits: 2,
		transfers: 1,
		assignedMonths: 3,
		plannedMonths: 0,
		plannedEntries: 0,
		targets: 0,
		targetSnoozes: 0,
		investmentHoldings: 0,
		investmentTransactions: 0,
		scheduledTransactions: 0,
		balanceSnapshots: 0,
		transactionRules: 0,
		focusedViews: 0,
		importMappings: 0,
	},
	accounts: [
		{
			ref: "acc-checking",
			name: "Checking",
			type: "checking",
			sourceAccountType: "checking",
			canOverrideAsCreditCard: false,
			openingAnchor: null,
			family: "budget",
			onBudget: true,
			closed: false,
			transactionCount: 5,
			balance: 150_000,
			sourceBalance: 150_000,
			matches: true,
		},
		{
			ref: "acc-mortgage",
			name: "Home Mortgage",
			type: "other_liability",
			sourceAccountType: "mortgage",
			canOverrideAsCreditCard: false,
			openingAnchor: null,
			family: "tracking",
			onBudget: false,
			closed: false,
			transactionCount: 3,
			balance: -25_000_000,
			sourceBalance: -25_000_000,
			matches: true,
		},
		{
			ref: "acc-old-loc",
			name: "Old HELOC",
			type: "other_liability",
			sourceAccountType: "lineOfCredit",
			canOverrideAsCreditCard: true,
			openingAnchor: null,
			family: "tracking",
			onBudget: false,
			closed: true,
			transactionCount: 2,
			balance: 0,
			sourceBalance: 0,
			matches: true,
		},
	],
	categoryGroups: [],
	tags: [
		{ name: "Tax Deductible", color: "red" },
		{ name: "Blue", color: "blue" },
	],
	memberAttribution: [],
	transferPairing: null,
	flagTagMappings: [
		{
			flagColor: "red",
			flagName: "Tax Deductible",
			tagName: "Tax Deductible",
			tagColor: "red",
			transactionCount: 4,
		},
		{
			flagColor: "blue",
			flagName: null,
			tagName: "Blue",
			tagColor: "blue",
			transactionCount: 1,
		},
	],
};

const DEFAULT_YNAB_OPTIONS: YnabImportOptions = {
	lineOfCreditAsCreditCard: [],
	targetMode: "zero_based",
	seedForecastPlanned: false,
};

const DEFAULT_YNAB_PLANS: YnabPlanSummary[] = [
	{
		id: "plan-1",
		name: "YNAB Household",
		lastModifiedOn: "2026-03-10T12:00:00Z",
		currencyCode: "USD",
	},
	{
		id: "plan-2",
		name: "Side Business",
		lastModifiedOn: "2026-02-01T12:00:00Z",
		currencyCode: "USD",
	},
];

function stubApi(
	previewBody: MigrationPreview,
	options?: {
		ynabPlans?: YnabPlanSummary[];
		commitBody?: MigrationCommitResult;
	},
) {
	const plans = options?.ynabPlans ?? DEFAULT_YNAB_PLANS;
	const commitBody: MigrationCommitResult = options?.commitBody ?? {
		id: "new-budget",
		name: "Home (restored)",
		mode: "zero_based",
	};
	const fetchMock = vi.fn(async (url: string) => {
		if (url === "/api/budgets/import/ynab/plans") {
			return Response.json({ plans });
		}
		if (url === "/api/budgets/import/preview") {
			return Response.json(previewBody);
		}
		return Response.json(commitBody, { status: 201 });
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

async function renderWizard(queryClient = new QueryClient()) {
	const onCommitted = vi.fn();
	const rendered = await render(
		<QueryClientProvider client={queryClient}>
			{/* The app shell's phone padding. */}
			<div className="p-4">
				<MigrationImportWizard onCommitted={onCommitted} />
			</div>
		</QueryClientProvider>,
	);
	return { onCommitted, queryClient, unmount: rendered.unmount };
}

async function uploadBackup() {
	await page
		.getByLabelText("Choose backup file")
		.upload(new File([BACKUP], "home.json", { type: "application/json" }));
}

it("uploads a backup, previews it without a mode choice, and restores it under the chosen name", async () => {
	const fetchMock = stubApi(preview);
	const { onCommitted } = await renderWizard();

	await expect
		.element(page.getByRole("radio", { name: "OpenBudget JSON Backup" }))
		.toBeChecked();
	await expect.element(page.getByRole("radio", { name: "YNAB" })).toBeEnabled();
	await expect
		.element(page.getByRole("radio", { name: "Monarch Money" }))
		.toBeEnabled();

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
	const { onCommitted } = await renderWizard();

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
	const fetchMock = stubApi(monarchPreview, {
		commitBody: {
			id: "new-monarch-budget",
			name: "Household Monarch",
			mode: "forecast",
		},
	});
	const { onCommitted } = await renderWizard();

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
	await expect
		.element(page.getByTestId("tag-pill-preview-tag-0"))
		.toHaveTextContent("Work");
	await expect
		.element(page.getByTestId("tag-pill-preview-tag-1"))
		.toHaveTextContent("Reimbursable");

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
		expect(onCommitted).toHaveBeenCalledWith("new-monarch-budget"),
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

/** The boxes of an element's text, one for each line it is laid out on. */
function textRects(element: Element): DOMRect[] {
	const range = document.createRange();
	range.selectNodeContents(element);
	return [...range.getClientRects()];
}

it("spaces the unpaired transfer columns and keeps the date on one line on a phone", async () => {
	const { innerWidth, innerHeight } = window;
	onTestFinished(() => page.viewport(innerWidth, innerHeight));
	await page.viewport(390, 844);
	stubApi({
		...monarchPreview,
		transferPairing: {
			paired: [],
			unpaired: [
				{
					account: "Everyday Checking",
					date: "2026-03-05",
					amount: -123_456,
					payee: null,
					categoryLabel: "Transfer",
				},
			],
		},
	});
	await renderWizard();

	await page.getByRole("radio", { name: "Monarch Money" }).click();
	await page
		.getByLabelText("Choose Monarch Transactions CSV files")
		.upload(new File(["Date,Amount\n"], "a.csv", { type: "text/csv" }));
	await page.getByRole("button", { name: "Preview Import" }).click();

	const table = page.getByRole("table", { name: "Unpaired transfers" });
	await expect.element(table).toBeVisible();

	const headers = [...table.element().querySelectorAll("th")].flatMap(
		textRects,
	);
	expect(headers).toHaveLength(5);
	for (const [index, header] of headers.slice(1).entries()) {
		expect(header.left - headers[index].right).toBeGreaterThanOrEqual(8);
	}
	expect(textRects(table.getByText("2026-03-05").element())).toHaveLength(1);
	const container = table.element().parentElement as HTMLElement;
	expect(container.scrollWidth).toBeLessThanOrEqual(container.clientWidth);
});

it("spaces the paired transfer columns and keeps each date whole on a phone", async () => {
	const { innerWidth, innerHeight } = window;
	onTestFinished(() => page.viewport(innerWidth, innerHeight));
	await page.viewport(390, 844);
	stubApi({
		...monarchPreview,
		transferPairing: {
			paired: [
				{
					fromAccount: "Everyday Checking",
					toAccount: "Rainy Day Savings",
					outflowDate: "2026-02-27",
					inflowDate: "2026-03-01",
					amount: 123_456,
					dayDistance: 2,
					categoryLabel: "Transfer",
				},
			],
			unpaired: [],
		},
	});
	await renderWizard();

	await page.getByRole("radio", { name: "Monarch Money" }).click();
	await page
		.getByLabelText("Choose Monarch Transactions CSV files")
		.upload(new File(["Date,Amount\n"], "a.csv", { type: "text/csv" }));
	await page.getByRole("button", { name: "Preview Import" }).click();

	const table = page.getByRole("table", { name: "Paired transfers" });
	await expect.element(table).toBeVisible();

	const headers = [...table.element().querySelectorAll("th")].flatMap(
		textRects,
	);
	expect(headers).toHaveLength(5);
	for (const [index, header] of headers.slice(1).entries()) {
		expect(header.left - headers[index].right).toBeGreaterThanOrEqual(8);
	}
	for (const date of ["2026-02-27", "2026-03-01"]) {
		const element = table.getByText(date, { exact: false }).element();
		const text = element.textContent ?? "";
		const node = document
			.createTreeWalker(element, NodeFilter.SHOW_TEXT)
			.nextNode() as Text;
		const range = document.createRange();
		range.setStart(node, text.indexOf(date));
		range.setEnd(node, text.indexOf(date) + date.length);
		expect(range.getClientRects()).toHaveLength(1);
	}
	const container = table.element().parentElement as HTMLElement;
	expect(container.scrollWidth).toBeLessThanOrEqual(container.clientWidth);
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
	const { onCommitted } = await renderWizard();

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

const BUDGET_CSV = "Category Group,Category,2026-02\nIncome,Paycheck,$4000";

/** Previews a Monarch bundle, with Planned data only when it has a Budget CSV. */
function stubMonarchBudgetPreview(
	respond?: (body: {
		bundle: { budgetFile?: { contents: string } };
	}) => Response | undefined,
) {
	const previewBodies: unknown[] = [];
	const commitBodies: unknown[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body));
			if (url !== "/api/budgets/import/preview") {
				commitBodies.push(body);
				return Response.json(
					{ id: "new-monarch-budget", name: body.name, mode: "forecast" },
					{ status: 201 },
				);
			}
			previewBodies.push(body);
			const custom = respond?.(body);
			if (custom) return custom;
			if (!body.bundle.budgetFile) return Response.json(monarchPreview);
			return Response.json({
				...monarchPreview,
				counts: {
					...(monarchPreview.counts as MigrationPreviewCounts),
					plannedMonths: 2,
					plannedEntries: 4,
				},
				categoryGroups: [
					{
						ref: "group:income",
						name: "Income",
						kind: "income",
						categories: [
							{
								ref: "category:paycheck",
								name: "Paycheck",
								flexBucket: "flex",
							},
						],
					},
					{
						ref: "group:food & dining",
						name: "Food & Dining",
						kind: "expense",
						categories: [
							{
								ref: "category:groceries",
								name: "Groceries",
								flexBucket: "non_monthly",
							},
						],
					},
				],
			} satisfies MigrationPreview);
		}),
	);
	return { previewBodies, commitBodies };
}

const TX_FILE = { fileName: "tx.csv", contents: "Date,Account,Amount\n" };
const BUDGET_FILE = { fileName: "budget.csv", contents: BUDGET_CSV };

const accountType = (account: string) =>
	page.getByRole("combobox", { name: `Account type for ${account}` });
const groupKind = (group: string) =>
	page.getByRole("combobox", { name: `Income or Expense for ${group}` });
const flexBucket = (category: string, group: string) =>
	page.getByRole("combobox", {
		name: `Flex Bucket for ${category} in ${group}`,
	});

async function choose(select: Locator, option: string) {
	await select.click();
	await page.getByRole("option", { name: option, exact: true }).click();
	await expect.element(select).toMatchTextContent(option);
}

async function uploadMonarchTransactions() {
	await page.getByRole("radio", { name: "Monarch Money" }).click();
	await page
		.getByLabelText("Choose Monarch Transactions CSV files")
		.upload(
			new File([TX_FILE.contents], TX_FILE.fileName, { type: "text/csv" }),
		);
}

async function uploadMonarchBudget(contents = BUDGET_CSV) {
	await page
		.getByLabelText("Choose Monarch Budget CSV file")
		.upload(new File([contents], "budget.csv", { type: "text/csv" }));
}

it("previews and commits a Monarch bundle with the optional Budget CSV", async () => {
	const { previewBodies, commitBodies } = stubMonarchBudgetPreview();
	const { onCommitted } = await renderWizard();

	await uploadMonarchTransactions();
	const remove = page.getByRole("button", {
		name: "Remove Budget CSV budget.csv",
	});
	await uploadMonarchBudget();
	await expect.element(page.getByText("budget.csv")).toBeVisible();
	await remove.click();
	await expect.element(page.getByText("budget.csv")).not.toBeInTheDocument();
	await uploadMonarchBudget();
	await expect.element(remove).toBeVisible();
	expect(previewBodies).toEqual([]);
	await page.getByRole("button", { name: "Preview Import" }).click();

	const counts = page.getByRole("table", { name: "Import counts" });
	await expect
		.element(counts.getByRole("row", { name: "Months with Planned 2" }))
		.toBeVisible();
	await expect
		.element(counts.getByRole("row", { name: "Planned entries 4" }))
		.toBeVisible();
	await expect.element(groupKind("Income")).toMatchTextContent("Income");
	await expect
		.element(groupKind("Food & Dining"))
		.toMatchTextContent("Expense");
	await expect
		.element(flexBucket("Groceries", "Food & Dining"))
		.toMatchTextContent("Non-Monthly");
	await expect
		.element(flexBucket("Paycheck", "Income"))
		.not.toBeInTheDocument();

	await page.getByRole("button", { name: "Import Budget" }).click();
	await vi.waitFor(() =>
		expect(onCommitted).toHaveBeenCalledWith("new-monarch-budget"),
	);
	const bundle = { transactionsFiles: [TX_FILE], budgetFile: BUDGET_FILE };
	expect(previewBodies).toEqual([{ source: "monarch", bundle }]);
	expect(commitBodies).toEqual([
		{ source: "monarch", bundle, name: "Monarch Money" },
	]);
});

it("re-stages the Monarch preview when the Budget CSV is added or removed there, keeping the Budget name", async () => {
	const { previewBodies } = stubMonarchBudgetPreview();
	await renderWizard();
	await uploadMonarchTransactions();
	await page.getByRole("button", { name: "Preview Import" }).click();
	await page.getByLabelText("Budget Name").fill("Household");

	const counts = page.getByRole("table", { name: "Import counts" });
	await uploadMonarchBudget();
	await expect
		.element(counts.getByRole("row", { name: "Planned entries 4" }))
		.toBeVisible();
	await page
		.getByRole("button", { name: "Remove Budget CSV budget.csv" })
		.click();
	await expect
		.element(counts.getByRole("row", { name: "Planned entries 0" }))
		.toBeVisible();

	await expect
		.element(page.getByLabelText("Budget Name"))
		.toHaveValue("Household");
	expect(previewBodies).toEqual([
		{ source: "monarch", bundle: { transactionsFiles: [TX_FILE] } },
		{
			source: "monarch",
			bundle: { transactionsFiles: [TX_FILE], budgetFile: BUDGET_FILE },
		},
		{ source: "monarch", bundle: { transactionsFiles: [TX_FILE] } },
	]);
});

it("lets the user remove a malformed Budget CSV from the blocked Monarch preview", async () => {
	stubMonarchBudgetPreview(({ bundle }) =>
		bundle.budgetFile
			? Response.json({
					...monarchPreview,
					canCommit: false,
					errors: ["budget.csv: CSV file is empty."],
					warnings: [],
					budget: null,
					modeSummary: null,
					counts: null,
					accounts: [],
					categoryGroups: [],
					tags: [],
					memberAttribution: [],
					transferPairing: null,
				} satisfies MigrationPreview)
			: undefined,
	);
	await renderWizard();
	await uploadMonarchTransactions();
	await uploadMonarchBudget("\n");
	await page.getByRole("button", { name: "Preview Import" }).click();

	await expect
		.element(page.getByText("budget.csv: CSV file is empty."))
		.toBeVisible();
	const importButton = page.getByRole("button", { name: "Import Budget" });
	await expect.element(importButton).toBeDisabled();

	await page
		.getByRole("button", { name: "Remove Budget CSV budget.csv" })
		.click();
	await expect
		.element(page.getByLabelText("Budget Name"))
		.toHaveValue("Monarch Money");
	await expect.element(importButton).toBeEnabled();
});

it("blocks the Monarch commit when re-staging with a Budget CSV fails", async () => {
	stubMonarchBudgetPreview(({ bundle }) =>
		bundle.budgetFile
			? Response.json({ error: "The upload is too large" }, { status: 413 })
			: undefined,
	);
	await renderWizard();
	await uploadMonarchTransactions();
	await page.getByRole("button", { name: "Preview Import" }).click();
	const importButton = page.getByRole("button", { name: "Import Budget" });
	await expect.element(importButton).toBeEnabled();

	await uploadMonarchBudget();
	await expect.element(page.getByRole("alert").last()).toBeVisible();
	await expect.element(page.getByText("The upload is too large")).toBeVisible();
	await expect.element(importButton).toBeDisabled();

	await page.getByRole("button", { name: "Back to files" }).click();
	await expect
		.element(page.getByRole("button", { name: "Preview Import" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Remove Budget CSV budget.csv" }))
		.toBeVisible();
});

// The production smoke check previews and commits these files on a real server.
it("uploads the Monarch fixture bundle and reaches the preview", async () => {
	const { previewBodies } = stubMonarchBudgetPreview();
	await renderWizard();
	await page.getByRole("radio", { name: "Monarch Money" }).click();
	const file = (name: string, contents: string) =>
		new File([contents], name, { type: "text/csv" });
	await page
		.getByLabelText("Choose Monarch Transactions CSV files")
		.upload([
			file("transactions-2026-07-to-08.csv", olderTransactionsCsv),
			file("transactions-2026-08-to-09.csv", newerTransactionsCsv),
		]);
	await page
		.getByLabelText("Choose Monarch Balance History CSV file")
		.upload(file("balance-history.csv", balanceHistoryCsv));
	await page
		.getByLabelText("Choose Monarch Budget CSV file")
		.upload(file("budget.csv", budgetCsv));
	await page.getByRole("button", { name: "Preview Import" }).click();

	await expect
		.element(page.getByRole("table", { name: "Import counts" }))
		.toBeVisible();
	expect(previewBodies).toEqual([
		{
			source: "monarch",
			bundle: {
				transactionsFiles: [
					{
						fileName: "transactions-2026-07-to-08.csv",
						contents: olderTransactionsCsv,
					},
					{
						fileName: "transactions-2026-08-to-09.csv",
						contents: newerTransactionsCsv,
					},
				],
				balanceHistoryFile: {
					fileName: "balance-history.csv",
					contents: balanceHistoryCsv,
				},
				budgetFile: { fileName: "budget.csv", contents: budgetCsv },
			},
		},
	]);
});

/** Stages the classification overrides as the server does. */
function classifiedPreview(
	overrides: MonarchImportOverrides = {},
): MigrationPreview {
	const zeroBased = overrides.targetMode === "zero_based";
	const accounts = monarchPreview.accounts.map((account) => {
		const type = overrides.accountTypes?.[account.ref] ?? account.type;
		return { ...account, type };
	});
	const groups = monarchPreview.categoryGroups.map((group) => ({
		...group,
		kind: overrides.groupKinds?.[group.ref] ?? group.kind,
		categories: group.categories.map((cat) => ({
			...cat,
			flexBucket: zeroBased
				? ("flex" as const)
				: (overrides.flexBuckets?.[cat.ref] ?? cat.flexBucket),
		})),
	}));
	const tracking = accounts.filter(({ type }) => type === "other_asset").length;
	return {
		...monarchPreview,
		warnings: zeroBased
			? [{ code: "zero_based", message: "Planned amounts are omitted." }]
			: [],
		budget: {
			...(monarchPreview.budget as NonNullable<MigrationPreview["budget"]>),
			mode: zeroBased ? "zero_based" : "forecast",
		},
		counts: {
			...(monarchPreview.counts as MigrationPreviewCounts),
			budgetAccounts: accounts.length - tracking,
			trackingAccounts: tracking,
		},
		accounts,
		categoryGroups: zeroBased
			? [
					...groups.filter(({ kind }) => kind !== "income"),
					{
						ref: "cc-payments",
						name: "Credit Card Payments",
						kind: "cc_payment",
						categories: [
							{ ref: "cc-payment:2", name: "Sapphire", flexBucket: "flex" },
						],
					},
				]
			: groups,
	};
}

function stubClassifiedPreview() {
	return stubMonarchBudgetPreview((body) =>
		Response.json(
			classifiedPreview(
				(body as { bundle: { overrides?: MonarchImportOverrides } }).bundle
					.overrides,
			),
		),
	);
}

it("re-stages Monarch account types, group kinds and Flex Buckets, and commits the same overrides", async () => {
	const { previewBodies, commitBodies } = stubClassifiedPreview();
	const { onCommitted } = await renderWizard();
	await uploadMonarchTransactions();
	await page.getByRole("button", { name: "Preview Import" }).click();

	await expect.element(accountType("Sapphire")).toMatchTextContent("Checking");
	await accountType("Sapphire").click();
	for (const label of Object.values(ACCOUNT_TYPE_LABELS))
		await expect
			.element(page.getByRole("option", { name: label, exact: true }))
			.toBeInTheDocument();
	await page.getByRole("option", { name: "Other Asset" }).click();
	const counts = page.getByRole("table", { name: "Import counts" });
	await expect
		.element(counts.getByRole("row", { name: "Tracking Accounts 1" }))
		.toBeVisible();

	await choose(flexBucket("Coffee", "Expenses"), "Fixed");
	await choose(flexBucket("Transit", "Expenses"), "Non-Monthly");
	await choose(groupKind("Income"), "Expense");
	await choose(flexBucket("Paychecks", "Income"), "Fixed");
	// An income group's Categories have no Flex Bucket.
	await choose(groupKind("Expenses"), "Income");
	await expect
		.element(flexBucket("Coffee", "Expenses"))
		.not.toBeInTheDocument();

	await page.getByRole("button", { name: "Import Budget" }).click();
	await vi.waitFor(() => expect(onCommitted).toHaveBeenCalled());
	const bundle = {
		transactionsFiles: [TX_FILE],
		overrides: {
			accountTypes: { "account-2": "other_asset" },
			flexBuckets: {
				"category:coffee": "fixed",
				"category:transit": "non_monthly",
				"category:paychecks": "fixed",
			},
			groupKinds: { "group:income": "expense", "group:expenses": "income" },
		},
	};
	expect(previewBodies).toHaveLength(7);
	expect(previewBodies[1]).toEqual({
		source: "monarch",
		bundle: {
			transactionsFiles: [TX_FILE],
			overrides: { accountTypes: { "account-2": "other_asset" } },
		},
	});
	expect(previewBodies.at(-1)).toEqual({ source: "monarch", bundle });
	expect(commitBodies).toEqual([
		{ source: "monarch", bundle, name: "Monarch Money" },
	]);
});

it("switches a Monarch import to Zero-Based Mode and back, keeping the other choices", async () => {
	const { previewBodies, commitBodies } = stubClassifiedPreview();
	const { onCommitted } = await renderWizard();
	await uploadMonarchTransactions();
	await page.getByRole("button", { name: "Preview Import" }).click();

	const forecast = page.getByRole("radio", { name: /^Forecast Mode/ });
	const zeroBased = page.getByRole("radio", { name: /^Zero-Based Mode/ });
	await expect.element(forecast).toBeChecked();
	await choose(flexBucket("Coffee", "Expenses"), "Fixed");

	await zeroBased.click();
	await expect.element(zeroBased).toBeChecked();
	await expect
		.element(page.getByText("Planned amounts are omitted."))
		.toBeVisible();
	const hierarchy = page.getByRole("list", {
		name: "Category Groups & Categories",
	});
	await expect
		.element(hierarchy)
		.toHaveTextContent(
			"ExpensesExpenseCoffeeTransitCredit Card PaymentsCredit Card PaymentsSapphire",
		);
	await expect.element(groupKind("Expenses")).not.toBeInTheDocument();

	await forecast.click();
	await expect
		.element(flexBucket("Coffee", "Expenses"))
		.toMatchTextContent("Fixed");
	const flexBuckets = { "category:coffee": "fixed" };
	expect(previewBodies.at(-1)).toEqual({
		source: "monarch",
		bundle: { transactionsFiles: [TX_FILE], overrides: { flexBuckets } },
	});

	await zeroBased.click();
	await expect
		.element(page.getByText("Planned amounts are omitted."))
		.toBeVisible();
	await page.getByRole("button", { name: "Import Budget" }).click();
	await vi.waitFor(() => expect(onCommitted).toHaveBeenCalled());
	const bundle = {
		transactionsFiles: [TX_FILE],
		overrides: { flexBuckets, targetMode: "zero_based" },
	};
	expect(previewBodies.at(-1)).toEqual({ source: "monarch", bundle });
	expect(commitBodies).toEqual([
		{ source: "monarch", bundle, name: "Monarch Money" },
	]);
});

const BALANCES_FILE = {
	fileName: "balances.csv",
	contents: "Date,Balance,Account\n2026-02-15,2500,Checking",
};

type AnchorBody = {
	bundle: {
		balanceHistoryFile?: { contents: string };
		overrides?: { currentBalances: Record<string, number | null> };
	};
};

/**
 * Previews Checking (+$1,400 of transactions, $1,500 of them by a $2,500
 * snapshot on 2026-02-15) and Savings (+$300, no snapshots) as the server
 * anchors them.
 */
function anchoredPreview({ bundle }: AnchorBody): MigrationPreview {
	const hasHistory = bundle.balanceHistoryFile !== undefined;
	const currentBalances = bundle.overrides?.currentBalances ?? {};
	const account = (
		name: string,
		ledger: number,
		openingDate: string,
		latestSnapshot: { date: string; balance: number } | null,
		snapshotBalance: number | null,
	): MigrationPreview["accounts"][number] => {
		const ref = `account:${name.toLowerCase()}`;
		const entered = currentBalances[ref];
		const target = entered === undefined ? snapshotBalance : entered;
		return {
			...monarchPreview.accounts[0],
			ref,
			name,
			openingAnchor: {
				latestSnapshot,
				opening:
					target === null
						? null
						: { date: openingDate, amount: target - ledger },
			},
			balance: target ?? ledger,
			sourceBalance: target,
			matches: true,
		};
	};
	return {
		...monarchPreview,
		counts: {
			...(monarchPreview.counts as MigrationPreviewCounts),
			balanceSnapshots: hasHistory ? 2 : 0,
		},
		accounts: [
			account(
				"Checking",
				140_000,
				"2026-02-01",
				hasHistory ? { date: "2026-02-15", balance: 250_000 } : null,
				hasHistory ? 240_000 : null,
			),
			account("Savings", 30_000, "2026-02-05", null, null),
		],
	};
}

function stubAnchoredPreview() {
	return stubMonarchBudgetPreview((body) =>
		Response.json(anchoredPreview(body as AnchorBody)),
	);
}

async function uploadMonarchBalanceHistory() {
	await page.getByLabelText("Choose Monarch Balance History CSV file").upload(
		new File([BALANCES_FILE.contents], BALANCES_FILE.fileName, {
			type: "text/csv",
		}),
	);
}

const anchorField = (account: string) =>
	page.getByRole("textbox", { name: `Anchor balance for ${account}` });
const balanceRow = (account: string) =>
	page
		.getByRole("table", { name: "Account balances" })
		.getByRole("row", { name: new RegExp(`^${account} `) });
const lastOverrides = (bodies: unknown[]) =>
	(bodies.at(-1) as AnchorBody).bundle.overrides;

it("previews a Balance History CSV, re-stages an entered anchor, and commits the same overrides", async () => {
	const { previewBodies, commitBodies } = stubAnchoredPreview();
	const { onCommitted } = await renderWizard();
	await uploadMonarchTransactions();
	const remove = page.getByRole("button", {
		name: "Remove Balance History CSV balances.csv",
	});
	await uploadMonarchBalanceHistory();
	await remove.click();
	await expect.element(page.getByText("balances.csv")).not.toBeInTheDocument();
	await uploadMonarchBalanceHistory();
	await expect.element(remove).toBeVisible();
	await page.getByRole("button", { name: "Preview Import" }).click();

	await expect
		.element(
			page
				.getByRole("table", { name: "Import counts" })
				.getByRole("row", { name: "Account Balance Snapshots 2" }),
		)
		.toBeVisible();
	await expect.element(anchorField("Checking")).toHaveValue("2500.00");
	await expect
		.element(balanceRow("Checking"))
		.toMatchTextContent(/Snapshot from 2026-02-15.*\$1,000\.00 on 2026-02-01/);
	await expect
		.element(balanceRow("Checking"))
		.toMatchTextContent(/\$2,400\.00.*Matches/);
	await expect.element(anchorField("Savings")).toHaveValue("");
	await expect
		.element(balanceRow("Savings"))
		.toMatchTextContent("Not anchored");

	await anchorField("Savings").fill("$5,000.00");
	await userEvent.keyboard("{Enter}");
	await expect
		.element(balanceRow("Savings"))
		.toMatchTextContent(/\$4,700\.00 on 2026-02-05.*\$5,000\.00.*Matches/);
	await expect.element(anchorField("Savings")).toHaveValue("5000.00");
	expect(commitBodies).toEqual([]);

	await page.getByRole("button", { name: "Import Budget" }).click();
	await vi.waitFor(() => expect(onCommitted).toHaveBeenCalled());
	const base = {
		transactionsFiles: [TX_FILE],
		balanceHistoryFile: BALANCES_FILE,
	};
	const bundle = {
		...base,
		overrides: { currentBalances: { "account:savings": 500_000 } },
	};
	expect(previewBodies).toEqual([
		{ source: "monarch", bundle: base },
		{ source: "monarch", bundle },
	]);
	expect(commitBodies).toEqual([
		{ source: "monarch", bundle, name: "Monarch Money" },
	]);
});

it("clears a snapshot anchor on blur and restores it", async () => {
	const { previewBodies } = stubAnchoredPreview();
	await renderWizard();
	await uploadMonarchTransactions();
	await page.getByRole("button", { name: "Preview Import" }).click();
	await expect.element(anchorField("Checking")).toHaveValue("");
	await uploadMonarchBalanceHistory();
	await expect.element(anchorField("Checking")).toHaveValue("2500.00");

	await anchorField("Checking").fill("");
	await anchorField("Savings").click();
	await expect
		.element(balanceRow("Checking"))
		.toMatchTextContent(/Not anchored.*\$1,400\.00/);
	expect(lastOverrides(previewBodies)).toEqual({
		currentBalances: { "account:checking": null },
	});

	await page.getByRole("button", { name: "Use snapshot for Checking" }).click();
	await expect.element(anchorField("Checking")).toHaveValue("2500.00");
	await expect.element(balanceRow("Checking")).toMatchTextContent("$2,400.00");
	expect(lastOverrides(previewBodies)).toBeUndefined();
	const previewed = previewBodies.length;

	// Focus and blur without an edit keeps the snapshot anchor.
	await anchorField("Checking").click();
	await anchorField("Savings").click();
	await expect
		.element(balanceRow("Checking"))
		.toMatchTextContent("Snapshot from 2026-02-15");
	expect(previewBodies).toHaveLength(previewed);
});

it("treats a retyped snapshot amount as the current balance, and drops cleared anchors with the file", async () => {
	const { previewBodies } = stubAnchoredPreview();
	await renderWizard();
	await uploadMonarchTransactions();
	await uploadMonarchBalanceHistory();
	await expect
		.element(
			page.getByRole("button", {
				name: "Remove Balance History CSV balances.csv",
			}),
		)
		.toBeVisible();
	await page.getByRole("button", { name: "Preview Import" }).click();

	await anchorField("Checking").fill("2500");
	await userEvent.keyboard("{Enter}");
	await expect
		.element(balanceRow("Checking"))
		.toMatchTextContent(/Current balance.*\$2,500\.00.*Matches/);
	expect(lastOverrides(previewBodies)).toEqual({
		currentBalances: { "account:checking": 250_000 },
	});

	await anchorField("Checking").fill("");
	await userEvent.keyboard("{Enter}");
	await expect
		.element(balanceRow("Checking"))
		.toMatchTextContent(/Not anchored.*\$1,400\.00/);
	await page
		.getByRole("button", { name: "Remove Balance History CSV balances.csv" })
		.click();
	await expect
		.element(
			page
				.getByRole("table", { name: "Import counts" })
				.getByRole("row", { name: "Account Balance Snapshots 0" }),
		)
		.toBeVisible();
	expect(previewBodies.at(-1)).toEqual({
		source: "monarch",
		bundle: { transactionsFiles: [TX_FILE] },
	});
});

it("won't import while an anchor balance isn't an amount", async () => {
	const { previewBodies, commitBodies } = stubAnchoredPreview();
	await renderWizard();
	await uploadMonarchTransactions();
	await page.getByRole("button", { name: "Preview Import" }).click();
	await anchorField("Savings").fill("lots");
	await page.getByRole("button", { name: "Import Budget" }).click();
	await expect
		.element(page.getByText("Enter an amount, or clear the field."))
		.toBeVisible();
	await expect.element(anchorField("Savings")).toHaveValue("lots");
	expect(previewBodies).toHaveLength(1);
	expect(commitBodies).toEqual([]);

	await anchorField("Savings").fill("");
	await page.getByRole("button", { name: "Import Budget" }).click();
	await vi.waitFor(() => expect(commitBodies).toHaveLength(1));
});

it("renders OpenBudget backup previews with duplicate Category Group, Category, and Tag names without key collisions", async () => {
	stubApi({
		...preview,
		categoryGroups: [
			{
				ref: "group:bills",
				name: "Bills",
				kind: "expense",
				categories: [
					{ ref: "category:utilities", name: "Utilities", flexBucket: "flex" },
					{ ref: "category:utilities", name: "Utilities", flexBucket: "flex" },
				],
			},
			{
				ref: "group:bills",
				name: "Bills",
				kind: "expense",
				categories: [
					{ ref: "category:rent", name: "Rent", flexBucket: "flex" },
				],
			},
		],
		tags: [
			{ name: "Shared", color: "blue" },
			{ name: "Shared", color: "red" },
		],
	});
	await renderWizard();

	await uploadBackup();

	await expect.element(page.getByText("Rent")).toBeVisible();
	await expect.element(page.getByText("Utilities").first()).toBeVisible();
	await expect
		.element(page.getByTestId("tag-pill-preview-tag-0"))
		.toHaveTextContent("Shared");
	await expect
		.element(page.getByTestId("tag-pill-preview-tag-1"))
		.toHaveTextContent("Shared");
});

it("connects YNAB via in-memory PAT without touching browser storage, previews Flag -> Tag and account mappings, and commits", async () => {
	const secretPat = "ynab_wizard_secret_pat_never_store";
	const localSetItem = vi.spyOn(Storage.prototype, "setItem");
	const fetchMock = stubApi(ynabPreview, {
		commitBody: {
			id: "new-ynab-budget",
			name: "YNAB Household",
			mode: "zero_based",
		},
	});

	const { onCommitted, queryClient } = await renderWizard();

	await page.getByRole("radio", { name: "YNAB" }).click();
	await expect.element(page.getByText("Connect YNAB API (PAT)")).toBeVisible();
	await expect.element(page.getByText(/never saved/i)).toBeVisible();

	const tokenInput = page.getByLabelText("YNAB Personal Access Token");
	await expect.element(tokenInput).toHaveAttribute("type", "password");
	await tokenInput.fill(secretPat);
	await page.getByRole("button", { name: "Load YNAB Plans" }).click();

	const planSelect = page.getByLabelText("YNAB Plan");
	await expect.element(planSelect).toBeVisible();
	await planSelect.selectOptions("plan-1");
	await page.getByRole("button", { name: "Preview Import" }).click();

	// Preview displays mode summary, warnings, closed account count, account type mapping, and Flag -> Tag table
	await expect
		.element(page.getByText(/Zero-Based Mode \(default for YNAB imports\)/))
		.toBeVisible();
	await expect
		.element(page.getByText(/1 YNAB loan account \(Home Mortgage\)/))
		.toBeVisible();
	const counts = page.getByRole("table", { name: "Import counts" });
	await expect
		.element(counts.getByRole("row", { name: "Closed accounts 1" }))
		.toBeVisible();
	const balances = page.getByRole("table", { name: "Account balances" });
	await expect
		.element(
			balances.getByRole("row", {
				name: /Home Mortgage.*Other Liability.*Mortgage.*Matches/,
			}),
		)
		.toBeVisible();
	await expect
		.element(
			balances.getByRole("row", {
				name: /Old HELOC.*Closed.*Line of Credit.*Matches/,
			}),
		)
		.toBeVisible();
	const flagTable = page.getByRole("table", { name: "Flag to Tag mapping" });
	await expect
		.element(flagTable.getByRole("row", { name: /Red.*Tax Deductible.*4/ }))
		.toBeVisible();
	await expect
		.element(flagTable.getByRole("row", { name: /Blue.*Blue.*1/ }))
		.toBeVisible();
	await expect
		.element(page.getByTestId("tag-pill-preview-tag-0"))
		.not.toBeInTheDocument();

	// Commit
	await page.getByRole("button", { name: "Import Budget" }).click();
	await vi.waitFor(() =>
		expect(onCommitted).toHaveBeenCalledWith("new-ynab-budget"),
	);

	expect(fetchMock).toHaveBeenNthCalledWith(
		1,
		"/api/budgets/import/ynab/plans",
		expect.objectContaining({
			method: "POST",
			body: JSON.stringify({ accessToken: secretPat }),
		}),
	);
	expect(fetchMock).toHaveBeenNthCalledWith(
		2,
		"/api/budgets/import/preview",
		expect.objectContaining({
			method: "POST",
			body: JSON.stringify({
				source: "ynab",
				ynabApi: { accessToken: secretPat, planId: "plan-1" },
				ynabOptions: DEFAULT_YNAB_OPTIONS,
			}),
		}),
	);
	expect(fetchMock).toHaveBeenNthCalledWith(
		3,
		"/api/budgets/import",
		expect.objectContaining({
			method: "POST",
			body: JSON.stringify({
				source: "ynab",
				ynabApi: { accessToken: secretPat, planId: "plan-1" },
				ynabOptions: DEFAULT_YNAB_OPTIONS,
				name: "YNAB Household",
			}),
		}),
	);

	// Zero browser storage persistence and mutation cache evicted (gcTime: 0)
	expect(localSetItem).not.toHaveBeenCalled();
	expect(JSON.stringify(window.localStorage)).not.toContain(secretPat);
	expect(JSON.stringify(window.sessionStorage)).not.toContain(secretPat);
	await vi.waitFor(() => {
		expect(
			JSON.stringify(
				queryClient
					.getMutationCache()
					.getAll()
					.map((m) => m.state.variables),
			),
		).not.toContain(secretPat);
	});
	localSetItem.mockRestore();
});

it("clears the in-memory YNAB PAT when resetting from Preview", async () => {
	const secretPat = "ynab_wizard_secret_reset_test";
	stubApi(ynabPreview, {
		ynabPlans: [
			{
				id: "plan-1",
				name: "YNAB Household",
				lastModifiedOn: null,
				currencyCode: "USD",
			},
		],
	});

	const { queryClient } = await renderWizard();

	await page.getByRole("radio", { name: "YNAB" }).click();
	await page.getByLabelText("YNAB Personal Access Token").fill(secretPat);
	await page.getByRole("button", { name: "Load YNAB Plans" }).click();
	await expect.element(page.getByLabelText("YNAB Plan")).toBeVisible();
	await page.getByRole("button", { name: "Preview Import" }).click();
	await expect
		.element(page.getByRole("button", { name: "Import Budget" }))
		.toBeVisible();

	await page.getByRole("button", { name: "Start over" }).click();
	const tokenInput = page.getByLabelText("YNAB Personal Access Token");
	await expect.element(tokenInput).toHaveValue("");
	await vi.waitFor(() => {
		expect(
			JSON.stringify(
				queryClient
					.getMutationCache()
					.getAll()
					.map((m) => m.state.variables),
			),
		).not.toContain(secretPat);
	});
});

it("evicts PAT mutation variables on token edit after plan load and on unmount", async () => {
	const firstPat = "ynab_wizard_secret_first_pat";
	const secondPat = "ynab_wizard_secret_unmount_pat";
	stubApi(ynabPreview);

	const { queryClient, unmount } = await renderWizard();

	await page.getByRole("radio", { name: "YNAB" }).click();
	const tokenInput = page.getByLabelText("YNAB Personal Access Token");
	await tokenInput.fill(firstPat);
	await page.getByRole("button", { name: "Load YNAB Plans" }).click();
	await expect.element(page.getByLabelText("YNAB Plan")).toBeVisible();

	// Editing the PAT input after a successful plan load drops the prior PAT from MutationCache.
	await tokenInput.fill(secondPat);
	await vi.waitFor(() => {
		expect(
			JSON.stringify(
				queryClient
					.getMutationCache()
					.getAll()
					.map((m) => m.state.variables),
			),
		).not.toContain(firstPat);
	});

	await page.getByRole("button", { name: "Load YNAB Plans" }).click();
	await expect.element(page.getByLabelText("YNAB Plan")).toBeVisible();

	// Unmounting the wizard clears transient PAT variables from MutationCache.
	await unmount();
	await vi.waitFor(() => {
		expect(
			JSON.stringify(
				queryClient
					.getMutationCache()
					.getAll()
					.map((m) => m.state.variables),
			),
		).not.toContain(secondPat);
	});
});

it("renders Preview errors safely without crashing when the source currency is unsupported", async () => {
	stubApi(
		{
			...ynabPreview,
			canCommit: false,
			errors: ["The currency NOT_ISO isn't supported."],
			budget: {
				name: "Bad Currency Plan",
				currency: "NOT_ISO",
				mode: "zero_based",
				timezone: "UTC",
				forecastLayout: "flex",
			},
			accounts: [
				{
					ref: "acc-checking",
					name: "Checking",
					type: "checking",
					sourceAccountType: "checking",
					canOverrideAsCreditCard: false,
					openingAnchor: null,
					family: "budget",
					onBudget: true,
					closed: false,
					transactionCount: 1,
					balance: 150_000,
					sourceBalance: 140_000,
					matches: false,
				},
			],
		},
		{
			ynabPlans: [
				{
					id: "plan-bad-currency",
					name: "Bad Currency Plan",
					lastModifiedOn: null,
					currencyCode: "NOT_ISO",
				},
			],
		},
	);

	await renderWizard();

	await page.getByRole("radio", { name: "YNAB" }).click();
	await page.getByLabelText("YNAB Personal Access Token").fill("pat-token");
	await page.getByRole("button", { name: "Load YNAB Plans" }).click();
	await expect.element(page.getByLabelText("YNAB Plan")).toBeVisible();
	await page.getByRole("button", { name: "Preview Import" }).click();

	await expect
		.element(page.getByText("The currency NOT_ISO isn't supported."))
		.toBeVisible();
	const balances = page.getByRole("table", { name: "Account balances" });
	await expect
		.element(
			balances.getByRole("row", {
				name: /Checking.*1500\.00 NOT_ISO.*Source shows 1400\.00 NOT_ISO/,
			}),
		)
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Import Budget" }))
		.toBeDisabled();
});

it("switches between Connect YNAB API (PAT) and Upload YNAB Export ZIP tabs, previews a .zip upload, and commits", async () => {
	const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
	const expectedBase64 = btoa(String.fromCharCode(...zipBytes));
	const zipPreview: MigrationPreview = {
		...ynabPreview,
		warnings: [],
		budget: {
			name: "Household",
			currency: "USD",
			mode: "zero_based",
			timezone: "UTC",
			forecastLayout: "flex",
		},
		counts: {
			accounts: 2,
			budgetAccounts: 2,
			trackingAccounts: 0,
			loanAccounts: 0,
			investmentAccounts: 0,
			closedAccounts: 0,
			categoryGroups: 2,
			categories: 2,
			payees: 1,
			tags: 1,
			transactions: 2,
			splits: 2,
			transfers: 1,
			assignedMonths: 1,
			plannedMonths: 0,
			plannedEntries: 0,
			targets: 0,
			targetSnoozes: 0,
			investmentHoldings: 0,
			investmentTransactions: 0,
			scheduledTransactions: 0,
			balanceSnapshots: 0,
			transactionRules: 0,
			focusedViews: 0,
			importMappings: 0,
		},
		accounts: [
			{
				ref: "ynab-zip:acc:0",
				name: "Checking",
				type: "checking",
				sourceAccountType: null,
				canOverrideAsCreditCard: false,
				openingAnchor: null,
				family: "budget",
				onBudget: true,
				closed: false,
				transactionCount: 1,
				balance: -130_000,
				sourceBalance: null,
				matches: true,
			},
			{
				ref: "ynab-zip:acc:1",
				name: "Visa",
				type: "credit_card",
				sourceAccountType: null,
				canOverrideAsCreditCard: false,
				openingAnchor: null,
				family: "budget",
				onBudget: true,
				closed: false,
				transactionCount: 1,
				balance: 10_000,
				sourceBalance: null,
				matches: true,
			},
		],
		flagTagMappings: [
			{
				flagColor: "red",
				flagName: null,
				tagName: "Red",
				tagColor: "red",
				transactionCount: 1,
			},
		],
	};

	const fetchMock = stubApi(zipPreview, {
		commitBody: {
			id: "new-ynab-zip-budget",
			name: "Household Offline",
			mode: "zero_based",
		},
	});
	const { onCommitted } = await renderWizard();

	await page.getByRole("radio", { name: "YNAB" }).click();

	const apiTab = page.getByRole("tab", { name: "Connect YNAB API (PAT)" });
	const zipTab = page.getByRole("tab", { name: "Upload YNAB Export ZIP" });
	await expect.element(apiTab).toHaveAttribute("aria-selected", "true");
	await expect.element(zipTab).toHaveAttribute("aria-selected", "false");

	// Fill a transient PAT then switch tabs — switching clears it and reveals the ZIP uploader
	await page.getByLabelText("YNAB Personal Access Token").fill("transient_pat");
	await zipTab.click();
	await expect.element(zipTab).toHaveAttribute("aria-selected", "true");
	await expect
		.element(page.getByRole("button", { name: "Choose ZIP File" }))
		.toBeVisible();

	// Switching back confirms the transient PAT was cleared
	await apiTab.click();
	await expect
		.element(page.getByLabelText("YNAB Personal Access Token"))
		.toHaveValue("");

	// Switch back to Upload YNAB Export ZIP and upload a .zip archive
	await zipTab.click();
	await page
		.getByLabelText("Choose YNAB export ZIP file")
		.upload(new File([zipBytes], "household.zip", { type: "application/zip" }));

	await expect
		.element(page.getByText(/YNAB Export ZIP: household\.zip/))
		.toBeVisible();
	await expect
		.element(page.getByText(/Zero-Based Mode \(default for YNAB imports\)/))
		.toBeVisible();
	const balances = page.getByRole("table", { name: "Account balances" });
	await expect
		.element(
			balances.getByRole("row", { name: /Checking.*-\$1,300\.00.*Matches/ }),
		)
		.toBeVisible();
	await expect
		.element(balances.getByRole("row", { name: /Visa.*\$100\.00.*Matches/ }))
		.toBeVisible();
	const flagTable = page.getByRole("table", { name: "Flag to Tag mapping" });
	await expect
		.element(flagTable.getByRole("row", { name: /Red.*Red.*1/ }))
		.toBeVisible();

	const nameInput = page.getByLabelText("Budget Name");
	await expect.element(nameInput).toHaveValue("Household");
	await nameInput.fill("Household Offline");
	await page.getByRole("button", { name: "Import Budget" }).click();

	await vi.waitFor(() =>
		expect(onCommitted).toHaveBeenCalledWith("new-ynab-zip-budget"),
	);
	expect(fetchMock).toHaveBeenNthCalledWith(
		1,
		"/api/budgets/import/preview",
		expect.objectContaining({
			method: "POST",
			body: JSON.stringify({
				source: "ynab",
				ynabZip: { fileName: "household.zip", zipBase64: expectedBase64 },
				ynabOptions: DEFAULT_YNAB_OPTIONS,
			}),
		}),
	);
	expect(fetchMock).toHaveBeenNthCalledWith(
		2,
		"/api/budgets/import",
		expect.objectContaining({
			method: "POST",
			body: JSON.stringify({
				source: "ynab",
				ynabZip: { fileName: "household.zip", zipBase64: expectedBase64 },
				ynabOptions: DEFAULT_YNAB_OPTIONS,
				name: "Household Offline",
			}),
		}),
	);
});

it("blocks commit on an invalid YNAB Export ZIP preview and resets back to the ZIP tab", async () => {
	stubApi({
		...ynabPreview,
		canCommit: false,
		errors: [
			"The ZIP archive is missing a YNAB Plan file (*Plan*.csv or *Budget*.csv).",
		],
		warnings: [],
		budget: null,
		modeSummary: null,
		counts: null,
		accounts: [],
		flagTagMappings: [],
	});

	const { onCommitted } = await renderWizard();

	await page.getByRole("radio", { name: "YNAB" }).click();
	await page.getByRole("tab", { name: "Upload YNAB Export ZIP" }).click();
	await page
		.getByLabelText("Choose YNAB export ZIP file")
		.upload(new File(["bad"], "broken.zip", { type: "application/zip" }));

	await expect
		.element(page.getByText(/missing a YNAB Plan file/i))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Import Budget" }))
		.toBeDisabled();
	await page.getByRole("button", { name: "Start over" }).click();

	await expect
		.element(page.getByRole("tab", { name: "Upload YNAB Export ZIP" }))
		.toHaveAttribute("aria-selected", "true");
	await expect
		.element(page.getByRole("button", { name: "Choose ZIP File" }))
		.toBeVisible();
	expect(onCommitted).not.toHaveBeenCalled();
});

/** A YNAB preview stub that re-stages from the request's `ynabOptions`. */
function stubOverridablePreview() {
	const previewBodies: Array<Record<string, unknown>> = [];
	const commitBodies: Array<Record<string, unknown>> = [];
	const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
		if (url === "/api/budgets/import/ynab/plans")
			return Response.json({ plans: DEFAULT_YNAB_PLANS });
		const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
		if (url === "/api/budgets/import") {
			commitBodies.push(body);
			return Response.json(
				{ id: "new-forecast-budget", name: "YNAB Household", mode: "forecast" },
				{ status: 201 },
			);
		}
		previewBodies.push(body);
		const options = (body.ynabOptions ?? {}) as YnabImportOptions;
		const asCard = options.lineOfCreditAsCreditCard?.includes("acc-old-loc");
		const forecast = options.targetMode === "forecast";
		const restaged: MigrationPreview = {
			...ynabPreview,
			budget: ynabPreview.budget && {
				...ynabPreview.budget,
				mode: forecast ? "forecast" : "zero_based",
			},
			modeSummary: forecast
				? "Forecast Mode (Category Layout) (chosen in this Preview). To switch modes later, use Fresh Start."
				: ynabPreview.modeSummary,
			warnings: forecast
				? [
						{
							code: "ynab_forecast_mode_omissions",
							message:
								"Targets and Credit Card Payment Categories are omitted in Forecast Mode: 1 Credit Card Payment Category won't be imported.",
						},
					]
				: ynabPreview.warnings,
			counts: ynabPreview.counts && {
				...ynabPreview.counts,
				budgetAccounts: asCard ? 2 : 1,
				trackingAccounts: asCard ? 1 : 2,
			},
			accounts: ynabPreview.accounts.map((account) =>
				account.ref === "acc-old-loc" && asCard
					? {
							...account,
							type: "credit_card",
							family: "budget",
							onBudget: true,
						}
					: account,
			),
		};
		return Response.json(restaged);
	});
	vi.stubGlobal("fetch", fetchMock);
	return { fetchMock, previewBodies, commitBodies };
}

it("re-stages the YNAB preview when toggling a lineOfCredit to Credit Card and switching to Forecast Mode, then commits the selected options", async () => {
	const secretPat = "ynab_wizard_override_pat";
	const localSetItem = vi.spyOn(Storage.prototype, "setItem");
	const { previewBodies, commitBodies } = stubOverridablePreview();
	const { onCommitted } = await renderWizard();

	await page.getByRole("radio", { name: "YNAB" }).click();
	await page.getByLabelText("YNAB Personal Access Token").fill(secretPat);
	await page.getByRole("button", { name: "Load YNAB Plans" }).click();
	await expect.element(page.getByLabelText("YNAB Plan")).toBeVisible();
	await page.getByRole("button", { name: "Preview Import" }).click();

	// Defaults: Zero-Based Mode, lineOfCredit as a Tracking Account, no Planned checkbox
	await expect
		.element(page.getByRole("radio", { name: "Zero-Based Mode" }))
		.toBeChecked();
	await expect
		.element(page.getByRole("radio", { name: "Forecast Mode" }))
		.not.toBeChecked();
	await expect
		.element(page.getByRole("checkbox", { name: /Seed monthly Planned/ }))
		.not.toBeInTheDocument();
	const locToggle = page.getByRole("combobox", { name: "Import Old HELOC as" });
	await expect
		.element(locToggle)
		.toHaveDisplayValue("Tracking Account (Other Liability)");
	await expect
		.element(page.getByRole("combobox", { name: "Import Home Mortgage as" }))
		.not.toBeInTheDocument();
	expect(previewBodies).toEqual([
		{
			source: "ynab",
			ynabApi: { accessToken: secretPat, planId: "plan-1" },
			ynabOptions: DEFAULT_YNAB_OPTIONS,
		},
	]);

	// Toggle the lineOfCredit to a Credit Card Budget Account
	await locToggle.selectOptions("Credit Card (Budget Account)");
	const counts = page.getByRole("table", { name: "Import counts" });
	await expect
		.element(counts.getByRole("row", { name: "Budget Accounts 2" }))
		.toBeVisible();
	await expect
		.element(locToggle)
		.toHaveDisplayValue("Credit Card (Budget Account)");
	expect(previewBodies[1]).toEqual({
		source: "ynab",
		ynabApi: { accessToken: secretPat, planId: "plan-1" },
		ynabOptions: {
			lineOfCreditAsCreditCard: ["acc-old-loc"],
			targetMode: "zero_based",
			seedForecastPlanned: false,
		},
	});

	// Switch to Forecast Mode: explicit omission warning + Planned seeding checkbox
	await page.getByRole("radio", { name: "Forecast Mode" }).click();
	await expect
		.element(page.getByText("Omitted in Forecast Mode"))
		.toBeVisible();
	await expect
		.element(
			page.getByText(
				/Targets, Target Snoozes, Assigned history, and Credit Card Payment Categories aren't imported/,
			),
		)
		.toBeVisible();
	await expect
		.element(page.getByText(/^Forecast Mode \(Category Layout\) \(chosen/))
		.toBeVisible();
	await vi.waitFor(() => expect(previewBodies).toHaveLength(3));
	expect(previewBodies[2]).toMatchObject({
		ynabOptions: {
			lineOfCreditAsCreditCard: ["acc-old-loc"],
			targetMode: "forecast",
			seedForecastPlanned: false,
		},
	});

	const seed = page.getByRole("checkbox", { name: /Seed monthly Planned/ });
	await expect.element(seed).not.toBeChecked();
	await seed.click();
	await expect.element(seed).toBeChecked();
	await vi.waitFor(() => expect(previewBodies).toHaveLength(4));
	expect(previewBodies[3]).toMatchObject({
		ynabOptions: {
			lineOfCreditAsCreditCard: ["acc-old-loc"],
			targetMode: "forecast",
			seedForecastPlanned: true,
		},
	});

	await page.getByRole("button", { name: "Import Budget" }).click();
	await vi.waitFor(() =>
		expect(onCommitted).toHaveBeenCalledWith("new-forecast-budget"),
	);
	expect(commitBodies).toEqual([
		{
			source: "ynab",
			ynabApi: { accessToken: secretPat, planId: "plan-1" },
			ynabOptions: {
				lineOfCreditAsCreditCard: ["acc-old-loc"],
				targetMode: "forecast",
				seedForecastPlanned: true,
			},
			name: "YNAB Household",
		},
	]);
	expect(localSetItem).not.toHaveBeenCalled();
});

it("drops Planned seeding when switching a YNAB Export ZIP preview back to Zero-Based Mode", async () => {
	const { previewBodies, commitBodies } = stubOverridablePreview();
	await renderWizard();

	await page.getByRole("radio", { name: "YNAB" }).click();
	await page.getByRole("tab", { name: "Upload YNAB Export ZIP" }).click();
	await page.getByLabelText("Choose YNAB export ZIP file").upload(
		new File([new Uint8Array([80, 75, 3, 4])], "household.zip", {
			type: "application/zip",
		}),
	);

	await page.getByRole("radio", { name: "Forecast Mode" }).click();
	await page.getByRole("checkbox", { name: /Seed monthly Planned/ }).click();
	await vi.waitFor(() => expect(previewBodies).toHaveLength(3));
	await page.getByRole("radio", { name: "Zero-Based Mode" }).click();
	await expect
		.element(page.getByRole("checkbox", { name: /Seed monthly Planned/ }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByText("Omitted in Forecast Mode"))
		.not.toBeInTheDocument();
	await vi.waitFor(() => expect(previewBodies).toHaveLength(4));
	expect(previewBodies[3]).toMatchObject({
		ynabOptions: {
			lineOfCreditAsCreditCard: [],
			targetMode: "zero_based",
			seedForecastPlanned: false,
		},
	});

	await page.getByRole("button", { name: "Import Budget" }).click();
	await vi.waitFor(() => expect(commitBodies).toHaveLength(1));
	expect(commitBodies[0]).toMatchObject({
		source: "ynab",
		ynabZip: { fileName: "household.zip" },
		ynabOptions: DEFAULT_YNAB_OPTIONS,
	});
});
