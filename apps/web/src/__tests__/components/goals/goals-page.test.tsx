import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { GoalsPage } from "@/components/goals/goals-page";
import type { ForecastMonthSummary } from "@/lib/contracts/forecast";
import type {
	CreateSaveUpGoalInput,
	GoalDto,
	GoalListResponse,
	UpdateGoalInput,
} from "@/lib/contracts/goals";
import { AMOUNT_MASK, HideAmountsProvider } from "@/lib/hide-amounts";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import { computeSaveUpProjection } from "@/lib/planning/goal-projection";

const BUDGET_ID = "budget-forecast-1";
const CURRENT_MONTH = currentBudgetMonth("UTC");

function makeGoal(
	overrides: Partial<Omit<GoalDto, "projection">> & {
		id: string;
		name: string;
		targetAmount: number;
		monthlyPlanned: number;
	},
): GoalDto {
	const targetDate = overrides.targetDate ?? "2027-12-31";
	const expectedAnnualGrowthBps = overrides.expectedAnnualGrowthBps ?? 400;
	return {
		budgetId: BUDGET_ID,
		kind: "save_up",
		targetDate,
		expectedAnnualGrowthBps,
		sortOrder: 0,
		isCompleted: false,
		isArchived: false,
		createdAt: "2026-05-01T00:00:00.000Z",
		updatedAt: "2026-05-01T00:00:00.000Z",
		...overrides,
		projection: computeSaveUpProjection({
			targetAmount: overrides.targetAmount,
			targetDate,
			monthlyPlanned: overrides.monthlyPlanned,
			expectedAnnualGrowthBps,
			currentMonth: CURRENT_MONTH,
		}),
	};
}

