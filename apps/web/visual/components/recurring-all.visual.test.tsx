import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import type { RecurringOccurrenceDto } from "@/lib/contracts/recurring";
import {
	captureRecurring,
	openRecurringTab,
	pinRecurringClock,
	RECURRING_MATRIX,
	renderRecurringVisual,
} from "../recurring-harness";

pinRecurringClock();

function schedule(
	overrides: Partial<ScheduledTransactionDto> &
		Pick<ScheduledTransactionDto, "id" | "payeeName" | "nextDate">,
): ScheduledTransactionDto {
	return {
		accountId: "checking",
		accountName: "Checking",
		transferAccountId: null,
		transferAccountName: null,
		frequency: "monthly",
		intervalDays: null,
		endDate: null,
		anchorDay: Number(overrides.nextDate.slice(8)),
		autoPost: false,
		status: "active",
		amount: -299,
		payeeId: overrides.id,
		categoryId: null,
		categoryName: "Subscriptions",
		memo: null,
		tags: [],
		splits: [],
		...overrides,
	};
}

const SCHEDULES: ScheduledTransactionDto[] = [
	schedule({
		id: "power",
		payeeName: "City Power",
		nextDate: "2026-07-05",
		amount: -5_500,
		categoryName: "Utilities",
	}),
	schedule({
		id: "salary",
		payeeName: "Employer",
		nextDate: "2026-06-25",
		amount: 320_000,
		autoPost: true,
		categoryName: "Ready to Assign",
	}),
	schedule({
		id: "streaming",
		payeeName: "Streamflix",
		nextDate: "2026-06-20",
		status: "paused",
		amount: -1_599,
	}),
	schedule({
		id: "magazine",
		payeeName: "Weekly Magazine",
		nextDate: "2026-03-10",
		endDate: "2026-03-31",
		frequency: "weekly",
		status: "ended",
		amount: -899,
	}),
];

function historyEntry(
	dueDate: string,
	amount: number,
	via: "schedule" | "link",
): RecurringOccurrenceDto {
	const changed = amount !== -5_500;
	return {
		scheduleId: "power",
		dueDate,
		scheduleStatus: "active",
		accountName: "Checking",
		transferAccountName: null,
		payeeName: "City Power",
		categoryName: "Utilities",
		cannotPost: false,
		needsCategory: false,
		expectedAmount: -5_500,
		status: changed ? "paid_amount_changed" : "paid_as_expected",
		override: via === "link" ? "linked" : null,
		awaitingConfirmation: false,
		delta: changed ? amount + 5_500 : null,
		resolution: {
			transactionId: `transaction-${dueDate}`,
			accountId: "checking",
			date: dueDate,
			amount,
			via,
		},
	};
}

const HISTORY = {
	power: [
		historyEntry("2026-06-05", -5_800, "link"),
		historyEntry("2026-05-05", -5_500, "schedule"),
		historyEntry("2026-04-05", -5_500, "schedule"),
	],
};

describe.each(RECURRING_MATRIX)(
	"All Recurring visuals ($theme, $viewport)",
	({ theme, viewport }) => {
		it.each([
			{ role: "editor", readOnly: false },
			{ role: "viewer", readOnly: true },
		])(
			"renders every section and expanded history for a $role",
			async ({ role, readOnly }) => {
				const { root } = await renderRecurringVisual({
					theme,
					viewport,
					readOnly,
					schedules: SCHEDULES,
					history: HISTORY,
				});
				await openRecurringTab("All Recurring");
				await page
					.getByRole("button", { name: "Show history of City Power" })
					.click();
				await expect
					.element(page.getByRole("list", { name: "History of City Power" }))
					.toBeVisible();
				const pause = page.getByRole("button", { name: "Pause City Power" });
				if (readOnly) {
					await expect.element(pause).not.toBeInTheDocument();
				} else {
					await expect.element(pause).toBeVisible();
					// Add schedule and Edit wait for the accounts.
					await expect
						.element(page.getByRole("button", { name: "Add schedule" }))
						.toBeEnabled();
				}

				await captureRecurring(
					root,
					viewport,
					`all-recurring-${role}-${theme}-${viewport}`,
				);
			},
		);

		it("renders the empty sections", async () => {
			const { root } = await renderRecurringVisual({ theme, viewport });
			await openRecurringTab("All Recurring");
			await expect.element(page.getByText("No ended schedules.")).toBeVisible();
			await expect
				.element(page.getByRole("button", { name: "Add schedule" }))
				.toBeEnabled();

			await captureRecurring(
				root,
				viewport,
				`all-recurring-empty-${theme}-${viewport}`,
			);
		});
	},
);
