import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { AddAccountDialog } from "@/components/navigation/add-account-dialog";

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

it("allows creating a Loan Account with APR, minimum payment, escrow, and due day", async () => {
	await page.viewport(960, 820);
	let submittedBody: unknown = null;
	const createAccount = vi.fn(async (url: string, init?: RequestInit) => {
		if (url !== accountsUrl || init?.method !== "POST")
			throw new Error(`Unexpected request ${url}`);
		submittedBody = JSON.parse(String(init.body));
		return Response.json({ id: "new-loan" }, { status: 201 });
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
	await dialog.getByLabelText("Account Name").fill("Primary Mortgage");
	await dialog.getByRole("combobox", { name: "Account Type" }).click();
	await page.getByRole("option", { name: "Mortgage" }).click();

	await expect
		.element(dialog.getByRole("switch", { name: "On-Budget" }))
		.not.toBeChecked();
	await expect
		.element(dialog.getByRole("switch", { name: "On-Budget" }))
		.toBeDisabled();

	await dialog.getByLabelText("Opening Balance (USD)").fill("-284500");
	await dialog.getByLabelText("Opening Date").fill("2026-04-01");
	await dialog.getByLabelText("APR (%)").fill("6.25");
	await dialog.getByLabelText("Minimum Payment (USD)").fill("2180");
	await dialog.getByLabelText("Monthly Escrow / Fees (USD)").fill("410");
	await dialog.getByLabelText("Payment Due Day (1–31)").fill("1");

	await dialog.getByRole("button", { name: "Add Account" }).click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(submittedBody).toEqual({
		name: "Primary Mortgage",
		type: "loan_mortgage",
		onBudget: false,
		openingBalance: -28450000,
		openingDate: "2026-04-01",
		loanProfile: {
			aprBasisPoints: 625,
			minimumPayment: 218000,
			monthlyEscrowFees: 41000,
			paymentDueDay: 1,
		},
	});
});
