import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { MigrationImportWizard } from "@/components/migration/migration-import-wizard";
import { captureWholeElement } from "../capture";
import {
	freezeVisualDate,
	restoreVisualStubs,
	stubVisualApi,
} from "../fixtures";
import { APP_PAGE_CLASS } from "../fixtures/app-page";
import {
	MONARCH_BUDGET_FILE,
	MONARCH_PREVIEW,
	MONARCH_TRANSACTION_FILES,
} from "../fixtures/migration";
import { renderVisual } from "../helpers";

beforeEach(freezeVisualDate);
afterEach(restoreVisualStubs);

const csv = (name: string) => new File(["Date\n"], name, { type: "text/csv" });

describe.each(["desktop", "phone"] as const)(
	"Migration Import wizard on %s",
	(viewport) => {
		/** Renders the import page's column with a Monarch bundle chosen. */
		async function chooseMonarchBundle() {
			stubVisualApi((url) =>
				url === "/api/budgets/import/preview" ? MONARCH_PREVIEW : undefined,
			);
			const { root } = await renderVisual(
				<div className="mx-auto max-w-3xl">
					<MigrationImportWizard onCommitted={() => {}} />
				</div>,
				{ viewport, wrapperClassName: APP_PAGE_CLASS },
			);
			await page.getByRole("radio", { name: "Monarch Money" }).click();
			await page
				.getByLabelText("Choose Monarch Transactions CSV files")
				.upload(MONARCH_TRANSACTION_FILES.map(csv));
			await page
				.getByLabelText("Choose Monarch Budget CSV file")
				.upload(csv(MONARCH_BUDGET_FILE));
			// Both reads are asynchronous.
			for (const name of [...MONARCH_TRANSACTION_FILES, MONARCH_BUDGET_FILE]) {
				await expect.element(page.getByText(name)).toBeVisible();
			}
			return root;
		}

		it("renders the file selection step", async () => {
			const root = await chooseMonarchBundle();

			await captureWholeElement(root, viewport, `files-${viewport}`);
		});

		// On a phone the Account balances card cuts off its Check column. The fit
		// check can't see inside the card, so the baseline records it.
		it("renders the preview step", async () => {
			const root = await chooseMonarchBundle();
			await page.getByRole("button", { name: "Preview Import" }).click();
			await expect
				.element(page.getByRole("button", { name: "Import Budget" }))
				.toBeVisible();

			await captureWholeElement(root, viewport, `preview-${viewport}`);
		});
	},
);
