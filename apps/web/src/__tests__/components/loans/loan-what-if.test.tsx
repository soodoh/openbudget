import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { makeAccount } from "../../account-fixture";
import {
	carLoan,
	detail,
	makeLoan,
	rail,
	renderPlanner,
	rowTexts,
	schedule,
} from "./loan-planner-harness";

/** The issue's worked example: $12,000.00 at 6.00%, $400.00 with $50.00 escrow. */
const workedLoan = () =>
	carLoan({
		loanTerms: {
			aprBasisPoints: 600,
			minimumPayment: 40_000,
			monthlyEscrowFees: 5_000,
			paymentDueDay: 15,
		},
	});

/** 12% on $100,000.00 accrues $1,000.00 a month, all the minimum pays. */
const neverPaidLoan = () =>
	makeLoan({
		workingBalance: -10_000_000,
		loanTerms: {
			aprBasisPoints: 1200,
			minimumPayment: 100_000,
			monthlyEscrowFees: 0,
			paymentDueDay: 1,
		},
	});

const openTab = (name: string) => detail().getByRole("tab", { name }).click();
const extraAmount = () =>
	detail().getByRole("textbox", { name: "Extra monthly amount" });
const lumpAmount = () =>
	detail().getByRole("textbox", { name: "Lump sum amount" });
const lumpMonth = () => detail().getByLabelText("Lump sum month");
const targetMonth = () => detail().getByLabelText("Target payoff month");
const chartMonth = () => detail().getByRole("slider", { name: "Chart month" });
const readout = () => detail().getByTestId("loan-chart-readout");
const note = () => detail().getByTestId("schedule-plan");

async function expectFigures(
	payoffDate: string,
	timeSaved: string,
	interestSaved: string,
) {
	await expect
		.element(detail().getByTestId("what-if-payoff-date"))
		.toHaveTextContent(payoffDate);
	await expect
		.element(detail().getByTestId("what-if-time-saved"))
		.toHaveTextContent(timeSaved);
	await expect
		.element(detail().getByTestId("what-if-interest-saved"))
		.toHaveTextContent(interestSaved);
}

