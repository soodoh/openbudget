import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import {
	makePayee,
	payeeCounts,
	payeesUrl,
	renderPayeesSettings,
	stubPayeesApi,
} from "./payees-settings-harness";

const raw = makePayee({
	id: "p-raw",
	name: "STARBUCKS #1234",
	references: payeeCounts({
		transactions: 3,
		splits: 1,
		scheduledTransactions: 1,
	}),
});
const starbucks = makePayee({
	id: "p-starbucks",
	name: "Starbucks Coffee",
	autoCategoryId: "cat-coffee",
	autoCategoryMode: "always",
	references: payeeCounts({ transactions: 2 }),
});
const landlord = makePayee({
	id: "p-landlord",
	name: "Landlord",
	references: payeeCounts({ transactions: 1 }),
});
const opening = makePayee({
	id: "p-opening",
	name: "Starting Balance",
	isSystem: true,
	references: payeeCounts({ transactions: 1 }),
});

const payeeList = () => page.getByRole("list", { name: "Payees" });

afterEach(() => vi.unstubAllGlobals());

it.each(["owner", "editor"] as const)(
	"lets %s merge STARBUCKS #1234 into Starbucks Coffee from the payee list",
	async (role) => {
		const { mutations } = stubPayeesApi([landlord, raw, starbucks]);
		await renderPayeesSettings(role);

		const merge = page.getByRole("button", { name: "Merge", exact: true });
		await expect.element(merge).toBeDisabled();
		await page
			.getByRole("checkbox", { name: "Select STARBUCKS #1234" })
			.click();
		await expect.element(merge).toBeDisabled();
		await page
			.getByRole("checkbox", { name: "Select Starbucks Coffee" })
			.click();
		await expect.element(page.getByText("2 selected")).toBeVisible();
		await merge.click();

		const dialog = page.getByRole("dialog", { name: "Merge 2 payees" });
		await expect
			.element(dialog.getByRole("radio", { name: /STARBUCKS #1234/ }))
			.toBeChecked();
		await dialog.getByRole("radio", { name: /Starbucks Coffee/ }).click();
		await expect
			.element(dialog)
			.toMatchTextContent(
				'"STARBUCKS #1234" will be deleted and its 5 uses moved to "Starbucks Coffee"',
			);
		await dialog.getByRole("button", { name: "Merge payees" }).click();

		await expect.element(dialog).not.toBeInTheDocument();
		expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/merge`, "POST", {
			survivorId: starbucks.id,
			sourceIds: [raw.id],
			createRenameRule: false,
		});
		await expect
			.element(payeeList().getByText("STARBUCKS #1234"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("region", { name: "Starbucks Coffee" }))
			.toMatchTextContent("5 transactions, 1 split, 1 scheduled transaction");
		await expect.element(page.getByText("2 selected")).not.toBeInTheDocument();
		await expect
			.element(page.getByRole("checkbox", { name: "Select Starbucks Coffee" }))
			.not.toBeChecked();
	},
);

it("keeps a selected system payee as the survivor", async () => {
	const { mutations } = stubPayeesApi([landlord, opening]);
	await renderPayeesSettings("owner");

	await page.getByRole("checkbox", { name: "Select Landlord" }).click();
	await page.getByRole("checkbox", { name: "Select Starting Balance" }).click();
	await page.getByRole("button", { name: "Merge", exact: true }).click();

	const dialog = page.getByRole("dialog", { name: "Merge 2 payees" });
	await expect
		.element(dialog.getByRole("radio", { name: /Starting Balance/ }))
		.toBeChecked();
	await expect
		.element(dialog.getByRole("radio", { name: /Landlord/ }))
		.toBeDisabled();
	await dialog.getByRole("button", { name: "Merge payees" }).click();

	await expect.element(dialog).not.toBeInTheDocument();
	expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/merge`, "POST", {
		survivorId: opening.id,
		sourceIds: [landlord.id],
		createRenameRule: false,
	});
});

it("creates a Rename Payee rule with the merge when its checkbox is ticked", async () => {
	const { mutations } = stubPayeesApi([landlord, raw, starbucks]);
	await renderPayeesSettings("editor");

	await page.getByRole("checkbox", { name: "Select STARBUCKS #1234" }).click();
	await page.getByRole("checkbox", { name: "Select Starbucks Coffee" }).click();
	await page.getByRole("button", { name: "Merge", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Merge 2 payees" });
	await dialog.getByRole("radio", { name: /Starbucks Coffee/ }).click();
	const createRule = dialog.getByRole("checkbox", {
		name: "Create Rename Payee rule",
	});
	await expect.element(createRule).not.toBeChecked();
	await expect
		.element(dialog)
		.toMatchTextContent(
			'Future imports of "STARBUCKS #1234" will be renamed to "Starbucks Coffee"',
		);
	await createRule.click();
	await dialog.getByRole("button", { name: "Merge payees" }).click();

	await expect.element(dialog).not.toBeInTheDocument();
	expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/merge`, "POST", {
		survivorId: starbucks.id,
		sourceIds: [raw.id],
		createRenameRule: true,
	});
});

it("offers to merge into the existing payee when a rename collides", async () => {
	const { mutations } = stubPayeesApi([landlord, raw, starbucks]);
	await renderPayeesSettings("editor");

	await payeeList().getByRole("button", { name: "STARBUCKS #1234" }).click();
	const inspector = page.getByRole("region", { name: "STARBUCKS #1234" });
	await inspector.getByLabelText("Payee name").fill("starbucks coffee");
	await inspector.getByRole("button", { name: "Rename" }).click();

	const prompt = inspector.getByRole("alert");
	await expect
		.element(prompt)
		.toMatchTextContent('A payee named "starbucks coffee" already exists');
	await prompt.getByRole("button", { name: "Cancel" }).click();
	await expect.element(prompt).not.toBeInTheDocument();
	expect(mutations).not.toHaveBeenCalledWith(
		`${payeesUrl}/merge`,
		"POST",
		expect.anything(),
	);

	await inspector.getByRole("button", { name: "Rename" }).click();
	const mergePrompt = inspector.getByRole("alert");
	const createRule = mergePrompt.getByRole("checkbox", {
		name: "Create Rename Payee rule",
	});
	await expect.element(createRule).not.toBeChecked();
	await expect
		.element(mergePrompt)
		.toMatchTextContent(
			'Future imports of "STARBUCKS #1234" will be renamed to "Starbucks Coffee"',
		);
	await createRule.click();
	await mergePrompt
		.getByRole("button", { name: 'Merge into "Starbucks Coffee"' })
		.click();

	expect(mutations).toHaveBeenLastCalledWith(`${payeesUrl}/merge`, "POST", {
		survivorId: starbucks.id,
		sourceIds: [raw.id],
		createRenameRule: true,
	});
	await expect
		.element(page.getByRole("region", { name: "Starbucks Coffee" }))
		.toMatchTextContent("5 transactions, 1 split, 1 scheduled transaction");
	await expect
		.element(payeeList().getByText("STARBUCKS #1234"))
		.not.toBeInTheDocument();
});

it("shows Viewers no selection or merge controls", async () => {
	const { mutations } = stubPayeesApi([landlord, raw, starbucks]);
	await renderPayeesSettings("viewer");

	await expect.element(payeeList().getByText("Landlord")).toBeVisible();
	await expect
		.element(page.getByRole("checkbox", { name: "Select Landlord" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Merge", exact: true }))
		.not.toBeInTheDocument();
	expect(mutations).not.toHaveBeenCalled();
});
