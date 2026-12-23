import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { AddAccountDialog } from "@/components/navigation/add-account-dialog";
import { pairingResponses } from "../../loan-pairing-fixture";

const accountsUrl = "/api/budgets/household/accounts";

afterEach(() => vi.unstubAllGlobals());

it("scrolls to and submits Add Account in a short landscape viewport", async () => {
	await page.viewport(800, 420);
	const createAccount = vi.fn(async (url: string, init?: RequestInit) => {
		if (url !== accountsUrl || init?.method !== "POST")
			throw new Error(`Unexpected request ${url}`);
		return Response.json({ id: "new-account" }, { status: 201 });
	});
	vi.stubGlobal("fetch", createAccount);
	const client = new QueryClient();
	await render(
		<QueryClientProvider client={client}>
			<AddAccountDialog budgetId="household" currency="USD" />
		</QueryClientProvider>,
	);
	await page.getByRole("button", { name: "Add Account" }).click();
	const dialog = page.getByRole("dialog", { name: "Add Account" });
	await dialog.getByLabelText("Account Name").fill("Checking");
	const submit = dialog.getByRole("button", { name: "Add Account" });
	submit.element().scrollIntoView({ block: "end" });
	await expect.poll(() => dialog.element().scrollTop).toBeGreaterThan(0);
	await submit.click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(createAccount).toHaveBeenCalledExactlyOnceWith(
		accountsUrl,
		expect.objectContaining({ method: "POST" }),
	);
});

it("allows selecting a typed Tracking Account subtype, locks On-Budget off, and submits Account Notes", async () => {
	await page.viewport(960, 720);
	let submittedBody: unknown = null;
	const createAccount = vi.fn(async (url: string, init?: RequestInit) => {
		if (url !== accountsUrl || init?.method !== "POST")
			throw new Error(`Unexpected request ${url}`);
		submittedBody = JSON.parse(String(init.body));
		return Response.json({ id: "new-home" }, { status: 201 });
	});
	vi.stubGlobal("fetch", createAccount);
	const client = new QueryClient();
	await render(
		<QueryClientProvider client={client}>
			<AddAccountDialog budgetId="household" currency="USD" />
		</QueryClientProvider>,
	);
	await page.getByRole("button", { name: "Add Account" }).click();
	const dialog = page.getByRole("dialog", { name: "Add Account" });
	await dialog.getByLabelText("Account Name").fill("Primary Home");
	await dialog.getByRole("combobox", { name: "Account Type" }).click();
	await page.getByRole("option", { name: "Real Estate" }).click();

	await expect
		.element(dialog.getByRole("switch", { name: "On-Budget" }))
		.not.toBeChecked();
	await expect
		.element(dialog.getByRole("switch", { name: "On-Budget" }))
		.toBeDisabled();

	await dialog.getByLabelText("Opening Balance (USD)").fill("450000");
	await dialog.getByLabelText("Opening Date").fill("2026-04-01");
	await dialog.getByLabelText("Account Notes").fill("123 Oak St appraisal");

	await dialog.getByRole("button", { name: "Add Account" }).click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(submittedBody).toEqual({
		name: "Primary Home",
		type: "real_estate",
		onBudget: false,
		notes: "123 Oak St appraisal",
		openingBalance: 45000000,
		openingDate: "2026-04-01",
	});
});

