import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ScheduledSection } from "@/components/register/scheduled-section";
import type { GridGroup } from "@/lib/contracts/budget";
import {
	SCHEDULE_FREQUENCIES,
	SCHEDULE_FREQUENCY_LABELS,
} from "@/lib/contracts/common";
import type { AccountSummary } from "@/lib/contracts/ledger";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";

const {
	useScheduledMock,
	createMutate,
	updateMutate,
	deleteMutate,
	postMutate,
	skipMutate,
} = vi.hoisted(() => ({
	useScheduledMock: vi.fn(),
	createMutate: vi.fn(),
	updateMutate: vi.fn(),
	deleteMutate: vi.fn(),
	postMutate: vi.fn(),
	skipMutate: vi.fn(),
}));

vi.mock("@/lib/hooks/use-payees", () => ({
	usePayees: () => ({
		data: [{ id: "p-1", name: "Electric Co", autoCategoryId: null }],
	}),
}));

vi.mock("@/lib/hooks/use-scheduled-transactions", () => ({
	useScheduledTransactions: (budgetId: string) => useScheduledMock(budgetId),
	useCreateScheduledTransaction: () => ({
		mutate: createMutate,
		isPending: false,
	}),
	useUpdateScheduledTransaction: () => ({
		mutate: updateMutate,
		isPending: false,
	}),
	useDeleteScheduledTransaction: () => ({
		mutate: deleteMutate,
		isPending: false,
	}),
	usePostScheduledOccurrence: () => ({
		mutate: postMutate,
		isPending: false,
	}),
	useSkipScheduledOccurrence: () => ({
		mutate: skipMutate,
		isPending: false,
	}),
}));

const accounts: AccountSummary[] = [
	{
		id: "acc-checking",
		budgetId: "budget-1",
		name: "Main Checking",
		type: "checking",
		onBudget: true,
		closed: false,
		notes: null,
		sortOrder: 0,
		workingBalance: 100000,
		clearedBalance: 100000,
		unclearedBalance: 0,
		linkedCategoryId: null,
	},
];

const transferAccounts: AccountSummary[] = [
	...accounts,
	{ ...accounts[0], id: "acc-savings", name: "Savings", type: "savings" },
	{
		...accounts[0],
		id: "acc-brokerage",
		name: "Brokerage",
		type: "other_asset",
		onBudget: false,
	},
	{
		...accounts[0],
		id: "acc-closed",
		name: "Closed Savings",
		type: "savings",
		closed: true,
	},
];

const groups: GridGroup[] = [
	{
		id: "grp-1",
		name: "Bills",
		sortOrder: 0,
		isHidden: false,
		assigned: 0,
		activity: 0,
		available: 0,
		categories: [
			{
				id: "cat-util",
				name: "Utilities",
				sortOrder: 0,
				isHidden: false,
				assigned: 0,
				activity: 0,
				available: 0,
				notes: null,
				linkedAccountId: null,
				cashOverspent: 0,
				creditOverspent: 0,
				plan: {
					target: null,
					scheduledOutflow: 0,
					scheduledCount: 0,
					funded: 0,
					needed: 0,
					status: "none",
				},
			},
		],
	},
];

