import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { MoveMoneyDialog } from "@/components/budget/move-money-dialog";
import { AddAccountDialog } from "@/components/navigation/add-account-dialog";
import { EditAccountDialog } from "@/components/register/edit-account-dialog";
import { ReconcileDialog } from "@/components/register/reconcile-dialog";
import type { GridData } from "@/lib/contracts/budget";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { makeAccount } from "../../src/__tests__/account-fixture";
import { pairingResponses } from "../../src/__tests__/loan-pairing-fixture";
import { captureVisual } from "../capture";
import {
	freezeVisualDate,
	restoreVisualStubs,
	settleDialog,
	stubVisualApi,
} from "../fixtures";
import {
	renderVisual,
	settleVisualFrame,
	type VisualViewport,
} from "../helpers";

beforeEach(freezeVisualDate);
afterEach(restoreVisualStubs);

const VIEWPORTS = ["desktop", "phone"] as const;

/** Too short for the taller dialogs, so they have to scroll. */
const SHORT_VIEWPORTS = {
	desktop: { width: 1280, height: 600 },
	phone: { width: 390, height: 640 },
} as const;

/** Tall enough for a Loan Account's terms and pairing without scrolling. */
const TALL_VIEWPORTS = {
	desktop: { width: 1280, height: 1300 },
	phone: { width: 390, height: 1700 },
} as const;

/** Answers what a Loan Account's pairing reads, with `account` in the Budget. */
function stubPairingApi(account?: AccountSummary) {
	const responses = pairingResponses("budget-1", { carTarget: 250_000 });
	stubVisualApi((url) =>
		url === "/api/budgets/budget-1/accounts"
			? account
				? [account]
				: []
			: responses[url.split("?")[0]],
	);
}

/** Scrolls a capped-height dialog to its footer. */
async function scrollToEnd(dialog: Element) {
	expect(dialog.scrollHeight).toBeGreaterThan(dialog.clientHeight);
	dialog.scrollTop = dialog.scrollHeight;
	await settleVisualFrame();
}

