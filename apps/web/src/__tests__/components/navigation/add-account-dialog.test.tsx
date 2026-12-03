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
