import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
	useSearch,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { TransactionRegister } from "@/components/register/transaction-register";
import type { BudgetRole } from "@/lib/contracts/common";
import type { TransactionDto } from "@/lib/contracts/ledger";
import type {
	PreviewTransactionRuleInput,
	TransactionRulePreview,
	TransactionRulePreviewRow,
} from "@/lib/contracts/transaction-rules";

const budgetId = "budget-1";
const api = `/api/budgets/${budgetId}`;

function makeTransaction(
	overrides: Partial<TransactionDto> & Pick<TransactionDto, "id">,
): TransactionDto {
	return {
		accountId: "acc-checking",
		accountName: "Checking",
		date: "2026-04-23",
		amount: -575,
		payeeId: null,
		payeeName: null,
		categoryId: null,
		categoryName: null,
		memo: null,
		originalStatement: null,
		cleared: false,
		reconciled: false,
		reviewStatus: "reviewed",
		reviewerId: null,
		reviewNote: null,
		isHidden: false,
		transferTransactionId: null,
		scheduledTransactionId: null,
		importId: null,
		entryKind: "normal",
		tags: [],
		splits: [],
		...overrides,
	};
}

const imported = makeTransaction({
	id: "tx-blue-bottle",
	payeeId: "p-raw",
	payeeName: "SQ *BLUE BOTTLE 0423",
	originalStatement: "SQ *BLUE BOTTLE 0423",
	importId: "csv:1",
});
const manual = makeTransaction({
	id: "tx-manual",
	date: "2026-04-20",
	payeeId: "p-electric",
	payeeName: "Electric Co",
	amount: -12000,
});

function previewRow(
	transactionId: string,
	originalStatement: string,
	date: string,
): TransactionRulePreviewRow {
	const snapshot = {
		accountId: "acc-checking",
		amount: -650,
		payeeName: originalStatement,
		categoryId: null,
		isSplit: false,
		transferAccountId: null,
		memo: null,
		tagIds: [],
		isHidden: false,
		reviewStatus: "reviewed" as const,
		reviewerId: null,
	};
	return {
		transactionId,
		date,
		originalStatement,
		reconciled: false,
		alreadySplit: false,
		before: snapshot,
		after: { ...snapshot, payeeName: "Blue Bottle Coffee" },
		firedRules: [
			{
				ruleId: null,
				ruleName: "draft",
				order: 1,
				isDraft: true,
				stopped: false,
			},
		],
		transferCounterpart: null,
	};
}

/** Past rows containing "SQ *BLUE BOTTLE", newest first, including the edited row. */
const pastMatches = [
	previewRow("tx-blue-bottle", "SQ *BLUE BOTTLE 0423", "2026-04-23"),
	previewRow("tx-bb-march", "SQ *BLUE BOTTLE 0311", "2026-03-11"),
	previewRow("tx-bb-feb", "SQ *BLUE BOTTLE 0207", "2026-02-07"),
];

/**
 * A fake ledger API for the Register: PATCH saves the rename with a new
 * Payee, rules/preview answers the Composer's past matches, and POST rules
 * records the saved Quick Rule.
 */
