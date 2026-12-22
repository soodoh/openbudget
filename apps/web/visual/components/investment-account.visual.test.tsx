import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { InvestmentAccountDetailView } from "@/components/investments/investment-account-detail";
import { marketDataSettings } from "../../src/__tests__/components/market-data-fixtures";
import { captureWholeElement } from "../capture";
import {
	freezeVisualDate,
	restoreVisualStubs,
	stubVisualApi,
} from "../fixtures";
import { APP_PAGE_CLASS, inRouter } from "../fixtures/app-page";
import {
	investmentAccountDetail,
	investmentBankSync,
} from "../fixtures/investment-account";
import { renderVisual } from "../helpers";

beforeEach(freezeVisualDate);
afterEach(restoreVisualStubs);

const MODES = [
	{ mode: "holdings", name: "holdings" },
	{ mode: "balance_only", name: "balance-only" },
] as const;

describe.each(["desktop", "phone"] as const)(
	"investment account page on %s",
	(viewport) => {
		it.each(MODES)("renders $name mode", async ({ mode, name }) => {
			const responses: Record<string, unknown> = {
				"/api/budgets/budget/investments/brokerage":
					investmentAccountDetail(mode),
				"/api/budgets/budget/bank-sync": investmentBankSync(mode),
				"/api/budgets/budget/market-data": marketDataSettings("owner", {
					refresh: {
						lastRefreshedAt: "2026-03-13T21:05:00.000Z",
						retryAfterSeconds: 0,
					},
				}),
			};
			stubVisualApi((url) => responses[url]);
			const { root } = await renderVisual(
				inRouter(
					<InvestmentAccountDetailView
						budgetId="budget"
						accountId="brokerage"
						readOnly={false}
					/>,
				),
				{ viewport, wrapperClassName: APP_PAGE_CLASS },
			);
			await expect
				.element(page.getByText(/^Prices last updated/))
				.toBeVisible();
			if (mode === "holdings") {
				await expect
					.element(page.getByRole("region", { name: "Bank Connection" }))
					.toBeVisible();
			}

			// The tab strip is wider than a phone, so the page scrolls sideways there
			// and the capture holds only the first screen width.
			await captureWholeElement(root, viewport, `${name}-${viewport}`, {
				clipped: viewport === "phone",
			});
		});
	},
);
