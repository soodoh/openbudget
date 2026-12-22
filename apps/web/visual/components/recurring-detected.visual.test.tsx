import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { DETECTED_CANDIDATES } from "../fixtures/recurring";
import {
	captureRecurring,
	openRecurringTab,
	pinRecurringClock,
	RECURRING_MATRIX,
	renderRecurringVisual,
} from "../recurring-harness";

pinRecurringClock();

describe.each(RECURRING_MATRIX)(
	"Detected Recurring visuals ($theme, $viewport)",
	({ theme, viewport }) => {
		it("renders the candidate cards", async () => {
			const { root } = await renderRecurringVisual({
				theme,
				viewport,
				detected: DETECTED_CANDIDATES,
			});
			await openRecurringTab("Detected Recurring");
			await expect
				.element(page.getByRole("list", { name: "Detected Recurring" }))
				.toBeVisible();

			await captureRecurring(root, viewport, `detected-${theme}-${viewport}`);
		});

		it("renders the empty state", async () => {
			const { root } = await renderRecurringVisual({ theme, viewport });
			await openRecurringTab("Detected Recurring");
			await expect
				.element(page.getByText(/No recurring patterns detected/))
				.toBeVisible();

			await captureRecurring(
				root,
				viewport,
				`detected-empty-${theme}-${viewport}`,
			);
		});
	},
);
