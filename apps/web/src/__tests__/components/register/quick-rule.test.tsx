import { useSearch } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { BudgetRole } from "@/lib/contracts/common";
import type { TransactionDto } from "@/lib/contracts/ledger";
import type { TransactionRulePreviewRow } from "@/lib/contracts/transaction-rules";
import {
	registerApi as api,
	registerBudgetId as budgetId,
	makeTransaction,
	renderRegister as renderRegisterPage,
	stubRegisterApi as stubRegisterPageApi,
} from "./register-harness";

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
 * The Register's fake API, with the rename of the imported row saving a new
 * "Blue Bottle Coffee" Payee and the Composer finding three past matches.
 */
function stubRegisterApi(role: BudgetRole, rows: TransactionDto[]) {
	return stubRegisterPageApi(role, rows, {
		preview: { total: pastMatches.length, rows: pastMatches },
		saveTransaction: (current, body) => ({
			...current,
			payeeId: current.id === imported.id ? "p-blue-bottle" : "p-power",
			payeeName: String(body.payeeName),
		}),
	});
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
	const { router, renderResult } = renderRegisterPage(undefined, {
		routes: { "budgets/$budgetId/settings/rules": RulesStudio },
	});
	await renderResult;
	if (!router) throw new Error("Expected the Register in a router");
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

	it("offers a Quick Rule after an inline Tag edit on an imported row, but not after Hide or Review toggles", async () => {
		const coffee = {
			id: "t-coffee",
			budgetId,
			name: "Coffee",
			color: "blue" as const,
			isArchived: false,
			sortOrder: 0,
			usageCount: 0,
			usage: { transactions: 0, splits: 0, scheduledTransactions: 0, total: 0 },
		};
		const { mutations } = stubRegisterPageApi("editor", [imported], {
			tags: [coffee],
		});
		await renderRegister();
		const makeRule = page.getByRole("button", { name: /Make Rule/ });

		await page
			.getByRole("button", { name: "Hide from reports: SQ *BLUE BOTTLE 0423" })
			.click();
		await page
			.getByRole("button", {
				name: "Flag transaction SQ *BLUE BOTTLE 0423 as needs review",
			})
			.click();
		await expect
			.poll(() => mutations.mock.calls.length)
			.toBeGreaterThanOrEqual(2);
		await expect.element(makeRule).not.toBeInTheDocument();

		await page
			.getByRole("button", { name: "Edit tags for SQ *BLUE BOTTLE 0423" })
			.click();
		await page.getByRole("option", { name: "Coffee", exact: true }).click();

		await expect.element(makeRule).toBeVisible();
		await makeRule.click();
		const composer = page.getByRole("dialog", { name: "Quick Rule Composer" });
		await expect
			.element(composer.getByRole("switch", { name: /Tags \+/ }))
			.toBeChecked();
		await expect
			.element(composer.getByRole("switch", { name: /Payee →/ }))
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