const sampleSchedules: ScheduledTransactionDto[] = [
	{
		id: "sched-active",
		accountId: "acc-checking",
		accountName: "Main Checking",
		transferAccountId: null,
		transferAccountName: null,
		frequency: "twice_a_month",
		intervalDays: null,
		nextDate: "2026-04-01",
		endDate: null,
		anchorDay: 1,
		autoPost: true,
		status: "active",
		amount: -150000,
		payeeId: "p-1",
		payeeName: "Landlord",
		categoryId: "cat-util",
		categoryName: "Utilities",
		memo: "Rent",
		tags: [],
	},
	{
		id: "sched-reminder",
		accountId: "acc-checking",
		accountName: "Main Checking",
		transferAccountId: null,
		transferAccountName: null,
		frequency: "every_3_months",
		intervalDays: null,
		nextDate: "2026-04-15",
		endDate: null,
		anchorDay: 15,
		autoPost: false,
		status: "active",
		amount: -8500,
		payeeId: "p-1",
		payeeName: "Electric Co",
		categoryId: "cat-util",
		categoryName: "Utilities",
		memo: null,
		tags: [],
	},
	{
		id: "sched-paused",
		accountId: "acc-checking",
		accountName: "Main Checking",
		transferAccountId: null,
		transferAccountName: null,
		frequency: "monthly",
		intervalDays: null,
		nextDate: "2026-05-01",
		endDate: null,
		anchorDay: 1,
		autoPost: true,
		status: "paused",
		amount: -1500,
		payeeId: null,
		payeeName: "Gym",
		categoryId: "cat-util",
		categoryName: "Utilities",
		memo: null,
		tags: [],
	},
	{
		id: "sched-ended",
		accountId: "acc-checking",
		accountName: "Main Checking",
		transferAccountId: null,
		transferAccountName: null,
		frequency: "once",
		intervalDays: null,
		nextDate: "2026-03-01",
		endDate: null,
		anchorDay: 1,
		autoPost: true,
		status: "ended",
		amount: -5000,
		payeeId: null,
		payeeName: "One-off Fee",
		categoryId: "cat-util",
		categoryName: "Utilities",
		memo: null,
		tags: [],
	},
];

beforeEach(() => {
	useScheduledMock.mockReset();
	createMutate.mockReset();
	updateMutate.mockReset();
	deleteMutate.mockReset();
	postMutate.mockReset();
	skipMutate.mockReset();
	useScheduledMock.mockReturnValue({ data: sampleSchedules });
});

