import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { AMOUNT_MASK } from "@/lib/hide-amounts";
import {
	type RegisterApiOptions,
	registerBudgetId,
	registerInRouter,
	stubRegisterApi,
} from "../../src/__tests__/components/register/register-harness";
import {
	type RenderVisualOptions,
	renderVisual,
	settleVisualFrame,
	type VisualTheme,
} from "../helpers";
import {
	accounts,
	checkingId,
	groups,
	ledgerRows,
	needsReviewRow,
	pending,
	reconciledSplitTransferRow,
	scheduled,
	splitRow,
	tags,
	transferSplitRow,
} from "./register-fixtures";

afterEach(() => {
	vi.unstubAllGlobals();
});

/** Wide enough that the ledger never scrolls sideways inside its card. */
const viewport = { width: 1440, height: 1200 };

async function renderLedger({
	accountId,
	rows,
	api,
	...display
}: {
	accountId?: string;
	rows: Parameters<typeof stubRegisterApi>[1];
	api?: RegisterApiOptions;
} & RenderVisualOptions) {
	stubRegisterApi("owner", rows, { accounts, groups, tags, ...api });
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const { element } = registerInRouter(
		{ budgetId: registerBudgetId, accountId },
		queryClient,
	);
	const screen = await renderVisual(element, {
		viewport,
		wrapperClassName: "bg-background text-foreground",
		...display,
	});
	await expect
		.element(page.getByTestId(`transaction-row-${rows[0].id}`))
		.toBeVisible();
	return screen;
}

/** Drops the hover and focus states that clicks leave behind, then captures. */
async function capture(
	root: Awaited<ReturnType<typeof renderVisual>>["root"],
	name: string,
) {
	await userEvent.hover(page.getByRole("heading", { level: 1 }));
	if (document.activeElement instanceof HTMLElement) {
		document.activeElement.blur();
	}
	await settleVisualFrame();

	// An element taller or wider than its frame would be silently clipped.
	const element = root.element();
	expect(element.scrollHeight).toBeLessThanOrEqual(viewport.height);
	const tableFrame = element.querySelector("table")?.parentElement;
	expect(tableFrame?.scrollWidth).toBe(tableFrame?.clientWidth);

	await expect(root).toMatchScreenshot(name);
}

const themes: VisualTheme[] = ["light", "dark"];

describe("Transaction Register visuals", () => {
	it.each(themes)("renders the dense ledger in %s theme", async (theme) => {
		const { root } = await renderLedger({ rows: ledgerRows, theme });
		// The All Accounts view adds a linked Account column.
		await expect
			.element(page.getByRole("link", { name: "Savings", exact: true }).first())
			.toBeVisible();

		await capture(root, `register-ledger-${theme}`);
	});

	it("renders expanded split lines beside a collapsed split", async () => {
		const { root } = await renderLedger({
			accountId: checkingId,
			rows: [splitRow, transferSplitRow, reconciledSplitTransferRow],
		});
		await page.getByRole("button", { name: "Split (2)" }).last().click();
		await expect
			.element(page.getByText("Transfer: Savings", { exact: false }))
			.toBeVisible();

		await capture(root, "register-split-rows");
	});

	it("renders the inline SplitEditor on a split row", async () => {
		const { root } = await renderLedger({
			accountId: checkingId,
			rows: [splitRow, reconciledSplitTransferRow],
		});
		await page
			.getByRole("button", { name: "Edit transaction Whole Foods Market" })
			.click();
		await expect.element(page.getByTestId("split-editor")).toBeVisible();

		await capture(root, "register-split-editor");
	});

	it("renders the Pending and Scheduled sections", async () => {
		const { root } = await renderLedger({
			accountId: checkingId,
			rows: [splitRow],
			api: { pending, scheduled },
		});
		await page
			.getByRole("button", { name: "Scheduled Transactions (1)" })
			.click();
		await expect
			.element(page.getByTestId("pending-row-pending-1"))
			.toBeVisible();
		await expect
			.element(page.getByTestId("scheduled-row-schedule-rent"))
			.toBeVisible();

		await capture(root, "register-pending-scheduled");
	});

	it.each([
		{ differentiateWithoutColor: false, name: "standard" },
		{ differentiateWithoutColor: true, name: "without-color" },
	])(
		"renders the active Needs Review filter ($name)",
		async ({ differentiateWithoutColor, name }) => {
			const { root } = await renderLedger({
				accountId: checkingId,
				rows: [needsReviewRow, splitRow],
				differentiateWithoutColor,
			});
			const pill = page
				.getByRole("group", { name: "Quick status filters" })
				.getByRole("button", { name: "Needs Review" });
			await pill.click();
			await expect.element(pill).toHaveAttribute("aria-pressed", "true");
			await expect
				.element(page.getByTestId(`transaction-row-${splitRow.id}`))
				.not.toBeInTheDocument();
			await expect
				.element(page.getByTestId(`review-status-badge-${needsReviewRow.id}`))
				.toBeVisible();

			await capture(root, `register-needs-review-filter-${name}`);
		},
	);

	it.each(themes)(
		"renders a masked bulk selection without color cues in %s theme",
		async (theme) => {
			const { root } = await renderLedger({
				accountId: checkingId,
				rows: [needsReviewRow, splitRow, reconciledSplitTransferRow],
				api: { pending, scheduled },
				theme,
				hideAmounts: true,
				differentiateWithoutColor: true,
			});
			await page
				.getByRole("button", { name: "Scheduled Transactions (1)" })
				.click();
			await page.getByRole("button", { name: "Split (2)" }).click();
			await page
				.getByRole("checkbox", {
					name: "Select transaction Blue Bottle Coffee",
				})
				.click();
			await page
				.getByRole("checkbox", {
					name: "Select transaction Whole Foods Market",
				})
				.click();

			const bar = page.getByTestId("bulk-action-bar");
			await expect.element(bar).toMatchTextContent("2 selected");
			const table = page.getByRole("table");
			expect(bar.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
				table.element().getBoundingClientRect().top,
			);
			expect(
				page
					.getByTestId(`review-status-badge-${needsReviewRow.id}`)
					.element()
					.querySelector("svg.lucide-flag"),
			).not.toBeNull();
			// Three balances, three rows, two split lines, one Pending
			// Transaction, and one Scheduled Transaction.
			const text = root.element().textContent ?? "";
			expect(text.split(AMOUNT_MASK)).toHaveLength(11);
			expect(text).not.toMatch(/\$\s?\d/);

			await capture(root, `register-bulk-masked-${theme}`);
		},
	);
});