function stubRegisterApi(role: BudgetRole, rows: TransactionDto[]) {
	let transactions = rows;
	const mutations = vi.fn();
	const previews: PreviewTransactionRuleInput[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			if (method === "GET") {
				if (url === "/api/budgets")
					return Response.json([
						{
							id: budgetId,
							name: "Household",
							currency: "USD",
							mode: "zero_based",
							timezone: "UTC",
							role,
						},
					]);
				if (url === `${api}/accounts`)
					return Response.json([
						{
							id: "acc-checking",
							budgetId,
							name: "Checking",
							type: "checking",
							onBudget: true,
							closed: false,
							notes: null,
							sortOrder: 0,
							workingBalance: 0,
							clearedBalance: 0,
							unclearedBalance: 0,
							linkedCategoryId: null,
						},
					]);
				if (url.startsWith(`${api}/transactions?`))
					return Response.json({
						transactions,
						nextCursor: null,
						hiddenCount: 0,
					});
				if (url.startsWith(`${api}/grid?`))
					return Response.json({
						currency: "USD",
						groups: [
							{
								id: "g-everyday",
								name: "Everyday",
								categories: [{ id: "c-coffee", name: "Coffee" }],
							},
						],
					});
				if (url === `${api}/tags`) return Response.json([]);
				if (url === `${api}/payees`) return Response.json([]);
				if (url === `${api}/scheduled-transactions`) return Response.json([]);
			}
			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			if (method === "POST" && url === `${api}/rules/preview`) {
				previews.push(body);
				return Response.json({
					total: pastMatches.length,
					rows: pastMatches,
				} satisfies TransactionRulePreview);
			}
			mutations(url, method, body);
			if (method === "PATCH" && url === `${api}/transactions/tx-blue-bottle`) {
				const saved = {
					...imported,
					payeeId: "p-blue-bottle",
					payeeName: body.payeeName,
				};
				transactions = transactions.map((tx) =>
					tx.id === saved.id ? saved : tx,
				);
				return Response.json(saved);
			}
			if (method === "PATCH" && url === `${api}/transactions/tx-manual`) {
				const saved = {
					...manual,
					payeeId: "p-power",
					payeeName: body.payeeName,
				};
				transactions = transactions.map((tx) =>
					tx.id === saved.id ? saved : tx,
				);
				return Response.json(saved);
			}
			if (method === "POST" && url === `${api}/rules`)
				return Response.json(
					{ id: "r-quick", ...body, priority: 0 },
					{ status: 201 },
				);
			throw new Error(`Unexpected request ${method} ${url}`);
		}),
	);
	return { mutations, previews };
}

/** Stands in for Settings > Rules; shows the draft it was opened with. */
function RulesStudio() {
	const search = useSearch({ strict: false }) as { draft?: unknown };
	return (
		<>
			<h1>Settings › Rules</h1>
			<output aria-label="Studio draft">{JSON.stringify(search.draft)}</output>
		</>
	);
}

async function renderRegister() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<Outlet />
			</QueryClientProvider>
		),
	});
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/accounts/$accountId",
				component: () => (
					<TransactionRegister budgetId={budgetId} accountId="acc-checking" />
				),
			}),
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/settings/rules",
				component: RulesStudio,
			}),
		]),
		history: createMemoryHistory({
			initialEntries: [`/budgets/${budgetId}/accounts/acc-checking`],
		}),
	});
	await render(<RouterProvider router={router} />);
	return { router };
}