describe("ScheduledSection", () => {
	it.each(["zero_based", "forecast"] as const)(
		"adapts the transfer selector, Payee and Category in %s",
		async (budgetMode) => {
			await render(
				<ScheduledSection
					budgetId="budget-1"
					budgetMode={budgetMode}
					accounts={transferAccounts}
					groups={groups}
					currency="USD"
					timezone="UTC"
				/>,
			);
			await page.getByRole("button", { name: "Add Scheduled" }).click();
			await expect
				.element(page.getByLabelText("Payee", { exact: true }))
				.toBeVisible();
			const transferAccount = page.getByLabelText("Transfer Account", {
				exact: true,
			});
			await transferAccount.click();
			await expect
				.element(page.getByRole("option", { name: "Main Checking" }))
				.not.toBeInTheDocument();
			await expect
				.element(page.getByRole("option", { name: "Closed Savings" }))
				.not.toBeInTheDocument();
			await page.getByRole("option", { name: "Savings", exact: true }).click();
			await expect
				.element(page.getByLabelText("Payee", { exact: true }))
				.not.toBeInTheDocument();
			await expect
				.element(page.getByLabelText("Category", { exact: true }))
				.not.toBeInTheDocument();
			const submit = page.getByRole("button", { name: "Create Schedule" });
			await page.getByLabelText("Outflow (USD)").fill("25");
			await submit.click();
			expect(createMutate).toHaveBeenLastCalledWith(
				expect.objectContaining({
					accountId: "acc-checking",
					transferAccountId: "acc-savings",
					payeeId: null,
					categoryId: null,
				}),
				expect.anything(),
			);
			createMutate.mockClear();

			await transferAccount.click();
			await page
				.getByRole("option", { name: "Brokerage", exact: true })
				.click();
			const category = page.getByLabelText("Category", { exact: true });
			await expect.element(category).toBeVisible();
			await expect
				.element(page.getByLabelText("Payee", { exact: true }))
				.not.toBeInTheDocument();
			await submit.click();
			if (budgetMode === "zero_based") {
				expect(createMutate).not.toHaveBeenCalled();
				await expect
					.element(page.getByRole("alert"))
					.toMatchTextContent(/select a category/i);
				await category.click();
				await page
					.getByRole("option", { name: "Utilities", exact: true })
					.click();
				await submit.click();
			}
			expect(createMutate).toHaveBeenLastCalledWith(
				expect.objectContaining({
					transferAccountId: "acc-brokerage",
					payeeId: null,
					categoryId: budgetMode === "zero_based" ? "cat-util" : null,
				}),
				expect.anything(),
			);
		},
	);

	it("shows the destination in upcoming rows and blocks Enter Now for a closed destination", async () => {
		useScheduledMock.mockReturnValue({
			data: [
				{
					...sampleSchedules[0],
					id: "sched-transfer",
					transferAccountId: "acc-closed",
					transferAccountName: "Closed Savings",
					payeeId: null,
					payeeName: null,
					categoryId: null,
					categoryName: null,
				},
			],
		});
		await render(
			<ScheduledSection
				budgetId="budget-1"
				budgetMode="zero_based"
				accounts={transferAccounts}
				groups={groups}
				currency="USD"
				timezone="UTC"
				accountId="acc-checking"
			/>,
		);
		await page
			.getByRole("button", { name: "Scheduled Transactions (1)" })
			.click();
		const row = page.getByTestId("scheduled-row-sched-transfer");
		await expect
			.element(row.getByText("Transfer to Closed Savings (Closed)"))
			.toBeVisible();
		await expect
			.element(row.getByRole("button", { name: "Enter Now" }))
			.toBeDisabled();
		await expect
			.element(row.getByText("Ready to Assign"))
			.not.toBeInTheDocument();
		await row
			.getByRole("button", { name: /Edit scheduled.*Closed Savings/ })
			.click();
		await expect
			.element(page.getByLabelText("Transfer Account", { exact: true }))
			.toMatchTextContent("Closed Savings (Closed)");
		await page.getByRole("button", { name: "Save Changes" }).click();
		expect(updateMutate).not.toHaveBeenCalled();
	});

	it("exposes all 14 frequencies, custom_days interval, Auto-post toggle with variable-bill helper copy, and status controls in the form", async () => {
		await render(
			<ScheduledSection
				budgetId="budget-1"
				budgetMode="zero_based"
				accounts={accounts}
				groups={groups}
				currency="USD"
				timezone="America/New_York"
			/>,
		);

		await page.getByRole("button", { name: "Add Scheduled" }).click();

		// Verify Auto-post on due date defaults to checked with variable-bill helper copy
		const autoPostCheckbox = page.getByLabelText("Auto-post on due date");
		await expect.element(autoPostCheckbox).toBeChecked();
		await expect.element(page.getByText(/variable bills/i)).toBeVisible();

		// Open frequency select and verify all 14 frequency options exist
		await page.getByLabelText("Frequency").click();
		for (const freq of SCHEDULE_FREQUENCIES) {
			await expect
				.element(
					page.getByRole("option", {
						name: SCHEDULE_FREQUENCY_LABELS[freq],
						exact: true,
					}),
				)
				.toBeVisible();
		}

		// Choose Custom Days and confirm interval input appears
		await page
			.getByRole("option", { name: "Custom Days", exact: true })
			.click();
		await expect
			.element(page.getByLabelText("Repeat every (days)"))
			.toBeVisible();
		await page.getByLabelText("Repeat every (days)").fill("10");

		// Toggle Auto-post off and choose Paused status
		await autoPostCheckbox.click();
		await expect.element(autoPostCheckbox).not.toBeChecked();

		await page.getByLabelText("Status").click();
		await expect
			.element(page.getByRole("option", { name: "Active", exact: true }))
			.toBeVisible();
		await expect
			.element(page.getByRole("option", { name: "Paused", exact: true }))
			.toBeVisible();
		await expect
			.element(page.getByRole("option", { name: "Ended", exact: true }))
			.toBeVisible();
		await page.getByRole("option", { name: "Paused", exact: true }).click();

		await page.getByLabelText("Outflow (USD)").fill("42.50");
		await page.getByRole("button", { name: "Create Schedule" }).click();

		expect(createMutate).toHaveBeenCalledTimes(1);
		expect(createMutate.mock.calls[0][0]).toMatchObject({
			accountId: "acc-checking",
			frequency: "custom_days",
			intervalDays: 10,
			autoPost: false,
			status: "paused",
			amount: -4250,
		});
	});

	it("renders frequency badges, Auto-post vs Reminder only cues, lifecycle actions, and Enter Now/Skip/Edit controls for Editors", async () => {
		await render(
			<ScheduledSection
				budgetId="budget-1"
				budgetMode="zero_based"
				accounts={accounts}
				groups={groups}
				currency="USD"
				timezone="UTC"
			/>,
		);

		const drawer = page.getByRole("button", {
			name: /Scheduled Transactions \(4\)/,
		});
		const activeRow = page.getByTestId("scheduled-row-sched-active");
		await expect.element(drawer).toHaveAttribute("aria-expanded", "false");
		await drawer.click();
		await expect.element(drawer).toHaveAttribute("aria-expanded", "true");
		await expect.element(activeRow).toBeVisible();
		await expect.element(activeRow).toMatchTextContent("Twice a Month");
		await expect.element(activeRow).toMatchTextContent("Auto-post");
		await activeRow.getByRole("button", { name: "Enter Now" }).click();
		expect(postMutate).toHaveBeenCalledWith("sched-active", expect.anything());
		await activeRow.getByRole("button", { name: "Skip" }).click();
		expect(skipMutate).toHaveBeenCalledWith("sched-active", expect.anything());
		await activeRow.getByRole("button", { name: "Pause" }).click();
		expect(updateMutate).toHaveBeenCalledWith(
			{ scheduleId: "sched-active", status: "paused" },
			expect.anything(),
		);

		const reminderRow = page.getByTestId("scheduled-row-sched-reminder");
		await expect.element(reminderRow).toMatchTextContent("Every 3 Months");
		await expect.element(reminderRow).toMatchTextContent("Reminder only");

		const pausedRow = page.getByTestId("scheduled-row-sched-paused");
		await expect.element(pausedRow).toMatchTextContent("Paused");
		await expect
			.element(pausedRow.getByRole("button", { name: "Enter Now" }))
			.not.toBeInTheDocument();
		await pausedRow.getByRole("button", { name: "Resume" }).click();
		expect(updateMutate).toHaveBeenCalledWith(
			{ scheduleId: "sched-paused", status: "active" },
			expect.anything(),
		);

		const endedRow = page.getByTestId("scheduled-row-sched-ended");
		await expect.element(endedRow).toMatchTextContent("Ended");
		await expect
			.element(endedRow.getByRole("button", { name: "Enter Now" }))
			.not.toBeInTheDocument();
		await expect
			.element(endedRow.getByRole("button", { name: "Skip" }))
			.not.toBeInTheDocument();

		await reminderRow.getByRole("button", { name: "End", exact: true }).click();
		expect(updateMutate).toHaveBeenCalledWith(
			{ scheduleId: "sched-reminder", status: "ended" },
			expect.anything(),
		);
		await reminderRow
			.getByRole("button", { name: "Edit scheduled Electric Co" })
			.click();
		const dialog = page.getByRole("dialog", {
			name: "Edit Scheduled Transaction",
		});
		await expect
			.element(dialog.getByLabelText("Frequency"))
			.toMatchTextContent("Every 3 Months");
		await expect
			.element(dialog.getByLabelText("Auto-post on due date"))
			.not.toBeChecked();
	});

	it("keeps Viewer members strictly read-only while displaying frequency and Auto-post/Reminder cues", async () => {
		await render(
			<ScheduledSection
				budgetId="budget-1"
				budgetMode="zero_based"
				accounts={accounts}
				groups={groups}
				currency="USD"
				timezone="UTC"
				readOnly
			/>,
		);

		await expect
			.element(page.getByRole("button", { name: "Add Scheduled" }))
			.not.toBeInTheDocument();

		await page
			.getByRole("button", { name: /Scheduled Transactions \(4\)/ })
			.click();

		const activeRow = page.getByTestId("scheduled-row-sched-active");
		await expect.element(activeRow).toMatchTextContent("Twice a Month");
		await expect.element(activeRow).toMatchTextContent("Auto-post");
		await expect
			.element(activeRow.getByRole("button", { name: "Enter Now" }))
			.not.toBeInTheDocument();
		await expect
			.element(activeRow.getByRole("button", { name: "Skip" }))
			.not.toBeInTheDocument();
		await expect
			.element(activeRow.getByRole("button", { name: "Pause" }))
			.not.toBeInTheDocument();
		await expect
			.element(activeRow.getByRole("button", { name: "End" }))
			.not.toBeInTheDocument();

		const pausedRow = page.getByTestId("scheduled-row-sched-paused");
		await expect
			.element(pausedRow.getByRole("button", { name: "Resume" }))
			.not.toBeInTheDocument();
	});
});
