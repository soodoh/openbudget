import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ImportDialog } from "@/components/register/import-dialog";
import type { AccountSummary } from "@/lib/contracts/ledger";
import type {
	ImportCommitResponse,
	ImportMappingDto,
	ImportPreviewResponse,
} from "@/lib/contracts/planning";
import { guessCsvColumnMap } from "@/lib/csv-import";

const {
	previewMutate,
	commitMutate,
	createMappingMutate,
	importMappingsState,
} = vi.hoisted(() => ({
	previewMutate: vi.fn(),
	commitMutate: vi.fn(),
	createMappingMutate: vi.fn(),
	importMappingsState: { current: [] as ImportMappingDto[] },
}));

vi.mock("@/lib/hooks/use-imports", () => ({
	useImportMappings: () => ({ data: importMappingsState.current }),
	useCreateImportMapping: () => ({
		mutate: createMappingMutate,
		isPending: false,
	}),
	usePreviewImport: () => ({ mutate: previewMutate, isPending: false }),
	useCommitImport: () => ({ mutate: commitMutate, isPending: false }),
}));

const accounts: AccountSummary[] = [
	{
		id: "acc-checking",
		budgetId: "budget-1",
		name: "Checking",
		type: "checking",
		onBudget: true,
		closed: false,
		closedDate: null,
		notes: null,
		sortOrder: 0,
		workingBalance: 50000,
		clearedBalance: 50000,
		unclearedBalance: 0,
		linkedCategoryId: null,
	},
	{
		id: "acc-savings",
		budgetId: "budget-1",
		name: "Savings",
		type: "savings",
		onBudget: true,
		closed: false,
		closedDate: null,
		notes: null,
		sortOrder: 1,
		workingBalance: 100000,
		clearedBalance: 100000,
		unclearedBalance: 0,
		linkedCategoryId: null,
	},
];

beforeEach(() => {
	previewMutate.mockReset();
	commitMutate.mockReset();
	createMappingMutate.mockReset();
	importMappingsState.current = [];
});

