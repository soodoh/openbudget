import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
	makeRule,
	renderRulesSettings,
	rulesUrl,
	stubRulesApi,
} from "./rules-settings-harness";

const rename = makeRule({
	id: "r-rename",
	name: "Rename Blue Bottle",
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
		addTagIds: ["t-coffee"],
		removeTagIds: [],
	},
});
const coffee = makeRule({
	id: "r-coffee",
	name: "Blue Bottle is coffee",
	stopProcessing: true,
	conditions: [
		{
			field: "payee",
			enabled: true,
			operator: "is",
			payeeIds: ["p-blue-bottle"],
		},
	],
	actions: {
		classification: { type: "setCategory", categoryId: "c-coffee" },
		addTagIds: [],
		removeTagIds: [],
	},
});
const checking = makeRule({
	id: "r-checking",
	name: "Checking outflows",
	hasWarning: true,
	warningMessage: "Category 'Dining' was not carried over",
	conditions: [
		{
			field: "account",
			enabled: true,
			operator: "is",
			accountIds: ["a-checking"],
		},
	],
	actions: {
		classification: { type: "unchanged" },
		addTagIds: [],
		removeTagIds: [],
		setHidden: true,
	},
});

afterEach(() => vi.unstubAllGlobals());

function ruleNames() {
	return page
		.getByRole("rowheader")
		.elements()
		.map((cell) => cell.querySelector("[data-rule-name]")?.textContent);
}

it("lists rules in cascade order with summaries, Matches counts, and the Payee fallback", async () => {
	stubRulesApi([rename, coffee, checking], { "r-rename": 2, "r-coffee": 2 });
	await renderRulesSettings("editor");

	const coffeeRow = page.getByRole("row").filter({ hasText: coffee.name });
	await expect.element(coffeeRow).toMatchTextContent("#2");
	await expect.element(coffeeRow).toMatchTextContent("IF Payee is Blue Bottle");
	await expect.element(coffeeRow).toMatchTextContent("Category → Coffee");
	await expect
		.element(coffeeRow.getByRole("button", { name: /Stop further rules/ }))
		.toHaveTextContent("STOP");
	await expect
		.element(coffeeRow.getByLabelText("Matches"))
		.toHaveTextContent("2");
	const renameRow = page.getByRole("row").filter({ hasText: rename.name });
	await expect
		.element(renameRow)
		.toMatchTextContent('IF Original Statement contains "SQ *BLUE BOTTLE"');
	await expect
		.element(renameRow)
		.toMatchTextContent("Payee → Blue Bottle · +Tag Coffee Runs");
	await expect
		.element(page.getByRole("row").filter({ hasText: checking.name }))
		.toMatchTextContent("Hide from reports");
	await expect
		.element(page.getByText("Payee Auto-Category fallback"))
		.toBeVisible();
	expect(ruleNames()).toEqual([rename.name, coffee.name, checking.name]);
});

it("saves the Enabled switch and the STOP/Continue pill, and deletes a rule", async () => {
	const { mutations } = stubRulesApi([rename, coffee]);
	await renderRulesSettings("editor");

	await page.getByRole("switch", { name: `Enabled: ${rename.name}` }).click();
	expect(mutations).toHaveBeenCalledWith(`${rulesUrl}/r-rename`, "PATCH", {
		enabled: false,
	});
	await expect
		.element(page.getByRole("switch", { name: `Enabled: ${rename.name}` }))
		.toHaveAttribute("aria-checked", "false");

	await page
		.getByRole("button", { name: `Stop further rules after ${rename.name}` })
		.click();
	expect(mutations).toHaveBeenCalledWith(`${rulesUrl}/r-rename`, "PATCH", {
		stopProcessing: true,
	});

	await page.getByRole("button", { name: `Delete ${coffee.name}` }).click();
	await page.getByRole("button", { name: "Delete Rule" }).click();
	expect(mutations).toHaveBeenCalledWith(
		`${rulesUrl}/r-coffee`,
		"DELETE",
		undefined,
	);
	await expect.element(page.getByText(coffee.name)).not.toBeInTheDocument();
});

it("saves a dragged priority: rule #3 above rule #1", async () => {
	const { mutations } = stubRulesApi([rename, coffee, checking]);
	await renderRulesSettings("editor");

	const handle = page.getByRole("button", {
		name: `Drag to reorder ${checking.name}`,
	});
	await expect.element(handle).toBeEnabled();
	(handle.element() as HTMLElement).focus();
	await userEvent.keyboard(" ");
	await userEvent.keyboard("{ArrowUp}");
	await userEvent.keyboard("{ArrowUp}");
	await userEvent.keyboard(" ");

	await vi.waitFor(() =>
		expect(mutations).toHaveBeenCalledWith(`${rulesUrl}/reorder`, "PUT", {
			orderedIds: [checking.id, rename.id, coffee.id],
		}),
	);
	await vi.waitFor(() =>
		expect(ruleNames()).toEqual([checking.name, rename.name, coffee.name]),
	);
});