/** The schedule's row for `month`, such as "Jul 2026". */
const row = (month: string) => rowTexts().find(([first]) => first === month);

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-01-10T12:00:00Z"));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("Loan Planner What-If", () => {
	it("worked example: pays an extra amount every month", async () => {
		await renderPlanner({ accounts: [workedLoan()] });

		await expect
			.element(detail().getByTestId("loan-total-interest"))
			.toHaveTextContent("$1,196.75");
		await expectFigures("Mar 2029", "0 months", "$0.00");
		await expect.element(note()).toMatchTextContent("no extra payments yet");

		await extraAmount().fill("100");

		await expectFigures("Jun 2028", "9 months sooner", "$285.28");
		await expect
			.element(note())
			.toMatchTextContent("$100.00 extra every month");
		expect(row("Feb 2026")?.[1]).toBe("$500.00");

		await detail()
			.getByRole("slider", { name: "Extra monthly payment" })
			.fill("0");
		await expectFigures("Mar 2029", "0 months", "$0.00");
		await expect.element(extraAmount()).toHaveValue("0.00");
	});

	it("worked example: pays a lump sum once, in a chosen month", async () => {
		await renderPlanner({ accounts: [workedLoan()] });
		await openTab("One-Time Lump Sum");
		await expect.element(lumpMonth()).toHaveValue("2026-02");

		await lumpAmount().fill("2000");
		await lumpMonth().fill("2026-07");

		await expectFigures("Sep 2028", "6 months sooner", "$310.16");
		await expect
			.element(note())
			.toMatchTextContent("$2,000.00 once in Jul 2026");
		expect(row("Jun 2026")?.[1]).toBe("$400.00");
		expect(row("Jul 2026")?.[1]).toBe("$2,400.00");
		await expect
			.element(detail().getByRole("slider", { name: "Lump sum size" }))
			.toHaveAttribute("aria-valuetext", "$2,000.00");
	});

	it("ignores a lump sum whose month has already passed", async () => {
		await renderPlanner({ accounts: [workedLoan()] });
		await openTab("One-Time Lump Sum");
		await lumpAmount().fill("2000");

		await lumpMonth().fill("2026-01");

		await expect
			.element(detail())
			.toMatchTextContent("Pick a month from Feb 2026 to Jan 2076.");
		await expectFigures("Mar 2029", "0 months", "$0.00");
		await expect.element(note()).toMatchTextContent("no extra payments yet");
	});

	it("says a lump sum is too late once the loan is already paid off", async () => {
		await renderPlanner({ accounts: [workedLoan()] });
		await openTab("One-Time Lump Sum");
		await lumpAmount().fill("2000");

		await lumpMonth().fill("2030-01");

		await expect
			.element(detail())
			.toMatchTextContent(
				"The minimum payments already pay this loan off in Mar 2029, so a lump sum in Jan 2030 changes nothing.",
			);
		await expectFigures("Mar 2029", "0 months", "$0.00");
		await expect.element(note()).toMatchTextContent("no extra payments yet");
	});

	it("keeps a typed amount's slider track while it is dragged down", async () => {
		await renderPlanner({ accounts: [workedLoan()] });
		await openTab("One-Time Lump Sum");
		const slider = detail().getByRole("slider", { name: "Lump sum size" });
		await expect.element(slider).toHaveAttribute("max", "1200000");
		await lumpAmount().fill("50000");

		await slider.fill("3000000");

		await expect.element(lumpAmount()).toHaveValue("30000.00");
		await expect.element(slider).toHaveAttribute("max", "5000000");

		await lumpAmount().fill("100");
		await expect.element(slider).toHaveAttribute("max", "1200000");
	});

	it("worked example: finds the extra payment for a target payoff month", async () => {
		await renderPlanner({ accounts: [workedLoan()] });
		await openTab("Target Payoff Date");
		const required = detail().getByTestId("what-if-required-extra");
		await expect.element(targetMonth()).toHaveValue("2029-03");
		await expect.element(required).toHaveTextContent("$0.00");

		await targetMonth().fill("2028-01");

		await expect.element(required).toHaveTextContent("$181.85");
		await expect
			.element(detail().getByTestId("what-if-payoff-date"))
			.toHaveTextContent("Jan 2028");
		await expect
			.element(note())
			.toMatchTextContent("$181.85 extra every month");
		expect(row("Feb 2026")?.[1]).toBe("$581.85");

		await targetMonth().fill("2030-01");
		await expect.element(required).toHaveTextContent("$0.00");
		await expectFigures("Mar 2029", "0 months", "$0.00");
	});

	it("shows the figures, schedule and chart of the active tab only", async () => {
		await renderPlanner({ accounts: [workedLoan()] });
		await extraAmount().fill("100");
		await chartMonth().fill("12");
		const extraReadout = readout().element().textContent;

		await openTab("One-Time Lump Sum");
		await expectFigures("Mar 2029", "0 months", "$0.00");
		expect(row("Feb 2026")?.[1]).toBe("$400.00");
		expect(readout().element().textContent).not.toBe(extraReadout);

		await openTab("Extra Monthly");
		await expect.element(extraAmount()).toHaveValue("100.00");
		await expectFigures("Jun 2028", "9 months sooner", "$285.28");
		expect(readout().element().textContent).toBe(extraReadout);
	});

	it("shows both balances for any month, by keyboard and on hover", async () => {
		await renderPlanner({ accounts: [workedLoan()] });
		await extraAmount().fill("100");

		await chartMonth().fill("1");
		// $12,000.00 + $60.00 interest, less $350.00 and then $450.00.
		await expect
			.element(readout())
			.toMatchTextContent("Feb 2026Current $11,710.00Simulated $11,610.00");
		await userEvent.keyboard("{Home}");
		await expect
			.element(readout())
			.toMatchTextContent("Jan 2026Current $12,000.00Simulated $12,000.00");
		await userEvent.keyboard("{End}");
		await expect
			.element(readout())
			.toMatchTextContent("Mar 2029Current $0.00Simulated $0.00");
		await expect
			.element(chartMonth())
			.toHaveAttribute(
				"aria-valuetext",
				"Mar 2029: current $0.00, simulated $0.00",
			);

		const plot = detail().getByRole("img", {
			name: /current and simulated balance/i,
		});
		await plot.hover({ position: { x: 1, y: 20 } });
		await expect.element(readout()).toMatchTextContent("Jan 2026");
		const { width } = plot.element().getBoundingClientRect();
		await plot.hover({ position: { x: width / 2, y: 20 } });
		// Halfway along 38 months.
		await expect.element(readout()).toMatchTextContent("Aug 2027");
	});

	it("says there is no baseline when the minimum never pays the loan off", async () => {
		await renderPlanner({ accounts: [neverPaidLoan()] });
		await expectFigures("No payoff date", "—", "—");
		await expect.element(schedule()).not.toBeInTheDocument();

		await extraAmount().fill("1000");

		// $2,000.00 a month takes ln 2 / ln 1.01 = 69.7 payments.
		await expectFigures("Nov 2031", "—", "—");
		await expect
			.element(detail())
			.toMatchTextContent("there is no baseline to compare");
		await expect.element(schedule()).toBeVisible();
		await chartMonth().fill("1");
		await expect
			.element(readout())
			.toMatchTextContent("Current $100,000.00Simulated $99,000.00");

		await openTab("Target Payoff Date");
		await targetMonth().fill("2028-01");
		await expectFigures("Jan 2028", "—", "—");
	});

	it("leaves months the engine stopped short of blank, not paid off", async () => {
		// At 100% APR the minimum-payment projection stops at about 25 years,
		// when its interest outgrows exact integers. $833.33 a month only covers
		// the interest, so that plan holds at $10,000.00 for all 50 years.
		await renderPlanner({
			accounts: [
				makeLoan({
					workingBalance: -1_000_000,
					loanTerms: {
						aprBasisPoints: 10_000,
						minimumPayment: 50_000,
						monthlyEscrowFees: 0,
						paymentDueDay: 1,
					},
				}),
			],
		});
		await extraAmount().fill("333.33");

		await chartMonth().fill("1");
		await userEvent.keyboard("{End}");

		await expect
			.element(readout())
			.toMatchTextContent("Jan 2076Current —Simulated $10,000.00");
		await expect
			.element(chartMonth())
			.toHaveAttribute(
				"aria-valuetext",
				"Jan 2076: current not projected, simulated $10,000.00",
			);
	});

	it("starts over when another loan is picked", async () => {
		await renderPlanner({ accounts: [makeLoan(), workedLoan()] });
		await rail()
			.getByRole("button", { name: /^Car Loan/ })
			.click();
		await extraAmount().fill("100");
		await openTab("One-Time Lump Sum");
		await lumpAmount().fill("2000");

		await rail()
			.getByRole("button", { name: /^Home Mortgage/ })
			.click();
		await rail()
			.getByRole("button", { name: /^Car Loan/ })
			.click();

		await expect.element(extraAmount()).toHaveValue("0.00");
		await openTab("One-Time Lump Sum");
		await expect.element(lumpAmount()).toHaveValue("0.00");
		await expectFigures("Mar 2029", "0 months", "$0.00");
	});

	it("offers no What-If for a loan with nothing owed", async () => {
		await renderPlanner({ accounts: [makeLoan({ workingBalance: 0 })] });

		await expect.element(detail()).toMatchTextContent("Paid off");
		await expect
			.element(detail().getByRole("tab", { name: "Extra Monthly" }))
			.not.toBeInTheDocument();
	});

	it("tests paying extra on a card balance, which has no escrow", async () => {
		await renderPlanner({
			accounts: [
				makeAccount({
					id: "visa",
					name: "Visa",
					type: "credit_card",
					workingBalance: -400_000,
					cardTerms: { aprBasisPoints: 1999, minimumPayment: 12_000 },
				}),
			],
		});

		await extraAmount().fill("100");

		// $66.63 interest on $4,000.00, the rest of $220.00 off the balance.
		await expect
			.element(note())
			.toMatchTextContent("$100.00 extra every month");
		expect(row("Feb 2026")).toEqual([
			"Feb 2026",
			"$220.00",
			"$153.37",
			"$66.63",
			"$3,846.63",
		]);
		await expect
			.element(detail().getByTestId("what-if-time-saved"))
			.toMatchTextContent("sooner");
		await openTab("One-Time Lump Sum");
		await lumpMonth().fill("2070-01");
		await expect
			.element(detail())
			.toMatchTextContent("already pay this card balance off in");
	});

	it("lets a Viewer use every tab without writing anything", async () => {
		const { methods } = await renderPlanner({
			accounts: [workedLoan()],
			readOnly: true,
		});

		await detail()
			.getByRole("slider", { name: "Extra monthly payment" })
			.fill("10000");
		await expectFigures("Jun 2028", "9 months sooner", "$285.28");
		await openTab("One-Time Lump Sum");
		await detail()
			.getByRole("slider", { name: "Lump sum size" })
			.fill("200000");
		await lumpMonth().fill("2026-07");
		await expectFigures("Sep 2028", "6 months sooner", "$310.16");
		await openTab("Target Payoff Date");
		await targetMonth().fill("2028-01");
		await expect
			.element(detail().getByTestId("what-if-required-extra"))
			.toHaveTextContent("$181.85");
		await chartMonth().fill("6");

		expect(methods.filter((method) => method !== "GET")).toEqual([]);
	});

	it("masks every figure, axis, slider value and readout", async () => {
		await renderPlanner({ accounts: [workedLoan()], hideAmounts: true });
		const expectMasked = () => {
			// textContent and attributes are what screen readers announce.
			const markup = document.body.innerHTML;
			expect(markup).not.toContain("$");
			for (const figure of ["12,000", "11,7", "285.28", "181.85", "581.85"]) {
				expect(markup).not.toContain(figure);
			}
			for (const slider of detail().getByRole("slider").elements()) {
				expect(slider.getAttribute("aria-valuetext")).toContain("••••••");
			}
		};
		const slide = (name: string, value: string) =>
			detail().getByRole("slider", { name }).fill(value);

		await slide("Extra monthly payment", "10000");
		await chartMonth().fill("1");
		await expect.element(extraAmount()).toHaveValue("••••••");
		await expect.element(extraAmount()).toBeDisabled();
		await expectFigures("Jun 2028", "9 months sooner", "••••••");
		expectMasked();

		await openTab("One-Time Lump Sum");
		await slide("Lump sum size", "200000");
		await expect.element(lumpAmount()).toHaveValue("••••••");
		expectMasked();

		await openTab("Target Payoff Date");
		await targetMonth().fill("2028-01");
		await expect
			.element(detail().getByTestId("what-if-required-extra"))
			.toHaveTextContent("••••••");
		expectMasked();
	});

	it("fits a narrow screen", async () => {
		await renderPlanner({ accounts: [workedLoan()], width: 390 });
		await rail()
			.getByRole("button", { name: /^Car Loan/ })
			.click();

		await expect
			.element(page.getByRole("tab", { name: "Target Payoff Date" }))
			.toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
	});
});

describe("Amortization Schedule on a phone", () => {
	it("shows the Ending Balance without scrolling sideways", async () => {
		await renderPlanner({ width: 390 });
		await page.getByRole("button", { name: /^Home Mortgage/ }).click();
		await expect.element(schedule()).toBeVisible();

		const [header, firstBalance] = [
			schedule().getByRole("columnheader", { name: "Ending Balance" }),
			schedule().getByRole("row").nth(1).getByRole("cell").last(),
		];
		// Down the page only, so nothing scrolls the table sideways.
		window.scrollBy(0, header.element().getBoundingClientRect().top - 100);

		await expect.element(header).toBeInViewport({ ratio: 0.99 });
		await expect.element(firstBalance).toBeInViewport({ ratio: 0.99 });
	});
});