function createGoalsApiStub(
	initialGoals: GoalDto[],
	options: {
		patchFailureMessage?: string;
		patchResponse?: (
			goalId: string,
			patch: UpdateGoalInput,
			applyDefault: () => Response,
		) => Promise<Response> | Response;
		forecastMonthResponse?: () => Promise<Response> | Response;
	} = {},
) {
	let goals = initialGoals.map((g) => ({ ...g }));
	const calls: Array<{ method: string; url: string; body?: unknown }> = [];

	function totalPlannedGoals(): number {
		return goals.reduce(
			(sum, g) =>
				!g.isArchived && !g.isCompleted ? sum + g.monthlyPlanned : sum,
			0,
		);
	}

	function forecastSummary(): ForecastMonthSummary {
		const plannedGoals = totalPlannedGoals();
		const expectedIncome = 1_000_000; // $10,000
		const plannedExpenses = 450_000; // $4,500
		return {
			month: CURRENT_MONTH,
			layout: "category",
			rows: [],
			hiddenActiveCategories: [],
			uncategorized: { inflow: 0, outflow: 0 },
			totals: {
				expectedIncome,
				plannedExpenses,
				plannedGoals,
				leftToBudget: expectedIncome - plannedExpenses - plannedGoals,
				actualIncome: 0,
				actualExpenses: 0,
				actualCashFlow: 0,
			},
		};
	}

	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			calls.push({ method, url, body });

			if (url === `/api/budgets/${BUDGET_ID}/goals` && method === "GET") {
				const response: GoalListResponse = {
					goals,
					totalPlannedGoals: totalPlannedGoals(),
				};
				return Response.json(response);
			}
			if (url === `/api/budgets/${BUDGET_ID}/goals` && method === "POST") {
				const draft = body as CreateSaveUpGoalInput;
				const created = makeGoal({
					id: `goal-${goals.length + 1}`,
					name: draft.name,
					targetAmount: draft.targetAmount,
					targetDate: draft.targetDate ?? null,
					monthlyPlanned: draft.monthlyPlanned ?? 0,
					expectedAnnualGrowthBps: draft.expectedAnnualGrowthBps ?? null,
					sortOrder: goals.length,
				});
				goals = [...goals, created];
				return Response.json(created, { status: 201 });
			}
			if (
				url === `/api/budgets/${BUDGET_ID}/goals/reorder` &&
				method === "PUT"
			) {
				const { goalIds } = body as { goalIds: string[] };
				const byId = new Map(goals.map((g) => [g.id, g]));
				const reordered = goalIds
					.map((id) => byId.get(id))
					.filter((g): g is GoalDto => Boolean(g));
				const rest = goals.filter((g) => !goalIds.includes(g.id));
				goals = [...reordered, ...rest].map((g, sortOrder) => ({
					...g,
					sortOrder,
				}));
				return Response.json({
					goals,
					totalPlannedGoals: totalPlannedGoals(),
				});
			}
			const itemMatch = url.match(
				new RegExp(`^/api/budgets/${BUDGET_ID}/goals/([^/]+)$`),
			);
			if (itemMatch && method === "PATCH") {
				const goalId = itemMatch[1];
				const patch = body as UpdateGoalInput;
				const applyDefault = () => {
					if (options.patchFailureMessage) {
						return Response.json(
							{ error: options.patchFailureMessage },
							{ status: 500 },
						);
					}
					goals = goals.map((g) => {
						if (g.id !== goalId) return g;
						const nextTargetAmount = patch.targetAmount ?? g.targetAmount;
						const nextTargetDate =
							patch.targetDate !== undefined ? patch.targetDate : g.targetDate;
						const nextMonthlyPlanned = patch.monthlyPlanned ?? g.monthlyPlanned;
						const nextGrowthBps =
							patch.expectedAnnualGrowthBps !== undefined
								? patch.expectedAnnualGrowthBps
								: g.expectedAnnualGrowthBps;
						return {
							...g,
							name: patch.name ?? g.name,
							targetAmount: nextTargetAmount,
							targetDate: nextTargetDate,
							monthlyPlanned: nextMonthlyPlanned,
							expectedAnnualGrowthBps: nextGrowthBps,
							isCompleted: patch.isCompleted ?? g.isCompleted,
							isArchived: patch.isArchived ?? g.isArchived,
							projection: computeSaveUpProjection({
								targetAmount: nextTargetAmount,
								targetDate: nextTargetDate,
								monthlyPlanned: nextMonthlyPlanned,
								expectedAnnualGrowthBps: nextGrowthBps,
								currentMonth: CURRENT_MONTH,
							}),
						};
					});
					const updated = goals.find((g) => g.id === goalId);
					return Response.json(updated);
				};
				if (options.patchResponse) {
					return options.patchResponse(goalId, patch, applyDefault);
				}
				return applyDefault();
			}
			if (itemMatch && method === "DELETE") {
				const goalId = itemMatch[1];
				goals = goals.filter((g) => g.id !== goalId);
				return Response.json({ deleted: true });
			}
			if (
				url.startsWith(`/api/budgets/${BUDGET_ID}/forecast/month`) &&
				method === "GET"
			) {
				if (options.forecastMonthResponse) {
					return options.forecastMonthResponse();
				}
				return Response.json(forecastSummary());
			}
			throw new Error(`Unexpected request: ${method} ${url}`);
		}),
	);

	return { calls };
}

