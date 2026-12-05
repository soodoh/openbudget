import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ImportDialog } from "@/components/register/import-dialog";
import { guessCsvColumnMapClient } from "@/components/register/register-constants";
import type { AccountSummary } from "@/lib/contracts/ledger";
import type {
	ImportCommitResponse,
	ImportPreviewResponse,
} from "@/lib/contracts/planning";

const { previewMutate, commitMutate, createMappingMutate } = vi.hoisted(() => ({
	previewMutate: vi.fn(),
	commitMutate: vi.fn(),
	createMappingMutate: vi.fn(),
}));

vi.mock("@/lib/hooks/use-imports", () => ({
	useImportMappings: () => ({ data: [] }),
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
			guessCsvColumnMapClient(["Date", "Debit Amount", "Credit Amount"]),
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
				guessCsvColumnMapClient(["Date", "Payee", "Amount", idHeader]).importId,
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
});