it("adds a Loan Account from what is owed as a positive amount, with its terms", async () => {
	await page.viewport(960, 900);
	const bodies: unknown[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (url !== accountsUrl || init?.method !== "POST")
				throw new Error(`Unexpected request ${url}`);
			bodies.push(JSON.parse(String(init.body)));
			return Response.json({ id: "new-loan" }, { status: 201 });
		}),
	);
	await render(
		<QueryClientProvider client={new QueryClient()}>
			<AddAccountDialog budgetId="household" currency="USD" />
		</QueryClientProvider>,
	);
	await page.getByRole("button", { name: "Add Account" }).click();
	const dialog = page.getByRole("dialog", { name: "Add Account" });
	await expect
		.element(dialog.getByRole("group", { name: "Loan terms" }))
		.not.toBeInTheDocument();
	await dialog.getByLabelText("Account Name").fill("Home");
	await dialog.getByRole("combobox", { name: "Account Type" }).click();
	await page.getByRole("option", { name: "Mortgage" }).click();
	await expect
		.element(dialog.getByRole("switch", { name: "On-Budget" }))
		.toBeDisabled();

	const owed = dialog.getByLabelText("Amount Owed (USD)");
	const minimum = dialog.getByLabelText("Minimum Monthly Payment (USD)");
	const escrow = dialog.getByLabelText("Monthly Escrow and Fees (USD)");
	const submit = dialog.getByRole("button", { name: "Add Account" });
	const alert = dialog.getByRole("alert");
	await dialog.getByLabelText("Opening Date").fill("2026-04-01");
	await dialog.getByLabelText("APR %").fill("6.25");
	await dialog.getByLabelText("Payment Due Day").fill("17");

	await owed.fill("-284500");
	await submit.click();
	await expect
		.element(alert)
		.toMatchTextContent("Enter what you owe as a positive amount");
	await owed.fill("284500");
	await minimum.fill("-1");
	await submit.click();
	await expect
		.element(alert)
		.toMatchTextContent("Payments must be nonnegative");
	await minimum.fill("400");
	await escrow.fill("400.01");
	await submit.click();
	await expect.element(alert).toMatchTextContent("they can't exceed it");
	expect(bodies).toEqual([]);

	await escrow.fill("50");
	await submit.click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(bodies).toEqual([
		{
			name: "Home",
			type: "loan_mortgage",
			onBudget: false,
			loanTerms: {
				aprBasisPoints: 625,
				minimumPayment: 40_000,
				monthlyEscrowFees: 5_000,
				paymentDueDay: 17,
			},
			openingBalance: -28_450_000,
			openingDate: "2026-04-01",
		},
	]);
});

it("adds a credit card with its terms, and none when both are left empty", async () => {
	const bodies: unknown[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (_url: string, init?: RequestInit) => {
			bodies.push(JSON.parse(String(init?.body)));
			return Response.json({ id: "new-card" }, { status: 201 });
		}),
	);
	await render(
		<QueryClientProvider client={new QueryClient()}>
			<AddAccountDialog
				budgetId="household"
				currency="USD"
				defaultType="credit_card"
			/>
		</QueryClientProvider>,
	);
	const dialog = page.getByRole("dialog", { name: "Add Account" });
	const add = async (apr: string, minimum: string) => {
		await page.getByRole("button", { name: "Add Account" }).click();
		await dialog.getByLabelText("Account Name").fill("Visa");
		await dialog.getByLabelText("APR %").fill(apr);
		await dialog.getByLabelText("Minimum Monthly Payment (USD)").fill(minimum);
		await dialog.getByRole("button", { name: "Add Account" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
	};

	await add("19.99", "120");
	await add("", "");

	expect(bodies[0]).toMatchObject({
		type: "credit_card",
		cardTerms: { aprBasisPoints: 1999, minimumPayment: 12_000 },
	});
	expect(bodies[1]).not.toHaveProperty("cardTerms");
});

it("adds a loan paired with a Category in one request", async () => {
	const bodies: Record<string, unknown>[] = [];
	const responses = pairingResponses("household");
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (init?.method === "POST") {
				bodies.push(JSON.parse(String(init.body)));
				return Response.json({ id: "new-loan" }, { status: 201 });
			}
			return Response.json(responses[url.split("?")[0]] ?? []);
		}),
	);
	await render(
		<QueryClientProvider client={new QueryClient()}>
			<AddAccountDialog
				budgetId="household"
				currency="USD"
				defaultType="loan_auto"
			/>
		</QueryClientProvider>,
	);
	await page.getByRole("button", { name: "Add Account" }).click();
	const dialog = page.getByRole("dialog", { name: "Add Account" });
	await dialog.getByLabelText("Account Name").fill("Car");
	await dialog.getByLabelText("Minimum Monthly Payment (USD)").fill("400");
	await dialog.getByRole("combobox", { name: "Category" }).click();
	await page.getByRole("option", { name: "Car Payment" }).click();
	await dialog.getByRole("button", { name: "Add Account" }).click();

	await expect.element(dialog).not.toBeInTheDocument();
	expect(bodies).toEqual([
		expect.objectContaining({
			type: "loan_auto",
			pairing: { categoryId: "car-payment" },
		}),
	]);
});
