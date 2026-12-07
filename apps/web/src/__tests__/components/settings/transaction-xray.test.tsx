import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type {
	TransactionRulePreviewRow,
	TransactionXRayStep,
} from "@/lib/contracts/transaction-rules";
import {
	makeRule,
	makeTransaction,
	makeXRay,
	renderRulesSettings,
	rulesUrl,
	stubRulesApi,
} from "./rules-settings-harness";

afterEach(() => vi.unstubAllGlobals());

const xrayTab = () => page.getByRole("tab", { name: "Transaction X-Ray" });
const trace = () => page.getByRole("list", { name: "Cascade trace" });
const traceSteps = () => trace().getByRole("listitem");

function xrayRequests(mutations: ReturnType<typeof vi.fn>) {
	return mutations.mock.calls
		.filter(([url]) => url === `${rulesUrl}/xray`)
		.map(([, , body]) => body);
}

function step(
	order: number,
	ruleName: string,
	status: TransactionXRayStep["status"],
	extra: Partial<TransactionXRayStep> = {},
): TransactionXRayStep {
	return {
		ruleId: `r-${order}`,
		ruleName,
		order,
		status,
		haltedByRuleName: null,
		haltedByOrder: null,
		guards: [],
		failedCondition: null,
		...extra,
	};
}