it("pauses dragging while a filter or search is active until filters are cleared", async () => {
	stubRulesApi([rename, coffee, checking]);
	await renderRulesSettings("editor");
	const handle = (name: string) =>
		page.getByRole("button", { name: `Drag to reorder ${name}` });
	const notice = page.getByText("Clear filters to reorder");

	await expect.element(handle(coffee.name)).toBeEnabled();
	await expect.element(notice).not.toBeInTheDocument();

	await page.getByRole("button", { name: "Stop Gates" }).click();
	expect(ruleNames()).toEqual([coffee.name]);
	await expect.element(handle(coffee.name)).toBeDisabled();
	await expect.element(notice).toBeVisible();

	await notice.click();
	await expect.element(notice).not.toBeInTheDocument();
	expect(ruleNames()).toEqual([rename.name, coffee.name, checking.name]);
	await expect.element(handle(coffee.name)).toBeEnabled();

	await page.getByRole("searchbox", { name: "Search rules" }).fill("blue");
	await expect.element(handle(checking.name)).not.toBeInTheDocument();
	await expect.element(handle(rename.name)).toBeDisabled();
	await notice.click();
	await expect
		.element(page.getByRole("searchbox", { name: "Search rules" }))
		.toHaveValue("");
	await expect.element(handle(checking.name)).toBeEnabled();
});

it("lists only flagged rules with their warning under Needs Attention", async () => {
	stubRulesApi([rename, coffee, checking]);
	await renderRulesSettings("editor");

	await page.getByRole("button", { name: "Needs Attention" }).click();

	await expect
		.element(page.getByRole("row").filter({ hasText: checking.name }))
		.toMatchTextContent("Category 'Dining' was not carried over");
	expect(ruleNames()).toEqual([checking.name]);
});

it("shows a Viewer the table without mutation controls", async () => {
	stubRulesApi([rename, coffee], { "r-rename": 2 });
	await renderRulesSettings("viewer");

	const row = page.getByRole("row").filter({ hasText: coffee.name });
	await expect.element(row).toMatchTextContent("STOP");
	await expect.element(row).toMatchTextContent("On");
	await expect
		.element(
			page
				.getByRole("row")
				.filter({ hasText: rename.name })
				.getByLabelText("Matches"),
		)
		.toHaveTextContent("2");
	expect(
		page.getByRole("button", { name: /Drag to reorder/ }).elements(),
	).toEqual([]);
	expect(page.getByRole("switch").elements()).toEqual([]);
	expect(
		page.getByRole("button", { name: /Stop further rules|Delete/ }).elements(),
	).toEqual([]);
});

it("filters rules by Member Attribution on a shared Budget", async () => {
	const member = (id: string, name: string, role: "owner" | "editor") => ({
		id: `m-${id}`,
		budgetId: "budget-1",
		userId: id,
		name,
		email: `${id}@example.com`,
		role,
	});
	const partnerCard = makeRule({
		id: "r-partner",
		name: "Partner's card",
		conditions: [
			{
				field: "memberAttribution",
				enabled: true,
				operator: "is",
				userIds: ["u-bo"],
			},
		],
	});
	const sharedRent = makeRule({
		id: "r-shared",
		name: "Rent is shared",
		actions: {
			classification: { type: "unchanged" },
			addTagIds: [],
			removeTagIds: [],
			setMemberAttribution: { userId: null },
		},
	});
	const splitToAna = makeRule({
		id: "r-split",
		name: "Split with Ana",
		actions: {
			classification: {
				type: "autoSplit",
				mode: "percent",
				lines: [
					{
						categoryId: "c-coffee",
						payeeId: null,
						memo: null,
						tagIds: [],
						attributedUserId: "u-ana",
						share: { type: "percent", basisPoints: 5000 },
					},
					{
						categoryId: "c-coffee",
						payeeId: null,
						memo: null,
						tagIds: [],
						share: { type: "percent", basisPoints: 5000 },
					},
				],
			},
			addTagIds: [],
			removeTagIds: [],
		},
	});
	stubRulesApi(
		[rename, partnerCard, sharedRent, splitToAna],
		{},
		{
			members: [
				member("u-ana", "Ana", "owner"),
				member("u-bo", "Bo", "editor"),
			],
		},
	);
	await renderRulesSettings("owner");

	const filter = page.getByLabelText("Member Attribution");
	await expect.element(filter).toBeVisible();
	expect(ruleNames()).toHaveLength(4);

	await filter.selectOptions("Bo");
	await vi.waitFor(() => expect(ruleNames()).toEqual([partnerCard.name]));

	await filter.selectOptions("Shared");
	await vi.waitFor(() => expect(ruleNames()).toEqual([sharedRent.name]));

	await filter.selectOptions("Ana");
	await vi.waitFor(() => expect(ruleNames()).toEqual([splitToAna.name]));

	await filter.selectOptions("All members");
	await vi.waitFor(() => expect(ruleNames()).toHaveLength(4));
});

it("hides the Member Attribution filter on a solo Budget", async () => {
	stubRulesApi([rename]);
	await renderRulesSettings("owner");
	await expect.element(page.getByText(rename.name)).toBeVisible();
	expect(page.getByLabelText("Member Attribution").elements()).toEqual([]);
});
