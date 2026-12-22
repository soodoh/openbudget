import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { AccountBalanceHistory } from "@/components/register/account-balance-history";
import type {
	AccountBalanceSnapshotDto,
	AccountSummary,
	ImportAccountBalanceSnapshotsCsvResult,
} from "@/lib/contracts/ledger";

const { useSnapshotsMock, upsertMutate, deleteMutate, importMutate } =
	vi.hoisted(() => ({
		useSnapshotsMock: vi.fn(),
		upsertMutate: vi.fn(),
		deleteMutate: vi.fn(),
		importMutate: vi.fn(),
	}));

vi.mock("@/lib/hooks/use-account-balance-snapshots", () => ({
	useAccountBalanceSnapshots: (...args: unknown[]) => useSnapshotsMock(...args),
	useUpsertAccountBalanceSnapshot: () => ({
		mutate: upsertMutate,
		isPending: false,
	}),
	useDeleteAccountBalanceSnapshot: () => ({
		mutate: deleteMutate,
		isPending: false,
	}),
	useImportAccountBalanceSnapshotsCsv: () => ({
		mutate: importMutate,
		isPending: false,
	}),
}));

const mockAccount: AccountSummary = {
	id: "acc-home",
	budgetId: "budget-1",
	name: "Primary Home",
	type: "real_estate",
	onBudget: false,
	closed: false,
	closedDate: null,
	notes: "123 Oak St",
	sortOrder: 0,
	workingBalance: 45000000,
	clearedBalance: 45000000,
	unclearedBalance: 0,
	linkedCategoryId: null,
};

const mockSnapshots: AccountBalanceSnapshotDto[] = [
	{
		id: "snap-feb",
		accountId: "acc-home",
		date: "2026-02-28",
		balance: 46000000,
		source: "csv",
		createdAt: "2026-03-01T00:00:00.000Z",
		updatedAt: "2026-03-01T00:00:00.000Z",
	},
	{
		id: "snap-jan",
		accountId: "acc-home",
		date: "2026-01-31",
		balance: 45000000,
		source: "manual",
		createdAt: "2026-02-01T00:00:00.000Z",
		updatedAt: "2026-02-01T00:00:00.000Z",
	},
];

function renderHistory(
	props?: Partial<React.ComponentProps<typeof AccountBalanceHistory>>,
) {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={queryClient}>
			<AccountBalanceHistory
				budgetId="budget-1"
				account={mockAccount}
				currency="USD"
				readOnly={false}
				{...props}
			/>
		</QueryClientProvider>,
	);
}

describe("AccountBalanceHistory", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		useSnapshotsMock.mockReturnValue({
			data: mockSnapshots,
			isLoading: false,
			isError: false,
			error: null,
		});
	});

	it("renders dated snapshots and supports manual add, edit (upsert), and delete for Owner/Editor", async () => {
		await renderHistory({ readOnly: false });

		const febRow = page.getByTestId("snapshot-row-2026-02-28");
		await expect.element(febRow).toMatchTextContent("2026-02-28");
		await expect.element(febRow).toMatchTextContent("$460,000.00");
		await expect.element(febRow).toMatchTextContent("CSV Import");

		const janRow = page.getByTestId("snapshot-row-2026-01-31");
		await expect.element(janRow).toMatchTextContent("$450,000.00");
		await expect.element(janRow).toMatchTextContent("Manual");

		// Manual add
		await page.getByRole("button", { name: "Add Snapshot" }).click();
		await expect.element(page.getByLabelText("Date")).toBeEnabled();
		await page.getByLabelText("Date").fill("2026-03-31");
		await page.getByLabelText("Balance (USD)").fill("470000.50");
		await page.getByRole("button", { name: "Save Snapshot" }).click();

		expect(upsertMutate).toHaveBeenCalledWith(
			{
				date: "2026-03-31",
				balance: 47000050,
				source: "manual",
			},
			expect.any(Object),
		);

		// Edit existing snapshot (loads existing date and balance, locks date to prevent duplicating)
		upsertMutate.mockReset();
		await page.getByLabelText("Edit snapshot 2026-01-31").click();
		await expect.element(page.getByLabelText("Date")).toBeDisabled();
		await expect.element(page.getByLabelText("Date")).toHaveValue("2026-01-31");
		await expect
			.element(page.getByLabelText("Balance (USD)"))
			.toHaveValue("450000.00");
		await page.getByLabelText("Balance (USD)").fill("452500.00");
		await page.getByRole("button", { name: "Update Snapshot" }).click();

		expect(upsertMutate).toHaveBeenCalledWith(
			{
				date: "2026-01-31",
				balance: 45250000,
				source: "manual",
			},
			expect.any(Object),
		);

		// Delete snapshot
		await page.getByLabelText("Delete snapshot 2026-02-28").click();
		expect(deleteMutate).toHaveBeenCalledWith("snap-feb", expect.any(Object));
	});

	it("supports Balance History CSV (date,balance) import flow", async () => {
		importMutate.mockImplementation(
			(
				_input: unknown,
				options?: {
					onSuccess?: (result: ImportAccountBalanceSnapshotsCsvResult) => void;
				},
			) => {
				options?.onSuccess?.({
					importedCount: 2,
					createdCount: 1,
					updatedCount: 1,
					snapshots: [],
				});
			},
		);

		await renderHistory({ readOnly: false });

		await page.getByRole("button", { name: "Import CSV" }).click();
		await expect
			.element(
				page.getByRole("heading", { name: "Import Balance History CSV" }),
			)
			.toBeVisible();

		const csv = "date,balance\n2026-02-28,462000.00\n2026-03-31,470000.00";
		await page.getByLabelText("CSV Content (date,balance)").fill(csv);
		await page.getByRole("button", { name: "Import Snapshots" }).click();

		expect(importMutate).toHaveBeenCalledWith(
			{ contents: csv },
			expect.any(Object),
		);
		await expect
			.element(page.getByTestId("balance-history-import-success"))
			.toMatchTextContent("Imported 2 snapshots (1 added, 1 updated).");
	});

	it("renders strictly read-only Balance History for Viewer", async () => {
		await renderHistory({ readOnly: true });

		await expect
			.element(page.getByTestId("snapshot-row-2026-02-28"))
			.toMatchTextContent("$460,000.00");
		await expect
			.element(page.getByRole("button", { name: "Add Snapshot" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Import CSV" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByLabelText("Edit snapshot 2026-02-28"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByLabelText("Delete snapshot 2026-02-28"))
			.not.toBeInTheDocument();
	});
});
