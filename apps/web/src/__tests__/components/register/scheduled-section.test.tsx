import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ScheduledSection } from "@/components/register/scheduled-section";
import type { GridGroup } from "@/lib/contracts/budget";
import {
	SCHEDULE_FREQUENCIES,
	SCHEDULE_FREQUENCY_LABELS,
} from "@/lib/contracts/common";
import type { AccountSummary, TagSummary } from "@/lib/contracts/ledger";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import { makeAccount } from "../../account-fixture";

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
		data: [
			{
				id: "p-1",
				name: "Electric Co",
				autoCategoryId: null,
				autoCategoryMode: "auto_learn",
			},
			{
				id: "p-learned",
				name: "Power Co",
				autoCategoryId: "cat-util",
				autoCategoryMode: "auto_learn",
			},
			{
				id: "p-off",
				name: "Water Co",
				autoCategoryId: "cat-util",
				autoCategoryMode: "off",
			},
			{
				id: "p-hidden",
				name: "Old Gym",
				autoCategoryId: null,
				autoCategoryMode: "auto_learn",
				isHidden: true,
			},
		],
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
	makeAccount({
		id: "acc-checking",
		name: "Main Checking",
		type: "checking",
		workingBalance: 100000,
		clearedBalance: 100000,
	}),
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
		kind: "expense",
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
				rollover: 0,
				notes: null,
				linkedAccountId: null,
				cashOverspent: 0,
				creditOverspent: 0,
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
		splits: [],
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
		splits: [],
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
		splits: [],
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
		splits: [],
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

const tax: TagSummary = {
	id: "tag-tax",
	budgetId: "budget-1",
	name: "Tax",
	color: "purple",
	isArchived: false,
	sortOrder: 0,
	usageCount: 0,
	usage: { transactions: 0, splits: 0, scheduledTransactions: 0, total: 0 },
};