it("renders every trace status in cascade order, then the Payee fallback", async () => {
	const { mutations } = stubRulesApi(
		[],
		{},
		{
			transactions: [makeTransaction({ id: "tx-amazon" })],
			xray: () =>
				makeXRay({
					transactionId: "tx-amazon",
					steps: [
						step(1, "Amazon Marketplace", "matched"),
						step(2, "Amazon household", "stopped_chain"),
						step(3, "Amazon groceries", "halted", {
							haltedByRuleName: "Amazon household",
							haltedByOrder: 2,
						}),
						step(4, "Coffee", "condition_not_met", { failedCondition: 1 }),
						step(5, "Paused", "disabled"),
						step(6, "Split guard", "already_split_guarded", {
							guards: ["already_split"],
						}),
						step(7, "Opening", "protected_system"),
					],
					fallback: {
						status: "applied",
						payeeName: "Blue Bottle",
						categoryId: "c-coffee",
					},
				}),
		},
	);
	await renderRulesSettings("viewer");

	await page.getByRole("button", { name: "Open Transaction X-Ray" }).click();
	await expect.element(xrayTab()).toHaveAttribute("aria-selected", "true");
	await page.getByRole("button", { name: /SQ \*BLUE BOTTLE 0423/ }).click();

	await expect.element(traceSteps().nth(7)).toBeInTheDocument();
	const texts = traceSteps()
		.elements()
		.map((item) => item.textContent);
	expect(texts).toEqual([
		expect.stringMatching(/#1.*Amazon Marketplace.*Matched$/),
		expect.stringMatching(/#2.*Amazon household.*Matched · STOPPED CHAIN$/),
		expect.stringMatching(
			/#3.*Amazon groceries.*Halted by #2 Amazon household$/,
		),
		expect.stringMatching(/#4.*Coffee.*Condition not met/),
		expect.stringMatching(/#5.*Paused.*Disabled$/),
		expect.stringMatching(/#6.*Split guard.*Already-split guarded$/),
		expect.stringMatching(/#7.*Opening.*Protected system entry$/),
		expect.stringMatching(/Payee fallback.*Applied.*Blue Bottle → Coffee/),
	]);
	expect(xrayRequests(mutations)).toEqual([
		{ source: "transaction", transactionId: "tx-amazon" },
	]);
});

it("shows the Before → After summary above the trace", async () => {
	stubRulesApi(
		[],
		{},
		{
			xray: () =>
				makeXRay({
					after: {
						...makeXRay().after,
						payeeName: "Blue Bottle",
						categoryId: "c-coffee",
						tagIds: ["t-coffee"],
					},
					steps: [step(1, "Rename Blue Bottle", "matched")],
				}),
		},
	);
	await renderRulesSettings("editor");

	await xrayTab().click();
	await page.getByRole("button", { name: "Custom Sandbox" }).click();

	const summary = page.getByRole("region", { name: "Before → After" });
	const after = summary.getByRole("article", { name: "After" });
	await expect.element(after).toMatchTextContent("PayeeBlue Bottle");
	await expect.element(after).toMatchTextContent("CategoryCoffee");
	await expect.element(after).toMatchTextContent("Coffee Runs");
	await expect
		.element(summary.getByRole("article", { name: "Before" }))
		.toMatchTextContent("PayeeSQ *BLUE BOTTLE 0423");
	await expect.element(trace()).toBeInTheDocument();
	expect(
		summary.element().compareDocumentPosition(trace().element()) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
});

it("explains a Custom Sandbox opening entry as protected", async () => {
	const { mutations } = stubRulesApi(
		[],
		{},
		{
			xray: (body) =>
				body.source === "sandbox" && body.transaction.entryKind === "opening"
					? makeXRay({
							entryKind: "opening",
							steps: [step(1, "Amazon Marketplace", "protected_system")],
							fallback: { status: "skipped", reason: "protected_system" },
						})
					: makeXRay({
							steps: [step(1, "Amazon Marketplace", "condition_not_met")],
						}),
		},
	);
	await renderRulesSettings("viewer");

	await xrayTab().click();
	await page.getByRole("button", { name: "Custom Sandbox" }).click();
	await page.getByLabelText("Original Statement").fill("AMZN MKTP US*123");
	await page.getByLabelText("Amount").fill("25.00");
	await page.getByLabelText("Entry type").selectOptions("opening");
	await page.getByRole("checkbox", { name: "Reconciled" }).click();

	await expect
		.element(traceSteps().first())
		.toHaveTextContent("#1 Amazon Marketplace Protected system entry");
	await expect
		.element(traceSteps().last())
		.toHaveTextContent("Payee fallback Not applied · Protected system entry");
	await expect
		.poll(() => xrayRequests(mutations).at(-1))
		.toEqual({
			source: "sandbox",
			transaction: {
				originalStatement: "AMZN MKTP US*123",
				payeeName: null,
				amount: -2500,
				accountId: "a-checking",
				categoryId: null,
				memo: null,
				tagIds: [],
				reconciled: true,
				alreadySplit: false,
				entryKind: "opening",
			},
		});
});

it("jumps from an editor preview card to X-Ray on that transaction", async () => {
	const rule = makeRule({ id: "r-rename", name: "Rename Blue Bottle" });
	const row: TransactionRulePreviewRow = {
		transactionId: "tx-blue-bottle",
		date: "2026-03-10",
		originalStatement: "SQ *BLUE BOTTLE 0423",
		reconciled: false,
		alreadySplit: false,
		before: makeXRay().before,
		after: { ...makeXRay().after, payeeName: "Blue Bottle" },
		firedRules: [
			{
				ruleId: "r-rename",
				ruleName: "Rename Blue Bottle",
				order: 1,
				isDraft: true,
				stopped: false,
			},
		],
		transferCounterpart: null,
	};
	const { mutations } = stubRulesApi(
		[rule],
		{},
		{
			preview: () => ({ total: 1, rows: [row] }),
			xray: () =>
				makeXRay({
					transactionId: "tx-blue-bottle",
					date: "2026-03-10",
					steps: [step(1, "Rename Blue Bottle", "matched")],
				}),
		},
	);
	await renderRulesSettings("editor", {
		initialEditor: { ruleId: "r-rename" },
	});

	const card = page.getByRole("article", { name: "SQ *BLUE BOTTLE 0423" });
	await card.getByRole("button", { name: "X-Ray" }).click();

	await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
	await expect.element(xrayTab()).toHaveAttribute("aria-selected", "true");
	await expect
		.element(traceSteps().first())
		.toHaveTextContent("#1 Rename Blue Bottle Matched");
	expect(xrayRequests(mutations)).toEqual([
		{ source: "transaction", transactionId: "tx-blue-bottle" },
	]);
});

it("returns to the rules table from X-Ray", async () => {
	stubRulesApi([makeRule({ id: "r-coffee", name: "Coffee" })]);
	await renderRulesSettings("editor");

	await xrayTab().click();
	await expect
		.element(page.getByRole("table", { name: "Transaction Rules" }))
		.not.toBeInTheDocument();
	await page.getByRole("tab", { name: "Rules" }).click();

	await expect
		.element(page.getByRole("rowheader", { name: /Coffee/ }))
		.toBeVisible();
});
