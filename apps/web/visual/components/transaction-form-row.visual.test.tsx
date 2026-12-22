import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { TransactionFormRow } from "@/components/register/transaction-form-row";
import type { GridGroup } from "@/lib/contracts/budget";
import { makeAccount } from "../../src/__tests__/account-fixture";
import {
	freezeVisualDate,
	restoreVisualStubs,
	stubVisualApi,
} from "../fixtures";
import {
	renderVisual,
	settleVisualFrame,
	type VisualViewport,
} from "../helpers";

beforeEach(() => {
	freezeVisualDate();
	stubVisualApi((url) =>
		url === "/api/budgets/budget-1/payees" ? [] : undefined,
	);
});
afterEach(restoreVisualStubs);

const accounts = [
	makeAccount({ id: "a-checking", name: "Joint Checking" }),
	makeAccount({ id: "a-savings", name: "Savings", type: "savings" }),
];
const groups: GridGroup[] = [];

const SPLIT_VIEWPORTS = {
	desktop: { width: 1280, height: 800 },
	phone: { width: 390, height: 1700 },
} as const;

describe.each(["desktop", "phone"] as const)(
	"TransactionFormRow on %s",
	(viewport) => {
		async function renderRow(size: VisualViewport = viewport) {
			const screen = await renderVisual(
				<TransactionFormRow
					budgetId="budget-1"
					accounts={accounts}
					groups={groups}
					tags={[]}
					currency="USD"
					mode="create"
					onCancel={() => {}}
				/>,
				{ viewport: size },
			);
			await expect
				.element(page.getByTestId("create-transaction-form"))
				.toBeVisible();
			return screen;
		}

		/** Leaves no focus or hover behind from setting the row up. */
		async function rest() {
			(document.activeElement as HTMLElement).blur();
			await userEvent.unhover(document.body);
			await settleVisualFrame();
		}

		it("renders the transaction entry row", async () => {
			const { root } = await renderRow();

			await expect(root).toMatchScreenshot(`transaction-row-${viewport}`);
		});

		it("renders the transfer entry row", async () => {
			const { root } = await renderRow();

			await page.getByRole("checkbox", { name: "Transfer" }).click();
			await expect
				.element(page.getByRole("combobox", { name: "Transfer account" }))
				.toBeVisible();
			await rest();

			await expect(root).toMatchScreenshot(`transfer-row-${viewport}`);
		});

		it("renders the split entry row", async () => {
			// Tall enough to hold the whole row: a capture stops at the viewport.
			const { root } = await renderRow(SPLIT_VIEWPORTS[viewport]);

			await page.getByRole("button", { name: "Split", exact: true }).click();
			await expect
				.element(page.getByRole("button", { name: "Single Category" }))
				.toBeVisible();
			await rest();

			await expect(root).toMatchScreenshot(`split-row-${viewport}`);
		});
	},
);
