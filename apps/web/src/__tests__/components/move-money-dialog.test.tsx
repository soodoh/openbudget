import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { MoveMoneyDialog } from "@/components/budget/move-money-dialog";
import type { GridData } from "@/lib/contracts/budget";

const { mutate } = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock("@/lib/hooks/use-budget-grid", () => ({
	useMoveMoney: () => ({ mutate, isPending: false }),
}));

const categoryDetails = {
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
} as const;

const gridData: GridData = {
	targetsSummary: null,
	currency: "USD",
	month: "2026-11",
	readyToAssign: 0,
	readyToAssignBreakdown: {
		inflows: 10000,
		leftoverFromPriorMonth: 0,
		assignedThisMonth: 10000,
		assignedInFuture: 0,
		priorCashOverspent: 0,
		stealingFromFuture: 0,
	},
	summary: {
		leftoverFromLastMonth: 0,
		totalAssigned: 10000,
		totalActivity: 0,
		totalAvailable: 10000,
		totalUnderfunded: 0,
	},
	groups: [
		{
			id: "group",
			name: "Essentials",
			kind: "expense",
			sortOrder: 0,
			isHidden: false,
			assigned: 10000,
			activity: 0,
			available: 10000,
			categories: [
				{
					...categoryDetails,
					id: "groceries",
					name: "Groceries",
					sortOrder: 0,
					isHidden: false,
					assigned: 10000,
					activity: 0,
					available: 10000,
				},
				{
					...categoryDetails,
					id: "rent",
					name: "Rent",
					sortOrder: 1,
					isHidden: false,
					assigned: 0,
					activity: 0,
					available: 0,
				},
			],
		},
	],
};

beforeEach(() => mutate.mockReset());

describe("MoveMoneyDialog", () => {
	it("selects categories and submits minor units through the updated UI components", async () => {
		const onOpenChange = vi.fn();
		await render(
			<MoveMoneyDialog
				budgetId="budget"
				month={gridData.month}
				gridData={gridData}
				open
				onOpenChange={onOpenChange}
			/>,
		);

		await expect.element(page.getByRole("dialog")).toBeVisible();
		await expect
			.element(page.getByRole("button", { name: "Move", exact: true }))
			.toBeDisabled();
		await page.getByRole("combobox").nth(0).click();
		await page
			.getByRole("option", { name: "Groceries $100.00", exact: true })
			.click();
		await page.getByRole("combobox").nth(1).click();
		await expect
			.element(
				page.getByRole("option", { name: "Groceries $100.00", exact: true }),
			)
			.toHaveAttribute("aria-disabled", "true");
		await page.getByRole("option", { name: "Rent $0.00", exact: true }).click();
		await page.getByLabelText("Amount (USD)").fill("10 + 2.34");
		await page.getByRole("button", { name: "Move", exact: true }).click();

		expect(mutate).toHaveBeenCalledWith(
			{
				fromCategoryId: "groceries",
				toCategoryId: "rent",
				month: gridData.month,
				amount: 1234,
			},
			expect.objectContaining({ onSuccess: expect.any(Function) }),
		);
		mutate.mock.calls[0][1].onSuccess();
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});

	it("only offers funded sources when covering a preset target", async () => {
		await render(
			<MoveMoneyDialog
				budgetId="budget"
				month={gridData.month}
				gridData={gridData}
				open
				presetTarget="rent"
				filterSource
				onOpenChange={vi.fn()}
			/>,
		);
		await expect
			.element(page.getByRole("combobox").nth(1))
			.toMatchTextContent("Rent");
		await page.getByRole("combobox").nth(0).click();
		await expect
			.element(
				page.getByRole("option", { name: "Groceries $100.00", exact: true }),
			)
			.toBeVisible();
		await expect
			.element(page.getByRole("option", { name: "Rent $0.00", exact: true }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("option", { name: /Ready to Assign/ }))
			.not.toBeInTheDocument();
	});

	it("moves from a funded Ready to Assign to the preset target with its preset amount", async () => {
		await render(
			<MoveMoneyDialog
				budgetId="budget"
				month={gridData.month}
				gridData={{ ...gridData, readyToAssign: 2500 }}
				open
				presetTarget="rent"
				presetAmount={1250}
				filterSource
				onOpenChange={vi.fn()}
			/>,
		);
		await expect
			.element(page.getByLabelText("Amount (USD)"))
			.toHaveValue("12.50");
		await page.getByRole("combobox", { name: "From" }).click();
		await page
			.getByRole("option", { name: "Ready to Assign $25.00", exact: true })
			.click();
		await page.getByRole("button", { name: "Move", exact: true }).click();
		expect(mutate).toHaveBeenCalledWith(
			{
				fromCategoryId: null,
				toCategoryId: "rent",
				month: gridData.month,
				amount: 1250,
			},
			expect.anything(),
		);
	});

	it("moves from the preset category back to Ready to Assign", async () => {
		await render(
			<MoveMoneyDialog
				budgetId="budget"
				month={gridData.month}
				gridData={gridData}
				open
				presetSource="groceries"
				onOpenChange={vi.fn()}
			/>,
		);
		await expect
			.element(page.getByRole("combobox", { name: "From" }))
			.toMatchTextContent("Groceries");
		await page.getByRole("combobox", { name: "To" }).click();
		await page
			.getByRole("option", { name: "Ready to Assign $0.00", exact: true })
			.click();
		await page.getByLabelText("Amount (USD)").fill("20 / 2");
		await page.getByRole("button", { name: "Move", exact: true }).click();
		expect(mutate).toHaveBeenCalledWith(
			{
				fromCategoryId: "groceries",
				toCategoryId: null,
				month: gridData.month,
				amount: 1000,
			},
			expect.anything(),
		);
	});
});
