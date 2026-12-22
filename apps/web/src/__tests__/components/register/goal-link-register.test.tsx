import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { TransactionDto } from "@/lib/contracts/ledger";
import {
	makeTransaction,
	registerApi,
	renderRegister,
	stubRegisterApi,
} from "./register-harness";

const goals = [
	{ id: "japan", name: "Japan Trip", kind: "save_up", isArchived: false },
	{ id: "card", name: "Card Freedom", kind: "pay_down", isArchived: false },
	{ id: "old", name: "Old Vacation", kind: "save_up", isArchived: true },
] as const;

const flight = makeTransaction({
	id: "tx-flight",
	payeeName: "ANA Airlines",
	amount: -142_000,
});
const deposit = makeTransaction({
	id: "tx-deposit",
	payeeName: "Tax Refund",
	amount: 50_000,
});

function splitTransaction(): TransactionDto {
	const line = {
		transactionId: "tx-split",
		payeeId: null,
		transferTransactionId: null,
		transferAccountId: null,
		categoryId: "c-coffee",
		categoryName: "Coffee",
		memo: null,
		tags: [],
	};
	return makeTransaction({
		id: "tx-split",
		payeeName: "Kyoto Hotel",
		amount: -30_000,
		splits: [
			{
				...line,
				id: "line-room",
				amount: -20_000,
				goalId: "japan",
				goalLinkKind: "spend_from_goal",
			},
			{ ...line, id: "line-food", amount: -10_000 },
		],
	});
}

