import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { AccountSummary } from "@/lib/contracts/ledger";
import {
	carLoan,
	detail,
	makeLoan,
	rail,
	renderPlanner,
} from "./loan-planner-harness";

const card = (overrides: Partial<AccountSummary> = {}) =>
	makeLoan({
		id: "visa",
		name: "Visa",
		type: "credit_card",
		onBudget: true,
		workingBalance: -400_000,
		loanTerms: null,
		cardTerms: { aprBasisPoints: 2199, minimumPayment: 12_000 },
		...overrides,
	});
const auto = () =>
	carLoan({
		name: "Auto",
		loanTerms: {
			aprBasisPoints: 600,
			minimumPayment: 40_000,
			monthlyEscrowFees: 5_000,
			paymentDueDay: 15,
		},
	});
const medical = (overrides: Partial<AccountSummary> = {}) =>
	makeLoan({
		id: "medical",
		name: "Medical",
		type: "loan_medical",
		workingBalance: -90_000,
		loanTerms: {
			aprBasisPoints: 0,
			minimumPayment: 5_000,
			monthlyEscrowFees: 0,
			paymentDueDay: 1,
		},
		...overrides,
	});
const mortgage = () => makeLoan({ name: "Mortgage" });
const everyDebt = () => [card(), auto(), medical(), mortgage()];

const plan = (name: "Avalanche" | "Snowball" | "Minimums Only") =>
	detail().getByRole("region", { name, exact: true });
const difference = () =>
	detail().getByRole("region", { name: "Avalanche vs. Snowball" });
const extra = () =>
	detail().getByRole("slider", { name: "Extra monthly budget" });
const chip = (name: string) =>
	detail()
		.getByRole("group", { name: "Debts to include" })
		.getByRole("button", { name, exact: true });
const mortgageToggle = (name: "Include Mortgage" | "Exclude Mortgage") =>
	detail().getByRole("button", { name, exact: true });
const payoffOrder = (strategy: "Avalanche" | "Snowball") =>
	Array.from(
		detail()
			.getByRole("list", { name: `${strategy} payoff order` })
			.element()
			.querySelectorAll("li"),
		(item) => item.textContent,
	);

async function openArena(
	options: Parameters<typeof renderPlanner>[0] = { accounts: everyDebt() },
) {
	const rendered = await renderPlanner(options);
	await rail()
		.getByRole("button", { name: /^Strategy Arena/ })
		.click();
	return rendered;
}

