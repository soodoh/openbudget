import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { BudgetView } from "@/components/budget/budget-view";
import {
	formatMonth,
	getCurrentMonth,
} from "@/components/budget/month-navigator";
import type {
	AssignmentBatchInput,
	GridCategory,
	GridData,
	TargetSpec,
	TargetsSummary,
} from "@/lib/contracts/budget";
import { addMonths, type BudgetMode } from "@/lib/contracts/common";
import type {
	SavedFocusedView,
	SaveFocusedViewInput,
} from "@/lib/contracts/focused-views";
import {
	type AutoAssignStrategy,
	upsertTargetInput,
} from "@/lib/contracts/planning";
import { queryKeys } from "@/lib/contracts/query-keys";
import type { BudgetMoveBatch } from "@/lib/contracts/recent-moves";
import { DifferentiateWithoutColorProvider } from "@/lib/differentiate-without-color";
import { resolveDatedTargetCycle } from "@/lib/planning/dated-target-cycle";
import {
	targetDefinitionFromInput,
	toTargetSpec,
} from "@/lib/planning/target-definition";
import { computeCategoryPlan } from "@/lib/planning/target-progress";
import { AmountsWorkspace } from "../amounts-workspace";

const month = getCurrentMonth();
const grid = () => page.getByRole("region", { name: "Budget grid" });
const inspector = () => page.getByRole("region", { name: "Budget inspector" });
const button = (name: string) =>
	page.getByRole("button", { name, exact: true });
const editButton = (category = "Groceries") =>
	grid().getByRole("button", {
		name: new RegExp(`Edit assigned for ${category}`),
	});
const assignedInput = (category = "Groceries") =>
	grid().getByRole("textbox", { name: `Assigned for ${category}` });
const autoAssign = (strategy: string) =>
	inspector()
		.getByRole("region", { name: "Auto-Assign" })
		.getByRole("button", { name: strategy });
const focusedView = (name: string) =>
	page
		.getByRole("group", { name: "Focused Views" })
		.getByRole("button", { name, exact: true });
const selectRow = (name: string) =>
	grid().getByRole("checkbox", { name: `Select ${name}`, exact: true });
const toggleHideAmountsWithKeyboard = () =>
	userEvent.keyboard("{Alt>}{Shift>}H{/Shift}{/Alt}");

function fixtureCategory(
	id: string,
	name: string,
	props: Partial<GridCategory> = {},
): GridCategory {
	return {
		id,
		name,
		sortOrder: 0,
		isHidden: false,
		assigned: 0,
		activity: 0,
		available:
			(props.rollover ?? 0) + (props.assigned ?? 0) + (props.activity ?? 0),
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
		...props,
	};
}

async function renderBudget(
	currency = "USD",
	initialTarget: TargetSpec | null = null,
	recentMoves: BudgetMoveBatch[] = [],
	extraCategories: GridCategory[] = [],
	targetsByMonth: Record<
		string,
		Omit<TargetsSummary, "referenceMonthlyIncome" | "incomeDelta">
	> = {},
	{
		focusedViews = [],
		underfundedCase,
	}: {
		focusedViews?: SavedFocusedView[];
		underfundedCase?: { inflows: number; rentTarget: TargetSpec };
	} = {},
) {
	const inflows = underfundedCase?.inflows ?? 10000;
	const groceries = fixtureCategory("groceries", "Groceries", {
		assigned: 10000,
		activity: -2000,
	});
	groceries.plan.target = initialTarget;
	const rent = fixtureCategory("rent", "Rent", {
		activity: -2500,
		creditOverspent: 2500,
	});
	rent.plan.target = underfundedCase?.rentTarget ?? null;
	let savedViews = focusedViews;
	const utilities = fixtureCategory("utilities", "Utilities");
	utilities.plan.scheduledOutflow = 4000;
	utilities.plan.scheduledCount = 1;
	const holiday = fixtureCategory("holiday", "Holiday", { isHidden: true });
	const archive = {
		id: "archive",
		name: "Archive",
		isHidden: true,
		categories: [fixtureCategory("old", "Old Bills")],
	};
	const groups = [
		{
			id: "essentials",
			name: "Essentials",
			isHidden: false,
			categories: [groceries, rent, utilities, holiday, ...extraCategories],
		},
		archive,
	];
	const categories = groups.flatMap((group) => group.categories);
	const months = new Map([
		[month, new Map(categories.map((cat) => [cat.id, cat.assigned]))],
	]);
	let referenceMonthlyIncome: number | null = null;
	const snoozes = new Map<string, Set<string>>();
	const requests: {
		method: string;
		path: string;
		search: string;
		body: unknown;
	}[] = [];
	const server = {
		requests,
		months,
		assignResponse: undefined as Promise<Response> | undefined,
		batchResponse: undefined as Promise<Response> | undefined,
		readyToAssignChange: undefined as number | undefined,
	};

	function snapshot(requestedMonth: string): GridData {
		const assigned = months.get(requestedMonth);
		const groupData = groups.map((group, sortOrder) => {
			const items = group.categories.map((cat, order) => {
				const amount = assigned?.get(cat.id) ?? 0;
				const available = cat.available + amount - cat.assigned;
				const cycle =
					cat.plan.target &&
					resolveDatedTargetCycle(cat.plan.target, requestedMonth);
				return {
					...cat,
					sortOrder: order,
					assigned: amount,
					available,
					plan: computeCategoryPlan({
						...cat.plan,
						targetSnoozed: snoozes.get(requestedMonth)?.has(cat.id) ?? false,
						month: requestedMonth,
						assigned: amount,
						activity: cat.activity,
						available,
						datedFunding: cycle
							? {
									cycle,
									assignedBeforeMonth: 0,
									availableAtCycleStart: 0,
									availableAtMonthStart: 0,
								}
							: undefined,
					}),
				};
			});
			return {
				...group,
				sortOrder,
				categories: items,
				assigned: items.reduce((sum, item) => sum + item.assigned, 0),
				activity: items.reduce((sum, item) => sum + item.activity, 0),
				available: items.reduce((sum, item) => sum + item.available, 0),
			};
		});
		const totalAssigned = groupData.reduce(
			(sum, group) => sum + group.assigned,
			0,
		);
		const targets = targetsByMonth[requestedMonth];
		return {
			month: requestedMonth,
			targetsSummary: targets
				? {
						...targets,
						referenceMonthlyIncome,
						incomeDelta:
							referenceMonthlyIncome === null
								? null
								: referenceMonthlyIncome - targets.currentMonthTotal,
					}
				: null,
			currency,
			readyToAssign: inflows - totalAssigned,
			groups: groupData,
			readyToAssignBreakdown: {
				inflows,
				leftoverFromPriorMonth: 0,
				assignedThisMonth: totalAssigned,
				assignedInFuture: 0,
				priorCashOverspent: 0,
				stealingFromFuture: 0,
			},
			summary: {
				leftoverFromLastMonth: 0,
				totalAssigned,
				totalActivity: groupData.reduce(
					(sum, group) => sum + group.activity,
					0,
				),
				totalAvailable: groupData.reduce(
					(sum, group) => sum + group.available,
					0,
				),
				totalUnderfunded: groupData
					.flatMap((group) => group.categories)
					.reduce((sum, cat) => sum + cat.plan.needed, 0),
			},
		};
	}

	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new URL(String(input), location.origin);
		const path = url.pathname.replace("/api/budgets/budget/", "");
		const method = init?.method ?? "GET";
		const body: unknown =
			typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
		requests.push({ method, path, search: url.search, body });
		const ok = () => Response.json({ ok: true });
		if (path === "/api/settings/hide-amounts" && method === "PUT")
			return Response.json(body);
		if (url.pathname === "/api/budgets/budget" && method === "PATCH") {
			({ referenceMonthlyIncome } = body as {
				referenceMonthlyIncome: number | null;
			});
			return Response.json({ id: "budget", referenceMonthlyIncome });
		}
		if (path === "grid")
			return Response.json(snapshot(url.searchParams.get("month") ?? month));
		if (path === "forecast/month") {
			const requestedMonth = url.searchParams.get("month") ?? month;
			return Response.json({
				month: requestedMonth,
				layout: "flex",
				rows: [
					{
						target: { kind: "flex_budget" },
						name: "Flex Budget",
						groupId: null,
						groupName: null,
						groupKind: "expense",
						flexBucket: "flex",
						planned: 10000,
						actual: 4500,
						rolloverActive: false,
						rolloverCarry: 0,
						remaining: 5500,
					},
				],
				hiddenActiveCategories: [],
				uncategorized: { inflow: 0, outflow: 0 },
				totals: {
					expectedIncome: 10000,
					plannedExpenses: 10000,
					plannedGoals: 0,
					leftToBudget: 0,
					actualIncome: 10000,
					actualExpenses: 4500,
					actualCashFlow: 5500,
				},
			});
		}
		if (path === "forecast/structure") {
			return Response.json({
				currency,
				timezone: "UTC",
				today: `${month}-15`,
				groups: groups.map((g) => ({
					id: g.id,
					name: g.name,
					kind: "expense",
					isHidden: g.isHidden,
					budgetingScope: "by_category",
					flexBucket: "flex",
					categories: g.categories.map((cat) => ({
						id: cat.id,
						groupId: g.id,
						name: cat.name,
						isHidden: cat.isHidden,
						flexBucket: "flex",
					})),
				})),
				rolloverSettings: {},
				flexRows: [
					{
						target: { kind: "category", categoryId: "groceries" },
						name: "Groceries",
						groupId: "essentials",
						groupName: "Essentials",
						groupKind: "expense",
						flexBucket: "flex",
						planned: 10000,
						actual: 2000,
						rolloverActive: false,
						rolloverCarry: 0,
						remaining: 8000,
					},
				],
			});
		}
		if (path === "focused-views") {
			if (method === "GET") return Response.json(savedViews);
			if (method === "POST") {
				const saved = {
					id: `view-${savedViews.length}`,
					...(body as SaveFocusedViewInput),
				};
				savedViews = [...savedViews, saved];
				return Response.json(saved, { status: 201 });
			}
			if (method === "PUT") {
				const { viewIds } = body as { viewIds: string[] };
				savedViews = viewIds.flatMap((id) =>
					savedViews.filter((view) => view.id === id),
				);
				return ok();
			}
		}
		if (path.startsWith("focused-views/")) {
			const id = path.split("/").at(-1);
			if (method === "PUT") {
				savedViews = savedViews.map((view) =>
					view.id === id
						? { ...view, ...(body as SaveFocusedViewInput) }
						: view,
				);
				return ok();
			}
			if (method === "DELETE") {
				savedViews = savedViews.filter((view) => view.id !== id);
				return ok();
			}
		}
		if (path === "recent-moves") {
			const categoryId = url.searchParams.get("categoryId");
			return Response.json(
				categoryId === null
					? recentMoves
					: recentMoves.flatMap((batch) => {
							const moves = batch.moves.filter(
								(move) =>
									move.sourceCategoryId === categoryId ||
									move.targetCategoryId === categoryId,
							);
							return moves.length ? [{ ...batch, moves }] : [];
						}),
			);
		}
		if (path === "grid/assign") {
			if (server.assignResponse) return server.assignResponse;
			const edit = body as {
				month: string;
				categoryId: string;
				amount: number;
			};
			const values = months.get(edit.month) ?? new Map<string, number>();
			values.set(edit.categoryId, edit.amount);
			months.set(edit.month, values);
			return ok();
		}
		if (path === "grid/batch-assign" || path === "auto-assign/apply") {
			if (path === "grid/batch-assign" && server.batchResponse)
				return server.batchResponse;
			const edit = body as AssignmentBatchInput;
			const values = months.get(edit.month) ?? new Map<string, number>();
			if (
				edit.changes.some(
					({ categoryId, before }) => (values.get(categoryId) ?? 0) !== before,
				)
			)
				return Response.json({ error: "Assignment changed" }, { status: 409 });
			for (const { categoryId, after } of edit.changes)
				values.set(categoryId, after);
			months.set(edit.month, values);
			return ok();
		}
		if (path === "auto-assign/preview") {
			const input = body as {
				month: string;
				strategy: AutoAssignStrategy;
				categoryIds?: string[];
				limitToReadyToAssign?: boolean;
			};
			if (input.strategy === "reduce_overfunding") {
				const hasExcess =
					(input.categoryIds?.includes("groceries") ?? true) &&
					months.get(input.month)?.get("groceries") === 10000;
				return Response.json({
					month: input.month,
					strategy: input.strategy,
					items: hasExcess
						? [
								{
									categoryId: "groceries",
									categoryName: "Groceries",
									before: 10000,
									after: 6000,
								},
							]
						: [],
					totalChange: hasExcess ? -4000 : 0,
					readyToAssignChange:
						server.readyToAssignChange ?? (hasExcess ? 4000 : 0),
				});
			}
			const grid = snapshot(input.month);
			let remaining = input.limitToReadyToAssign
				? Math.max(0, grid.readyToAssign)
				: Infinity;
			const items = grid.groups
				.flatMap((group) => group.categories)
				.filter((cat) =>
					input.categoryIds
						? input.categoryIds.includes(cat.id)
						: cat.id === "utilities",
				)
				.flatMap((cat) => {
					const change =
						input.strategy === "underfunded" && underfundedCase
							? Math.min(cat.plan.needed, remaining)
							: cat.plan.cardPayment && input.strategy === "underfunded"
								? cat.plan.needed
								: 500;
					remaining -= change;
					return change > 0
						? [
								{
									categoryId: cat.id,
									categoryName: cat.name,
									before: cat.assigned,
									after: cat.assigned + change,
								},
							]
						: [];
				});
			return Response.json({
				month: input.month,
				strategy: input.strategy,
				items,
				readyToAssignChange: items.reduce(
					(sum, item) => sum + item.before - item.after,
					0,
				),
				totalChange: items.reduce(
					(sum, item) => sum + item.after - item.before,
					0,
				),
			});
		}
		const snooze = /^targets\/([^/]+)\/snooze\/([^/]+)$/.exec(path);
		if (snooze) {
			const [, categoryId, snoozedMonth] = snooze;
			const categories = snoozes.get(snoozedMonth) ?? new Set<string>();
			if (method === "PUT") categories.add(categoryId);
			else if (method === "DELETE") categories.delete(categoryId);
			else throw new Error(`Unexpected test request: ${method} ${path}`);
			snoozes.set(snoozedMonth, categories);
			return ok();
		}
		if (path.startsWith("targets/")) {
			const category = categories.find(
				(cat) => cat.id === path.split("/").at(-1),
			);
			if (category) {
				category.plan.target =
					method === "DELETE"
						? null
						: toTargetSpec(
								targetDefinitionFromInput(upsertTargetInput.parse(body)),
							);
				return category.plan.target
					? Response.json({
							id: "target",
							categoryId: category.id,
							...category.plan.target,
						})
					: ok();
			}
		}
		if (
			path === "categories/groups/archive" ||
			path === "categories/groups/essentials"
		) {
			const group = groups.find((item) => item.id === path.split("/").at(-1));
			if (group && method === "PATCH") {
				Object.assign(group, body);
				return ok();
			}
			if (group && method === "DELETE") {
				groups.splice(groups.indexOf(group), 1);
				return ok();
			}
		}
		if (path.startsWith("categories/")) {
			const category = categories.find(
				(cat) => cat.id === path.split("/").at(-1),
			);
			if (category && method === "PATCH") {
				Object.assign(category, body);
				return ok();
			}
			if (category && method === "DELETE") {
				for (const group of groups)
					group.categories = group.categories.filter(
						(cat) => cat.id !== category.id,
					);
				return ok();
			}
		}
		if (path === "transactions")
			return Response.json({
				transactions: [
					{
						id: "store",
						payeeName: "Corner Store",
						date: `${month}-12`,
						amount: -2000,
						splits: [],
					},
				],
				nextCursor: null,
			});
		throw new Error(`Unexpected test request: ${method} ${path}`);
	});

	type BudgetOptions = {
		readOnly?: boolean;
		mode?: BudgetMode;
		differentiateWithoutColor?: boolean;
	};
	async function mountBudget({
		readOnly = false,
		mode = "zero_based",
		differentiateWithoutColor = false,
	}: BudgetOptions = {}) {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false, gcTime: 0 } },
		});
		const screen = await render(
			<QueryClientProvider client={client}>
				<AmountsWorkspace>
					<DifferentiateWithoutColorProvider value={differentiateWithoutColor}>
						<BudgetView budgetId="budget" readOnly={readOnly} mode={mode} />
					</DifferentiateWithoutColorProvider>
				</AmountsWorkspace>
			</QueryClientProvider>,
		);
		await expect
			.element(
				mode === "forecast"
					? page.getByRole("region", { name: "Forecast Command Ledger" })
					: grid(),
			)
			.toBeVisible();
		return { screen, client };
	}
	let mounted = await mountBudget();
	return Object.assign(server, {
		async reload(options?: BudgetOptions) {
			await mounted.screen.unmount();
			mounted = await mountBudget(options);
		},
		async refreshFocusedViews(views: SavedFocusedView[]) {
			savedViews = views;
			await mounted.client.refetchQueries({
				queryKey: queryKeys.focusedViews("budget"),
			});
		},
	});
}

