import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ReconcileDialog } from "@/components/register/reconcile-dialog";
import type { BankAccountLinkDto } from "@/lib/contracts/bank-sync";
import type { AccountSummary, ReconcilePreview } from "@/lib/contracts/ledger";
import { makeAccount } from "../../account-fixture";

const { reconcileMutate, previewQueryImpl, bankLinks } = vi.hoisted(() => ({
	reconcileMutate: vi.fn(),
	previewQueryImpl: vi.fn(),
	bankLinks: { current: [] as BankAccountLinkDto[] },
}));

vi.mock("@/lib/hooks/use-bank-sync", () => ({
	useBankAccountLinks: () => ({ data: bankLinks.current }),
}));

vi.mock("@/lib/hooks/use-accounts", () => ({
	useReconcilePreview: (
		_budgetId: string,
		accountId: string,
		asOfDate: string,
		statementBalance: number,
	) =>
		previewQueryImpl(accountId, asOfDate, statementBalance) as {
			data: ReconcilePreview | undefined;
			isLoading: boolean;
			isFetching?: boolean;
			isError?: boolean;
			error?: Error | null;
		},
	useReconcileAccount: () => ({
		mutate: reconcileMutate,
		isPending: false,
	}),
}));

const account: AccountSummary = makeAccount({
	id: "acc-checking",
	name: "Checking",
	type: "checking",
	workingBalance: 100000,
	clearedBalance: 100000,
});

beforeEach(() => {
	bankLinks.current = [];
	reconcileMutate.mockReset();
	previewQueryImpl.mockReset();
	previewQueryImpl.mockImplementation(
		(accountId: string, _date: string, statementBalance: number) => ({
			data: accountId
				? {
						accountId,
						clearedBalance: 100000,
						statementBalance,
						difference: statementBalance - 100000,
						unreconciledCount: 4,
					}
				: undefined,
			isLoading: false,
			isFetching: false,
			isError: false,
			error: null,
		}),
	);
});