async function renderGoalsPage({
	goals,
	readOnly = false,
	hideAmounts = false,
	width = 1280,
	height = 800,
	patchFailureMessage,
	patchResponse,
	forecastMonthResponse,
}: {
	goals: GoalDto[];
	readOnly?: boolean;
	hideAmounts?: boolean;
	width?: number;
	height?: number;
	patchFailureMessage?: string;
	patchResponse?: (
		goalId: string,
		patch: UpdateGoalInput,
		applyDefault: () => Response,
	) => Promise<Response> | Response;
	forecastMonthResponse?: () => Promise<Response> | Response;
}) {
	await page.viewport(width, height);
	const api = createGoalsApiStub(goals, {
		patchFailureMessage,
		patchResponse,
		forecastMonthResponse,
	});
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await render(
		<QueryClientProvider client={client}>
			<HideAmountsProvider hideAmounts={hideAmounts}>
				<GoalsPage
					budgetId={BUDGET_ID}
					currency="USD"
					timezone="UTC"
					readOnly={readOnly}
				/>
			</HideAmountsProvider>
		</QueryClientProvider>,
	);
	return api;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("GoalsPage Variant C Planner Rail & Save Up Canvas", () => {
	it("renders Variant C rail, Save Up canvas KPIs, projection chart, live ribbon, and supports create/edit/reorder/complete/archive", async () => {
		const api = await renderGoalsPage({
			goals: [
				makeGoal({
					id: "goal-ef",
					name: "Emergency Fund",
					targetAmount: 2_000_000,
					monthlyPlanned: 65_000,
					expectedAnnualGrowthBps: 420,
					sortOrder: 0,
				}),
				makeGoal({
					id: "goal-trip",
					name: "Japan Trip",
					targetAmount: 800_000,
					monthlyPlanned: 35_000,
					expectedAnnualGrowthBps: 0,
					sortOrder: 1,
				}),
			],
		});

		// Live Forecast Planned Goals ($650 + $350 = $1,000) & Left to Budget ($10,000 - $4,500 - $1,000 = $4,500)
		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$1,000.00/mo");
		await expect
			.element(page.getByTestId("ribbon-left-to-budget"))
			.toHaveTextContent("$4,500.00");

		// Hero KPI labels and projection curve SVG render for selected goal
		const canvas = page.getByRole("region", { name: "Goal Detail Canvas" });
		await expect.element(canvas).toMatchTextContent(/Emergency Fund/);
		await expect.element(canvas).toMatchTextContent(/Net Funded/);
		await expect.element(canvas).toMatchTextContent(/Monthly Planned/);
		await expect.element(canvas).toMatchTextContent(/Projected at Target/);
		await expect.element(canvas).toMatchTextContent(/Spend from Goal/);
		await expect
			.element(
				page.getByRole("img", {
					name: /Emergency Fund compounding projection curve/i,
				}),
			)
			.toBeVisible();

		// Reorder Japan Trip above Emergency Fund
		await page.getByRole("button", { name: "Move Japan Trip up" }).click();
		await vi.waitFor(() => {
			expect(
				api.calls.some(
					(c) =>
						c.method === "PUT" &&
						c.url.endsWith("/goals/reorder") &&
						JSON.stringify(c.body) ===
							JSON.stringify({ goalIds: ["goal-trip", "goal-ef"] }),
				),
			).toBe(true);
		});

		// Create a new Save Up Goal via dialog
		await page.getByRole("button", { name: "New Goal" }).click();
		const dialog = page.getByRole("dialog", { name: "New Save Up Goal" });
		await dialog.getByLabelText("Goal name").fill("New Laptop");
		await dialog.getByLabelText("Target amount").fill("2500");
		await dialog.getByLabelText("Monthly Planned").fill("250");
		await dialog.getByRole("button", { name: "Create Goal" }).click();
		await expect.element(dialog).not.toBeInTheDocument();

		// Ribbon updates with new active goal ($1,000 + $250 = $1,250; Left to Budget = $4,250)
		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$1,250.00/mo");
		await expect
			.element(page.getByTestId("ribbon-left-to-budget"))
			.toHaveTextContent("$4,250.00");

		// Mark New Laptop Complete -> excluded from Planned Goals ($1,000 again)
		await canvas.getByRole("button", { name: "Complete" }).click();
		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$1,000.00/mo");

		// Archive New Laptop -> moves to Archived section
		await canvas.getByRole("button", { name: "Archive" }).click();
		await expect
			.element(page.getByRole("complementary", { name: "Goals Planner Rail" }))
			.toMatchTextContent(/Archived/);

		// Edit Emergency Fund via Edit dialog
		await page
			.getByRole("complementary", { name: "Goals Planner Rail" })
			.getByRole("button", { name: "Edit Emergency Fund" })
			.click();
		const editDialog = page.getByRole("dialog", { name: "Edit Save Up Goal" });
		await editDialog.getByLabelText("Goal name").fill("Rainy Day Fund");
		await editDialog.getByRole("button", { name: "Save changes" }).click();
		await expect.element(editDialog).not.toBeInTheDocument();
		await expect
			.element(page.getByRole("complementary", { name: "Goals Planner Rail" }))
			.toMatchTextContent(/Rainy Day Fund/);
	});

	it("captions the projection chart with the real target month once targetDate has passed", async () => {
		await renderGoalsPage({
			goals: [
				makeGoal({
					id: "goal-overdue",
					name: "Overdue Fund",
					targetAmount: 2_000_000,
					targetDate: "2026-03-31",
					monthlyPlanned: 65_000,
				}),
			],
		});

		const canvas = page.getByRole("region", { name: "Goal Detail Canvas" });
		await expect.element(canvas).toMatchTextContent(/by Mar 2026 \(0 months\)/);
		await expect
			.element(canvas.getByText(/^Target: /))
			.toHaveTextContent("Target: Mar 2026");
	});

	it("updates live Forecast ribbon and commits PATCH when sliders change", async () => {
		const api = await renderGoalsPage({
			goals: [
				makeGoal({
					id: "goal-ef",
					name: "Emergency Fund",
					targetAmount: 2_000_000,
					monthlyPlanned: 50_000,
					expectedAnnualGrowthBps: 400,
				}),
			],
		});

		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$500.00/mo");

		const monthlySlider = page.getByRole("slider", {
			name: "Monthly Planned",
		});
		const initialMax = (await monthlySlider.element()).getAttribute("max");
		await monthlySlider.fill("150000");

		// Slider max stays stable while dragging past 50% (does not double mid-drag)
		expect((await monthlySlider.element()).getAttribute("max")).toBe(
			initialMax,
		);

		// Ribbon updates immediately with the slider preview ($1,500/mo; Left to Budget $4,000)
		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$1,500.00/mo");
		await expect
			.element(page.getByTestId("ribbon-left-to-budget"))
			.toHaveTextContent("$4,000.00");

		await vi.waitFor(() => {
			expect(
				api.calls.some(
					(c) =>
						c.method === "PATCH" &&
						c.url.endsWith("/goals/goal-ef") &&
						(c.body as UpdateGoalInput).monthlyPlanned === 150_000,
				),
			).toBe(true);
		});

		// Growth slider supports 0.1% (10 bps) precision without snapping 4.2% away
		const growthSlider = page.getByRole("slider", {
			name: "Expected Annual Growth",
		});
		await expect.element(growthSlider).toHaveAttribute("step", "10");
		await growthSlider.fill("420");
		await expect
			.element(growthSlider)
			.toHaveAttribute("aria-valuetext", "4.2%");
	});

	it("reverts slider draft and Forecast ribbon when a slider PATCH fails", async () => {
		await renderGoalsPage({
			patchFailureMessage: "Server error saving goal",
			goals: [
				makeGoal({
					id: "goal-ef",
					name: "Emergency Fund",
					targetAmount: 2_000_000,
					monthlyPlanned: 50_000,
					expectedAnnualGrowthBps: 420,
				}),
			],
		});

		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$500.00/mo");
		await expect
			.element(page.getByTestId("ribbon-left-to-budget"))
			.toHaveTextContent("$5,000.00");

		const monthlySlider = page.getByRole("slider", {
			name: "Monthly Planned",
		});
		await monthlySlider.fill("100000");

		// After failed PATCH, error is shown and slider + ribbon revert to persisted $500 / $5,000
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("Server error saving goal");
		await expect
			.element(monthlySlider)
			.toHaveAttribute("aria-valuetext", "$500.00");
		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$500.00/mo");
		await expect
			.element(page.getByTestId("ribbon-left-to-budget"))
			.toHaveTextContent("$5,000.00");
	});

	it("shows Loading and Unavailable states for Left to Budget instead of negative amounts when Forecast Month is pending or errors", async () => {
		const deferredForecast = Promise.withResolvers<Response>();
		await renderGoalsPage({
			forecastMonthResponse: () => deferredForecast.promise,
			goals: [
				makeGoal({
					id: "goal-ef",
					name: "Emergency Fund",
					targetAmount: 2_000_000,
					monthlyPlanned: 65_000,
				}),
			],
		});

		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$650.00/mo");
		await expect
			.element(page.getByTestId("ribbon-left-to-budget"))
			.toHaveTextContent("Loading…");

		deferredForecast.resolve(
			Response.json(
				{ error: "Forecast Month service unavailable" },
				{ status: 503 },
			),
		);

		await expect
			.element(page.getByTestId("ribbon-left-to-budget"))
			.toHaveTextContent("Unavailable");
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("Forecast Month service unavailable");
	});

	it("supports basis-point (0.01%) growth precision when creating and editing Goals", async () => {
		const api = await renderGoalsPage({
			goals: [
				makeGoal({
					id: "goal-ef",
					name: "Emergency Fund",
					targetAmount: 2_000_000,
					monthlyPlanned: 50_000,
					expectedAnnualGrowthBps: 425,
				}),
			],
		});

		// Editing an existing goal with 425 bps (4.25%) without changing growth succeeds
		await page
			.getByRole("complementary", { name: "Goals Planner Rail" })
			.getByRole("button", { name: "Edit Emergency Fund" })
			.click();
		const editDialog = page.getByRole("dialog", { name: "Edit Save Up Goal" });
		await expect
			.element(editDialog.getByLabelText("Expected annual growth % (optional)"))
			.toHaveValue(4.25);
		await editDialog.getByLabelText("Goal name").fill("Renamed Fund");
		await editDialog.getByRole("button", { name: "Save changes" }).click();
		await expect.element(editDialog).not.toBeInTheDocument();
		expect(
			api.calls.some(
				(c) =>
					c.method === "PATCH" &&
					c.url.endsWith("/goals/goal-ef") &&
					(c.body as UpdateGoalInput).name === "Renamed Fund" &&
					(c.body as UpdateGoalInput).expectedAnnualGrowthBps === 425,
			),
		).toBe(true);

		// Creating a new goal with 4.25% growth submits 425 bps
		await page.getByRole("button", { name: "New Goal" }).click();
		const createDialog = page.getByRole("dialog", { name: "New Save Up Goal" });
		await createDialog.getByLabelText("Goal name").fill("Brokerage Reserve");
		await createDialog.getByLabelText("Target amount").fill("5000");
		await createDialog.getByLabelText("Monthly Planned").fill("200");
		await createDialog
			.getByLabelText("Expected annual growth % (optional)")
			.fill("4.25");
		await createDialog.getByRole("button", { name: "Create Goal" }).click();
		await expect.element(createDialog).not.toBeInTheDocument();
		expect(
			api.calls.some(
				(c) =>
					c.method === "POST" &&
					c.url.endsWith("/goals") &&
					(c.body as CreateSaveUpGoalInput).expectedAnnualGrowthBps === 425,
			),
		).toBe(true);
	});

	it("ignores stale failed slider PATCHes across overlapping edits and goal switches", async () => {
		const deferredPatches: Array<{
			goalId: string;
			patch: UpdateGoalInput;
			resolve: (response: Response) => void;
			applyDefault: () => Response;
		}> = [];

		await renderGoalsPage({
			patchResponse: (goalId, patch, applyDefault) =>
				new Promise<Response>((resolve) => {
					deferredPatches.push({ goalId, patch, resolve, applyDefault });
				}),
			goals: [
				makeGoal({
					id: "goal-ef",
					name: "Emergency Fund",
					targetAmount: 2_000_000,
					monthlyPlanned: 50_000,
					sortOrder: 0,
				}),
				makeGoal({
					id: "goal-trip",
					name: "Japan Trip",
					targetAmount: 800_000,
					monthlyPlanned: 35_000,
					sortOrder: 1,
				}),
			],
		});

		const monthlySlider = page.getByRole("slider", {
			name: "Monthly Planned",
		});

		// 1) Overlapping edits on same goal: first request fails after second is in flight
		await monthlySlider.fill("80000");
		await (await monthlySlider.element()).blur();
		await vi.waitFor(() => expect(deferredPatches).toHaveLength(1));

		await monthlySlider.fill("120000");
		await (await monthlySlider.element()).blur();
		await vi.waitFor(() => expect(deferredPatches).toHaveLength(2));

		// Older request fails — must NOT revert newer $1,200 slider or ribbon ($1,550/mo)
		deferredPatches[0].resolve(
			Response.json({ error: "Stale timeout" }, { status: 500 }),
		);
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("Stale timeout");
		await expect
			.element(monthlySlider)
			.toHaveAttribute("aria-valuetext", "$1,200.00");
		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$1,550.00/mo");

		// 2) Switch to Japan Trip while Emergency Fund's second request is still in flight
		await page
			.getByRole("complementary", { name: "Goals Planner Rail" })
			.getByRole("button", { name: /^Japan Trip/ })
			.click();

		const tripSlider = page.getByRole("slider", { name: "Monthly Planned" });
		await tripSlider.fill("75000"); // +$400 preview -> $500 + $750 = $1,250/mo
		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$1,250.00/mo");

		// Now Emergency Fund's unmounted canvas PATCH fails — must NOT clobber Japan Trip's preview
		deferredPatches[1].resolve(
			Response.json({ error: "Old goal save failed" }, { status: 500 }),
		);
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("Old goal save failed");
		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent("$1,250.00/mo");
		await expect
			.element(tripSlider)
			.toHaveAttribute("aria-valuetext", "$750.00");

		// Resolve any trailing Japan Trip PATCH cleanly
		for (const pending of deferredPatches.slice(2)) {
			pending.resolve(pending.applyDefault());
		}
	});

	it("drills into detail on mobile with Back to Goals list bar", async () => {
		await renderGoalsPage({
			width: 390,
			height: 844,
			goals: [
				makeGoal({
					id: "goal-ef",
					name: "Emergency Fund",
					targetAmount: 2_000_000,
					monthlyPlanned: 65_000,
				}),
			],
		});

		const rail = page.getByRole("complementary", {
			name: "Goals Planner Rail",
		});
		const canvas = page.getByRole("region", { name: "Goal Detail Canvas" });

		// On mobile, rail is shown first and detail canvas is hidden
		await expect.element(rail).toBeVisible();
		await expect.element(canvas).not.toBeInTheDocument();

		// Clicking a goal drills into the detail canvas with the Back bar
		await rail.getByRole("button", { name: /^Emergency Fund/ }).click();
		await expect.element(canvas).toBeVisible();
		await expect.element(rail).not.toBeInTheDocument();

		const backButton = page.getByRole("button", {
			name: "Back to Goals list",
		});
		await expect.element(backButton).toBeVisible();

		// Clicking Back returns to the rail list
		await backButton.click();
		await expect.element(rail).toBeVisible();
		await expect.element(canvas).not.toBeInTheDocument();
	});

	it("disables all mutation controls for a Viewer while allowing read-only inspection", async () => {
		await renderGoalsPage({
			readOnly: true,
			goals: [
				makeGoal({
					id: "goal-ef",
					name: "Emergency Fund",
					targetAmount: 2_000_000,
					monthlyPlanned: 65_000,
					sortOrder: 0,
				}),
				makeGoal({
					id: "goal-trip",
					name: "Japan Trip",
					targetAmount: 800_000,
					monthlyPlanned: 35_000,
					sortOrder: 1,
				}),
			],
		});

		await expect.element(page.getByText("View only")).toBeVisible();
		await expect
			.element(page.getByRole("button", { name: "New Goal" }))
			.toBeDisabled();
		// PlannerRail reorder, edit, and archive controls are all disabled
		await expect
			.element(page.getByRole("button", { name: "Move Emergency Fund down" }))
			.toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "Move Japan Trip up" }))
			.toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "Edit Emergency Fund" }))
			.toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "Archive Emergency Fund" }))
			.toBeDisabled();
		// Canvas action controls and sliders are all disabled
		await expect
			.element(page.getByRole("button", { name: "Edit", exact: true }))
			.toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "Complete" }))
			.toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "Archive", exact: true }))
			.toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "Delete Emergency Fund" }))
			.toBeDisabled();
		await expect
			.element(page.getByRole("slider", { name: "Monthly Planned" }))
			.toBeDisabled();
		await expect
			.element(page.getByRole("slider", { name: "Expected Annual Growth" }))
			.toBeDisabled();
	});

	it("colours Left to Budget by sign when amounts are visible", async () => {
		await renderGoalsPage({
			goals: [
				makeGoal({
					id: "goal-ef",
					name: "Emergency Fund",
					targetAmount: 2_000_000,
					monthlyPlanned: 560_000, // $10,000 - $4,500 - $5,600 = -$100
				}),
			],
		});

		const leftToBudget = page.getByTestId("ribbon-left-to-budget");
		await expect.element(leftToBudget).toHaveTextContent("-$100.00");
		await expect.element(leftToBudget).toHaveClass("text-destructive");
	});

	it("masks all monetary values and tooltips uniformly when Hide Amounts is active", async () => {
		await renderGoalsPage({
			hideAmounts: true,
			goals: [
				makeGoal({
					id: "goal-ef",
					name: "Emergency Fund",
					targetAmount: 2_000_000,
					monthlyPlanned: 560_000, // Left to Budget is -$100
				}),
			],
		});

		await expect
			.element(page.getByTestId("ribbon-planned-goals"))
			.toHaveTextContent(`${AMOUNT_MASK}/mo`);
		await expect
			.element(page.getByTestId("ribbon-left-to-budget"))
			.toHaveTextContent(AMOUNT_MASK);
		// The tone would reveal the sign of the masked Left to Budget
		await expect
			.element(page.getByTestId("ribbon-left-to-budget"))
			.not.toHaveClass("text-destructive");
		await expect
			.element(page.getByTestId("ribbon-left-to-budget"))
			.not.toHaveClass("text-emerald-700");
		await expect
			.element(page.getByTestId("projection-tooltip"))
			.toMatchTextContent(new RegExp(AMOUNT_MASK));

		const monthlySlider = page.getByRole("slider", {
			name: "Monthly Planned",
		});
		await expect.element(monthlySlider).toBeDisabled();
		await expect
			.element(monthlySlider)
			.toHaveAttribute("aria-valuetext", AMOUNT_MASK);

		// Verify no dollar amounts leak anywhere in the rendered text or SVG labels
		expect(document.body.textContent ?? "").not.toMatch(/\$\d/);
		const chart = page.getByRole("img", {
			name: /Emergency Fund compounding projection curve/i,
		});
		await expect
			.element(chart)
			.toHaveAttribute("aria-label", expect.stringContaining(AMOUNT_MASK));
		await expect
			.element(chart)
			.not.toHaveAttribute("aria-label", expect.stringMatching(/\$\d/));
	});
});
