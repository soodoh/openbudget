import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import {
	makePayee,
	payeeCounts,
	payeesUrl,
	renderPayeesSettings,
	stubPayeesApi,
} from "./payees-settings-harness";

// The worked example: only "Old Cafe" is unused.
const opening = makePayee({
	id: "p-opening",
	name: "Starting Balance",
	isSystem: true,
});
const gym = makePayee({
	id: "p-gym",
	name: "Gym",
	references: payeeCounts({ scheduledSplits: 1 }),
});
const oldCafe = makePayee({ id: "p-old-cafe", name: "Old Cafe" });

const payeeList = () => page.getByRole("list", { name: "Payees" });
const checkbox = (name: string) =>
	page.getByRole("checkbox", { name: `Select ${name}` });

afterEach(() => vi.unstubAllGlobals());

it("selects only the unused payees, never system payees", async () => {
	stubPayeesApi([gym, oldCafe, opening]);
	await renderPayeesSettings("owner");

	await checkbox("Gym").click();
	await page.getByRole("button", { name: "Select Unused" }).click();

	await expect.element(checkbox("Old Cafe")).toBeChecked();
	await expect.element(checkbox("Gym")).not.toBeChecked();
	await expect.element(checkbox("Starting Balance")).not.toBeChecked();
	await expect.element(page.getByText("1 selected")).toBeVisible();
});

it("selects every unused payee in the budget, not just the rows the search shows", async () => {
	const oldDiner = makePayee({
		id: "p-old-diner",
		name: "Old Diner",
		isHidden: true,
	});
	const { mutations } = stubPayeesApi([gym, oldCafe, oldDiner, opening]);
	await renderPayeesSettings("owner");

	await page.getByRole("searchbox", { name: "Search payees" }).fill("cafe");
	await page.getByRole("button", { name: "Select Unused" }).click();

	await expect.element(page.getByText("2 selected")).toBeVisible();
	await page.getByRole("button", { name: "Hide", exact: true }).click();
	expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/bulk`, "POST", {
		action: "hide",
		payeeIds: [oldCafe.id, oldDiner.id],
	});
});

it.each(["owner", "editor"] as const)(
	"lets %s hide the selected payees",
	async (role) => {
		const { mutations } = stubPayeesApi([gym, oldCafe, opening]);
		await renderPayeesSettings(role);

		const hide = page.getByRole("button", { name: "Hide", exact: true });
		await expect.element(hide).toBeDisabled();
		await checkbox("Gym").click();
		await checkbox("Old Cafe").click();
		await hide.click();

		expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/bulk`, "POST", {
			action: "hide",
			payeeIds: [gym.id, oldCafe.id],
		});
		await expect
			.element(
				payeeList().getByRole("listitem").filter({ hasText: "Old Cafe" }),
			)
			.toMatchTextContent("Hidden");
		await expect.element(page.getByText("2 selected")).not.toBeInTheDocument();
	},
);

it.each(["owner", "editor"] as const)(
	"lets %s delete the unused payees after confirming",
	async (role) => {
		const { mutations } = stubPayeesApi([gym, oldCafe, opening]);
		await renderPayeesSettings(role);

		await page.getByRole("button", { name: "Select Unused" }).click();
		await page.getByRole("button", { name: "Delete", exact: true }).click();

		const dialog = page.getByRole("dialog", { name: "Delete 1 payee" });
		await expect.element(dialog).toMatchTextContent('"Old Cafe"');
		expect(mutations).not.toHaveBeenCalled();
		await dialog.getByRole("button", { name: "Delete payees" }).click();

		await expect.element(dialog).not.toBeInTheDocument();
		expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/bulk`, "POST", {
			action: "delete",
			payeeIds: [oldCafe.id],
		});
		await expect
			.element(payeeList().getByText("Old Cafe"))
			.not.toBeInTheDocument();
		await expect.element(payeeList().getByText("Gym")).toBeVisible();
	},
);

it("explains why used or system payees can't be deleted", async () => {
	const { mutations } = stubPayeesApi([gym, oldCafe, opening]);
	await renderPayeesSettings("owner");

	await checkbox("Gym").click();
	await checkbox("Old Cafe").click();
	await checkbox("Starting Balance").click();
	await page.getByRole("button", { name: "Delete", exact: true }).click();

	const dialog = page.getByRole("dialog", { name: "Delete 3 payees" });
	await expect
		.element(dialog.getByRole("alert"))
		.toMatchTextContent('"Gym", "Starting Balance"');
	await expect
		.element(dialog.getByRole("button", { name: "Delete payees" }))
		.toBeDisabled();
	expect(mutations).not.toHaveBeenCalled();
});

it("offers Viewers no bulk actions", async () => {
	stubPayeesApi([gym, oldCafe, opening]);
	await renderPayeesSettings("viewer");

	await expect.element(payeeList().getByText("Old Cafe")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Select Unused" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Hide", exact: true }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Delete", exact: true }))
		.not.toBeInTheDocument();
});

it("excludes Transaction Rule-referenced payees from Select Unused and blocks deleting them while allowing setPayeeName-only unused payees", async () => {
	const costco = makePayee({
		id: "p-costco",
		name: "Costco",
		references: payeeCounts({ transactionRules: 1 }),
	});
	const unused = makePayee({
		id: "p-unused",
		name: "Unused",
		references: payeeCounts(),
	});
	const { mutations } = stubPayeesApi([costco, unused, opening]);
	await renderPayeesSettings("owner");

	await page.getByRole("button", { name: "Select Unused" }).click();
	await expect.element(checkbox("Unused")).toBeChecked();
	await expect.element(checkbox("Costco")).not.toBeChecked();
	await expect.element(checkbox("Starting Balance")).not.toBeChecked();
	await expect.element(page.getByText("1 selected")).toBeVisible();

	// Adding Costco to the selection blocks bulk Delete in the confirmation dialog.
	await checkbox("Costco").click();
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	const blockedDialog = page.getByRole("dialog", { name: "Delete 2 payees" });
	await expect
		.element(blockedDialog.getByRole("alert"))
		.toMatchTextContent('"Costco"');
	await expect
		.element(blockedDialog.getByRole("button", { name: "Delete payees" }))
		.toBeDisabled();
	await blockedDialog.getByRole("button", { name: "Close" }).first().click();
	expect(mutations).not.toHaveBeenCalled();

	// Unchecking Costco allows deleting Unused cleanly.
	await checkbox("Costco").click();
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	const confirmDialog = page.getByRole("dialog", { name: "Delete 1 payee" });
	await confirmDialog.getByRole("button", { name: "Delete payees" }).click();
	await expect.element(confirmDialog).not.toBeInTheDocument();
	expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/bulk`, "POST", {
		action: "delete",
		payeeIds: [unused.id],
	});
	await expect.element(payeeList().getByText("Unused")).not.toBeInTheDocument();
	await expect.element(payeeList().getByText("Costco")).toBeVisible();
});