it("shows distinct Available pill shapes and accessible statuses without relying on color", async () => {
	const target = toTargetSpec(
		targetDefinitionFromInput({
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 12_000,
		}),
	);
	const funded = fixtureCategory("funded", "Savings", { assigned: 12_000 });
	funded.plan.target = target;
	const underfunded = fixtureCategory("underfunded", "Phone", {
		assigned: 2_000,
	});
	underfunded.plan.target = target;
	const overspent = fixtureCategory("cash", "Cash spending", {
		activity: -2_000,
		cashOverspent: 2_000,
	});
	overspent.plan.target = target;
	const server = await renderBudget(
		"USD",
		target,
		[],
		[funded, underfunded, overspent],
	);
	const pill = (name: string, status = "") =>
		grid().getByRole("button", {
			name: new RegExp(
				`^Move money for ${name}:.*available${status ? `, ${status}` : ""}$`,
			),
		});
	for (const name of ["Groceries", "Cash spending"]) {
		await grid().getByRole("button", { name, exact: true }).click();
		await button(`Snooze for ${formatMonth(month, false)}`).click();
		await expect.element(button("Unsnooze")).toBeVisible();
	}
	const states = [
		["Savings", "funded"],
		["Phone", "underfunded"],
		["Cash spending", "overspent"],
		["Utilities", "upcoming shortfall"],
	];
	for (const [name, status] of [...states, ["Groceries", ""]]) {
		await expect.element(pill(name, status)).toBeVisible();
		expect(pill(name, status).element().querySelector("svg")).toBeNull();
	}

	await server.reload({ readOnly: true, differentiateWithoutColor: true });
	const shapes = new Set<string>();
	for (const [name, status] of [
		...states.filter(([name]) => name !== "Cash spending"),
		["Cash spending", "overspent, snoozed"],
		["Groceries", "snoozed"],
		["Rent", "credit overspending"],
	]) {
		await expect.element(pill(name, status)).toBeVisible();
		const icon = pill(name, status).element().querySelector("svg");
		if (!icon) throw new Error(`Missing icon for ${status}`);
		expect(icon.getBoundingClientRect().width).toBeGreaterThan(0);
		expect(icon.getAttribute("aria-hidden")).toBe("true");
		shapes.add(icon.innerHTML);
	}
	expect(shapes.size).toBe(6);
	const overlappingIcons = pill("Cash spending", "overspent, snoozed")
		.element()
		.querySelectorAll("svg");
	expect(overlappingIcons).toHaveLength(2);
	expect(overlappingIcons[1].innerHTML).toBe(
		pill("Groceries", "snoozed").element().querySelector("svg")?.innerHTML,
	);
	expect(
		getComputedStyle(pill("Phone", "underfunded").element()).backgroundColor,
	).toBe(
		getComputedStyle(pill("Utilities", "upcoming shortfall").element())
			.backgroundColor,
	);
	await expect.element(pill("Savings", "funded")).toBeDisabled();
});

it("uses a neutral Ready to Assign label for a masked zero balance", async () => {
	await renderBudget();
	const zeroLabel = page.getByText("All Money Assigned", { exact: true });
	await expect.element(zeroLabel).toBeVisible();
	await button("Hide Amounts").click();
	await expect.element(zeroLabel).not.toBeInTheDocument();
	await expect
		.element(page.getByText("Ready to Assign", { exact: true }))
		.toBeVisible();
});

it("locks category and group deletion while masked but leaves visibility controls available", async () => {
	await renderBudget();
	await button("Groceries").click();
	await button("Hide Amounts").click();
	await expect.element(button("Delete Category")).toBeDisabled();
	await expect.element(button("Hide Category")).toBeEnabled();
	await button("Essentials actions").click();
	await expect
		.element(page.getByRole("menuitem", { name: "Delete Group" }))
		.toHaveAttribute("aria-disabled", "true");
});

it("lets a keyboard user mask amounts before leaving an open Assigned draft", async () => {
	const server = await renderBudget();
	await editButton().click();
	await assignedInput().fill("321.54");
	await userEvent.keyboard("{Alt>}{Shift>}H{/Shift}{/Alt}");
	await expect
		.element(button("Hide Amounts"))
		.toHaveAttribute("aria-pressed", "true");
	await expect.element(assignedInput()).not.toBeInTheDocument();
	expect(
		server.requests.filter(({ path }) => path === "grid/assign"),
	).toHaveLength(0);
});

async function editAssigned(draft: string, key = "Enter") {
	await editButton().click();
	const input = assignedInput();
	await input.fill(draft);
	await userEvent.keyboard(`{${key}}`);
}

beforeEach(async () => {
	await page.viewport(1440, 960);
	// Playwright keeps the pointer position between tests, which can open tooltips on mount.
	await userEvent.unhover(document.body);
});
afterEach(() => vi.restoreAllMocks());

it("discards an open Assigned draft and masks grid and Inspector amounts, including accessible names and tooltips", async () => {
	const server = await renderBudget();
	await grid().getByRole("button", { name: "Utilities", exact: true }).click();
	await editButton().click();
	await assignedInput().fill("123.45");
	const toggle = button("Hide Amounts");
	await toggle.click();
	await expect.element(assignedInput()).not.toBeInTheDocument();
	await expect
		.element(
			grid().getByRole("button", {
				name: "Edit assigned for Groceries: ••••••",
			}),
		)
		.toBeDisabled();
	await expect
		.element(
			grid().getByRole("button", { name: "Edit assigned for Rent: ••••••" }),
		)
		.toBeDisabled();
	await expect
		.element(
			grid().getByRole("progressbar", { name: "Utilities: Upcoming: ••••••" }),
		)
		.toHaveAttribute("title", "Upcoming: ••••••");
	await expect.element(inspector()).toMatchTextContent("••••••");
	await expect.element(inspector()).not.toMatchTextContent(/\$\d/);
	await expect
		.element(
			inspector().getByRole("button", { name: "Move Money", exact: true }),
		)
		.not.toBeInTheDocument();
	await toggle.click();
	await expect.element(editButton()).toBeEnabled();
	await expect.element(editButton()).toHaveTextContent("$100.00");
	await expect.element(assignedInput()).not.toBeInTheDocument();
	expect(
		server.requests.filter(({ path }) => path === "grid/assign"),
	).toHaveLength(0);
});