describe("ImportDialog CSV/OFX preview, commit, and error handling", () => {
	it("previews CSV rows with ready/duplicate/invalid counts and displays commit summary", async () => {
		const mockPreview: ImportPreviewResponse = {
			columns: ["Date", "Payee", "Memo", "Amount"],
			rows: [
				{
					rowNumber: 1,
					date: "2026-03-01",
					amount: -5425,
					payeeName: "Grocery Store",
					originalStatement: "Grocery Store",
					memo: "Weekly shop",
					importId: "csv:abc:1",
					status: "ready",
					error: null,
				},
				{
					rowNumber: 2,
					date: "2026-03-02",
					amount: -1200,
					payeeName: "Coffee Shop",
					originalStatement: "Coffee Shop",
					memo: null,
					importId: "csv:dup:1",
					status: "duplicate",
					error: null,
				},
				{
					rowNumber: 3,
					date: null,
					amount: null,
					payeeName: "Bad Row",
					originalStatement: "Bad Row",
					memo: null,
					importId: null,
					status: "invalid",
					error: 'Invalid date: "not-a-date"',
				},
			],
		};

		const mockCommit: ImportCommitResponse = {
			importedCount: 1,
			duplicateCount: 1,
			invalidCount: 1,
		};

		previewMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.(mockPreview);
		});
		commitMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.(mockCommit);
		});

		await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		// Switch to paste mode and paste CSV contents
		await page.getByRole("button", { name: "Paste Text" }).click();
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill(
				"Date,Payee,Memo,Amount\n2026-03-01,Grocery Store,Weekly shop,-54.25\n2026-03-02,Coffee Shop,,-12.00\nnot-a-date,Bad Row,,10.00",
			);

		// CSV Column mapper auto-detects columns
		await expect.element(page.getByTestId("csv-column-mapper")).toBeVisible();

		await page.getByRole("button", { name: "Preview Import" }).click();

		await expect
			.element(page.getByTestId("import-ready-count"))
			.toHaveTextContent("Ready: 1");
		await expect
			.element(page.getByTestId("import-duplicate-count"))
			.toHaveTextContent("Duplicate: 1");
		await expect
			.element(page.getByTestId("import-invalid-count"))
			.toHaveTextContent("Invalid: 1");
		await expect
			.element(page.getByText('Invalid date: "not-a-date"'))
			.toBeVisible();

		await page.getByRole("button", { name: "Confirm Import (1)" }).click();

		expect(commitMutate).toHaveBeenCalledTimes(1);
		await expect.element(page.getByTestId("import-summary")).toBeVisible();
		await expect
			.element(page.getByTestId("import-summary"))
			.toMatchTextContent(
				"Imported 1 transaction, skipped 1 duplicate, 1 invalid.",
			);
	});

	it("displays clear error banner when preview fails", async () => {
		previewMutate.mockImplementation((_input, opts) => {
			opts?.onError?.(new Error("Malformed OFX file: no transactions found"));
		});

		await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await page.getByRole("button", { name: "Paste Text" }).click();
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill("<OFX>broken</OFX>");
		await page.getByRole("button", { name: "Preview Import" }).click();

		await expect.element(page.getByTestId("import-error")).toBeVisible();
		await expect
			.element(page.getByTestId("import-error"))
			.toMatchTextContent("Malformed OFX file: no transactions found");
	});

	it("displays error alert without success summary when commit fails after a successful preview", async () => {
		const mockPreview: ImportPreviewResponse = {
			columns: ["Date", "Payee", "Amount"],
			rows: [
				{
					rowNumber: 1,
					date: "2026-03-01",
					amount: -2500,
					payeeName: "Bakery",
					originalStatement: "Bakery",
					memo: null,
					importId: "csv:1",
					status: "ready",
					error: null,
				},
			],
		};

		previewMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.(mockPreview);
		});
		commitMutate.mockImplementation((_input, opts) => {
			opts?.onError?.(new Error("Target account is closed"));
		});

		await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await page.getByRole("button", { name: "Paste Text" }).click();
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill("Date,Payee,Amount\n2026-03-01,Bakery,-25.00");
		await page.getByRole("button", { name: "Preview Import" }).click();

		await expect
			.element(page.getByTestId("import-ready-count"))
			.toHaveTextContent("Ready: 1");

		await page.getByRole("button", { name: "Confirm Import (1)" }).click();

		expect(commitMutate).toHaveBeenCalledTimes(1);
		await expect.element(page.getByTestId("import-error")).toBeVisible();
		await expect
			.element(page.getByTestId("import-error"))
			.toMatchTextContent("Target account is closed");
		await expect
			.element(page.getByTestId("import-summary"))
			.not.toBeInTheDocument();
	});

	it("discards stale preview responses when inputs change and commits the exact previewed payload", async () => {
		let pendingCallbacks: {
			onSuccess?: (res: ImportPreviewResponse) => void;
		} | null = null;

		previewMutate.mockImplementation((_input, opts) => {
			pendingCallbacks = opts;
		});

		const readyPreview: ImportPreviewResponse = {
			columns: ["Date", "Payee", "Amount"],
			rows: [
				{
					rowNumber: 1,
					date: "2026-03-01",
					amount: -1000,
					payeeName: "Shop",
					originalStatement: "Shop",
					memo: null,
					importId: "csv:1",
					status: "ready",
					error: null,
				},
			],
		};

		await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await page.getByRole("button", { name: "Paste Text" }).click();
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill("Date,Payee,Amount\n2026-03-01,Shop,-10.00");
		await page.getByRole("button", { name: "Preview Import" }).click();

		// Switch account BEFORE first preview resolves -> invalidates request #1
		const staleCallbacks = pendingCallbacks as {
			onSuccess?: (res: ImportPreviewResponse) => void;
		} | null;
		await page.getByLabelText("Target account").click();
		await page.getByRole("option", { name: "Savings", exact: true }).click();

		// Stale response arrives late -> must be ignored
		staleCallbacks?.onSuccess?.(readyPreview);

		await expect
			.element(page.getByTestId("import-preview-results"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Confirm Import (0)" }))
			.toBeDisabled();

		// Now preview for Savings and commit
		previewMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.(readyPreview);
		});
		commitMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				importedCount: 1,
				duplicateCount: 0,
				invalidCount: 0,
			});
		});

		await page.getByRole("button", { name: "Preview Import" }).click();
		await expect
			.element(page.getByRole("button", { name: "Confirm Import (1)" }))
			.toBeEnabled();
		await page.getByRole("button", { name: "Confirm Import (1)" }).click();

		expect(commitMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: "acc-savings",
				fileType: "csv",
				contents: "Date,Payee,Amount\n2026-03-01,Shop,-10.00",
			}),
			expect.any(Object),
		);
	});

	it("auto-maps split Debit Amount / Credit Amount columns and bank import ID headers without reversing debits", async () => {
		expect(
			guessCsvColumnMap(["Date", "Debit Amount", "Credit Amount"]),
		).toEqual({
			date: "Date",
			outflow: "Debit Amount",
			inflow: "Credit Amount",
		});

		for (const idHeader of [
			"import_id",
			"import id",
			"FITID",
			"Transaction ID",
			"transaction_id",
			"Reference",
			"ID",
		]) {
			expect(
				guessCsvColumnMap(["Date", "Payee", "Amount", idHeader]).importId,
			).toBe(idHeader);
		}

		previewMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				columns: ["Date", "Debit Amount", "Credit Amount", "FITID"],
				rows: [
					{
						rowNumber: 1,
						date: "2026-03-01",
						amount: -4250,
						payeeName: null,
						originalStatement: null,
						memo: null,
						importId: "TXN-100",
						status: "ready",
						error: null,
					},
				],
			});
		});

		await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await page.getByRole("button", { name: "Paste Text" }).click();
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill("Date,Debit Amount,Credit Amount,FITID\n2026-03-01,42.50,,TXN-100");

		await expect
			.element(page.getByLabelText("Outflow Column"))
			.toMatchTextContent("Debit Amount");
		await expect
			.element(page.getByLabelText("Inflow Column"))
			.toMatchTextContent("Credit Amount");
		await expect
			.element(page.getByLabelText("Import ID Column"))
			.toMatchTextContent("FITID");

		await page.getByRole("button", { name: "Preview Import" }).click();

		expect(previewMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				columnMap: {
					date: "Date",
					outflow: "Debit Amount",
					inflow: "Credit Amount",
					importId: "FITID",
				},
			}),
			expect.any(Object),
		);
	});

	it("preserves completion summary when accounts array identity changes after commit", async () => {
		previewMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				columns: ["Date", "Payee", "Amount"],
				rows: [
					{
						rowNumber: 1,
						date: "2026-03-01",
						amount: -1500,
						payeeName: "Cafe",
						originalStatement: "Cafe",
						memo: null,
						importId: "csv:cafe",
						status: "ready",
						error: null,
					},
				],
			});
		});
		commitMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				importedCount: 1,
				duplicateCount: 0,
				invalidCount: 0,
			});
		});

		const onOpenChange = vi.fn();
		const screen = await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={onOpenChange}
			/>,
		);

		await page.getByRole("button", { name: "Paste Text" }).click();
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill("Date,Payee,Amount\n2026-03-01,Cafe,-15.00");
		await page.getByRole("button", { name: "Preview Import" }).click();
		await page.getByRole("button", { name: "Confirm Import (1)" }).click();

		await expect.element(page.getByTestId("import-summary")).toBeVisible();

		// Simulate accounts query refetch creating a new array reference while dialog stays open
		await screen.rerender(
			<ImportDialog
				budgetId="budget-1"
				accounts={[...accounts]}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={onOpenChange}
			/>,
		);

		await expect.element(page.getByTestId("import-summary")).toBeVisible();
	});

	it("auto-detects YNAB Register CSV preset on file upload and paste, selects split Inflow/Outflow mode, and clears indicator on non-YNAB CSV", async () => {
		const ynabCsv = `\uFEFF${[
			"Account,Flag,Date,Payee,Category Group/Category,Category Group,Category,Memo,Outflow,Inflow,Cleared",
			'Checking,,03/15/2026,Grocery Store,Everyday: Groceries,Everyday,Groceries,Weekly shop,"$42.50","$0.00",Cleared',
			'Checking,Blue,03/16/2026,Employer,Inflow: Ready to Assign,Inflow,Ready to Assign,Paycheck,"$0.00","$1,250.00",Reconciled',
		].join("\n")}`;

		previewMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				columns: [
					"Account",
					"Flag",
					"Date",
					"Payee",
					"Category Group/Category",
					"Category Group",
					"Category",
					"Memo",
					"Outflow",
					"Inflow",
					"Cleared",
				],
				detectedPreset: "YNAB Register CSV",
				rows: [
					{
						rowNumber: 1,
						date: "2026-03-15",
						amount: -4250,
						payeeName: "Grocery Store",
						originalStatement: "Grocery Store",
						memo: "Weekly shop",
						importId: "csv:1",
						status: "ready",
						error: null,
					},
				],
			});
		});

		await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		// Upload a YNAB Register CSV file via the file input
		const fileInput = document.querySelector(
			'input[type="file"][aria-label="Choose import file"]',
		) as HTMLInputElement;
		const file = new File([ynabCsv], "YNAB-Register.csv", {
			type: "text/csv",
		});
		const dt = new DataTransfer();
		dt.items.add(file);
		Object.defineProperty(fileInput, "files", {
			value: dt.files,
			configurable: true,
		});
		fileInput.dispatchEvent(new Event("change", { bubbles: true }));

		await expect.element(page.getByTestId("csv-detected-preset")).toBeVisible();
		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.toHaveTextContent("Detected: YNAB Register CSV");

		// Split Inflow / Outflow mode auto-selected and columns mapped
		await expect
			.element(page.getByLabelText("Date Column"))
			.toMatchTextContent("Date");
		await expect
			.element(page.getByLabelText("Payee Column"))
			.toMatchTextContent("Payee");
		await expect
			.element(page.getByLabelText("Memo Column"))
			.toMatchTextContent("Memo");
		await expect
			.element(page.getByLabelText("Outflow Column"))
			.toMatchTextContent("Outflow");
		await expect
			.element(page.getByLabelText("Inflow Column"))
			.toMatchTextContent("Inflow");
		await expect
			.element(page.getByLabelText("Amount Column"))
			.not.toBeInTheDocument();

		await page.getByRole("button", { name: "Preview Import" }).click();
		expect(previewMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				columnMap: {
					date: "Date",
					payee: "Payee",
					memo: "Memo",
					outflow: "Outflow",
					inflow: "Inflow",
				},
			}),
			expect.any(Object),
		);

		// Switching to Paste Text and pasting a standard single-amount bank CSV clears the YNAB indicator
		await page.getByRole("button", { name: "Paste Text" }).click();
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill("Date,Payee,Amount\n2026-03-20,Coffee,-5.00");

		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByLabelText("Amount Column"))
			.toMatchTextContent("Amount");
	});

	it("preserves manual column overrides and user-saved mapping presets when importing a YNAB Register CSV", async () => {
		importMappingsState.current = [
			{
				id: "preset-ynab-cleared",
				budgetId: "budget-1",
				name: "YNAB Cleared Notes",
				fileType: "csv",
				columnMap: {
					date: "Date",
					payee: "Payee",
					memo: "Cleared",
					outflow: "Outflow",
					inflow: "Inflow",
				},
			},
		];

		const ynabCsv = [
			"Account,Flag,Date,Payee,Category Group/Category,Category Group,Category,Memo,Outflow,Inflow,Cleared",
			'Checking,,03/15/2026,Grocery Store,Everyday: Groceries,Everyday,Groceries,Weekly shop,"$42.50","$0.00",Cleared',
		].join("\n");

		previewMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				columns: [
					"Account",
					"Flag",
					"Date",
					"Payee",
					"Category Group/Category",
					"Category Group",
					"Category",
					"Memo",
					"Outflow",
					"Inflow",
					"Cleared",
				],
				detectedPreset: "YNAB Register CSV",
				rows: [
					{
						rowNumber: 1,
						date: "2026-03-15",
						amount: -4250,
						payeeName: "Grocery Store",
						originalStatement: "Grocery Store",
						memo: "Everyday: Groceries",
						importId: "csv:1",
						status: "ready",
						error: null,
					},
				],
			});
		});
		commitMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				importedCount: 1,
				duplicateCount: 0,
				invalidCount: 0,
			});
		});

		await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await page.getByRole("button", { name: "Paste Text" }).click();
		await page.getByLabelText("Paste CSV or OFX Contents").fill(ynabCsv);

		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.toHaveTextContent("Detected: YNAB Register CSV");

		// Manually override Memo Column to Category Group/Category
		await page.getByLabelText("Memo Column").click();
		await page
			.getByRole("option", { name: "Category Group/Category", exact: true })
			.click();

		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.toHaveTextContent("Detected: YNAB Register CSV (customized)");

		await page.getByRole("button", { name: "Preview Import" }).click();
		expect(previewMutate).toHaveBeenLastCalledWith(
			expect.objectContaining({
				columnMap: {
					date: "Date",
					payee: "Payee",
					memo: "Category Group/Category",
					outflow: "Outflow",
					inflow: "Inflow",
				},
			}),
			expect.any(Object),
		);

		// Load a saved user preset -> applies saved columnMap unchanged and hides auto-detected badge
		await page.getByLabelText("Saved mapping preset").click();
		await page
			.getByRole("option", { name: "YNAB Cleared Notes", exact: true })
			.click();

		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByLabelText("Memo Column"))
			.toMatchTextContent("Cleared");

		await page.getByRole("button", { name: "Preview Import" }).click();
		await page.getByRole("button", { name: "Confirm Import (1)" }).click();

		const expectedSavedMap = {
			date: "Date",
			payee: "Payee",
			memo: "Cleared",
			outflow: "Outflow",
			inflow: "Inflow",
		};
		expect(previewMutate).toHaveBeenLastCalledWith(
			expect.objectContaining({ columnMap: expectedSavedMap }),
			expect.any(Object),
		);
		expect(commitMutate).toHaveBeenCalledWith(
			expect.objectContaining({ columnMap: expectedSavedMap }),
			expect.any(Object),
		);
	});

	it("resets prior CSV column mappings when switching through OFX and re-detects YNAB Register CSV cleanly", async () => {
		const ynabCsv = [
			"Account,Flag,Date,Payee,Category Group/Category,Category Group,Category,Memo,Outflow,Inflow,Cleared",
			'Checking,,03/15/2026,Grocery Store,Everyday: Groceries,Everyday,Groceries,Weekly shop,"$42.50","$0.00",Cleared',
		].join("\n");

		previewMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				columns: [
					"Account",
					"Flag",
					"Date",
					"Payee",
					"Category Group/Category",
					"Category Group",
					"Category",
					"Memo",
					"Outflow",
					"Inflow",
					"Cleared",
				],
				detectedPreset: "YNAB Register CSV",
				rows: [],
			});
		});

		await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		// First load a generic single-amount CSV so columnMap.date and Amount are populated
		await page.getByRole("button", { name: "Paste Text" }).click();
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill("Date,Description,Amount\n2026-03-01,Cafe,-12.00");
		await expect
			.element(page.getByLabelText("Amount Column"))
			.toMatchTextContent("Amount");

		// Switch to OFX, paste YNAB Register CSV while in OFX mode, then switch back to CSV
		await page.getByLabelText("File format").click();
		await page
			.getByRole("option", { name: "OFX / QFX (.ofx)", exact: true })
			.click();

		await page.getByLabelText("Paste CSV or OFX Contents").fill(ynabCsv);

		await page.getByLabelText("File format").click();
		await page.getByRole("option", { name: "CSV (.csv)", exact: true }).click();

		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.toHaveTextContent("Detected: YNAB Register CSV");
		await expect
			.element(page.getByLabelText("Outflow Column"))
			.toMatchTextContent("Outflow");
		await expect
			.element(page.getByLabelText("Inflow Column"))
			.toMatchTextContent("Inflow");

		await page.getByRole("button", { name: "Preview Import" }).click();
		expect(previewMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				columnMap: {
					date: "Date",
					payee: "Payee",
					memo: "Memo",
					outflow: "Outflow",
					inflow: "Inflow",
				},
			}),
			expect.any(Object),
		);
	});

	it("auto-detects Monarch Money CSV preset, populates Original Statement selector, and preserves manual overrides and saved presets", async () => {
		importMappingsState.current = [
			{
				id: "preset-custom",
				budgetId: "budget-1",
				name: "Saved Custom Preset",
				fileType: "csv",
				columnMap: {
					date: "Date",
					payee: "Original Statement",
					memo: "Category",
					amount: "Amount",
				},
			},
		];

		const monarchCsvWithId = [
			"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Hidden,Id",
			"2026-03-10,Blue Bottle Coffee,Coffee Shops,Checking,SQ *BLUE BOTTLE COFFEE 042,Morning latte,-6.50,coffee,Shared,False,monarch-101",
		].join("\n");

		previewMutate.mockImplementation((input, opts) => {
			opts?.onSuccess?.({
				columns: [
					"Date",
					"Merchant",
					"Category",
					"Account",
					"Original Statement",
					"Notes",
					"Amount",
					"Tags",
					"Owner",
					"Hidden",
					"Id",
				],
				rows: [
					{
						rowNumber: 1,
						date: "2026-03-10",
						amount: -650,
						payeeName: "Blue Bottle Coffee",
						originalStatement: input.columnMap?.originalStatement
							? "SQ *BLUE BOTTLE COFFEE 042"
							: "Blue Bottle Coffee",
						memo: input.columnMap?.memo === "Tags" ? "coffee" : "Morning latte",
						importId: "csv:monarch-101",
						status: "ready",
						error: null,
					},
				],
			});
		});
		commitMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				importedCount: 1,
				duplicateCount: 0,
				invalidCount: 0,
			});
		});

		await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await page.getByRole("button", { name: "Paste Text" }).click();
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill(monarchCsvWithId);

		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.toHaveTextContent("Detected: Monarch Money");
		await expect
			.element(page.getByLabelText("Date Column"))
			.toMatchTextContent("Date");
		await expect
			.element(page.getByLabelText("Payee Column"))
			.toMatchTextContent("Merchant");
		await expect
			.element(page.getByLabelText("Original Statement Column"))
			.toMatchTextContent("Original Statement");
		await expect
			.element(page.getByLabelText("Memo Column"))
			.toMatchTextContent("Notes");
		await expect
			.element(page.getByLabelText("Import ID Column"))
			.toMatchTextContent("Id");
		await expect
			.element(page.getByLabelText("Amount Column"))
			.toMatchTextContent("Amount");

		// Loading a saved user mapping preset applies the saved mapping and hides the auto-detected badge
		await page.getByLabelText("Saved mapping preset").click();
		await page
			.getByRole("option", { name: "Saved Custom Preset", exact: true })
			.click();

		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByLabelText("Payee Column"))
			.toMatchTextContent("Original Statement");
		await expect
			.element(page.getByLabelText("Original Statement Column"))
			.toMatchTextContent("Not mapped");
		await expect
			.element(page.getByLabelText("Memo Column"))
			.toMatchTextContent("Category");

		// Switching Saved mapping preset back to Custom Mapping does not falsely re-display Detected: Monarch Money
		await page.getByLabelText("Saved mapping preset").click();
		await page
			.getByRole("option", { name: "Custom Mapping", exact: true })
			.click();
		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.not.toBeInTheDocument();

		// Pasting an 8-column Monarch CSV without Id detects Monarch Money with Import ID unmapped
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill(
				"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags\n2026-03-10,Whole Foods,Groceries,Checking,WHOLEFDS #102,Dinner,-42.00,food",
			);

		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.toHaveTextContent("Detected: Monarch Money");
		await expect
			.element(page.getByLabelText("Original Statement Column"))
			.toMatchTextContent("Original Statement");
		await expect
			.element(page.getByLabelText("Import ID Column"))
			.toMatchTextContent("Not mapped");

		// Pasting a generic bank CSV does not show the Monarch preset indicator
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill("Date,Description,Amount\n2026-03-11,Bakery,-12.00");

		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByLabelText("Payee Column"))
			.toMatchTextContent("Description");
		await expect
			.element(page.getByLabelText("Original Statement Column"))
			.toMatchTextContent("Not mapped");

		// Re-pasting Monarch CSV, manually overriding Memo Column to "Tags", and committing preserves the override across preview and commit
		await page
			.getByLabelText("Paste CSV or OFX Contents")
			.fill(monarchCsvWithId);
		await page.getByLabelText("Memo Column").click();
		await page.getByRole("option", { name: "Tags", exact: true }).click();
		await expect
			.element(page.getByLabelText("Memo Column"))
			.toMatchTextContent("Tags");

		await page.getByRole("button", { name: "Preview Import" }).click();
		await page.getByRole("button", { name: "Confirm Import (1)" }).click();

		const expectedOverriddenMap = {
			date: "Date",
			payee: "Merchant",
			originalStatement: "Original Statement",
			memo: "Tags",
			amount: "Amount",
			importId: "Id",
		};
		expect(previewMutate).toHaveBeenCalledWith(
			expect.objectContaining({ columnMap: expectedOverriddenMap }),
			expect.any(Object),
		);
		expect(commitMutate).toHaveBeenCalledWith(
			expect.objectContaining({ columnMap: expectedOverriddenMap }),
			expect.any(Object),
		);
		await expect.element(page.getByTestId("import-summary")).toBeVisible();
	});

	it("detects Monarch preset on CSV file upload, supports clearing Original Statement override on commit, and saves Original Statement in user presets", async () => {
		const monarchCsv = [
			"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags",
			"2026-03-15,Trader Joe's,Groceries,Checking,TRADER JOE'S #124,Weekly groceries,-54.20,food",
		].join("\n");

		previewMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				columns: [
					"Date",
					"Merchant",
					"Category",
					"Account",
					"Original Statement",
					"Notes",
					"Amount",
					"Tags",
				],
				rows: [
					{
						rowNumber: 1,
						date: "2026-03-15",
						amount: -5420,
						payeeName: "Trader Joe's",
						originalStatement: "Trader Joe's",
						memo: "Weekly groceries",
						importId: "csv:hash:1",
						status: "ready",
						error: null,
					},
				],
			});
		});
		commitMutate.mockImplementation((_input, opts) => {
			opts?.onSuccess?.({
				importedCount: 1,
				duplicateCount: 0,
				invalidCount: 0,
			});
		});

		await render(
			<ImportDialog
				budgetId="budget-1"
				accounts={accounts}
				defaultAccountId="acc-checking"
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		const fileInput = (await page
			.getByLabelText("Choose import file")
			.element()) as HTMLInputElement;
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(
			new File([monarchCsv], "monarch-export.csv", { type: "text/csv" }),
		);
		fileInput.files = dataTransfer.files;
		fileInput.dispatchEvent(new Event("change", { bubbles: true }));

		await expect
			.element(page.getByText("Loaded: monarch-export.csv"))
			.toBeVisible();
		await expect
			.element(page.getByTestId("csv-detected-preset"))
			.toHaveTextContent("Detected: Monarch Money");
		await expect
			.element(page.getByLabelText("Original Statement Column"))
			.toMatchTextContent("Original Statement");

		// Save current mapping (with Original Statement) as a user preset
		await page
			.getByLabelText("Save mapping preset name")
			.fill("My Monarch Checking");
		await page.getByRole("button", { name: "Save Preset" }).click();

		expect(createMappingMutate).toHaveBeenCalledWith(
			{
				name: "My Monarch Checking",
				fileType: "csv",
				columnMap: {
					date: "Date",
					payee: "Merchant",
					originalStatement: "Original Statement",
					memo: "Notes",
					amount: "Amount",
				},
			},
			expect.any(Object),
		);

		// Manually unmap Original Statement Column and confirm preview + commit preserve that override
		await page.getByLabelText("Original Statement Column").click();
		await page.getByRole("option", { name: "Not mapped", exact: true }).click();
		await expect
			.element(page.getByLabelText("Original Statement Column"))
			.toMatchTextContent("Not mapped");

		await page.getByRole("button", { name: "Preview Import" }).click();
		await page.getByRole("button", { name: "Confirm Import (1)" }).click();

		const expectedOverriddenMap = {
			date: "Date",
			payee: "Merchant",
			memo: "Notes",
			amount: "Amount",
		};
		expect(previewMutate).toHaveBeenCalledWith(
			expect.objectContaining({ columnMap: expectedOverriddenMap }),
			expect.any(Object),
		);
		expect(commitMutate).toHaveBeenCalledWith(
			expect.objectContaining({ columnMap: expectedOverriddenMap }),
			expect.any(Object),
		);
	});
});
