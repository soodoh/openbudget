import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { FreshStartSettings } from "@/components/settings/fresh-start-settings";
import type { BudgetSummary } from "@/lib/contracts/budget";
import type { BudgetMode } from "@/lib/contracts/common";
import type {
	FlexBucketSuggestion,
	FreshStartRolloverBalance,
} from "@/lib/contracts/forecast";
import { parkPointer } from "../fixtures/pointer";
import { VISUAL_BUDGET_ID, VISUAL_NOW } from "../fixtures/zero-based-budget";
import { renderVisual, settleVisualFrame } from "../helpers";

const suggestions: FlexBucketSuggestion[] = [
	{
		categoryId: "rent",
		name: "Rent",
		groupName: "Monthly Bills",
		suggestedBucket: "fixed",
	},
	{
		categoryId: "insurance",
		name: "Auto Insurance",
		groupName: "Monthly Bills",
		suggestedBucket: "non_monthly",
	},
	{
		categoryId: "groceries",
		name: "Groceries",
		groupName: "Everyday Spending",
		suggestedBucket: "flex",
	},
	{
		categoryId: "dining",
		name: "Dining Out",
		groupName: "Everyday Spending",
		suggestedBucket: "flex",
	},
];

const balances: FreshStartRolloverBalance[] = [
	{
		target: { kind: "category", categoryId: "travel" },
		name: "Travel",
		groupName: "Living",
		currentBalance: 120_000,
	},
	{
		target: { kind: "category", categoryId: "dining" },
		name: "Dining Out",
		groupName: "Living",
		currentBalance: -4_000,
	},
	{
		target: { kind: "flex_budget" },
		name: "Flex Budget",
		groupName: null,
		currentBalance: 7_500,
	},
];

async function openReviewStep(mode: BudgetMode, viewport: "desktop" | "phone") {
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		const url = new URL(String(input), location.origin);
		const path = url.pathname.replace(`/api/budgets/${VISUAL_BUDGET_ID}/`, "");
		if (path === "bank-sync")
			return Response.json({ connections: [], providers: [] });
		if (path === "members") return Response.json([]);
		if (path === "fresh-start/flex-bucket-suggestions")
			return Response.json(suggestions);
		if (path === "fresh-start/rollover-balances")
			return Response.json(balances);
		throw new Error(`Unexpected visual request: ${url.pathname}`);
	});
	const budget: BudgetSummary = {
		id: VISUAL_BUDGET_ID,
		name: "Household",
		currency: "USD",
		mode,
		timezone: "UTC",
		role: "owner",
	};
	const router = createRouter({
		routeTree: createRootRoute({
			component: () => <FreshStartSettings budget={budget} />,
		}),
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});
	await renderVisual(<RouterProvider router={router} />, { viewport });

	await page.getByRole("button", { name: "Fresh Start" }).click();
	const dialog = page.getByRole("dialog");
	if (mode !== "forecast")
		await dialog.getByRole("radio", { name: /Forecast Mode/ }).click();
	await dialog.getByRole("button", { name: "Next" }).click();
	return dialog;
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(VISUAL_NOW);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("Fresh Start Forecast review steps", () => {
	it.for(["desktop", "phone"] as const)(
		"reviews Flex Buckets when converting from Zero-Based at %s width",
		async (viewport) => {
			const dialog = await openReviewStep("zero_based", viewport);
			await expect
				.element(dialog.getByLabelText("Flex Bucket for Dining Out"))
				.toBeVisible();
			await parkPointer();
			await settleVisualFrame();
			await expect(dialog).toMatchScreenshot(`fresh-start-flex-${viewport}`);
		},
	);

	it.for(["desktop", "phone"] as const)(
		"reviews Rollover starting balances at %s width",
		async (viewport) => {
			const dialog = await openReviewStep("forecast", viewport);
			await expect
				.element(dialog.getByLabelText("Starting balance for Flex Budget"))
				.toBeVisible();
			await parkPointer();
			await settleVisualFrame();
			await expect(dialog).toMatchScreenshot(
				`fresh-start-rollover-${viewport}`,
			);
		},
	);
});