/** $200.00: with a mortgage listed, each slider stop is $50.00. */
const setExtra200 = (stops = "4") => extra().fill(stops);

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-01-10T12:00:00Z"));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("Strategy Arena", () => {
	it("sits at the top of the rail", async () => {
		await renderPlanner({ accounts: everyDebt() });

		await expect.element(rail()).toBeVisible();
		expect(rail().element().querySelector("button")?.textContent).toMatch(
			/^Strategy Arena/,
		);
	});

	it("worked example: compares both strategies with and without the mortgage", async () => {
		await openArena();
		await setExtra200();
		await mortgageToggle("Exclude Mortgage").click();

		await expect.element(extra()).toHaveAttribute("aria-valuetext", "$200.00");
		await expect.element(plan("Minimums Only")).toMatchTextContent("May 2030");
		await expect.element(plan("Minimums Only")).toMatchTextContent("$3,433.29");
		await expect.element(plan("Avalanche")).toMatchTextContent("Mar 2028");
		await expect.element(plan("Avalanche")).toMatchTextContent("$1,545.84");
		await expect.element(plan("Avalanche")).toMatchTextContent("$1,887.45");
		await expect.element(plan("Snowball")).toMatchTextContent("Mar 2028");
		await expect.element(plan("Snowball")).toMatchTextContent("$1,684.20");
		await expect.element(plan("Snowball")).toMatchTextContent("$1,749.09");
		await expect
			.element(difference())
			.toMatchTextContent("Avalanche is $138.36 cheaper");
		await expect
			.element(difference())
			.toMatchTextContent(
				"Snowball pays off its first debt 11 months sooner (May 2026 against Apr 2027)",
			);
		expect(payoffOrder("Snowball")[0]).toBe("1MedicalMay 2026");

		await mortgageToggle("Include Mortgage").click();

		await expect.element(plan("Avalanche")).toMatchTextContent("Oct 2041");
		await expect.element(plan("Avalanche")).toMatchTextContent("$173,953.40");
		await expect.element(plan("Snowball")).toMatchTextContent("Oct 2041");
		await expect.element(plan("Snowball")).toMatchTextContent("$173,545.80");
		await expect
			.element(difference())
			.toMatchTextContent("Snowball is $407.60 cheaper");
		expect(payoffOrder("Avalanche")).toHaveLength(4);
	});

	it("keeps the chip choices across the mortgage toggle and leaving the Arena", async () => {
		await openArena();
		await chip("Medical").click();
		await setExtra200();

		await mortgageToggle("Exclude Mortgage").click();
		await expect.element(chip("Mortgage")).toBeDisabled();
		await expect
			.element(chip("Mortgage"))
			.toHaveAttribute("aria-pressed", "false");
		await rail().getByRole("button", { name: /^Auto/ }).click();
		await rail()
			.getByRole("button", { name: /^Strategy Arena/ })
			.click();
		await expect
			.element(mortgageToggle("Exclude Mortgage"))
			.toHaveAttribute("aria-pressed", "true");
		await mortgageToggle("Include Mortgage").click();

		await expect
			.element(chip("Mortgage"))
			.toHaveAttribute("aria-pressed", "true");
		await expect
			.element(chip("Medical"))
			.toHaveAttribute("aria-pressed", "false");
		await expect.element(chip("Auto")).toHaveAttribute("aria-pressed", "true");
		await expect.element(extra()).toHaveAttribute("aria-valuetext", "$200.00");
		expect(payoffOrder("Avalanche")).toHaveLength(3);
	});

	it("says which plans are never debt-free instead of dating or pricing them", async () => {
		await openArena({
			accounts: [
				card({
					workingBalance: -1_000_000,
					cardTerms: { aprBasisPoints: 2400, minimumPayment: 10_000 },
				}),
				medical(),
			],
		});

		await expect
			.element(plan("Minimums Only"))
			.toMatchTextContent("Not debt-free within 50 years");
		await expect
			.element(plan("Avalanche"))
			.toMatchTextContent("Not debt-free within 50 years");
		await expect.element(plan("Avalanche")).not.toMatchTextContent(/\$|20\d\d/);
		await expect
			.element(difference())
			.toMatchTextContent("No interest comparison");
		await expect
			.element(detail().getByRole("list", { name: "Avalanche payoff order" }))
			.toMatchTextContent("VisaNot paid off");

		// $300.00 extra gets ahead of the card's interest; minimums still never do.
		await extra().fill("12");

		await expect
			.element(plan("Avalanche"))
			.toMatchTextContent("Total interest$");
		await expect
			.element(plan("Avalanche"))
			.toMatchTextContent("Minimums alone never pay these off");
		await expect
			.element(plan("Minimums Only"))
			.toMatchTextContent("Not debt-free within 50 years");
	});

	it("says there are no debts, and prompts for missing terms", async () => {
		await openArena({
			accounts: [
				medical({ workingBalance: 0 }),
				card({ cardTerms: null }),
				carLoan({
					name: "Auto",
					loanTerms: {
						aprBasisPoints: 600,
						minimumPayment: 0,
						monthlyEscrowFees: 0,
						paymentDueDay: 1,
					},
				}),
			],
		});

		await expect
			.element(detail())
			.toMatchTextContent("No debts to compare yet");
		const missing = detail().getByRole("list", { name: "Not included" });
		await expect.element(missing).toMatchTextContent("Visa");
		await expect.element(missing).toMatchTextContent("Auto");
		await expect.element(missing).not.toMatchTextContent("Medical");
		await expect.element(plan("Avalanche")).not.toBeInTheDocument();

		await detail()
			.getByRole("button", { name: "Add card terms for Visa" })
			.click();
		await expect
			.element(page.getByRole("dialog", { name: "Edit Account" }))
			.toBeVisible();
	});

	it("says the strategies match with one debt", async () => {
		await openArena({ accounts: [medical()] });

		await expect
			.element(detail())
			.toMatchTextContent("With one debt, Avalanche and Snowball are the same");
		await expect.element(plan("Avalanche")).toMatchTextContent("Jul 2027");
		await expect.element(difference()).not.toBeInTheDocument();
	});

	it("says so when every debt is excluded", async () => {
		await openArena({ accounts: [medical(), mortgage()] });

		await mortgageToggle("Exclude Mortgage").click();
		await chip("Medical").click();

		await expect.element(detail()).toMatchTextContent("Every debt is excluded");
		await expect.element(plan("Avalanche")).not.toBeInTheDocument();
		await expect
			.element(detail().getByRole("list", { name: /payoff order/ }))
			.not.toBeInTheDocument();
	});

	it("offers no mortgage toggle without a mortgage", async () => {
		await openArena({ accounts: [card(), medical()] });

		await expect.element(chip("Visa")).toBeVisible();
		await expect
			.element(detail().getByRole("button", { name: /Mortgage/ }))
			.not.toBeInTheDocument();
	});

	it("lets a Viewer use every control without writing anything", async () => {
		const { patches } = await openArena({
			accounts: [...everyDebt(), card({ id: "bare", cardTerms: null })],
			readOnly: true,
		});

		await setExtra200();
		await chip("Visa").click();
		await mortgageToggle("Exclude Mortgage").click();
		await mortgageToggle("Include Mortgage").click();
		await chip("Visa").click();

		await expect.element(plan("Avalanche")).toBeVisible();
		await expect
			.element(detail())
			.toMatchTextContent("An Owner or Editor can add them");
		await expect
			.element(detail().getByRole("button", { name: /^Add / }))
			.not.toBeInTheDocument();
		expect(patches).toEqual([]);
		const methods = vi
			.mocked(fetch)
			.mock.calls.map(([, init]) => init?.method ?? "GET");
		expect(new Set(methods)).toEqual(new Set(["GET"]));
	});

	it("masks every amount under Hide Amounts and keeps dates and order", async () => {
		await openArena({ accounts: everyDebt(), hideAmounts: true });
		await setExtra200();

		await expect.element(extra()).toHaveAttribute("aria-valuetext", "••••••");
		// Slider positions, not amounts.
		await expect.element(extra()).toHaveAttribute("max", "80");
		await expect.element(extra()).toHaveAttribute("value", "4");
		await expect.element(plan("Avalanche")).toMatchTextContent("Oct 2041");
		await expect
			.element(difference())
			.toMatchTextContent("Snowball is •••••• cheaper");
		expect(payoffOrder("Snowball")[0]).toBe("1MedicalMay 2026");
		expect(detail().element().outerHTML).not.toMatch(/\$\d/);
	});

	it("opens from the list on a narrow screen and goes back", async () => {
		await openArena({ accounts: everyDebt(), width: 390 });

		await expect.element(extra()).toBeVisible();
		await expect.element(rail()).not.toBeInTheDocument();
		await page.getByRole("button", { name: "Back to Loans list" }).click();
		await expect.element(rail()).toBeVisible();
		await expect.element(detail()).not.toBeInTheDocument();
	});
});