function stubForecast(
	rows: TransactionDto[],
	options: Parameters<typeof stubRegisterApi>[2] = {},
	role: Parameters<typeof stubRegisterApi>[0] = "owner",
) {
	return stubRegisterApi(role, rows, {
		mode: "forecast",
		goals: [...goals],
		...options,
	});
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("Register Goal links (Forecast Mode)", () => {
	it("links and unlinks a selection in bulk", async () => {
		const { mutations } = stubForecast([flight, splitTransaction()]);
		renderRegister();

		await page.getByLabelText("Select all visible transactions").click();
		await page.getByRole("button", { name: "Link to Goal" }).click();
		// Spend from Goal is for Save Up Goals, and archived Goals take no links.
		await expect
			.element(page.getByRole("menuitem", { name: /Card Freedom/ }))
			.toHaveTextContent("Contribution: Card Freedom");
		await expect
			.element(page.getByRole("menuitem", { name: /Old Vacation/ }))
			.not.toBeInTheDocument();
		await page
			.getByRole("menuitem", { name: "Spend from Goal: Japan Trip" })
			.click();

		await expect
			.element(page.getByTestId("goal-link-badge-tx-flight"))
			.toHaveTextContent("Spend from Goal: Japan Trip");
		expect(mutations).toHaveBeenLastCalledWith(
			`${registerApi}/transactions/bulk`,
			"POST",
			{
				action: "set_goal_link",
				transactionIds: ["tx-flight", "tx-split"],
				goalId: "japan",
				goalLinkKind: "spend_from_goal",
			},
		);
		await expect
			.element(page.getByTestId("bulk-action-bar"))
			.not.toBeInTheDocument();

		await page.getByLabelText("Select transaction ANA Airlines").click();
		await page.getByRole("button", { name: "Link to Goal" }).click();
		await page.getByRole("menuitem", { name: "Unlink from Goal" }).click();
		await expect
			.element(page.getByTestId("goal-link-badge-tx-flight"))
			.not.toBeInTheDocument();
		expect(mutations).toHaveBeenLastCalledWith(
			`${registerApi}/transactions/bulk`,
			"POST",
			{
				action: "set_goal_link",
				transactionIds: ["tx-flight"],
				goalId: null,
				goalLinkKind: null,
			},
		);
	});

	it("offers only Contribution once an inflow is selected, and shows a refusal", async () => {
		stubForecast([flight, deposit], {
			goalLinkFailure: "Archived Goals can't be linked to transactions",
		});
		renderRegister();

		await page.getByLabelText("Select all visible transactions").click();
		await page.getByRole("button", { name: "Link to Goal" }).click();
		await expect
			.element(
				page.getByRole("menuitem", { name: "Spend from Goal: Japan Trip" }),
			)
			.toHaveAttribute("aria-disabled", "true");
		await page
			.getByRole("menuitem", { name: "Contribution: Japan Trip" })
			.click();
		await expect
			.element(page.getByTestId("bulk-action-error"))
			.toMatchTextContent("Archived Goals can't be linked to transactions");
	});

	it("links a transaction from the edit form, and unlinks it", async () => {
		const { mutations } = stubForecast([flight]);
		renderRegister();

		const edit = page.getByRole("button", {
			name: "Edit transaction ANA Airlines",
		});
		await edit.click();
		await page.getByRole("combobox", { name: "Goal" }).click();
		await page
			.getByRole("option", { name: "Spend from Goal: Japan Trip" })
			.click();
		await page.getByRole("button", { name: "Save Changes" }).click();
		await expect
			.element(page.getByTestId("goal-link-badge-tx-flight"))
			.toHaveTextContent("Spend from Goal: Japan Trip");
		expect(mutations).toHaveBeenLastCalledWith(
			`${registerApi}/transactions/tx-flight`,
			"PATCH",
			expect.objectContaining({
				goalId: "japan",
				goalLinkKind: "spend_from_goal",
			}),
		);

		await edit.click();
		await page.getByRole("combobox", { name: "Goal" }).click();
		await page.getByRole("option", { name: "No Goal" }).click();
		await page.getByRole("button", { name: "Save Changes" }).click();
		await expect
			.element(page.getByTestId("goal-link-badge-tx-flight"))
			.not.toBeInTheDocument();
		expect(mutations).toHaveBeenLastCalledWith(
			`${registerApi}/transactions/tx-flight`,
			"PATCH",
			expect.objectContaining({ goalId: null, goalLinkKind: null }),
		);
	});

	it("creates a linked transaction and refuses Spend from Goal on an inflow", async () => {
		const { mutations } = stubForecast([]);
		renderRegister();

		await page.getByRole("button", { name: "Add Transaction" }).click();
		await page.getByRole("combobox", { name: "Goal" }).click();
		await page
			.getByRole("option", { name: "Spend from Goal: Japan Trip" })
			.click();
		await page.getByLabelText("Inflow (USD)").fill("25");
		await page.getByRole("button", { name: "Save Transaction" }).click();
		await expect
			.element(page.getByRole("alert"))
			.toMatchTextContent("Only outflows can be linked as Spend from Goal");
		expect(mutations).not.toHaveBeenCalled();

		await page.getByLabelText("Outflow (USD)").fill("25");
		await page.getByRole("button", { name: "Save Transaction" }).click();
		await expect
			.element(page.getByTestId("goal-link-badge-tx-created"))
			.toHaveTextContent("Spend from Goal: Japan Trip");
		expect(mutations).toHaveBeenLastCalledWith(
			`${registerApi}/transactions`,
			"POST",
			expect.objectContaining({
				amount: -2_500,
				goalId: "japan",
				goalLinkKind: "spend_from_goal",
			}),
		);
	});

	it("shows and edits each split line's own link", async () => {
		const { mutations } = stubForecast([splitTransaction()], {
			saveTransaction: (current) => current,
		});
		renderRegister();

		await page.getByRole("button", { name: "Split (2)" }).click();
		await expect
			.element(page.getByTestId("split-goal-link-badge-line-room"))
			.toHaveTextContent("Spend from Goal: Japan Trip");
		await expect
			.element(page.getByTestId("split-goal-link-badge-line-food"))
			.not.toBeInTheDocument();

		await page
			.getByRole("button", { name: "Edit transaction Kyoto Hotel" })
			.click();
		await expect
			.element(page.getByRole("combobox", { name: "Goal", exact: true }))
			.not.toBeInTheDocument();
		await page.getByRole("combobox", { name: "Split 1 Goal" }).click();
		await page.getByRole("option", { name: "No Goal" }).click();
		await page.getByRole("combobox", { name: "Split 2 Goal" }).click();
		await page
			.getByRole("option", { name: "Contribution: Card Freedom" })
			.click();
		await page.getByRole("button", { name: "Save Changes" }).click();

		await vi.waitFor(() => expect(mutations).toHaveBeenCalledTimes(1));
		const body = mutations.mock.calls[0][2];
		expect(body).not.toHaveProperty("goalId");
		expect(body.splits).toMatchObject([
			{ id: "line-room", goalId: null, goalLinkKind: null },
			{ id: "line-food", goalId: "card", goalLinkKind: "contribution" },
		]);
	});

	it("carries a transaction's link to its lines when it is split", async () => {
		stubForecast([
			{ ...flight, goalId: "japan", goalLinkKind: "spend_from_goal" },
		]);
		renderRegister();
		await page
			.getByRole("button", { name: "Edit transaction ANA Airlines" })
			.click();
		await page.getByRole("button", { name: "Split", exact: true }).click();
		for (const name of ["Split 1 Goal", "Split 2 Goal"]) {
			await expect
				.element(page.getByRole("combobox", { name }))
				.toMatchTextContent("Spend from Goal: Japan Trip");
		}
	});

	it("auto-distributes a linked transaction, and saves an added line as unlinked", async () => {
		const { mutations } = stubForecast([
			{ ...flight, goalId: "japan", goalLinkKind: "spend_from_goal" },
		]);
		renderRegister();
		await page
			.getByRole("button", { name: "Edit transaction ANA Airlines" })
			.click();
		await page.getByRole("button", { name: "Split", exact: true }).click();
		await page.getByRole("button", { name: "Add Split" }).click();
		await expect
			.element(page.getByRole("combobox", { name: "Split 3 Goal" }))
			.toMatchTextContent("No Goal");
		// Offered while linked lines are still blank, as on an unlinked split.
		const distribute = page.getByRole("button", { name: "Auto-Distribute" });
		const firstOutflow = page.getByLabelText("Split 1 outflow");
		await firstOutflow.fill("1000");
		await expect.element(distribute).toBeVisible();
		await firstOutflow.fill("");
		await distribute.click();
		await expect.element(firstOutflow).toHaveValue("473.34");
		await expect.element(distribute).not.toBeInTheDocument();
		await page.getByRole("button", { name: "Save Changes" }).click();

		await vi.waitFor(() => expect(mutations).toHaveBeenCalledTimes(1));
		const link = { goalId: "japan", goalLinkKind: "spend_from_goal" };
		// The server gives the old link to lines that leave it out.
		expect(mutations.mock.calls[0][2].splits).toMatchObject([
			link,
			link,
			{ goalId: null, goalLinkKind: null },
		]);
	});

	it("follows a Goal changed after leaving split mode", async () => {
		stubForecast([
			{ ...flight, goalId: "japan", goalLinkKind: "spend_from_goal" },
		]);
		renderRegister();
		await page
			.getByRole("button", { name: "Edit transaction ANA Airlines" })
			.click();
		const split = page.getByRole("button", { name: "Split", exact: true });
		const chooseGoal = async (control: string, option: string) => {
			await page.getByRole("combobox", { name: control, exact: true }).click();
			await page.getByRole("option", { name: option }).click();
		};
		await split.click();
		await chooseGoal("Split 2 Goal", "Contribution: Japan Trip");
		await page.getByRole("button", { name: "Single Category" }).click();
		await chooseGoal("Goal", "No Goal");
		await split.click();
		await expect
			.element(page.getByRole("combobox", { name: "Split 1 Goal" }))
			.toMatchTextContent("No Goal");
		// A line's own choice stays.
		await expect
			.element(page.getByRole("combobox", { name: "Split 2 Goal" }))
			.toMatchTextContent("Contribution: Japan Trip");
	});

	it("shows Viewers the link without any way to change it", async () => {
		stubForecast(
			[{ ...flight, goalId: "japan", goalLinkKind: "spend_from_goal" }],
			{},
			"viewer",
		);
		renderRegister();
		await expect
			.element(page.getByTestId("goal-link-badge-tx-flight"))
			.toBeVisible();
		await expect
			.element(page.getByLabelText("Select transaction ANA Airlines"))
			.toBeDisabled();
		await expect
			.element(
				page.getByRole("button", { name: "Edit transaction ANA Airlines" }),
			)
			.toBeDisabled();
	});

	it("has no Goal controls in Zero-Based Mode", async () => {
		stubRegisterApi("owner", [flight]);
		renderRegister();
		await page.getByLabelText("Select transaction ANA Airlines").click();
		await expect.element(page.getByTestId("bulk-action-bar")).toBeVisible();
		await expect
			.element(page.getByRole("button", { name: "Link to Goal" }))
			.not.toBeInTheDocument();
		await page
			.getByRole("button", { name: "Edit transaction ANA Airlines" })
			.click();
		await expect
			.element(page.getByTestId("edit-transaction-form"))
			.toBeVisible();
		await expect
			.element(page.getByRole("combobox", { name: "Goal" }))
			.not.toBeInTheDocument();
	});
});
