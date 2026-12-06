import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { TagPicker } from "@/components/tags/tag-picker";
import type { TagSummary } from "@/lib/contracts/ledger";
import { DifferentiateWithoutColorProvider } from "@/lib/differentiate-without-color";

it("makes same-color Tags distinguishable by their full names even in a narrow Register column", async () => {
	const tags: TagSummary[] = ["Card 1", "Card 2"].map((suffix, i) => ({
		id: `tag-${i}`,
		name: `Annual Household Expense Reimbursement ${suffix}`,
		color: "teal",
		isArchived: false,
		budgetId: "budget-1",
		sortOrder: i,
		usageCount: 1,
		usage: { transactions: 1, splits: 0, scheduledTransactions: 0, total: 1 },
	}));
	const picker = (enabled: boolean) => (
		<DifferentiateWithoutColorProvider value={enabled}>
			<div className="w-32">
				<TagPicker tags={tags} selectedIds={[tags[0].id]} onChange={() => {}} />
			</div>
		</DifferentiateWithoutColorProvider>
	);
	const screen = await render(picker(false));
	const label = page.getByText(tags[0].name, { exact: true });
	await expect.element(label).toBeVisible();
	expect(label.element().scrollWidth).toBeGreaterThan(
		label.element().clientWidth,
	);
	await expect
		.element(page.getByText("#", { exact: true }))
		.not.toBeInTheDocument();
	await page.getByRole("button", { name: "Select tags", exact: true }).click();

	await screen.rerender(picker(true));
	const pill = page.getByTestId(`tag-pill-${tags[0].id}`);
	await expect.element(pill.getByText("#", { exact: true })).toBeVisible();
	await expect
		.element(pill.getByRole("button", { name: `Remove tag ${tags[0].name}` }))
		.toBeVisible();
	const pillName = pill.getByText(tags[0].name, { exact: true }).element();
	expect(pillName.scrollWidth).toBeLessThanOrEqual(pillName.clientWidth);
	for (const tag of tags) {
		const option = page.getByRole("option", { name: tag.name, exact: true });
		await expect.element(option.getByText("#", { exact: true })).toBeVisible();
		const optionName = option.getByText(tag.name, { exact: true }).element();
		expect(optionName.scrollWidth).toBeLessThanOrEqual(optionName.clientWidth);
	}
});