describe("ReconcileDialog", () => {
	it("reconciles directly when cleared balance matches statement balance (zero difference)", async () => {
		const onOpenChange = vi.fn();
		await render(
			<ReconcileDialog
				budgetId="budget-1"
				account={account}
				currency="USD"
				open
				onOpenChange={onOpenChange}
			/>,
		);

		await expect
			.element(page.getByTestId("reconcile-cleared"))
			.toHaveTextContent("$1,000.00");
		await expect
			.element(page.getByTestId("reconcile-difference"))
			.toHaveTextContent("$0.00");
		await expect
			.element(page.getByTestId("reconcile-lock-count"))
			.toMatchTextContent("4 cleared transactions");

		const reconcileBtn = page.getByRole("button", { name: "Reconcile Now" });
		await expect.element(reconcileBtn).toBeEnabled();
		await reconcileBtn.click();

		expect(reconcileMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: "acc-checking",
				statementBalance: 100000,
				createAdjustment: false,
			}),
			expect.objectContaining({ onSuccess: expect.any(Function) }),
		);
		reconcileMutate.mock.calls[0][1].onSuccess();
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});

	it("requires explicit adjustment opt-in when statement balance differs from cleared balance", async () => {
		await render(
			<ReconcileDialog
				budgetId="budget-1"
				account={account}
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		// Enter math expression totaling $1,025.50 -> difference of +$25.50
		await page.getByLabelText("Statement Balance (USD)").fill("1000 + 25.50");

		await expect
			.element(page.getByTestId("reconcile-difference"))
			.toHaveTextContent("$25.50");

		const adjustBtn = page.getByRole("button", {
			name: "Create Adjustment & Reconcile",
		});
		await expect.element(adjustBtn).toBeDisabled();

		await page
			.getByLabelText("Create balance adjustment and reconcile")
			.click();
		await expect.element(adjustBtn).toBeEnabled();
		await adjustBtn.click();

		expect(reconcileMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: "acc-checking",
				statementBalance: 102550,
				createAdjustment: true,
			}),
			expect.any(Object),
		);
	});

	it("disables Reconcile and avoids fallback balances while preview is loading", async () => {
		previewQueryImpl.mockImplementation(() => ({
			data: undefined,
			isLoading: true,
			isFetching: true,
			isError: false,
			error: null,
		}));

		await render(
			<ReconcileDialog
				budgetId="budget-1"
				account={account}
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await expect
			.element(page.getByTestId("reconcile-cleared"))
			.toHaveTextContent("Loading...");
		await expect
			.element(page.getByTestId("reconcile-difference"))
			.toHaveTextContent("Loading...");
		await expect
			.element(page.getByTestId("reconcile-lock-count"))
			.toMatchTextContent("Calculating cleared transactions");
		await expect
			.element(page.getByRole("button", { name: "Reconcile Now" }))
			.toBeDisabled();
	});

	it("shows preview error alert and blocks reconciliation when preview fails", async () => {
		previewQueryImpl.mockImplementation(() => ({
			data: undefined,
			isLoading: false,
			isFetching: false,
			isError: true,
			error: new Error("Preview service unavailable"),
		}));

		await render(
			<ReconcileDialog
				budgetId="budget-1"
				account={account}
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await expect
			.element(page.getByTestId("reconcile-preview-error"))
			.toMatchTextContent("Preview service unavailable");
		await expect
			.element(page.getByTestId("reconcile-cleared"))
			.toHaveTextContent("—");
		await expect
			.element(page.getByRole("button", { name: "Reconcile Now" }))
			.toBeDisabled();
	});

	const linkedChecking = (
		overrides: Partial<BankAccountLinkDto> = {},
	): BankAccountLinkDto => ({
		id: "link-1",
		bankConnectionId: "connection-1",
		accountId: "acc-checking",
		accountName: "Checking",
		accountType: "checking",
		externalAccountId: "ACT-1",
		syncMode: "transactions_and_balance",
		syncStartDate: "2025-11-01",
		lastSyncedBalance: 123456,
		lastSyncedBalanceAt: "2025-12-05T12:00:00.000Z",
		warnings: [],
		...overrides,
	});
	const syncedBalanceChip = () =>
		page.getByRole("button", { name: /Use synced bank balance/ });

	it("fills the statement balance from the synced bank balance in one click", async () => {
		bankLinks.current = [linkedChecking()];
		await render(
			<ReconcileDialog
				budgetId="budget-1"
				account={account}
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await expect.element(syncedBalanceChip()).toMatchTextContent("$1,234.56");
		await expect.element(syncedBalanceChip()).toMatchTextContent("Dec 5, 2025");
		await syncedBalanceChip().click();

		await expect
			.element(page.getByLabelText("Statement Balance (USD)"))
			.toHaveValue("1234.56");
		await expect
			.element(page.getByTestId("reconcile-statement"))
			.toHaveTextContent("$1,234.56");
		await expect
			.element(page.getByTestId("reconcile-difference"))
			.toHaveTextContent("$234.56");
	});

	it("keeps the dialog within a phone screen when the bank balance chip shows", async () => {
		await page.viewport(390, 844);
		bankLinks.current = [linkedChecking()];
		await render(
			<ReconcileDialog
				budgetId="budget-1"
				account={account}
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await expect.element(syncedBalanceChip()).toBeVisible();
		const dialog = page.getByRole("dialog").element();
		expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
	});

	it.each([
		["unlinked accounts", [linkedChecking({ accountId: "acc-other" })]],
		[
			"linked accounts without a synced balance yet",
			[linkedChecking({ lastSyncedBalance: null, lastSyncedBalanceAt: null })],
		],
	])("shows no synced balance chip for %s", async (_case, links) => {
		bankLinks.current = links;
		await render(
			<ReconcileDialog
				budgetId="budget-1"
				account={account}
				currency="USD"
				open
				onOpenChange={vi.fn()}
			/>,
		);

		await expect
			.element(page.getByTestId("reconcile-cleared"))
			.toHaveTextContent("$1,000.00");
		await expect.element(syncedBalanceChip()).not.toBeInTheDocument();
	});
});