describe("ScheduledSection", () => {
	it.each(["zero_based", "forecast"] as const)(
		"edits scheduled split lines with live balance and %s transfer validation",
		async (budgetMode) => {
			await render(
				<ScheduledSection
					budgetId="budget-1"
					budgetMode={budgetMode}
					accounts={transferAccounts}
					groups={groups}
					tags={[tax]}
					currency="USD"
					timezone="UTC"
				/>,
			);
			await page.getByRole("button", { name: "Add Scheduled" }).click();
			await page.getByLabelText("Outflow (USD)").fill("50");
			await page.getByRole("button", { name: "Add Split" }).click();
			await expect
				.element(page.getByLabelText("Category", { exact: true }))
				.not.toBeInTheDocument();
			await expect
				.element(page.getByLabelText("Transfer Account", { exact: true }))
				.toBeDisabled();
			await page.getByLabelText("Split 1 outflow").fill("20");
			const submit = page.getByRole("button", { name: "Create Schedule" });
			await expect
				.element(page.getByText(/remaining to assign/i))
				.toMatchTextContent("-$30.00");
			await expect.element(submit).toBeDisabled();
			await page.getByLabelText("Split 1 payee").click();
			await page.getByRole("option", { name: "Electric Co" }).click();
			await page.getByLabelText("Split 1 category").click();
			await page.getByRole("option", { name: "Utilities" }).click();
			await page.getByLabelText("Split 1 memo").fill("Utility bill");
			await page.getByRole("button", { name: "Split 1 tags" }).click();
			await page.getByRole("option", { name: "Tax" }).click();
			await page.getByRole("button", { name: "Split 1 tags" }).click();
			await page.getByRole("button", { name: "Add Split" }).click();
			await page.getByLabelText("Split 2 outflow").fill("30");
			await page.getByLabelText("Split 2 transfer account").click();
			await page.getByRole("option", { name: "Brokerage" }).click();
			await expect
				.element(page.getByText(/remaining to assign/i))
				.toMatchTextContent("$0.00");
			await submit.click();
			if (budgetMode === "zero_based") {
				expect(createMutate).not.toHaveBeenCalled();
				await expect
					.element(page.getByRole("alert"))
					.toMatchTextContent(/select a category for split 2/i);
				await page.getByLabelText("Split 2 category").click();
				await page.getByRole("option", { name: "Utilities" }).click();
				await submit.click();
			}
			expect(createMutate).toHaveBeenCalledWith(
				expect.objectContaining({
					amount: -5000,
					categoryId: null,
					transferAccountId: null,
					splits: [
						{
							amount: -2000,
							categoryId: "cat-util",
							payeeId: "p-1",
							transferAccountId: null,
							memo: "Utility bill",
							tagIds: ["tag-tax"],
						},
						{
							amount: -3000,
							categoryId: budgetMode === "zero_based" ? "cat-util" : null,
							payeeId: null,
							transferAccountId: "acc-brokerage",
							memo: null,
							tagIds: [],
						},
					],
				}),
				expect.anything(),
			);
		},
	);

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

	it.each([
		["Power Co", "p-learned", "cat-util"],
		["Water Co", "p-off", null],
	] as const)(
		"prefills the category from %s's auto-categorization unless it is Off",
		async (payeeName, payeeId, categoryId) => {
			await render(
				<ScheduledSection
					budgetId="budget-1"
					budgetMode="forecast"
					accounts={accounts}
					groups={groups}
					currency="USD"
					timezone="UTC"
				/>,
			);
			await page.getByRole("button", { name: "Add Scheduled" }).click();
			await page.getByLabelText("Payee", { exact: true }).click();
			await page.getByRole("option", { name: payeeName }).click();
			await page.getByLabelText("Outflow (USD)").fill("60");
			await page.getByRole("button", { name: "Create Schedule" }).click();

			expect(createMutate).toHaveBeenCalledWith(
				expect.objectContaining({ payeeId, categoryId }),
				expect.anything(),
			);
		},
	);

	it("loads a split template for editing and prevents Enter Now when a split destination is closed", async () => {
		useScheduledMock.mockReturnValue({
			data: [
				{
					...sampleSchedules[0],
					amount: -5000,
					categoryId: null,
					categoryName: null,
					splits: [
						{
							id: "original-bill",
							amount: -2000,
							categoryId: "cat-util",
							payeeId: "p-1",
							memo: "Monthly utility bill",
							transferAccountId: null,
							tags: [tax],
						},
						{
							id: "original-transfer",
							amount: -3000,
							categoryId: null,
							payeeId: null,
							memo: null,
							transferAccountId: "acc-closed",
							tags: [],
						},
					],
				},
			],
		});
		await render(
			<ScheduledSection
				budgetId="budget-1"
				budgetMode="zero_based"
				accounts={transferAccounts}
				groups={groups}
				tags={[tax]}
				currency="USD"
				timezone="UTC"
			/>,
		);
		await page
			.getByRole("button", { name: "Scheduled Transactions (1)" })
			.click();
		const row = page.getByTestId("scheduled-row-sched-active");
		await expect.element(row.getByText("Split (2)")).toBeVisible();
		await expect
			.element(row.getByRole("button", { name: "Enter Now" }))
			.toBeDisabled();
		await row.getByRole("button", { name: "Edit scheduled Landlord" }).click();
		await expect
			.element(page.getByLabelText("Split 1 memo"))
			.toHaveValue("Monthly utility bill");
		await expect
			.element(page.getByLabelText("Split 1 payee"))
			.toMatchTextContent("Electric Co");
		await expect
			.element(page.getByLabelText("Split 1 category"))
			.toMatchTextContent("Utilities");
		await expect
			.element(page.getByLabelText("Split 2 transfer account"))
			.toMatchTextContent("Closed Savings (Closed)");
		await page.getByLabelText("Split 2 transfer account").click();
		await page.getByRole("option", { name: "Savings", exact: true }).click();
		await page.getByRole("button", { name: "Save Changes" }).click();
		expect(updateMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				scheduleId: "sched-active",
				splits: [
					expect.objectContaining({
						amount: -2000,
						tagIds: ["tag-tax"],
						payeeId: "p-1",
					}),
					expect.objectContaining({
						amount: -3000,
						transferAccountId: "acc-savings",
					}),
				],
			}),
			expect.anything(),
		);
	});

	it("keeps the selected historical category available without offering other categories in a hidden group", async () => {
		useScheduledMock.mockReturnValue({
			data: [
				{
					...sampleSchedules[0],
					categoryId: null,
					categoryName: null,
					splits: [
						{
							id: "original-bill",
							amount: -150000,
							categoryId: "cat-util",
							payeeId: null,
							memo: null,
							transferAccountId: null,
							tags: [],
						},
					],
				},
			],
		});
		const hiddenGroups = [
			{
				...groups[0],
				isHidden: true,
				categories: [
					{ ...groups[0].categories[0], isHidden: true },
					{
						...groups[0].categories[0],
						id: "cat-other",
						name: "Other Utilities",
					},
				],
			},
		];
		await render(
			<ScheduledSection
				budgetId="budget-1"
				budgetMode="zero_based"
				accounts={accounts}
				groups={hiddenGroups}
				currency="USD"
				timezone="UTC"
			/>,
		);
		await page
			.getByRole("button", { name: "Scheduled Transactions (1)" })
			.click();
		await page.getByRole("button", { name: "Edit scheduled Landlord" }).click();
		await page.getByLabelText("Split 1 category").click();
		await expect
			.element(page.getByRole("option", { name: "Utilities", exact: true }))
			.toBeVisible();
		await expect
			.element(
				page.getByRole("option", { name: "Other Utilities", exact: true }),
			)
			.not.toBeInTheDocument();
		await expect
			.element(
				page.getByRole("option", { name: "Ready to Assign", exact: true }),
			)
			.toBeVisible();
		await expect
			.element(page.getByRole("option", { name: "Uncategorized", exact: true }))
			.not.toBeInTheDocument();
	});

	it.each([
		["zero_based", "Ready to Assign"],
		["forecast", "Uncategorized"],
	] as const)(
		"labels an empty scheduled split Category by Budget mode (%s) and keeps Uncategorized for transfer lines",
		async (budgetMode, modeLabel) => {
			useScheduledMock.mockReturnValue({
				data: [
					{
						...sampleSchedules[0],
						categoryId: null,
						categoryName: null,
						splits: [
							{
								id: "split-plain",
								amount: -100000,
								categoryId: null,
								payeeId: null,
								memo: null,
								transferAccountId: null,
								tags: [],
							},
							{
								id: "split-transfer",
								amount: -50000,
								categoryId: null,
								payeeId: null,
								memo: null,
								transferAccountId: "acc-savings",
								tags: [],
							},
						],
					},
				],
			});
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
			await page
				.getByRole("button", { name: "Scheduled Transactions (1)" })
				.click();
			await page
				.getByRole("button", { name: "Edit scheduled Landlord" })
				.click();

			const plain = page.getByLabelText("Split 1 category");
			await expect.element(plain).toMatchTextContent(modeLabel);
			await plain.click();
			await expect
				.element(page.getByRole("option", { name: modeLabel, exact: true }))
				.toBeVisible();
			if (modeLabel !== "Uncategorized") {
				await expect
					.element(
						page.getByRole("option", { name: "Uncategorized", exact: true }),
					)
					.not.toBeInTheDocument();
			}
			await page
				.getByRole("option", { name: "Utilities", exact: true })
				.click();

			const transfer = page.getByLabelText("Split 2 category");
			await expect.element(transfer).toMatchTextContent("Uncategorized");
			await transfer.click();
			await expect
				.element(
					page.getByRole("option", { name: "Uncategorized", exact: true }),
				)
				.toBeVisible();
			await expect
				.element(
					page.getByRole("option", { name: "Ready to Assign", exact: true }),
				)
				.not.toBeInTheDocument();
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

	const crossBoundary: Partial<ScheduledTransactionDto> = {
		transferAccountId: "acc-brokerage",
		transferAccountName: "Brokerage",
		payeeId: null,
		payeeName: null,
	};
	const splitLine = {
		id: "split-1",
		categoryId: null,
		payeeId: null,
		amount: -150000,
		memo: null,
		tags: [],
	};
	const uncategorized = { categoryId: null, categoryName: null };
	it.each([
		["a cross-boundary transfer", "zero_based", crossBoundary, true],
		[
			"a split line across the boundary",
			"zero_based",
			{ splits: [{ ...splitLine, transferAccountId: "acc-brokerage" }] },
			true,
		],
		["a cross-boundary transfer", "forecast", crossBoundary, false],
		[
			"a same-side transfer",
			"zero_based",
			{ ...crossBoundary, transferAccountId: "acc-savings" },
			false,
		],
		[
			"a same-side split line",
			"zero_based",
			{ splits: [{ ...splitLine, transferAccountId: "acc-savings" }] },
			false,
		],
	] as const)(
		"disables Enter Now only where %s needs a Category (%s)",
		async (_, budgetMode, overrides, withheld) => {
			useScheduledMock.mockReturnValue({
				data: [{ ...sampleSchedules[0], ...uncategorized, ...overrides }],
			});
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
			await page
				.getByRole("button", { name: "Scheduled Transactions (1)" })
				.click();
			const row = page.getByTestId("scheduled-row-sched-active");
			const enter = row.getByRole("button", { name: "Enter Now" });
			if (withheld) {
				await expect.element(enter).toBeDisabled();
				await expect
					.element(enter)
					.toHaveAttribute(
						"title",
						"Add a Category to this schedule to Enter Now",
					);
			} else {
				await expect.element(enter).toBeEnabled();
			}
			await expect
				.element(row.getByRole("button", { name: "Skip" }))
				.toBeEnabled();
		},
	);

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
		expect(postMutate).toHaveBeenCalledWith(
			{ scheduleId: "sched-active", occurrenceDate: "2026-04-01" },
			expect.anything(),
		);
		await activeRow.getByRole("button", { name: "Skip" }).click();
		expect(skipMutate).toHaveBeenCalledWith(
			{ scheduleId: "sched-active", occurrenceDate: "2026-04-01" },
			expect.anything(),
		);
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

		await pausedRow.getByRole("button", { name: "End", exact: true }).click();
		expect(updateMutate).toHaveBeenCalledWith(
			{ scheduleId: "sched-paused", status: "ended" },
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

		await endedRow.getByRole("button", { name: "Resume" }).click();
		expect(updateMutate).toHaveBeenCalledWith(
			{ scheduleId: "sched-ended", status: "active" },
			expect.anything(),
		);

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

	it.each([false, true])(
		"PATCHes only edited schedule fields (Next Date changed: %s)",
		async (editDate) => {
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
			await page
				.getByRole("button", { name: "Scheduled Transactions (4)" })
				.click();
			await page
				.getByRole("button", { name: "Edit scheduled Landlord" })
				.click();
			const dialog = page.getByRole("dialog", {
				name: "Edit Scheduled Transaction",
			});
			await dialog.getByLabelText("Memo").fill("Adjusted rent");
			if (editDate) await dialog.getByLabelText("Next Date").fill("2026-04-07");
			await dialog.getByRole("button", { name: "Save Changes" }).click();
			expect(updateMutate).toHaveBeenCalledWith(
				{
					scheduleId: "sched-active",
					memo: "Adjusted rent",
					...(editDate
						? { nextDate: "2026-04-07", expectedNextDate: "2026-04-01" }
						: {}),
				},
				expect.anything(),
			);
		},
	);

	it("shows Uncategorized rather than Ready to Assign for Forecast Mode schedules", async () => {
		useScheduledMock.mockReturnValue({
			data: [{ ...sampleSchedules[0], categoryId: null, categoryName: null }],
		});
		await render(
			<ScheduledSection
				budgetId="budget-1"
				budgetMode="forecast"
				accounts={accounts}
				groups={groups}
				currency="USD"
				timezone="UTC"
			/>,
		);
		await page
			.getByRole("button", { name: "Scheduled Transactions (1)" })
			.click();
		const row = page.getByTestId("scheduled-row-sched-active");
		await expect.element(row.getByText("Uncategorized")).toBeVisible();
		await row.getByRole("button", { name: "Edit scheduled Landlord" }).click();
		const category = page.getByLabelText("Category", { exact: true });
		await expect.element(category).toMatchTextContent("Uncategorized");
		await category.click();
		await expect
			.element(page.getByRole("option", { name: "Uncategorized", exact: true }))
			.toBeVisible();
	});

	it("keeps Viewer members strictly read-only while displaying frequency and Auto-post/Reminder cues", async () => {
		useScheduledMock.mockReturnValue({
			data: [
				{
					...sampleSchedules[0],
					categoryId: null,
					categoryName: null,
					splits: [
						{
							id: "split-a",
							amount: -50000,
							categoryId: "cat-util",
							payeeId: null,
							transferAccountId: null,
							memo: null,
							tags: [],
						},
						{
							id: "split-b",
							amount: -100000,
							categoryId: "cat-util",
							payeeId: null,
							transferAccountId: null,
							memo: null,
							tags: [],
						},
					],
				},
				...sampleSchedules.slice(1),
			],
		});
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
		await expect.element(activeRow).toMatchTextContent("Split (2)");
		await expect
			.element(activeRow.getByRole("button", { name: /Edit scheduled/ }))
			.not.toBeInTheDocument();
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

	it("keeps a schedule's hidden payee shown and selectable but leaves it out of new schedules", async () => {
		useScheduledMock.mockReturnValue({
			data: [
				{ ...sampleSchedules[0], payeeId: "p-hidden", payeeName: "Old Gym" },
			],
		});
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
		await page
			.getByRole("button", { name: "Scheduled Transactions (1)" })
			.click();
		const row = page.getByTestId("scheduled-row-sched-active");
		await expect.element(row).toMatchTextContent("Old Gym");

		await page.getByRole("button", { name: "Add Scheduled" }).click();
		await page.getByLabelText("Payee", { exact: true }).click();
		await expect
			.element(page.getByRole("option", { name: "Electric Co" }))
			.toBeVisible();
		await expect
			.element(page.getByRole("option", { name: "Old Gym" }))
			.not.toBeInTheDocument();
		await page.getByRole("option", { name: "Electric Co" }).click();
		await page.getByRole("button", { name: "Add Split" }).click();
		await page.getByLabelText("Split 1 payee").click();
		await expect
			.element(page.getByRole("option", { name: "Electric Co" }))
			.toBeVisible();
		await expect
			.element(page.getByRole("option", { name: "Old Gym" }))
			.not.toBeInTheDocument();
		await page.getByRole("option", { name: "Electric Co" }).click();
		await page.getByRole("button", { name: "Cancel" }).click();

		await row.getByRole("button", { name: "Edit scheduled Old Gym" }).click();
		const payee = page.getByLabelText("Payee", { exact: true });
		await expect.element(payee).toMatchTextContent("Old Gym");
		await payee.click();
		await expect
			.element(page.getByRole("option", { name: "Old Gym" }))
			.toBeVisible();
	});
});
