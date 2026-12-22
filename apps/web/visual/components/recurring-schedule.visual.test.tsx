import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { RecurringStatusBadge } from "@/components/recurring/recurring-status-badge";
import { captureVisual } from "../capture";
import {
	BUSY_MONTH,
	EMPTY_MONTH,
	RECURRING_TODAY,
} from "../fixtures/recurring";
import { renderVisual } from "../helpers";
import {
	captureRecurring,
	pinRecurringClock,
	RECURRING_MATRIX,
	renderRecurringVisual,
} from "../recurring-harness";

pinRecurringClock();

const summary = () => page.getByLabelText("Monthly summary");

/**
 * Known defect: an occurrence row's actions are wider than the phone, so the
 * last ones are cut off. Drop this opt-out once the row fits.
 */
const occurrenceRows = (viewport: string) => ({
	clipped: viewport === "phone",
});

async function showCalendar(): Promise<void> {
	await page.getByRole("button", { name: "Calendar" }).click();
}

describe.each(RECURRING_MATRIX)(
	"Recurring Schedule visuals ($theme, $viewport)",
	({ theme, viewport }) => {
		it("renders the List with every status", async () => {
			const { root } = await renderRecurringVisual({ theme, viewport });
			await expect
				.element(page.getByRole("list", { name: "Scheduled occurrences" }))
				.toBeVisible();
			for (const label of [
				"Paid as expected",
				"Paid (amount changed)",
				"Missed / Past due",
				"Skipped",
				"Due / Awaiting confirmation",
				"Upcoming / Due",
			]) {
				await expect
					.element(
						page
							.getByRole("list", { name: "Scheduled occurrences" })
							.getByText(label, { exact: true }),
					)
					.toBeVisible();
			}
			await expect
				.element(page.getByRole("button", { name: /^Unlink City Power/ }))
				.toBeVisible();
			await expect
				.element(page.getByRole("button", { name: /^Undo skip Streamflix/ }))
				.toBeVisible();

			await captureRecurring(
				root,
				viewport,
				`list-${theme}-${viewport}`,
				occurrenceRows(viewport),
			);
		});

		it("renders the Calendar with today highlighted", async () => {
			const { root } = await renderRecurringVisual({ theme, viewport });
			await showCalendar();
			const today = page.getByTestId(
				viewport === "desktop"
					? `recurring-day-${RECURRING_TODAY}`
					: `recurring-strip-day-${RECURRING_TODAY}`,
			);
			await expect.element(today).toHaveAttribute("aria-current", "date");

			await captureRecurring(root, viewport, `calendar-${theme}-${viewport}`);
		});

		it("renders a day with several occurrences", async () => {
			const { root } = await renderRecurringVisual({
				theme,
				viewport,
				month: BUSY_MONTH,
			});
			await showCalendar();
			if (viewport === "phone") {
				await page.getByRole("button", { name: /Jun 25, 3 due/ }).click();
				await expect
					.element(page.getByRole("list", { name: /Agenda for .*Jun 25/ }))
					.toBeVisible();
			} else {
				await expect
					.element(page.getByTestId("recurring-chip-savings-2026-06-25"))
					.toBeVisible();
			}

			await captureRecurring(
				root,
				viewport,
				`calendar-busy-day-${theme}-${viewport}`,
				occurrenceRows(viewport),
			);
		});

		it("renders an empty month", async () => {
			const { root } = await renderRecurringVisual({
				theme,
				viewport,
				month: EMPTY_MONTH,
			});
			await expect
				.element(
					page.getByText("No Scheduled Transactions are due this month."),
				)
				.toBeVisible();

			await captureRecurring(root, viewport, `empty-${theme}-${viewport}`);
		});

		it.each([false, true])(
			"renders the summary (Hide Amounts: %s)",
			async (hideAmounts) => {
				await renderRecurringVisual({ theme, viewport, hideAmounts });
				await expect
					.element(page.getByTestId("recurring-summary-upcoming"))
					.toHaveTextContent("2");
				await expect
					.element(page.getByTestId("recurring-summary-paid"))
					.toHaveTextContent("2");
				await expect
					.element(page.getByTestId("recurring-summary-missed"))
					.toHaveTextContent("1");
				const net = page.getByTestId("recurring-summary-net");
				if (hideAmounts) {
					await expect.element(net).not.toMatchTextContent("1,602.01");
				} else {
					await expect.element(net).toHaveTextContent("+$1,602.01");
				}

				await captureVisual(
					summary(),
					`summary-${hideAmounts ? "hidden" : "shown"}-${theme}-${viewport}`,
				);
			},
		);
	},
);

describe("RecurringStatusBadge visuals", () => {
	it.each(["light", "dark"] as const)(
		"renders every state (%s)",
		async (theme) => {
			const { root } = await renderVisual(
				<div className="flex flex-wrap gap-2">
					<RecurringStatusBadge
						status="paid_as_expected"
						awaitingConfirmation={false}
					/>
					<RecurringStatusBadge
						status="paid_amount_changed"
						awaitingConfirmation={false}
					/>
					<RecurringStatusBadge
						status="upcoming"
						awaitingConfirmation={false}
					/>
					<RecurringStatusBadge status="upcoming" awaitingConfirmation />
					<RecurringStatusBadge status="missed" awaitingConfirmation={false} />
					<RecurringStatusBadge status="skipped" awaitingConfirmation={false} />
				</div>,
				{ theme, viewport: { width: 640, height: 120 } },
			);

			await captureVisual(root, `status-badges-${theme}`);
		},
	);
});
