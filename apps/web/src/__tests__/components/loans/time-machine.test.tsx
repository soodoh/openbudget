import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { comparePayoffStrategies } from "@/lib/planning/loan-planner";
import {
	carLoan,
	detail,
	makeLoan,
	rail,
	renderPlanner,
} from "./loan-planner-harness";

// Watches the engine without replacing it.
vi.mock("@/lib/planning/loan-planner", { spy: true });

const card = (overrides: Partial<AccountSummary> = {}) =>
	makeLoan({
		id: "card",
		name: "Card",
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
const workedExample = () => [card(), auto(), medical()];

const scrubber = () =>
	detail().getByRole("slider", { name: "Time Machine month" });
const balances = () => detail().getByRole("table", { name: /^Balances in / });
const rows = () =>
	Array.from(balances().element().querySelectorAll("tr"), (row) =>
		Array.from(row.children, (cell) => cell.textContent),
	);
const readout = () => detail().getByTestId("arena-chart-readout");
const chart = () =>
	detail().getByRole("img", { name: /^Total remaining debt by month/ });
const marker = () =>
	detail().getByTestId("chart-month-marker").element() as HTMLElement;
const chip = (name: string) =>
	detail()
		.getByRole("group", { name: "Debts to include" })
		.getByRole("button", { name, exact: true });

async function openArena(
	options: Parameters<typeof renderPlanner>[0] = {
		accounts: workedExample(),
	},
) {
	const rendered = await renderPlanner(options);
	await rail()
		.getByRole("button", { name: /^Strategy Arena/ })
		.click();
	return rendered;
}

/** $200.00: without a mortgage listed, each slider stop is $25.00. */
const setExtra200 = () =>
	detail().getByRole("slider", { name: "Extra monthly budget" }).fill("8");

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-01-10T12:00:00Z"));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("Time Machine Month Scrubber", () => {
	it("worked example: shows both strategies at one month and keeps it when a debt is excluded", async () => {
		await openArena();
		await setExtra200();
		await scrubber().fill("6");

		await expect
			.element(balances())
			.toHaveAccessibleName("Balances in Jul 2026");
		expect(rows()).toEqual([
			["Debt", "Avalanche", "Snowball"],
			["Card", "$2,450.31", "$3,098.36"],
			["Auto", "$10,238.11", "$10,238.11"],
			["Medical", "$600.00", "PAID OFF ✓"],
		]);

		await chip("Medical").click();

		await expect
			.element(balances())
			.toHaveAccessibleName("Balances in Jul 2026");
		await expect.element(scrubber()).toHaveValue("6");
		expect(rows().map(([name]) => name)).toEqual(["Debt", "Card", "Auto"]);
	});

	it("runs from the current month to the latest payoff and follows a shorter range to its new end", async () => {
		await openArena();
		await setExtra200();

		// Minimums Only is last to finish, in May 2030.
		await expect.element(scrubber()).toHaveAttribute("min", "0");
		await expect.element(scrubber()).toHaveAttribute("max", "52");
		await scrubber().fill("45");

		// Without the card, Minimums Only ends with Auto after 38 months.
		await chip("Card").click();

		await expect.element(scrubber()).toHaveAttribute("max", "38");
		await expect.element(scrubber()).toHaveValue("38");
		await expect.element(readout()).toMatchTextContent("Mar 2029");

		await chip("Card").click();

		await expect.element(scrubber()).toHaveAttribute("max", "52");
		await expect.element(scrubber()).toHaveValue("38");
	});

	it("moves with the keyboard and announces the month and totals", async () => {
		await openArena();
		await setExtra200();
		await scrubber().fill("6");

		(scrubber().element() as HTMLElement).focus();
		await userEvent.keyboard("{ArrowRight}");

		await expect.element(scrubber()).toHaveValue("7");
		await expect
			.element(scrubber())
			.toHaveAttribute(
				"aria-valuetext",
				expect.stringMatching(
					/^Aug 2026: minimums only \$[\d,.]+, avalanche \$[\d,.]+, snowball \$[\d,.]+$/,
				),
			);

		await userEvent.keyboard("{Home}");
		await expect
			.element(scrubber())
			.toHaveAttribute(
				"aria-valuetext",
				"Jan 2026: minimums only $16,900.00, avalanche $16,900.00, snowball $16,900.00",
			);

		await userEvent.keyboard("{End}");
		await expect
			.element(scrubber())
			.toHaveAttribute(
				"aria-valuetext",
				"May 2030: minimums only $0.00, avalanche $0.00, snowball $0.00",
			);
	});

	it("shows each PAID OFF badge from the month its payoff-order badge dates", async () => {
		await openArena();
		await setExtra200();
		const paidOff = async (month: string) => {
			await scrubber().fill(month);
			return rows()
				.slice(1)
				.map(([name, ...cells]) => [
					name,
					...cells.map((cell) => cell === "PAID OFF ✓"),
				]);
		};

		// Snowball: Medical May 2026, Card May 2027. Avalanche: Card Apr 2027,
		// Medical Jul 2027. Both: Auto Mar 2028.
		for (const [month, card, auto, medical] of [
			["3", [false, false], [false, false], [false, false]],
			["4", [false, false], [false, false], [false, true]],
			["15", [true, false], [false, false], [false, true]],
			["16", [true, true], [false, false], [false, true]],
			["18", [true, true], [false, false], [true, true]],
			["26", [true, true], [true, true], [true, true]],
		] as const) {
			expect(await paidOff(month)).toEqual([
				["Card", ...card],
				["Auto", ...auto],
				["Medical", ...medical],
			]);
		}
		await expect
			.element(detail().getByRole("list", { name: "Snowball payoff order" }))
			.toMatchTextContent("MedicalMay 2026");
	});

	it("draws three lines with different dash patterns and marks the chosen month", async () => {
		await openArena();
		await setExtra200();
		await scrubber().fill("13");

		const paths = [...chart().element().querySelectorAll("path")];
		expect(paths).toHaveLength(3);
		expect(
			new Set(paths.map((path) => getComputedStyle(path).strokeDasharray)).size,
		).toBe(3);
		// Month 13 of 52.
		expect(marker().style.left).toBe("25%");
		await expect.element(readout()).toMatchTextContent("Feb 2027");
	});

	it("draws a plan that is never debt-free to the 50-year limit and labels it", async () => {
		await openArena({
			accounts: [
				card({
					workingBalance: -1_000_000,
					cardTerms: { aprBasisPoints: 2400, minimumPayment: 10_000 },
				}),
				medical(),
			],
		});

		await expect.element(scrubber()).toHaveAttribute("max", "600");
		await scrubber().fill("600");

		await expect.element(readout()).toMatchTextContent("Jan 2076");
		await expect
			.element(readout())
			.toMatchTextContent(/Minimums Only \$[\d,.]+ \(never paid off\)/);
		await expect
			.element(readout())
			.toMatchTextContent(/Avalanche \$[\d,.]+ \(never paid off\)/);
		expect(rows()[0]).toEqual([
			"Debt",
			"AvalancheNever paid off",
			"SnowballNever paid off",
		]);
		expect(rows()[2]).toEqual(["Medical", "PAID OFF ✓", "PAID OFF ✓"]);
	});

	it("shows nothing as paid off just because the engine stopped projecting it", async () => {
		// At 100% APR the engine stops early: Minimums Only after 298 months,
		// Snowball after 309 and Avalanche after 311.
		await openArena({
			accounts: [
				card({
					workingBalance: -1_000_000,
					cardTerms: { aprBasisPoints: 10_000, minimumPayment: 50_000 },
				}),
				medical(),
			],
		});
		await setExtra200();

		await expect.element(scrubber()).toHaveAttribute("max", "311");
		await scrubber().fill("311");

		await expect
			.element(readout())
			.toMatchTextContent("Minimums Only — (never paid off)");
		await expect
			.element(readout())
			.toMatchTextContent("Snowball — (never paid off)");
		expect(rows()[1]?.[2]).toBe("Not projected");
		expect(rows()[2]).toEqual(["Medical", "PAID OFF ✓", "PAID OFF ✓"]);
	});

	it("lets a Viewer use the chart and scrubber", async () => {
		const { methods } = await openArena({
			accounts: workedExample(),
			readOnly: true,
		});

		await setExtra200();
		await scrubber().fill("6");

		await expect.element(chart()).toBeVisible();
		expect(rows()[1]).toEqual(["Card", "$2,450.31", "$3,098.36"]);
		expect(new Set(methods)).toEqual(new Set(["GET"]));
	});

	it("masks balances and axis labels under Hide Amounts and keeps the badges", async () => {
		await openArena({ accounts: workedExample(), hideAmounts: true });
		await setExtra200();
		await chart().hover();
		await scrubber().fill("6");

		await expect
			.element(scrubber())
			.toHaveAttribute("aria-valuetext", expect.stringContaining("••••••"));
		expect(rows()[1]).toEqual(["Card", "••••••", "••••••"]);
		expect(rows()[3]).toEqual(["Medical", "••••••", "PAID OFF ✓"]);
		expect(detail().element().outerHTML).not.toMatch(/\$\d/);
	});

	it("moves through 10 debts and a 30-year mortgage without simulating again", async () => {
		await openArena({
			accounts: [
				makeLoan({
					name: "Mortgage",
					workingBalance: -40_000_000,
					loanTerms: {
						aprBasisPoints: 650,
						minimumPayment: 252_828,
						monthlyEscrowFees: 0,
						paymentDueDay: 1,
					},
				}),
				...Array.from({ length: 9 }, (_, index) =>
					medical({ id: `medical-${index}`, name: `Medical ${index}` }),
				),
			],
		});
		await expect.element(scrubber()).toHaveAttribute("max", "360");
		vi.mocked(comparePayoffStrategies).mockClear();

		for (const month of ["1", "90", "180", "359", "360"]) {
			await scrubber().fill(month);
		}
		await chart().hover();

		expect(rows()).toHaveLength(11);
		expect(comparePayoffStrategies).not.toHaveBeenCalled();
	});
});