describe.each(VIEWPORTS)("account dialogs on %s", (viewport) => {
	async function openAddAccount(
		props: Partial<React.ComponentProps<typeof AddAccountDialog>> = {},
		size: VisualViewport = viewport,
	) {
		await renderVisual(
			<AddAccountDialog budgetId="budget-1" currency="USD" {...props} />,
			{ viewport: size },
		);
		await page.getByRole("button", { name: "Add Account" }).click();
		const dialog = page.getByRole("dialog", { name: "Add Account" });
		await settleDialog(dialog);
		return dialog;
	}

	it("renders Add Account", async () => {
		const dialog = await openAddAccount();

		await captureVisual(dialog, `add-account-${viewport}`);
	});

	it("renders Add Account for an investment", async () => {
		const dialog = await openAddAccount({ defaultType: "inv_brokerage" });

		await captureVisual(dialog, `add-account-investment-${viewport}`);
	});

	it("renders Add Account for a loan", async () => {
		stubPairingApi();
		const dialog = await openAddAccount(
			{ defaultType: "loan_mortgage" },
			TALL_VIEWPORTS[viewport],
		);
		await expect
			.element(dialog.getByRole("combobox", { name: "Category" }))
			.toBeVisible();

		await captureVisual(dialog, `add-account-loan-${viewport}`);
	});

	it("scrolls Add Account in a short viewport", async () => {
		const dialog = await openAddAccount(
			{ defaultType: "inv_brokerage" },
			SHORT_VIEWPORTS[viewport],
		);

		await captureVisual(dialog, `add-account-short-${viewport}`, {
			clipped: true,
		});
		await scrollToEnd(dialog.element());
		await captureVisual(dialog, `add-account-short-end-${viewport}`, {
			clipped: true,
		});
	});

	async function openEditAccount(
		account: AccountSummary,
		size: VisualViewport = viewport,
	) {
		await renderVisual(
			<EditAccountDialog
				budgetId="budget-1"
				account={account}
				currency="USD"
				attributionMembers={[
					{
						userId: "u-1",
						name: "Alex Rivera",
						avatarMode: "emoji",
						avatarEmoji: "🦊",
						hasAvatarImage: false,
					},
				]}
				open
				onOpenChange={() => {}}
			/>,
			{ viewport: size },
		);
		const dialog = page.getByRole("dialog", { name: "Edit Account" });
		await settleDialog(dialog);
		return dialog;
	}

	it("renders Edit Account for a budget account", async () => {
		const dialog = await openEditAccount(
			makeAccount({ notes: "Bills and groceries" }),
		);

		await captureVisual(dialog, `edit-account-${viewport}`);
	});

	it("renders Edit Account for a loan", async () => {
		const mortgage = makeAccount({
			name: "Home Mortgage",
			type: "loan_mortgage",
			onBudget: false,
			loanTerms: {
				aprBasisPoints: 625,
				minimumPayment: 218_000,
				monthlyEscrowFees: 42_000,
				paymentDueDay: 17,
			},
			autoInterestEnabled: true,
			pairedCategoryId: "car-payment",
		});
		stubPairingApi(mortgage);
		const dialog = await openEditAccount(mortgage, TALL_VIEWPORTS[viewport]);
		await expect
			.element(dialog.getByRole("combobox", { name: "Category" }))
			.toMatchTextContent("Car Payment");

		await captureVisual(dialog, `edit-account-loan-${viewport}`);
	});

	const closedHome = makeAccount({
		name: "Primary Home",
		type: "real_estate",
		onBudget: false,
		closed: true,
		closedDate: "2026-02-01",
	});

	it("renders Edit Account for a closed tracking account", async () => {
		const dialog = await openEditAccount(closedHome);

		await captureVisual(dialog, `edit-account-closed-${viewport}`);
	});

	it("scrolls Edit Account in a short viewport", async () => {
		const dialog = await openEditAccount(closedHome, SHORT_VIEWPORTS[viewport]);

		await scrollToEnd(dialog.element());
		await captureVisual(dialog, `edit-account-closed-end-${viewport}`, {
			clipped: true,
		});
	});

	it("renders Move Money with a preset move", async () => {
		await renderVisual(
			<MoveMoneyDialog
				budgetId="budget-1"
				month="2026-03"
				gridData={gridData}
				open
				onOpenChange={() => {}}
				presetSource="groceries"
				presetTarget="rent"
				presetAmount={12500}
			/>,
			{ viewport },
		);
		const dialog = page.getByRole("dialog", { name: "Move Money" });
		await settleDialog(dialog);

		await captureVisual(dialog, `move-money-${viewport}`);
	});

	async function openReconcile(statementBalance: number) {
		const account = makeAccount({
			name: "Checking",
			workingBalance: statementBalance,
			clearedBalance: statementBalance,
		});
		stubVisualApi((url) => {
			if (url === "/api/budgets/budget-1/bank-sync") {
				return {
					connections: [],
					links: [
						{
							accountId: account.id,
							lastSyncedBalance: 101250,
							lastSyncedBalanceAt: "2026-03-15T08:30:00.000Z",
						},
					],
				};
			}
			if (
				url.startsWith(
					`/api/budgets/budget-1/accounts/${account.id}/reconcile?`,
				)
			) {
				return {
					accountId: account.id,
					clearedBalance: 100000,
					statementBalance,
					difference: statementBalance - 100000,
					unreconciledCount: 4,
				};
			}
			return undefined;
		});
		await renderVisual(
			<ReconcileDialog
				budgetId="budget-1"
				account={account}
				currency="USD"
				open
				onOpenChange={() => {}}
			/>,
			{ viewport },
		);
		const dialog = page.getByRole("dialog", { name: "Reconcile Checking" });
		await expect
			.element(dialog.getByTestId("reconcile-cleared"))
			.toHaveTextContent("$1,000.00");
		await expect
			.element(dialog.getByRole("button", { name: /Use synced bank balance/ }))
			.toBeVisible();
		await settleDialog(dialog);
		return dialog;
	}

	it("renders Reconcile with a matching balance", async () => {
		const dialog = await openReconcile(100000);

		await captureVisual(dialog, `reconcile-matched-${viewport}`);
	});

	it("renders Reconcile with an adjustment to confirm", async () => {
		const dialog = await openReconcile(101250);

		await captureVisual(dialog, `reconcile-adjustment-${viewport}`);
	});
});

const details = {
	rollover: 0,
	notes: null,
	linkedAccountId: null,
	cashOverspent: 0,
	creditOverspent: 0,
	isHidden: false,
	activity: 0,
	plan: {
		target: null,
		targetProgress: null,
		targetSnoozed: false,
		scheduledOutflow: 0,
		scheduledCount: 0,
		funded: 0,
		needed: 0,
		status: "none",
	},
} as const;

const gridData: GridData = {
	targetsSummary: null,
	currency: "USD",
	month: "2026-03",
	readyToAssign: 5000,
	readyToAssignBreakdown: {
		inflows: 80000,
		leftoverFromPriorMonth: 0,
		assignedThisMonth: -75000,
		assignedInFuture: 0,
		priorCashOverspent: 0,
		stealingFromFuture: 0,
	},
	summary: {
		leftoverFromLastMonth: 0,
		totalAssigned: 75000,
		totalActivity: 0,
		totalAvailable: 75000,
		totalUnderfunded: 0,
	},
	groups: [
		{
			id: "group",
			name: "Essentials",
			kind: "expense",
			sortOrder: 0,
			isHidden: false,
			assigned: 75000,
			activity: 0,
			available: 75000,
			categories: [
				{
					...details,
					id: "groceries",
					name: "Groceries",
					sortOrder: 0,
					assigned: 40000,
					available: 40000,
				},
				{
					...details,
					id: "rent",
					name: "Rent",
					sortOrder: 1,
					assigned: 35000,
					available: 35000,
				},
			],
		},
	],
};