async function renamePayee(from: string, to: string) {
	await page.getByLabelText(`Edit transaction ${from}`).click();
	await page.getByLabelText("Payee").fill(to);
	await page.getByRole("button", { name: "Save Changes" }).click();
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("Register ⚡ Make Rule", () => {
	it("offers a Quick Rule after renaming the Payee on an imported row and saves it at #1", async () => {
		const { mutations, previews } = stubRegisterApi("editor", [
			imported,
			manual,
		]);
		await renderRegister();

		await expect
			.element(page.getByRole("button", { name: /Make Rule/ }))
			.not.toBeInTheDocument();
		await renamePayee("SQ *BLUE BOTTLE 0423", "Blue Bottle Coffee");

		const makeRule = page.getByRole("button", {
			name: "Make Rule from Blue Bottle Coffee",
		});
		await expect.element(makeRule).toBeVisible();
		await makeRule.click();

		const composer = page.getByRole("dialog", { name: "Quick Rule Composer" });
		await expect.element(composer).toBeVisible();
		await expect
			.element(composer.getByLabelText("IF Original Statement contains"))
			.toHaveValue("SQ *BLUE BOTTLE");
		await expect
			.element(
				composer.getByRole("switch", { name: /Payee → Blue Bottle Coffee/ }),
			)
			.toBeChecked();

		const matches = composer.getByRole("list", { name: "Past matches" });
		await expect.element(matches).toMatchTextContent("SQ *BLUE BOTTLE 0311");
		await expect.element(matches).toMatchTextContent("SQ *BLUE BOTTLE 0207");
		await expect
			.element(matches)
			.not.toMatchTextContent("SQ *BLUE BOTTLE 0423");
		await expect
			.element(composer.getByLabelText("Other matching rows"))
			.toHaveTextContent("2");
		expect(previews.at(-1)).toMatchObject({
			position: 0,
			rule: {
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "SQ *BLUE BOTTLE",
					},
				],
			},
		});

		await composer.getByRole("button", { name: "Save Rule" }).click();

		await expect.element(composer).not.toBeInTheDocument();
		expect(mutations).toHaveBeenCalledWith(`${api}/rules`, "POST", {
			name: "Quick Rule: SQ *BLUE BOTTLE",
			enabled: true,
			stopProcessing: false,
			conditions: [
				{
					field: "originalStatement",
					enabled: true,
					operator: "contains",
					value: "SQ *BLUE BOTTLE",
				},
			],
			actions: {
				setPayeeId: "p-blue-bottle",
				classification: { type: "unchanged" },
				addTagIds: [],
				removeTagIds: [],
			},
			position: 0,
		});
		await expect
			.element(page.getByRole("button", { name: /Make Rule/ }))
			.not.toBeInTheDocument();
	});

	it("lets the member edit the match and opens the same rule in the Studio", async () => {
		const { mutations } = stubRegisterApi("owner", [imported]);
		const { router } = await renderRegister();
		await renamePayee("SQ *BLUE BOTTLE 0423", "Blue Bottle Coffee");
		await page.getByRole("button", { name: /Make Rule/ }).click();

		const composer = page.getByRole("dialog", { name: "Quick Rule Composer" });
		await composer
			.getByLabelText("IF Original Statement contains")
			.fill("BLUE BOTTLE");
		await composer.getByRole("link", { name: "Open in Studio…" }).click();

		await expect
			.element(page.getByRole("heading", { name: "Settings › Rules" }))
			.toBeVisible();
		expect(router.state.location.pathname).toBe(
			`/budgets/${budgetId}/settings/rules`,
		);
		expect(
			JSON.parse(
				(await page.getByLabelText("Studio draft").element().textContent) ?? "",
			),
		).toEqual({
			name: "Quick Rule: BLUE BOTTLE",
			enabled: true,
			stopProcessing: false,
			conditions: [
				{
					field: "originalStatement",
					enabled: true,
					operator: "contains",
					value: "BLUE BOTTLE",
				},
			],
			actions: {
				setPayeeId: "p-blue-bottle",
				classification: { type: "unchanged" },
				addTagIds: [],
				removeTagIds: [],
			},
		});
		expect(mutations).not.toHaveBeenCalledWith(
			`${api}/rules`,
			"POST",
			expect.anything(),
		);
	});

	it("does not offer a Quick Rule after editing a row without an Original Statement", async () => {
		const { mutations } = stubRegisterApi("editor", [imported, manual]);
		await renderRegister();
		await renamePayee("Electric Co", "Power Co");

		await expect
			.poll(() => mutations.mock.calls.map(([url]) => url))
			.toContain(`${api}/transactions/tx-manual`);
		await expect.element(page.getByText("Power Co")).toBeVisible();
		await expect
			.element(page.getByRole("button", { name: /Make Rule/ }))
			.not.toBeInTheDocument();
	});

	it("never shows Make Rule to Viewers", async () => {
		stubRegisterApi("viewer", [imported]);
		await renderRegister();

		await expect.element(page.getByText("SQ *BLUE BOTTLE 0423")).toBeVisible();
		await expect
			.element(page.getByLabelText("Edit transaction SQ *BLUE BOTTLE 0423"))
			.toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: /Make Rule/ }))
			.not.toBeInTheDocument();
	});
});