describe("BudgetView", () => {
	it("compares the viewed month’s Targets and lets an Editor set, edit, and clear Reference Monthly Income inline", async () => {
		await renderBudget("JPY", null, [], [], {
			[month]: {
				currentMonthTotal: 14000,
				nextMonthTotal: 15000,
				snoozedCount: 1,
				snoozedSubtotal: 4000,
			},
			[addMonths(month, 1)]: {
				currentMonthTotal: 15000,
				nextMonthTotal: 15000,
				snoozedCount: 0,
				snoozedSubtotal: 0,
			},
		});
		const summary = inspector().getByRole("region", {
			name: "Targets Summary",
		});
		const input = summary.getByRole("textbox", {
			name: "Reference Monthly Income",
		});
		await expect
			.element(summary)
			.toMatchTextContent(/This Month’s Targets.*¥14,000/);
		await expect
			.element(summary)
			.toMatchTextContent(/1 snoozed Target.*¥4,000/);
		await expect
			.element(summary)
			.toMatchTextContent(/Next Month’s Targets.*¥15,000/);
		await expect
			.element(summary.getByText("Not set", { exact: true }))
			.toBeVisible();
		await button("Set Reference Monthly Income").click();
		await input.fill("17000");
		await button("Save Reference Monthly Income").click();
		await expect.element(summary.getByText("Surplus: ¥3,000")).toBeVisible();
		await expect
			.element(page.getByText("All Money Assigned", { exact: true }))
			.toBeVisible();
		await button("Edit Reference Monthly Income").click();
		await expect.element(input).toHaveValue("17000");
		await input.fill("12000");
		await button("Save Reference Monthly Income").click();
		await expect.element(summary.getByText("Shortfall: ¥2,000")).toBeVisible();

		await button("Next month").click();
		await expect
			.element(summary)
			.toMatchTextContent(/This Month’s Targets.*¥15,000/);
		await expect
			.element(summary.getByText("Next Month’s Targets"))
			.not.toBeInTheDocument();
		await expect.element(summary.getByText("Shortfall: ¥3,000")).toBeVisible();
		await button("Edit Reference Monthly Income").click();
		await button("Clear Reference Monthly Income").click();
		await expect
			.element(summary.getByText("Not set", { exact: true }))
			.toBeVisible();
		await expect
			.element(summary.getByText(/Shortfall:/))
			.not.toBeInTheDocument();
		await grid().getByText("Groceries", { exact: true }).click();
		await expect.element(summary).not.toBeInTheDocument();
	});

	it("masks Targets Summary amounts and locks Reference Monthly Income edits", async () => {
		await renderBudget("JPY", null, [], [], {
			[month]: {
				currentMonthTotal: 14000,
				nextMonthTotal: 15000,
				snoozedCount: 1,
				snoozedSubtotal: 4000,
			},
		});
		const summary = inspector().getByRole("region", {
			name: "Targets Summary",
		});
		const input = summary.getByRole("textbox", {
			name: "Reference Monthly Income",
		});
		await button("Set Reference Monthly Income").click();
		await input.fill("17000");
		await button("Save Reference Monthly Income").click();
		await expect.element(summary.getByText("Surplus: ¥3,000")).toBeVisible();
		await button("Edit Reference Monthly Income").click();
		await input.fill("18500");

		await button("Hide Amounts").click();
		await expect.element(input).not.toBeInTheDocument();
		await expect.element(summary.getByRole("button")).not.toBeInTheDocument();
		await expect
			.element(summary)
			.toMatchTextContent(/This Month’s Targets\s*••••••/);
		await expect
			.element(summary)
			.toMatchTextContent(/1 snoozed Target\s*••••••/);
		await expect
			.element(summary)
			.toMatchTextContent(/Reference Monthly Income\s*••••••/);
		await expect
			.element(summary)
			.toMatchTextContent(/Next Month’s Targets\s*••••••/);
		await expect
			.element(summary.getByText("Income vs. Targets: ••••••"))
			.toBeVisible();
		await expect.element(summary).not.toMatchTextContent(/¥\d/);

		await button("Hide Amounts").click();
		await expect.element(summary.getByText("Surplus: ¥3,000")).toBeVisible();
		await expect.element(input).not.toBeInTheDocument();
		await button("Edit Reference Monthly Income").click();
		await expect.element(input).toHaveValue("17000");
	});

	it("lets Viewers read Targets Summary without editing income in the mobile Inspector", async () => {
		await page.viewport(390, 844);
		const budget = await renderBudget("USD", null, [], [], {
			[month]: {
				currentMonthTotal: 14000,
				nextMonthTotal: 13000,
				snoozedCount: 0,
				snoozedSubtotal: 0,
			},
		});
		await budget.reload({ readOnly: true });
		await button("Inspector").click();
		const drawer = page.getByRole("dialog", { name: "Inspector" });
		const summary = drawer.getByRole("region", { name: "Targets Summary" });
		await expect
			.element(summary)
			.toMatchTextContent(/This Month’s Targets.*\$140.00/);
		await expect
			.element(summary.getByText("Reference Monthly Income", { exact: true }))
			.toBeVisible();
		await expect.element(summary.getByRole("button")).not.toBeInTheDocument();
		await expect
			.element(summary.getByText("Next Month’s Targets"))
			.not.toBeInTheDocument();
	});

	it("preserves member-attributed batches and category Move History when amounts are masked", async () => {
		const metadata = {
			budgetId: "budget",
			month,
			actorUserId: "editor",
			actorNameSnapshot: "Sam Editor",
			actorImage: null,
			createdAt: "2026-03-17T13:20:00.000Z",
		};
		await renderBudget("USD", null, [
			{
				...metadata,
				batchId: "transfer",
				kind: "move",
				moves: [
					{
						id: "transfer-row",
						sourceCategoryId: "groceries",
						sourceCategoryName: "Groceries",
						targetCategoryId: "rent",
						targetCategoryName: "Rent",
						amount: 1200,
					},
				],
			},
			{
				...metadata,
				batchId: "auto",
				kind: "auto_assign",
				moves: [
					{
						id: "auto-row-1",
						sourceCategoryId: null,
						sourceCategoryName: null,
						targetCategoryId: "utilities",
						targetCategoryName: "Utilities",
						amount: 5300,
					},
					{
						id: "auto-row-2",
						sourceCategoryId: null,
						sourceCategoryName: null,
						targetCategoryId: "rent",
						targetCategoryName: "Rent",
						amount: 4200,
					},
				],
			},
		]);

		await button("Recent Moves").click();
		const drawer = page.getByRole("dialog", { name: "Recent Moves" });
		const autoBatch = drawer.getByRole("article", { name: "Auto-Assign" });
		await expect.element(autoBatch.getByText("Sam Editor")).toBeVisible();
		await expect
			.element(autoBatch.getByText("SE", { exact: true }))
			.toBeVisible();
		await expect
			.element(autoBatch.getByRole("time"))
			.toHaveAttribute("datetime", metadata.createdAt);
		await expect.element(autoBatch.getByText("$53.00")).toBeVisible();
		await expect.element(autoBatch.getByText("$42.00")).toBeVisible();
		const move = drawer.getByRole("article", { name: "Move Money" });
		await expect.element(move.getByText(/Groceries.*Rent/s)).toBeVisible();
		await expect
			.element(move.getByText("$12.00", { exact: true }))
			.toBeVisible();

		await toggleHideAmountsWithKeyboard();
		await expect.element(autoBatch.getByText("Sam Editor")).toBeVisible();
		await expect
			.element(autoBatch.getByRole("time"))
			.toHaveAttribute("datetime", metadata.createdAt);
		await expect.element(autoBatch.getByRole("listitem")).toHaveLength(2);
		await expect
			.element(autoBatch.getByText("••••••", { exact: true }))
			.toHaveLength(2);
		await expect
			.element(move.getByText("••••••", { exact: true }))
			.toBeVisible();
		await expect.element(drawer).not.toMatchTextContent(/\$\d/);
		await drawer.getByRole("button", { name: "Close" }).click();
		await button("Recent Moves").click();
		await expect
			.element(move.getByText("••••••", { exact: true }))
			.toBeVisible();
		await drawer.getByRole("button", { name: "Close" }).click();

		await grid()
			.getByRole("button", { name: "Groceries", exact: true })
			.click();
		const history = inspector().getByRole("region", { name: "Move History" });
		await expect.element(history.getByText("Sam Editor")).toBeVisible();
		await expect
			.element(history.getByText("••••••", { exact: true }))
			.toBeVisible();
		await expect.element(history).not.toMatchTextContent(/\$\d/);
		await button("Hide Amounts").click();
		await expect.element(history.getByText("$12.00")).toBeVisible();
		await expect.element(history.getByText("$42.00")).not.toBeInTheDocument();
		await grid().getByRole("button", { name: "Rent", exact: true }).click();
		await expect.element(history.getByText("$12.00")).toBeVisible();
		await expect.element(history.getByText("$42.00")).toBeVisible();
		await expect.element(history.getByText("$53.00")).not.toBeInTheDocument();
	});
	it("edits Assigned with signed expressions, commits on blur and cancels on Escape", async () => {
		const server = await renderBudget();
		await editButton().click();
		await expect.element(assignedInput()).toHaveValue("100.00");
		await assignedInput().fill("+50");
		await userEvent.keyboard("{Enter}");
		await expect.element(editButton()).toHaveTextContent("$50.00");
		await expect.element(editButton()).toBeEnabled();
		await editAssigned("-25", "Tab");
		await expect.element(editButton()).toHaveTextContent("-$25.00");
		await expect.element(editButton()).toBeEnabled();
		await editAssigned("120+45", "Escape");
		await expect.element(editButton()).toHaveTextContent("-$25.00");
		expect(
			server.requests
				.filter(({ path }) => path === "grid/assign")
				.map(({ body }) => body),
		).toEqual([
			{ month, categoryId: "groceries", amount: 5000 },
			{ month, categoryId: "groceries", amount: -2500 },
		]);
	});

	it("uses zero-decimal JPY for the inline editor and Assign popover", async () => {
		const server = await renderBudget("JPY");
		await editButton().click();
		await expect.element(assignedInput()).toHaveValue("10000");
		await assignedInput().fill("120+45");
		await userEvent.keyboard("{Enter}");
		await expect.element(editButton()).toHaveTextContent("¥165");
		await grid()
			.getByRole("button", { name: "Groceries", exact: true })
			.click();
		await inspector()
			.getByRole("button", { name: "Assign", exact: true })
			.click();
		const amount = page.getByRole("textbox", { name: "Amount (JPY)" });
		await expect.element(amount).toHaveValue("165");
		await amount.fill("-100");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect.element(editButton()).toHaveTextContent("-¥100");
		expect(
			server.requests.filter(({ path }) => path === "grid/assign").at(-1)?.body,
		).toEqual({ month, categoryId: "groceries", amount: -100 });
	});

	it("rolls back an optimistic assignment and shows a dismissible error", async () => {
		const server = await renderBudget();
		const result = Promise.withResolvers<Response>();
		server.assignResponse = result.promise;
		await editAssigned("200");
		await expect.element(editButton()).toHaveTextContent("$200.00");
		await expect.element(button("Undo")).toBeDisabled();
		result.resolve(
			Response.json({ error: "Could not save assignment" }, { status: 500 }),
		);
		await expect
			.element(page.getByRole("alert"))
			.toMatchTextContent("Could not save assignment");
		await expect.element(editButton()).toHaveTextContent("$100.00");
		await expect.element(button("Undo")).toBeDisabled();
		await button("Dismiss").click();
		await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
	});

	it("explains Underfunded priority in the preview and applies the displayed Assigned amount", async () => {
		await renderBudget();
		await autoAssign("Underfunded").click();
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await preview
			.getByRole("button", { name: "Underfunded priority order" })
			.hover();
		const tooltip = page.getByRole("tooltip");
		await expect
			.element(tooltip)
			.toMatchTextContent(
				/Overspent Categories.*Scheduled Transactions.*End-of-month Targets.*Future dated Targets.*Credit Card.*top-to-bottom/,
			);
		await expect
			.element(tooltip)
			.toMatchTextContent(/budget-wide.*Ready to Assign.*Selected Categories/i);
		await expect.element(preview.getByText("$0.00 → $5.00")).toBeVisible();
		await button("Apply Auto-Assign").click();
		await expect.element(editButton("Utilities")).toHaveTextContent("$5.00");
	});

	it("keeps the dock stable across selection modes and scopes Auto-Assign previews", async () => {
		const server = await renderBudget();
		const dock = page.getByRole("complementary");
		await expect
			.element(dock.getByRole("heading", { name: "Month Summary" }))
			.toBeVisible();
		const width = dock.element().getBoundingClientRect().width;
		await autoAssign("Underfunded").click();
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await expect.element(preview.getByText("Utilities")).toBeVisible();
		await button("Cancel").click();
		await grid().getByRole("checkbox", { name: "Select Groceries" }).click();
		await expect
			.element(dock.getByRole("heading", { name: "Groceries" }))
			.toBeVisible();
		await autoAssign("Spent Last Month").click();
		await expect.element(preview.getByText("Groceries")).toBeVisible();
		await button("Cancel").click();
		await grid().getByRole("checkbox", { name: "Select Rent" }).click();
		await expect
			.element(dock.getByRole("heading", { name: "2 Categories Selected" }))
			.toBeVisible();
		expect(dock.element().getBoundingClientRect().width).toBe(width);
		await autoAssign("Average Assigned").click();
		await expect.element(preview.getByText("Rent")).toBeVisible();
		await button("Apply Auto-Assign").click();
		await expect.element(preview).not.toBeInTheDocument();
		await expect.element(editButton()).toHaveTextContent("$105.00");
		await expect.element(button("Undo")).toBeEnabled();
		expect(
			server.requests
				.filter(({ path }) => path === "auto-assign/preview")
				.map(({ body }) => body),
		).toEqual([
			{ month, strategy: "underfunded" },
			{ month, strategy: "spent_last_month", categoryIds: ["groceries"] },
			{
				month,
				strategy: "average_assigned",
				categoryIds: ["groceries", "rent"],
			},
		]);
		expect(
			server.requests.find(({ path }) => path === "auto-assign/apply")?.body,
		).toEqual({
			month,
			changes: [
				{ categoryId: "groceries", before: 10000, after: 10500 },
				{ categoryId: "rent", before: 0, after: 500 },
			],
		});
		await button("Undo").click();
		await expect.element(editButton()).toHaveTextContent("$100.00");
		await grid().getByRole("button", { name: "Rent", exact: true }).click();
		await expect
			.element(inspector().getByRole("heading", { name: "Groceries" }))
			.toBeVisible();
		await button("Clear selection").click();
		await expect
			.element(dock.getByRole("heading", { name: "Month Summary" }))
			.toBeVisible();
		await grid()
			.getByRole("checkbox", { name: "Select all in Essentials" })
			.click();
		await expect
			.element(dock.getByRole("heading", { name: "3 Categories Selected" }))
			.toBeVisible();
	});

	it("previews Reduce Overfunding and returns the reviewed Assigned amount to Ready to Assign", async () => {
		const server = await renderBudget(
			"USD",
			toTargetSpec(
				targetDefinitionFromInput({
					cadence: "monthly",
					rolloverBehavior: "set_aside",
					amount: 6000,
				}),
			),
		);
		await expect.element(editButton()).toHaveTextContent("$100.00");
		await autoAssign("Reduce Overfunding").click();
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await expect
			.element(
				preview.getByText("Ready to Assign change: $40.00", {
					exact: false,
				}),
			)
			.toBeVisible();
		await expect.element(preview.getByText("Groceries")).toBeVisible();
		await expect.element(preview.getByText("$100.00 → $60.00")).toBeVisible();
		await button("Apply Auto-Assign").click();
		await expect.element(preview).not.toBeInTheDocument();
		await expect.element(editButton()).toHaveTextContent("$60.00");
		await expect
			.element(
				page
					.getByText("Ready to Assign", { exact: true })
					.element()
					.closest("summary"),
			)
			.toMatchTextContent("$40.00");
		expect(
			server.requests.find(({ path }) => path === "auto-assign/apply")?.body,
		).toEqual({
			month,
			strategy: "reduce_overfunding",
			changes: [{ categoryId: "groceries", before: 10000, after: 6000 }],
		});

		await autoAssign("Reduce Overfunding").click();
		await expect
			.element(preview.getByText("There are no changes to apply."))
			.toBeVisible();
		await expect.element(button("Apply Auto-Assign")).toBeDisabled();
	});

	it("shows the projected Ready to Assign change even when it differs from the Assigned change", async () => {
		const server = await renderBudget();
		server.readyToAssignChange = 0;
		await autoAssign("Reduce Overfunding").click();
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await expect.element(preview.getByText("$100.00 → $60.00")).toBeVisible();
		await expect
			.element(preview.getByText(/Ready to Assign change: \$0\.00/))
			.toBeVisible();
	});

	it("keeps Auto-Assign previews usable while masking amounts and locking Apply", async () => {
		await renderBudget();
		const strategy = autoAssign("Reduce Overfunding");
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		const apply = preview.getByRole("button", { name: "Apply Auto-Assign" });
		await strategy.click();
		await expect.element(preview.getByText("$100.00 → $60.00")).toBeVisible();
		await expect.element(apply).toBeEnabled();

		await toggleHideAmountsWithKeyboard();
		await expect.element(preview.getByText("Groceries")).toBeVisible();
		await expect.element(preview.getByText("•••••• → ••••••")).toBeVisible();
		await expect
			.element(preview)
			.toHaveAccessibleDescription(
				"Reduce Overfunding · Ready to Assign change: ••••••",
			);
		await expect.element(preview).not.toMatchTextContent(/\$\d/);
		await expect.element(apply).not.toBeInTheDocument();
		await preview.getByRole("button", { name: "Cancel" }).click();
		await strategy.click();
		await expect.element(preview.getByText("•••••• → ••••••")).toBeVisible();

		await toggleHideAmountsWithKeyboard();
		await expect.element(preview.getByText("$100.00 → $60.00")).toBeVisible();
		await expect
			.element(preview)
			.toHaveAccessibleDescription(
				"Reduce Overfunding · Ready to Assign change: $40.00",
			);
		await expect.element(apply).toBeEnabled();
	});

	it("lets a Viewer preview Reduce Overfunding without applying it", async () => {
		const server = await renderBudget();
		await server.reload({ readOnly: true });
		await button("Hide Amounts").click();
		await autoAssign("Reduce Overfunding").click();
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await expect.element(preview.getByText("•••••• → ••••••")).toBeVisible();
		await expect.element(button("Apply Auto-Assign")).not.toBeInTheDocument();
		await toggleHideAmountsWithKeyboard();
		await expect.element(preview.getByText("$100.00 → $60.00")).toBeVisible();
		await expect.element(button("Apply Auto-Assign")).not.toBeInTheDocument();
	});

	it("keeps Assigned and Move Money read-only for a Viewer in the grid and Inspector", async () => {
		const server = await renderBudget();
		server.months.get(month)?.set("groceries", 12000);
		await page.viewport(390, 844);
		await server.reload({ readOnly: true });
		await expect.element(editButton()).toBeDisabled();
		await expect.element(editButton()).toHaveTextContent("$120.00");
		await button("Hide Amounts").click();
		await expect.element(editButton()).toHaveTextContent("••••••");
		await expect.element(editButton()).toBeDisabled();
		await button("Hide Amounts").click();
		await expect.element(editButton()).toHaveTextContent("$120.00");
		await expect.element(editButton()).toBeDisabled();
		await expect
			.element(
				grid().getByRole("button", { name: /^Move money for Groceries:/ }),
			)
			.toBeDisabled();
		await expect.element(button("Cover Overspending")).toBeDisabled();
		await button("Groceries").click();
		const drawer = page.getByRole("dialog", { name: "Inspector" });
		await expect
			.element(drawer.getByRole("heading", { name: "Groceries" }))
			.toBeVisible();
		await expect
			.element(drawer.getByRole("button", { name: "Assign", exact: true }))
			.not.toBeInTheDocument();
		await expect
			.element(drawer.getByRole("button", { name: "Move Money", exact: true }))
			.not.toBeInTheDocument();
	});

	it("does not offer the Target editor to a Forecast Mode Editor", async () => {
		const server = await renderBudget();
		await server.reload({ mode: "forecast" });
		await button("Groceries").click();
		await expect
			.element(page.getByRole("region", { name: "Groceries settings" }))
			.toBeVisible();
		await expect.element(inspector()).not.toBeInTheDocument();
		await expect
			.element(page.getByRole("combobox", { name: "Target cadence" }))
			.not.toBeInTheDocument();
		await expect.element(button("Create Target")).not.toBeInTheDocument();
	});

	it("creates, edits, reloads and deletes a Monthly Target in the Inspector", async () => {
		const server = await renderBudget();
		const groceries = grid().getByRole("button", {
			name: "Groceries",
			exact: true,
		});
		await groceries.click();
		await expect
			.element(inspector().getByRole("combobox", { name: "Target cadence" }))
			.toHaveDisplayValue("Monthly");
		await expect
			.element(inspector().getByRole("combobox", { name: "Rollover behavior" }))
			.toHaveDisplayValue("Set Aside Another");
		await inspector().getByLabelText("Target amount (USD)").fill("120 + 45");
		await inspector().getByLabelText("Monthly due day (optional)").fill("31");
		await button("Create Target").click();
		await expect
			.element(
				grid().getByRole("button", {
					name: /Move money for Groceries.*underfunded/,
				}),
			)
			.toBeVisible();
		expect(
			server.requests.find(({ path }) => path === "targets/groceries")?.body,
		).toEqual({
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 16500,
			dayOfMonth: 31,
		});
		await server.reload();
		await groceries.click();
		await expect
			.element(inspector().getByLabelText("Monthly due day (optional)"))
			.toHaveValue(31);
		await expect
			.element(inspector().getByLabelText("Target amount (USD)"))
			.toHaveValue("165.00");
		await inspector()
			.getByRole("combobox", { name: "Rollover behavior" })
			.selectOptions("refill_up_to");
		await inspector().getByLabelText("Monthly due day (optional)").fill("");
		await inspector().getByLabelText("Target amount (USD)").fill("90");
		await button("Save Target").click();
		await expect
			.element(
				grid().getByRole("button", {
					name: /Move money for Groceries.*available, funded/,
				}),
			)
			.toBeVisible();
		await inspector()
			.getByRole("combobox", { name: "Rollover behavior" })
			.selectOptions("have_balance");
		await button("Save Target").click();
		await expect
			.element(
				grid().getByRole("button", {
					name: /Move money for Groceries.*underfunded/,
				}),
			)
			.toBeVisible();
		await server.reload();
		await groceries.click();
		await expect
			.element(inspector().getByRole("combobox", { name: "Rollover behavior" }))
			.toHaveDisplayValue("Have a Balance of");
		await expect
			.element(inspector().getByLabelText("Monthly due day (optional)"))
			.toHaveValue(null);
		await server.reload({ readOnly: true });
		await groceries.click();
		await expect
			.element(inspector().getByText("Monthly · Have a Balance of"))
			.toBeVisible();
		await expect.element(button("Save Target")).not.toBeInTheDocument();
		await expect.element(button("Delete Target")).not.toBeInTheDocument();
		await server.reload();
		await groceries.click();
		await button("Delete Target").click();
		await expect.element(button("Create Target")).toBeVisible();
		await expect
			.element(
				grid().getByRole("button", {
					name: /Move money for Groceries.*underfunded/,
				}),
			)
			.not.toBeInTheDocument();
	});

	it("snoozes only the viewed month in the grid and reloads the state in the mobile Inspector", async () => {
		const target = toTargetSpec(
			targetDefinitionFromInput({
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 16500,
			}),
		);
		const server = await renderBudget("USD", target);
		const groceries = grid().getByRole("button", {
			name: "Groceries",
			exact: true,
		});
		const badge = grid().getByRole("button", {
			name: /Move money for Groceries.*underfunded/,
		});
		const progress = grid().getByRole("progressbar", { name: /^Groceries:/ });
		const snooze = `Snooze for ${formatMonth(month, false)}`;

		await groceries.click();
		await expect.element(badge).toBeVisible();
		await expect.element(progress).toBeVisible();
		await button(snooze).click();
		await expect.element(button("Unsnooze")).toBeVisible();
		await expect.element(badge).not.toBeInTheDocument();
		await expect.element(progress).not.toBeInTheDocument();
		await expect
			.element(
				grid().getByRole("button", {
					name: /Move money for Rent.*credit overspending/,
				}),
			)
			.toBeVisible();
		await expect
			.element(
				grid().getByRole("button", {
					name: /Move money for Utilities.*upcoming shortfall/,
				}),
			)
			.toBeVisible();

		await button("Next month").click();
		await expect
			.element(button(`Snooze for ${formatMonth(addMonths(month, 1), false)}`))
			.toBeVisible();

		await page.viewport(390, 844);
		await server.reload({ readOnly: true });
		await groceries.click();
		const drawer = page.getByRole("dialog", { name: "Inspector" });
		await expect
			.element(
				drawer.getByText(`Target snoozed for ${formatMonth(month, false)}.`),
			)
			.toBeVisible();
		await expect
			.element(drawer.getByText(/still needed/))
			.not.toBeInTheDocument();
		await expect.element(button("Unsnooze")).not.toBeInTheDocument();
		await expect.element(button(snooze)).not.toBeInTheDocument();

		await server.reload();
		await groceries.click();
		await drawer.getByRole("button", { name: "Unsnooze" }).click();
		await expect
			.element(drawer.getByRole("button", { name: snooze }))
			.toBeVisible();
		await drawer.getByRole("button", { name: "Close", exact: true }).click();
		await expect.element(badge).toBeVisible();
	});

	it("does not offer Target Snooze on a Credit Card Payment Category with a Target", async () => {
		const card = fixtureCategory("visa-payment", "Visa Payment", {
			linkedAccountId: "visa",
		});
		card.plan.cardPayment = { debt: 10000, creditOverspent: 0 };
		card.plan.target = toTargetSpec(
			targetDefinitionFromInput({
				cadence: "custom",
				rolloverBehavior: "cc_payoff_by_date",
				targetDate: `${addMonths(month, 1)}-15`,
			}),
		);
		await renderBudget("USD", null, [], [card]);
		await grid()
			.getByRole("button", { name: "Visa Payment", exact: true })
			.click();
		await expect
			.element(inspector().getByLabelText("Payoff date"))
			.toBeVisible();
		await expect
			.element(inspector().getByRole("button", { name: /snooze/i }))
			.not.toBeInTheDocument();
	});

	const weeklyTarget = toTargetSpec(
		targetDefinitionFromInput({
			cadence: "weekly",
			rolloverBehavior: "set_aside",
			amount: 4000,
			dayOfWeek: 1,
		}),
	);

	it("masks the Weekly Target preview and discards an open amount draft", async () => {
		await renderBudget("USD", weeklyTarget);
		const preview = page.getByRole("status", {
			name: "Weekly funding preview",
		});
		await grid()
			.getByRole("button", { name: "Groceries", exact: true })
			.click();
		const amount = inspector().getByRole("textbox", {
			name: "Target amount (USD)",
		});
		const progress = grid().getByRole("progressbar", { name: /^Groceries:/ });
		await expect
			.element(preview.getByText(/\$[\d.]+ still needed/))
			.toBeVisible();
		await expect
			.element(
				grid().getByRole("progressbar", {
					name: /Groceries: \$[\d.]+ more needed/,
				}),
			)
			.toBeVisible();
		await amount.fill("123.45");
		await button("Hide Amounts").click();
		await expect.element(amount).not.toBeInTheDocument();
		await expect.element(button("Save Target")).not.toBeInTheDocument();
		await expect.element(button("Delete Target")).not.toBeInTheDocument();
		await expect
			.element(preview.getByText(/occurrences · •••••• this month/))
			.toBeVisible();
		await expect
			.element(preview.getByText("•••••• still needed"))
			.toBeVisible();
		await expect.element(preview.getByRole("time")).toBeVisible();
		await expect.element(inspector()).not.toMatchTextContent(/\$\d/);
		await expect
			.element(progress)
			.toHaveAccessibleName("Groceries: •••••• more needed");
		await expect
			.element(progress)
			.toHaveAttribute("title", "•••••• more needed");
		await expect.element(progress).not.toHaveAttribute("value");

		await button("Hide Amounts").click();
		await expect.element(amount).toHaveValue("40.00");
		await expect.element(button("Save Target")).toBeEnabled();
		await expect
			.element(preview.getByText(/\$[\d.]+ still needed/))
			.toBeVisible();
	});

	it("lets an Editor snooze a Weekly Target while amounts are hidden", async () => {
		const server = await renderBudget("USD", weeklyTarget);
		const select = () =>
			grid().getByRole("button", { name: "Groceries", exact: true }).click();
		const preview = page.getByRole("status", {
			name: "Weekly funding preview",
		});
		await select();
		await expect.element(preview.getByText(/still needed/)).toBeVisible();
		await button("Hide Amounts").click();
		await button(`Snooze for ${formatMonth(month, false)}`).click();
		await expect.element(button("Unsnooze")).toBeVisible();
		await expect
			.element(preview.getByText(/occurrences · •••••• this month/))
			.toBeVisible();
		await expect
			.element(preview.getByText(/still needed/))
			.not.toBeInTheDocument();

		await page.viewport(390, 844);
		await server.reload({ readOnly: true });
		await select();
		await expect
			.element(preview.getByText(/occurrences.*this month/))
			.toBeVisible();
		await expect
			.element(preview.getByText(/still needed/))
			.not.toBeInTheDocument();
	});

	it("keeps old card debt quiet until an unmet payoff date is saved in the Inspector", async () => {
		const visa = fixtureCategory("visa-payment", "Visa Payment", {
			linkedAccountId: "visa",
			assigned: 1000,
		});
		visa.plan.cardPayment = { debt: 10000, creditOverspent: 0 };
		const server = await renderBudget("USD", null, [], [visa]);
		const selectCard = () =>
			grid().getByRole("button", { name: "Visa Payment", exact: true }).click();
		const warning = () =>
			grid().getByRole("button", {
				name: /Move money for Visa Payment.*underfunded/,
			});
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await selectCard();
		await expect
			.element(inspector().getByText("Card Debt", { exact: true }))
			.toBeVisible();
		await expect
			.element(inspector().getByText("$100.00", { exact: true }))
			.toBeVisible();
		await expect
			.element(inspector().getByText("Available for Payment", { exact: true }))
			.toBeVisible();
		await expect.element(warning()).not.toBeInTheDocument();
		await autoAssign("Underfunded").click();
		await expect
			.element(preview.getByText("There are no changes to apply."))
			.toBeVisible();
		await preview.getByRole("button", { name: "Cancel" }).click();

		const payoffDate = `${addMonths(month, 1)}-15`;
		await inspector().getByLabelText("Payoff date").fill(payoffDate);
		await button("Create Target").click();
		await expect.element(warning()).toHaveClass("bg-amber-100");
		await expect
			.element(inspector().getByRole("status"))
			.toMatchTextContent("$40.00 more needed");
		expect(
			server.requests.find(({ path }) => path === "targets/visa-payment")?.body,
		).toEqual({
			cadence: "custom",
			rolloverBehavior: "cc_payoff_by_date",
			targetDate: payoffDate,
		});
		await autoAssign("Underfunded").click();
		await expect.element(preview.getByText("$10.00 → $50.00")).toBeVisible();
		await preview.getByRole("button", { name: "Cancel" }).click();

		const newDate = `${addMonths(month, 3)}-20`;
		await inspector().getByLabelText("Payoff date").fill(newDate);
		await button("Save Target").click();
		await expect
			.element(inspector().getByRole("status"))
			.toMatchTextContent("$15.00 more needed");
		await page.viewport(390, 844);
		await server.reload({ readOnly: true });
		await selectCard();
		const drawer = page.getByRole("dialog", { name: "Inspector" });
		await expect
			.element(drawer.getByText("Pay Off Balance by Date"))
			.toBeVisible();
		await expect.element(drawer.getByText(newDate)).toBeVisible();
		await expect
			.element(drawer.getByText("This month’s payoff requirement: $25.00"))
			.toBeVisible();
		await expect
			.element(drawer.getByLabelText("Payoff date"))
			.not.toBeInTheDocument();
		await expect
			.element(drawer.getByRole("button", { name: "Save Target" }))
			.not.toBeInTheDocument();
		await expect
			.element(drawer.getByRole("button", { name: "Delete Target" }))
			.not.toBeInTheDocument();
	});

	it("masks Credit Card Payment amounts while keeping the payoff date visible", async () => {
		const payoffDate = `${addMonths(month, 3)}-20`;
		const visa = fixtureCategory("visa-payment", "Visa Payment", {
			linkedAccountId: "visa",
			assigned: 1000,
		});
		visa.plan.cardPayment = { debt: 10000, creditOverspent: 0 };
		visa.plan.target = toTargetSpec(
			targetDefinitionFromInput({
				cadence: "custom",
				rolloverBehavior: "cc_payoff_by_date",
				targetDate: payoffDate,
			}),
		);
		await renderBudget("USD", null, [], [visa]);
		await grid()
			.getByRole("button", { name: "Visa Payment", exact: true })
			.click();
		const payment = inspector().getByRole("region", {
			name: "Credit Card Payment",
		});
		const dateInput = inspector().getByLabelText("Payoff date");
		await expect.element(payment).toMatchTextContent(/Card Debt\s*\$100\.00/);
		await expect
			.element(payment)
			.toMatchTextContent(/Available for Payment\s*\$10\.00/);

		await button("Hide Amounts").click();
		await expect.element(payment).toMatchTextContent(/Card Debt\s*••••••/);
		await expect
			.element(payment)
			.toMatchTextContent(/Available for Payment\s*••••••/);
		await expect
			.element(payment.getByRole("status"))
			.toMatchTextContent("•••••• more needed");
		await expect
			.element(inspector().getByText("This month’s payoff requirement: ••••••"))
			.toBeVisible();
		await expect
			.element(inspector().getByRole("time"))
			.toHaveTextContent(payoffDate);
		await expect.element(inspector()).not.toMatchTextContent(/\$\d/);
		await expect.element(dateInput).not.toBeInTheDocument();

		await button("Hide Amounts").click();
		await expect.element(payment).toMatchTextContent(/Card Debt\s*\$100\.00/);
		await expect.element(dateInput).toHaveValue(payoffDate);
		await expect.element(button("Delete Target")).toBeEnabled();
	});

	it("previews Weekly edits and recalculates the saved Target as the viewed month changes", async () => {
		const server = await renderBudget();
		server.months.set("2026-02", new Map([["groceries", 2000]]));
		server.months.set("2026-03", new Map([["groceries", 2000]]));
		const groceries = grid().getByRole("button", {
			name: "Groceries",
			exact: true,
		});
		const cadence = inspector().getByRole("combobox", {
			name: "Target cadence",
		});
		const behavior = inspector().getByRole("combobox", {
			name: "Rollover behavior",
		});
		const weekday = inspector().getByRole("combobox", {
			name: "Weekly due day",
		});
		const amount = inspector().getByLabelText("Target amount (USD)");
		const preview = inspector().getByRole("status", {
			name: "Weekly funding preview",
		});

		async function goToMarch() {
			await button(formatMonth(month)).click();
			await page.getByLabelText("Month and year").fill("2026-03");
			await button("Go to month").click();
		}

		await goToMarch();
		await groceries.click();
		await cadence.selectOptions("weekly");
		await weekday.selectOptions("3");
		await amount.fill("4");
		await expect
			.element(
				preview.getByText("4 occurrences · $16.00 this month", { exact: true }),
			)
			.toBeVisible();
		await expect
			.element(preview.getByText("$0.00 still needed", { exact: true }))
			.toBeVisible();
		await amount.fill("25");
		await expect
			.element(
				preview.getByText("4 occurrences · $100.00 this month", {
					exact: true,
				}),
			)
			.toBeVisible();
		await weekday.selectOptions("1");
		await behavior.selectOptions("refill_up_to");
		await expect
			.element(
				preview.getByText("5 occurrences · $125.00 this month", {
					exact: true,
				}),
			)
			.toBeVisible();
		await expect
			.element(preview.getByText("$105.00 still needed", { exact: true }))
			.toBeVisible();
		await button("Create Target").click();
		await expect
			.element(
				grid().getByRole("button", {
					name: /Move money for Groceries.*underfunded/,
				}),
			)
			.toBeVisible();

		await server.reload();
		await goToMarch();
		await groceries.click();
		await expect.element(cadence).toHaveDisplayValue("Weekly");
		await expect.element(weekday).toHaveDisplayValue("Monday");
		await expect.element(behavior).toHaveDisplayValue("Refill Up to");
		await expect.element(amount).toHaveValue("25.00");
		await button("Previous month").click();
		await expect
			.element(
				preview.getByText("4 occurrences · $100.00 this month", {
					exact: true,
				}),
			)
			.toBeVisible();
		await expect
			.element(preview.getByText("$80.00 still needed", { exact: true }))
			.toBeVisible();

		await page.viewport(390, 844);
		await server.reload({ readOnly: true });
		await goToMarch();
		await groceries.click();
		const drawer = page.getByRole("dialog", { name: "Inspector" });
		await expect
			.element(drawer.getByText("Weekly · Refill Up to"))
			.toBeVisible();
		await expect.element(drawer.getByText("Monday")).toBeVisible();
		await expect
			.element(drawer.getByText("$105.00 still needed"))
			.toBeVisible();
		await expect
			.element(drawer.getByRole("combobox", { name: "Weekly due day" }))
			.not.toBeInTheDocument();
		await expect
			.element(drawer.getByRole("button", { name: "Delete Target" }))
			.not.toBeInTheDocument();
	});

	it("shows new credit overspending as amber until Underfunded covers it", async () => {
		const card = fixtureCategory("visa-payment", "Visa Payment", {
			linkedAccountId: "visa",
		});
		card.plan.cardPayment = { debt: 10000, creditOverspent: 2500 };
		await renderBudget("USD", null, [], [card]);
		const warning = grid().getByRole("button", {
			name: /Move money for Visa Payment.*underfunded/,
		});
		await expect.element(warning).toHaveClass("bg-amber-100");
		await grid()
			.getByRole("button", { name: "Visa Payment", exact: true })
			.click();
		await expect
			.element(inspector().getByRole("status"))
			.toMatchTextContent("$25.00 more needed");
		await autoAssign("Underfunded").click();
		await button("Apply Auto-Assign").click();
		await expect.element(warning).not.toBeInTheDocument();
		await expect
			.element(inspector().getByRole("status"))
			.not.toBeInTheDocument();
		await expect
			.element(inspector().getByText("$100.00", { exact: true }))
			.toBeVisible();
	});

	it("lets a Viewer read a legacy Target in the mobile Inspector without editing or deleting it", async () => {
		await page.viewport(390, 844);
		const legacy = toTargetSpec(
			targetDefinitionFromInput({
				type: "debt_payoff",
				amount: 50000,
				monthlyContribution: 15000,
			}),
		);
		const server = await renderBudget("USD", legacy);
		await server.reload({ readOnly: true });
		const groceries = grid().getByRole("button", {
			name: "Groceries",
			exact: true,
		});
		await groceries.click();
		const drawer = page.getByRole("dialog", { name: "Inspector" });
		await expect.element(drawer.getByText("Debt Payoff")).toBeVisible();
		await expect.element(drawer.getByText("$50.00 still needed")).toBeVisible();
		await expect
			.element(drawer.getByRole("button", { name: "Delete Target" }))
			.not.toBeInTheDocument();
		await expect
			.element(drawer.getByRole("button", { name: "Save Target" }))
			.not.toBeInTheDocument();

		await server.reload();
		await groceries.click();
		await expect.element(drawer.getByText("Debt Payoff")).toBeVisible();
		await expect
			.element(drawer.getByRole("button", { name: "Save Target" }))
			.not.toBeInTheDocument();
		await drawer.getByRole("button", { name: "Delete Target" }).click();
		await expect
			.element(drawer.getByRole("button", { name: "Create Target" }))
			.toBeVisible();
	});

	it("round-trips Yearly and repeating or one-time Custom Targets in the Inspector", async () => {
		const server = await renderBudget();
		const groceries = grid().getByRole("button", {
			name: "Groceries",
			exact: true,
		});
		const dueDate = `${month}-15`;
		const resetMonth = addMonths(month, 1);
		await groceries.click();
		const cadence = inspector().getByRole("combobox", {
			name: "Target cadence",
		});
		const behavior = inspector().getByRole("combobox", {
			name: "Rollover behavior",
		});
		const repeatUnit = inspector().getByRole("combobox", {
			name: "Repeat unit",
		});
		await cadence.selectOptions("yearly");
		await inspector().getByLabelText("Target amount (USD)").fill("1200");
		await inspector().getByLabelText("Target date").fill(dueDate);
		await button("Create Target").click();
		await expect
			.element(inspector().getByText(`Next reset ${resetMonth}-01`))
			.toBeVisible();
		await server.reload();
		await groceries.click();
		await expect.element(cadence).toHaveDisplayValue("Yearly");
		await expect
			.element(inspector().getByLabelText("Target date"))
			.toHaveValue(dueDate);
		await cadence.selectOptions("custom");
		await behavior.selectOptions("refill_up_to");
		await inspector().getByRole("checkbox", { name: "Repeat Target" }).click();
		await inspector().getByLabelText("Repeat interval").fill("0");
		await expect.element(button("Save Target")).toBeDisabled();
		await inspector().getByLabelText("Repeat interval").fill("2");
		await repeatUnit.selectOptions("years");
		await button("Save Target").click();
		await expect.element(button("Save Target")).toBeEnabled();
		await server.reload();
		await groceries.click();
		await expect.element(cadence).toHaveDisplayValue("Custom");
		await expect.element(behavior).toHaveDisplayValue("Refill Up to");
		await expect
			.element(inspector().getByLabelText("Repeat interval"))
			.toHaveValue(2);
		await expect.element(repeatUnit).toHaveDisplayValue("Years");
		await button("Next month").click();
		await expect
			.element(inspector().getByText(`Due ${addMonths(month, 24)}-15`))
			.toBeVisible();
		await expect
			.element(inspector().getByText(`Next reset ${addMonths(month, 25)}-01`))
			.toBeVisible();
		await button("Previous month").click();
		await expect
			.element(inspector().getByText(`Next reset ${resetMonth}-01`))
			.toBeVisible();
		await inspector().getByRole("checkbox", { name: "Repeat Target" }).click();
		await button("Save Target").click();
		await expect
			.element(inspector().getByText(`Next reset ${resetMonth}-01`))
			.not.toBeInTheDocument();

		await page.viewport(390, 844);
		await server.reload({ readOnly: true });
		await groceries.click();
		const drawer = page.getByRole("dialog", { name: "Inspector" });
		await expect
			.element(drawer.getByText("Custom · Refill Up to"))
			.toBeVisible();
		await expect.element(drawer.getByText(`Due ${dueDate}`)).toBeVisible();
		await expect.element(drawer.getByText("One-time")).toBeVisible();
		await expect
			.element(drawer.getByRole("combobox", { name: "Target cadence" }))
			.not.toBeInTheDocument();
		await expect
			.element(drawer.getByRole("button", { name: "Delete Target" }))
			.not.toBeInTheDocument();
	});

	it("edits notes and shows category Activity in the Inspector", async () => {
		const server = await renderBudget();
		await grid()
			.getByRole("button", { name: "Groceries", exact: true })
			.click();
		await inspector().getByLabelText("Category Notes").fill("Buy in bulk");
		await button("Save Notes").click();
		await expect.element(button("Save Notes")).toBeDisabled();
		expect(
			server.requests.find(({ path }) => path === "categories/groceries")?.body,
		).toEqual({ notes: "Buy in bulk" });
		await button("Activity").click();
		await expect
			.element(
				page
					.getByRole("dialog", { name: "Groceries activity" })
					.getByRole("listitem"),
			)
			.toMatchTextContent("Corner Store");
		const activityQuery = new URLSearchParams(
			server.requests.find(({ path }) => path === "transactions")?.search,
		);
		expect(activityQuery.get("categoryId")).toBe("groceries");
		expect(activityQuery.get("startDate")).toBe(`${month}-01`);
	});

	it("uses the Money Available rows for Inspector totals and Auto-Assign preview and apply", async () => {
		const server = await renderBudget();
		await focusedView("Money Available").click();
		await expect
			.element(inspector())
			.toMatchTextContent(/Total Available\s*\$80\.00/);
		await autoAssign("Underfunded").click();
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await expect.element(preview.getByText("Groceries")).toBeVisible();
		await expect
			.element(preview.getByText("Utilities"))
			.not.toBeInTheDocument();
		await button("Apply Auto-Assign").click();
		await expect.element(editButton()).toHaveTextContent("$105.00");
		expect(
			server.requests.find(({ path }) => path === "auto-assign/preview")?.body,
		).toEqual({
			month,
			strategy: "underfunded",
			categoryIds: ["groceries"],
			limitToReadyToAssign: true,
		});
		expect(
			server.requests.find(({ path }) => path === "auto-assign/apply")?.body,
		).toEqual({
			month,
			changes: [{ categoryId: "groceries", before: 10000, after: 10500 }],
		});
	});

	it("does not count the unfunded part of a card refund as prior-month Rollover", async () => {
		await renderBudget(
			"USD",
			null,
			[],
			[
				fixtureCategory("shopping", "Shopping", {
					activity: 8000,
					available: 5000,
				}),
			],
		);
		await focusedView("Money Available").click();
		await page
			.getByRole("searchbox", { name: "Search categories" })
			.fill("Shopping");
		await expect
			.element(inspector())
			.toMatchTextContent(/Left Over from Last Month\s*\$0\.00/);
		await expect
			.element(inspector())
			.toMatchTextContent(/Total Available\s*\$50\.00/);
	});

	it("keeps search alone from discarding an explicit check", async () => {
		await renderBudget();
		await selectRow("Rent").click();
		await page
			.getByRole("searchbox", { name: "Search categories" })
			.fill("Groceries");
		await expect.element(selectRow("Rent")).not.toBeInTheDocument();
		await expect
			.element(inspector().getByRole("heading", { name: "Rent" }))
			.toBeVisible();
	});

	it("renders Forecast Focused Views without Zero-Based Target views or Inspector in Forecast Mode", async () => {
		const server = await renderBudget();
		await server.reload({ mode: "forecast" });
		const filters = page.getByRole("group", { name: "Focused Views" });
		await expect
			.element(filters.getByRole("button", { name: "Snoozed" }))
			.not.toBeInTheDocument();
		await expect
			.element(filters.getByRole("button", { name: "Overfunded" }))
			.not.toBeInTheDocument();
		await filters
			.getByRole("button", { name: "Under Budget", exact: true })
			.click();
		await expect.element(inspector()).not.toBeInTheDocument();
	});

	it("keeps in-scope checks in charge and drops checks that leave the Focused View", async () => {
		const server = await renderBudget(
			"USD",
			null,
			[],
			[fixtureCategory("dining", "Dining", { assigned: 1000 })],
		);
		await selectRow("Groceries").click();
		await selectRow("Rent").click();
		await focusedView("Money Available").click();
		await expect.element(selectRow("Groceries")).toBeChecked();
		await expect.element(selectRow("Dining")).not.toBeChecked();
		await expect
			.element(inspector().getByRole("heading", { name: "Groceries" }))
			.toBeVisible();
		await autoAssign("Underfunded").click();
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await expect.element(preview.getByText("Groceries")).toBeVisible();
		await expect.element(preview.getByText("Dining")).not.toBeInTheDocument();
		expect(
			server.requests.find(({ path }) => path === "auto-assign/preview")?.body,
		).toEqual({ month, strategy: "underfunded", categoryIds: ["groceries"] });
		await button("Cancel").click();
		await focusedView("Overspent").click();
		await expect.element(selectRow("Rent")).not.toBeChecked();
		await expect
			.element(
				inspector().getByRole("heading", { name: "Focused View Summary" }),
			)
			.toBeVisible();
		await focusedView("All").click();
		await expect.element(selectRow("Groceries")).not.toBeChecked();
	});

	function renderWeeklyView() {
		const target = toTargetSpec(
			targetDefinitionFromInput({
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 20000,
			}),
		);
		const fuel = fixtureCategory("fuel", "Fuel", {
			assigned: 3000,
			activity: -1000,
		});
		fuel.plan.target = { ...target, amount: 13000 };
		return renderBudget(
			"USD",
			target,
			[],
			[fuel],
			{},
			{
				underfundedCase: {
					inflows: 23000,
					rentTarget: { ...target, amount: 10000 },
				},
				focusedViews: [
					{ id: "weekly", name: "Weekly", categoryIds: ["groceries", "fuel"] },
					{ id: "empty", name: "Empty view", categoryIds: [] },
				],
			},
		);
	}

	it("funds only Categories in the saved Focused View when no rows are checked", async () => {
		const server = await renderWeeklyView();
		await focusedView("Weekly").click();
		await expect.element(selectRow("Rent")).not.toBeInTheDocument();
		await expect
			.element(inspector())
			.toMatchTextContent(/Assigned in .*?\$130\.00/);
		await expect
			.element(inspector())
			.toMatchTextContent(/Activity\s*-\$30\.00/);
		await expect
			.element(inspector())
			.toMatchTextContent(/Total Available\s*\$100\.00/);
		await autoAssign("Underfunded").click();
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await expect.element(preview.getByText("Groceries")).toBeVisible();
		await expect.element(preview.getByText("Rent")).not.toBeInTheDocument();
		expect(
			server.requests
				.filter(({ path }) => path === "auto-assign/preview")
				.at(-1)?.body,
		).toEqual({
			month,
			strategy: "underfunded",
			categoryIds: ["groceries", "fuel"],
			limitToReadyToAssign: true,
		});
		await button("Apply Auto-Assign").click();
		await expect.element(preview).not.toBeInTheDocument();
		expect(
			server.requests.find(({ path }) => path === "auto-assign/apply")?.body,
		).toEqual({
			month,
			changes: [{ categoryId: "groceries", before: 10000, after: 20000 }],
		});
	});

	it("funds only checked Fuel and returns to the saved scope when unchecked", async () => {
		const server = await renderWeeklyView();
		await focusedView("Weekly").click();
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await selectRow("Fuel").click();
		await expect.element(inspector()).toMatchTextContent(/Assigned\s*\$30\.00/);
		await expect
			.element(inspector())
			.toMatchTextContent(/Activity\s*-\$10\.00/);
		await expect
			.element(inspector())
			.toMatchTextContent(/Available\s*\$20\.00/);
		await autoAssign("Underfunded").click();
		await expect.element(preview.getByText("Fuel")).toBeVisible();
		await expect
			.element(preview.getByText("Groceries"))
			.not.toBeInTheDocument();
		await button("Apply Auto-Assign").click();
		await expect.element(preview).not.toBeInTheDocument();
		expect(
			server.requests.find(({ path }) => path === "auto-assign/apply")?.body,
		).toEqual({
			month,
			changes: [{ categoryId: "fuel", before: 3000, after: 13000 }],
		});
		await button("Clear selection").click();
		await expect
			.element(inspector())
			.toMatchTextContent(/Total Available\s*\$200\.00/);
		await autoAssign("Underfunded").click();
		await expect.element(button("Apply Auto-Assign")).toBeDisabled();
		expect(
			server.requests
				.filter(({ path }) => path === "auto-assign/preview")
				.at(-1)?.body,
		).toMatchObject({
			categoryIds: ["groceries", "fuel"],
		});
		await button("Cancel").click();

		await focusedView("Empty view").click();
		await expect.element(selectRow("Groceries")).not.toBeInTheDocument();
		await expect
			.element(inspector())
			.toMatchTextContent(/Total Available\s*\$0\.00/);
		await autoAssign("Underfunded").click();
		await expect.element(button("Apply Auto-Assign")).toBeDisabled();
	});

	it("returns to All when a refreshed list no longer contains the selected Focused View", async () => {
		const server = await renderWeeklyView();
		await focusedView("Weekly").click();
		await selectRow("Fuel").click();
		await server.refreshFocusedViews([
			{ id: "empty", name: "Empty view", categoryIds: [] },
		]);
		await expect.element(focusedView("Weekly")).not.toBeInTheDocument();
		await expect
			.element(focusedView("All"))
			.toHaveAttribute("aria-pressed", "true");
		await expect.element(selectRow("Rent")).toBeVisible();
		await expect.element(selectRow("Fuel")).not.toBeChecked();
	});

	it("creates, edits, reorders, and deletes saved Focused Views from the pill bar", async () => {
		const server = await renderBudget(
			"USD",
			null,
			[],
			[],
			{},
			{
				focusedViews: [
					{ id: "rent-only", name: "Housing", categoryIds: ["rent"] },
				],
			},
		);
		await button("New View").click();
		const editor = page.getByRole("dialog");
		await editor.getByRole("textbox", { name: "View name" }).fill("Weekly");
		await editor.getByRole("checkbox", { name: "Groceries" }).click();
		await button("Save Focused View").click();
		await expect.element(editor).not.toBeInTheDocument();
		await focusedView("Weekly").click();
		await expect.element(selectRow("Groceries")).toBeVisible();
		await expect.element(selectRow("Utilities")).not.toBeInTheDocument();

		await button("Manage Focused Views").click();
		await editor.getByRole("button", { name: "Edit Weekly" }).click();
		await editor
			.getByRole("textbox", { name: "View name" })
			.fill("Essentials only");
		await editor.getByRole("checkbox", { name: "Utilities" }).click();
		await button("Save Focused View").click();
		await editor
			.getByRole("button", { name: "Move Essentials only up" })
			.click();
		await expect
			.element(editor.getByRole("button", { name: "Move Essentials only up" }))
			.toBeDisabled();
		await editor.getByRole("button", { name: "Close" }).click();
		await server.reload({ readOnly: true });
		const pills = page.getByRole("group", { name: "Focused Views" });
		await expect.element(pills).toMatchTextContent(/Essentials only\s*Housing/);
		await focusedView("Essentials only").click();
		await expect.element(selectRow("Utilities")).toBeVisible();
		await expect.element(button("New View")).not.toBeInTheDocument();
		await expect
			.element(button("Manage Focused Views"))
			.not.toBeInTheDocument();

		await server.reload();
		await button("Manage Focused Views").click();
		await editor.getByRole("button", { name: "Edit Essentials only" }).click();
		await button("Delete Focused View").click();
		await button("Confirm Delete").click();
		await expect
			.element(editor.getByRole("button", { name: "Edit Essentials only" }))
			.not.toBeInTheDocument();
		await editor.getByRole("button", { name: "Close" }).click();
		await expect
			.element(focusedView("Essentials only"))
			.not.toBeInTheDocument();
	});

	it("keeps an empty Focused View empty for the grid, Inspector, and Auto-Assign", async () => {
		const server = await renderBudget();
		await selectRow("Groceries").click();
		await focusedView("Snoozed").click();
		await expect
			.element(grid().getByText("Essentials"))
			.not.toBeInTheDocument();
		await expect
			.element(grid().getByText("No categories match this Focused View."))
			.toBeVisible();
		await expect
			.element(inspector())
			.toMatchTextContent(/Total Available\s*\$0\.00/);
		await autoAssign("Underfunded").click();
		await expect
			.element(page.getByText("There are no changes to apply."))
			.toBeVisible();
		await expect.element(button("Apply Auto-Assign")).toBeDisabled();
		expect(
			server.requests.find(({ path }) => path === "auto-assign/preview")?.body,
		).toEqual({
			month,
			strategy: "underfunded",
			categoryIds: [],
			limitToReadyToAssign: true,
		});
	});

	it("sets Overfunded apart from positive Available and uses debt for Credit Card Payment Categories", async () => {
		const target = toTargetSpec(
			targetDefinitionFromInput({
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 6000,
			}),
		);
		const overpaid = fixtureCategory("overpaid", "Overpaid Card", {
			assigned: 4000,
			linkedAccountId: "card-1",
		});
		overpaid.plan.cardPayment = { debt: 3000, creditOverspent: 0 };
		const short = fixtureCategory("short", "Short Card", {
			assigned: 1500,
			linkedAccountId: "card-2",
		});
		short.plan.cardPayment = { debt: 5000, creditOverspent: 2000 };
		await renderBudget(
			"USD",
			target,
			[],
			[
				overpaid,
				short,
				fixtureCategory("untargeted", "Untargeted", { assigned: 2000 }),
			],
		);
		await focusedView("Overfunded").click();
		await expect.element(selectRow("Groceries")).toBeVisible();
		await expect.element(selectRow("Overpaid Card")).toBeVisible();
		await expect.element(selectRow("Short Card")).not.toBeInTheDocument();
		await expect.element(selectRow("Untargeted")).not.toBeInTheDocument();
		await focusedView("Underfunded").click();
		await expect.element(selectRow("Short Card")).toBeVisible();
		await expect.element(selectRow("Overpaid Card")).not.toBeInTheDocument();
	});

	it("honors Target Snooze only for the viewed month without hiding overspending", async () => {
		const target = toTargetSpec(
			targetDefinitionFromInput({
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 12000,
			}),
		);
		await renderBudget("USD", target);
		await focusedView("Underfunded").click();
		await expect.element(selectRow("Groceries")).toBeVisible();
		await selectRow("Groceries").click();
		await button(`Snooze for ${formatMonth(month, false)}`).click();
		await expect.element(selectRow("Groceries")).not.toBeInTheDocument();
		await focusedView("Snoozed").click();
		await expect.element(selectRow("Groceries")).not.toBeChecked();
		await editAssigned("0");
		await focusedView("Overspent").click();
		await expect.element(selectRow("Groceries")).toBeVisible();
		await focusedView("Snoozed").click();
		await button("Next month").click();
		await expect
			.element(grid().getByText("No categories match this Focused View."))
			.toBeVisible();
		await focusedView("Underfunded").click();
		await expect.element(selectRow("Groceries")).toBeVisible();
	});

	it("lets Viewers switch Focused Views and preview without unlocking planning writes", async () => {
		const server = await renderBudget();
		await server.reload({ readOnly: true });
		await focusedView("Money Available").click();
		await expect.element(selectRow("Groceries")).toBeVisible();
		await expect.element(selectRow("Rent")).not.toBeInTheDocument();
		await expect.element(editButton()).toBeDisabled();
		await autoAssign("Underfunded").click();
		await expect
			.element(page.getByRole("dialog").getByText("Groceries"))
			.toBeVisible();
		await expect.element(button("Apply Auto-Assign")).not.toBeInTheDocument();
		expect(
			server.requests.some(({ path }) => path === "auto-assign/apply"),
		).toBe(false);
	});

	it("filters views and search, disables sorting on subsets, and restores hidden entries", async () => {
		const server = await renderBudget();
		const views = page.getByRole("group", { name: "Focused Views" });
		await views.getByRole("button", { name: "Overspent", exact: true }).click();
		await expect
			.element(
				grid().getByRole("button", {
					name: /Move money for Rent.*credit overspending/,
				}),
			)
			.toBeVisible();
		await expect.element(editButton()).not.toBeInTheDocument();
		await expect
			.element(grid().getByRole("button", { name: "Rent", exact: true }))
			.toBeVisible();
		expect(
			grid()
				.element()
				.querySelector('button[aria-label="Drag to reorder Rent"]'),
		).toHaveProperty("disabled", true);
		await views
			.getByRole("button", { name: "Underfunded", exact: true })
			.click();
		await expect
			.element(
				grid().getByRole("progressbar", {
					name: "Utilities: Upcoming: $40.00",
				}),
			)
			.toBeVisible();
		await views
			.getByRole("button", { name: "Money Available", exact: true })
			.click();
		await expect.element(editButton()).toBeVisible();
		await expect
			.element(grid().getByRole("button", { name: "Rent", exact: true }))
			.not.toBeInTheDocument();
		await views.getByRole("button", { name: "All", exact: true }).click();
		await page
			.getByRole("searchbox", { name: "Search categories" })
			.fill("UtIl");
		await expect
			.element(grid().getByRole("button", { name: "Utilities", exact: true }))
			.toBeVisible();
		await expect.element(editButton()).not.toBeInTheDocument();
		await page.getByRole("searchbox", { name: "Search categories" }).fill("");
		await button("Collapse All").click();
		await expect.element(editButton()).not.toBeInTheDocument();
		await button("Expand All").click();
		await expect.element(editButton()).toBeVisible();
		await page.getByText("Hidden Categories (2)").click();
		await button("Holiday").click();
		await button("Unhide Category").click();
		await expect
			.element(grid().getByRole("button", { name: "Holiday", exact: true }))
			.toBeVisible();
		await button("Hide Category").click();
		await expect
			.element(grid().getByRole("button", { name: "Holiday", exact: true }))
			.not.toBeInTheDocument();
		await button("Restore Holiday").click();
		await expect
			.element(grid().getByRole("button", { name: "Holiday", exact: true }))
			.toBeVisible();
		await button("Restore Archive").click();
		await expect
			.element(grid().getByRole("button", { name: "Old Bills", exact: true }))
			.toBeVisible();
		await button("Archive actions").click();
		await page.getByRole("menuitem", { name: "Hide Group" }).click();
		await expect
			.element(grid().getByRole("button", { name: "Old Bills", exact: true }))
			.not.toBeInTheDocument();
		expect(
			server.requests
				.filter(({ path }) => path === "categories/groups/archive")
				.at(-1)?.body,
		).toEqual({ isHidden: true });
	});

	it("undoes and redoes confirmed assignments by month and recovers from stale batch conflicts", async () => {
		const server = await renderBudget();
		await editAssigned("150");
		await expect.element(button("Undo")).toBeEnabled();
		await userEvent.keyboard("{Control>}z{/Control}");
		await expect.element(editButton()).toHaveTextContent("$100.00");
		await expect.element(button("Redo")).toBeEnabled();
		await userEvent.keyboard("{Control>}{Shift>}Z{/Shift}{/Control}");
		await expect.element(editButton()).toHaveTextContent("$150.00");
		await expect.element(button("Undo")).toBeEnabled();
		await button("Previous month").click();
		await expect.element(editButton()).toHaveTextContent("$0.00");
		await expect.element(button("Undo")).toBeDisabled();
		await button("Today").click();
		await expect.element(button("Undo")).toBeEnabled();
		const batch = Promise.withResolvers<Response>();
		server.batchResponse = batch.promise;
		await button("Undo").click();
		await expect.element(editButton()).toHaveTextContent("$100.00");
		server.months.get(month)?.set("groceries", 3300);
		batch.resolve(
			Response.json({ error: "Assignment changed" }, { status: 409 }),
		);
		await expect
			.element(page.getByRole("alert"))
			.toMatchTextContent(
				"Assigned amounts changed since this edit. Undo or redo was not applied.",
			);
		await expect.element(editButton()).toHaveTextContent("$33.00");
		expect(
			server.requests
				.filter(({ path }) => path === "grid/batch-assign")
				.map(({ body }) => body),
		).toEqual([
			{
				month,
				changes: [{ categoryId: "groceries", before: 15000, after: 10000 }],
			},
			{
				month,
				changes: [{ categoryId: "groceries", before: 10000, after: 15000 }],
			},
			{
				month,
				changes: [{ categoryId: "groceries", before: 15000, after: 10000 }],
			},
		]);
		expect(
			server.requests.some(
				({ path, search }) =>
					path === "grid" && search === `?month=${addMonths(month, -1)}`,
			),
		).toBe(true);
	});

	it("surfaces a stale Auto-Assign preview without recording an assignment", async () => {
		const server = await renderBudget();
		await grid()
			.getByRole("button", { name: "Groceries", exact: true })
			.click();
		await autoAssign("Assigned Last Month").click();
		const preview = page.getByRole("dialog", { name: "Review Auto-Assign" });
		await expect.element(preview).toBeVisible();
		server.months.get(month)?.set("groceries", 12500);
		await button("Apply Auto-Assign").click();
		await expect.element(preview).not.toBeInTheDocument();
		await expect
			.element(page.getByRole("alert"))
			.toMatchTextContent("Assigned amounts changed; preview again");
		await expect.element(editButton()).toHaveTextContent("$125.00");
		await expect.element(button("Undo")).toBeDisabled();
	});

	it("shows Ready to Assign breakdown and navigates directly to another month", async () => {
		const server = await renderBudget();
		await page.getByText("All Money Assigned", { exact: true }).click();
		for (const label of [
			"Inflows",
			"Leftover from Prior Month",
			"Assigned This Month",
			"Assigned in Future",
			"Prior Cash Overspending",
			"Stealing from Future",
		]) {
			await expect
				.element(page.getByText(label, { exact: true }))
				.toBeVisible();
		}
		await editAssigned("125");
		await expect
			.element(page.getByText("Ready to Assign · Overspent", { exact: true }))
			.toBeVisible();
		await button(formatMonth(month)).click();
		const future = addMonths(month, 3);
		await page.getByLabelText("Month and year").fill(future);
		await button("Go to month").click();
		await expect.element(button(formatMonth(future))).toBeVisible();
		await expect
			.element(page.getByText("Ready to Assign", { exact: true }))
			.toBeVisible();
		expect(
			server.requests.some(
				({ path, search }) => path === "grid" && search === `?month=${future}`,
			),
		).toBe(true);
	});

	it("confirms category deletion with a transaction reassignment, and group deletion separately", async () => {
		const server = await renderBudget();
		await grid()
			.getByRole("button", { name: "Groceries", exact: true })
			.click();
		await inspector().getByRole("button", { name: "Delete Category" }).click();
		const deleteCategory = page.getByRole("dialog", {
			name: "Delete “Groceries”?",
		});
		await deleteCategory
			.getByRole("combobox", { name: "Reassign transactions to…" })
			.selectOptions("rent");
		await deleteCategory
			.getByRole("button", { name: "Delete Category" })
			.click();
		await expect.element(editButton()).not.toBeInTheDocument();
		await expect
			.element(inspector().getByRole("heading", { name: "Month Summary" }))
			.toBeVisible();
		expect(
			server.requests.find(
				({ method, path }) =>
					method === "DELETE" && path === "categories/groceries",
			)?.search,
		).toBe("?reassignToCategoryId=rent");
		await button("Essentials actions").click();
		await page.getByRole("menuitem", { name: "Delete Group" }).click();
		const deleteGroup = page.getByRole("dialog", {
			name: "Delete “Essentials”?",
		});
		await expect.element(deleteGroup).toBeVisible();
		await deleteGroup.getByRole("button", { name: "Delete Group" }).click();
		await expect
			.element(grid().getByRole("button", { name: "Rent", exact: true }))
			.not.toBeInTheDocument();
	});

	it("uses a mobile inspector sheet and preconfigures the available pills", async () => {
		await page.viewport(390, 844);
		await renderBudget();
		await expect
			.element(page.getByRole("complementary"))
			.not.toBeInTheDocument();
		await button("Inspector").click();
		const sheet = page.getByRole("dialog", { name: "Inspector" });
		await expect
			.element(sheet.getByRole("heading", { name: "Month Summary" }))
			.toBeVisible();
		await sheet.getByRole("button", { name: "Close" }).click();
		await grid().getByRole("button", { name: "Rent", exact: true }).click();
		await expect
			.element(sheet.getByRole("heading", { name: "Rent" }))
			.toBeVisible();
		await sheet.getByRole("button", { name: "Close" }).click();
		await grid()
			.getByRole("button", { name: /Move money for Rent/ })
			.click();
		await expect
			.element(page.getByRole("combobox", { name: "To" }))
			.toMatchTextContent("Rent");
		await expect
			.element(page.getByLabelText("Amount (USD)"))
			.toHaveValue("25.00");
		await button("Cancel").click();
		await grid()
			.getByRole("button", { name: /Move money for Groceries/ })
			.click();
		await expect
			.element(page.getByRole("combobox", { name: "From" }))
			.toMatchTextContent("Groceries");
	});
});
