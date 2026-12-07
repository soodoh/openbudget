import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import {
	budgetId,
	makePayee,
	renderPayeesSettings,
	stubPayeesApi,
} from "./payees-settings-harness";
import { makeRule } from "./rules-settings-harness";

const amazon = makePayee({ id: "p-amazon", name: "Amazon" });
const amzn = makePayee({ id: "p-amzn", name: "AMZN" });
const landlord = makePayee({ id: "p-landlord", name: "Landlord" });

const renamesToAmazon = makeRule({
	id: "r-rename",
	name: "Amazon Marketplace",
	actions: {
		setPayeeId: amazon.id,
		classification: { type: "unchanged" },
		addTagIds: [],
		removeTagIds: [],
	},
});
const matchesAmazon = makeRule({
	id: "r-match",
	name: "Amazon household",
	conditions: [
		{ field: "payee", enabled: true, operator: "is", payeeIds: [amazon.id] },
	],
});
const renamesByName = makeRule({
	id: "r-by-name",
	name: "Amazon by name",
	actions: {
		setPayeeName: "amazon",
		classification: { type: "unchanged" },
		addTagIds: [],
		removeTagIds: [],
	},
});
const matchesAmzn = makeRule({
	id: "r-amzn",
	name: "AMZN groceries",
	conditions: [
		{ field: "payee", enabled: true, operator: "is", payeeIds: [amzn.id] },
	],
});
const unrelated = makeRule({ id: "r-rent", name: "Rent" });

const linkedRules = (payeeName: string) =>
	page
		.getByRole("region", { name: payeeName })
		.getByRole("region", { name: "Linked Transaction Rules" });

async function inspect(payeeName: string) {
	await page
		.getByRole("list", { name: "Payees" })
		.getByRole("button", { name: payeeName })
		.click();
}

afterEach(() => vi.unstubAllGlobals());

it("lists the rules that rename to or match on a Payee, each opening that rule", async () => {
	stubPayeesApi([amazon, amzn, landlord], {
		rules: [
			renamesToAmazon,
			matchesAmazon,
			renamesByName,
			matchesAmzn,
			unrelated,
		],
	});
	const { router } = await renderPayeesSettings("editor");

	await inspect("Amazon");
	const section = linkedRules("Amazon");
	const list = section.getByRole("list");
	await expect
		.element(list.getByRole("link", { name: "Amazon Marketplace" }))
		.toBeVisible();
	await expect
		.element(list.getByRole("link", { name: "Amazon household" }))
		.toBeVisible();
	await expect
		.element(list.getByRole("link", { name: "Amazon by name" }))
		.toBeVisible();
	expect(list.getByRole("listitem").elements()).toHaveLength(3);
	await expect.element(section).toMatchTextContent("Sets Payee");
	await expect.element(section).toMatchTextContent("Matches Payee");

	await list.getByRole("link", { name: "Amazon household" }).click();

	expect(router.state.location.pathname).toBe(
		`/budgets/${budgetId}/settings/rules`,
	);
	expect(router.state.location.search).toEqual({ rule: matchesAmazon.id });
});

it("says when no rules reference the Payee", async () => {
	stubPayeesApi([amazon, landlord], { rules: [unrelated] });
	await renderPayeesSettings("viewer");

	await inspect("Landlord");

	await expect
		.element(linkedRules("Landlord"))
		.toMatchTextContent("No Transaction Rules reference this Payee.");
});

it("opens the rule editor with Set Payee filled in from + Add rename rule", async () => {
	stubPayeesApi([amazon, landlord]);
	const { router } = await renderPayeesSettings("owner");

	await inspect("Amazon");
	await linkedRules("Amazon")
		.getByRole("link", { name: "+ Add rename rule" })
		.click();

	expect(router.state.location.pathname).toBe(
		`/budgets/${budgetId}/settings/rules`,
	);
	expect(router.state.location.search).toEqual({
		draft: expect.objectContaining({
			conditions: [
				expect.objectContaining({ field: "originalStatement", value: "" }),
			],
			actions: expect.objectContaining({ setPayeeId: amazon.id }),
		}),
	});
});

it("shows Viewers the linked rules without the + Add rename rule shortcut", async () => {
	stubPayeesApi([amazon], { rules: [renamesToAmazon] });
	await renderPayeesSettings("viewer");

	await inspect("Amazon");

	await expect
		.element(
			linkedRules("Amazon").getByRole("link", { name: "Amazon Marketplace" }),
		)
		.toBeVisible();
	await expect
		.element(
			linkedRules("Amazon").getByRole("link", { name: "+ Add rename rule" }),
		)
		.not.toBeInTheDocument();
});

it("lists rules that referenced a merged-away Payee under the survivor after the merge", async () => {
	stubPayeesApi([amazon, amzn], { rules: [matchesAmzn] });
	await renderPayeesSettings("editor");

	await inspect("Amazon");
	await expect
		.element(linkedRules("Amazon"))
		.toMatchTextContent("No Transaction Rules reference this Payee.");

	await page.getByRole("checkbox", { name: "Select AMZN" }).click();
	await page.getByRole("checkbox", { name: "Select Amazon" }).click();
	await page.getByRole("button", { name: "Merge", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Merge 2 payees" });
	await dialog.getByRole("radio", { name: /^Amazon/ }).click();
	await dialog.getByRole("button", { name: "Merge payees" }).click();
	await expect.element(dialog).not.toBeInTheDocument();

	await expect
		.element(
			linkedRules("Amazon").getByRole("link", { name: "AMZN groceries" }),
		)
		.toBeVisible();
});
