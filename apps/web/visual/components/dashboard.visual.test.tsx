import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { captureWholeElement } from "../capture";
import {
	freezeVisualDate,
	restoreVisualStubs,
	stubVisualApi,
} from "../fixtures";
import { APP_PAGE_CLASS, inRouter } from "../fixtures/app-page";
import { EMPTY_DASHBOARD, POPULATED_DASHBOARD } from "../fixtures/dashboard";
import { renderVisual } from "../helpers";

beforeEach(freezeVisualDate);
afterEach(restoreVisualStubs);

const CASES = [
	{ name: "populated", response: POPULATED_DASHBOARD, hideAmounts: false },
	{ name: "empty", response: EMPTY_DASHBOARD, hideAmounts: false },
	{ name: "hide-amounts", response: POPULATED_DASHBOARD, hideAmounts: true },
];

describe.each(["desktop", "phone"] as const)("Dashboard on %s", (viewport) => {
	it.each(CASES)("renders $name", async ({ name, response, hideAmounts }) => {
		stubVisualApi((url) =>
			url === "/api/budgets/budget/dashboard" ? response : undefined,
		);
		const { root } = await renderVisual(
			inRouter(
				<DashboardShell
					userId="user"
					budget={{
						id: "budget",
						name: "Household",
						currency: "USD",
						mode: "zero_based",
						timezone: "UTC",
						role: "owner",
					}}
				/>,
			),
			{ viewport, hideAmounts, wrapperClassName: APP_PAGE_CLASS },
		);
		await expect
			.element(page.getByRole("region", { name: "Accounts Summary" }))
			.toBeVisible();

		await captureWholeElement(root, viewport, `${name}-${viewport}`);
	});
});
