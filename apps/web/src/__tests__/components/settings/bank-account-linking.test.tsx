import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import {
	connectionsUrl,
	enabledStatus,
	makeAccount,
	makeConnection,
	makeLink,
	renderBankSyncSettings,
	stubBankSyncApi,
} from "./bank-sync-settings-harness";

afterEach(() => vi.unstubAllGlobals());

const twoAccounts = makeConnection({
	externalAccounts: [
		{
			externalAccountId: "ACT-1",
			name: "Everyday Checking",
			institution: "First Bank",
			currency: "USD",
			balance: 123456,
			balanceDate: "2025-12-01",
		},
		{
			externalAccountId: "ACT-2",
			name: "Rewards Card",
			institution: "First Bank",
			currency: "USD",
			balance: -5000,
			balanceDate: "2025-12-01",
		},
	],
});

it("maps one external account to a new account and another to an existing one, then shows both links", async () => {
	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [twoAccounts],
		accounts: [makeAccount({ id: "card", name: "Visa", type: "credit_card" })],
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Link Accounts" }).click();
	const dialog = page.getByRole("dialog");
	await dialog
		.getByLabelText("How to link Everyday Checking")
		.selectOptions("Create New");
	await dialog
		.getByLabelText("New account name for Everyday Checking")
		.fill("Checking");
	await dialog
		.getByLabelText("Sync Start Date for Everyday Checking")
		.fill("2025-11-01");
	await dialog
		.getByLabelText("How to link Rewards Card")
		.selectOptions("Link to Existing");
	await dialog.getByLabelText("Account for Rewards Card").selectOptions("Visa");
	await dialog.getByRole("button", { name: "Link and Import" }).click();

	await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
	expect(requests("POST", `${connectionsUrl}/connection-1/links`)).toEqual([
		{
			links: [
				{
					externalAccountId: "ACT-1",
					target: { kind: "new", name: "Checking", type: "checking" },
					syncStartDate: "2025-11-01",
				},
				{
					externalAccountId: "ACT-2",
					target: { kind: "existing", accountId: "card" },
				},
			],
		},
	]);
	await expect
		.element(page.getByText("Linked to Checking from Nov 1, 2025"))
		.toBeVisible();
	await expect
		.element(page.getByText("Linked to Visa from Dec 1, 2025"))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Link Accounts" }))
		.not.toBeInTheDocument();
});

it("keeps the mapping dialog open with the server's message when linking fails", async () => {
	stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [makeConnection()],
		accounts: [makeAccount()],
		linkFailure: {
			status: 409,
			error: "This account or external account is already linked",
		},
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Link Accounts" }).click();
	const dialog = page.getByRole("dialog");
	await dialog
		.getByLabelText("How to link Everyday Checking")
		.selectOptions("Link to Existing");
	await dialog
		.getByLabelText("Account for Everyday Checking")
		.selectOptions("Joint Checking");
	await dialog.getByRole("button", { name: "Link and Import" }).click();

	await expect
		.element(
			dialog.getByText("This account or external account is already linked"),
		)
		.toBeVisible();
});

it("lets an Editor Sync Now and reports what it imported, without offering account mapping", async () => {
	const { requests } = stubBankSyncApi({
		role: "editor",
		status: enabledStatus,
		connections: [makeConnection()],
		links: [makeLink()],
		syncRun: { ok: true, error: null, importedCount: 3 },
	});
	await renderBankSyncSettings();

	await expect
		.element(page.getByText("Linked to Joint Checking from Dec 1, 2025"))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Link Accounts" }))
		.not.toBeInTheDocument();
	await page.getByRole("button", { name: "Sync Now" }).click();

	await expect
		.element(page.getByText("Imported 3 new transactions."))
		.toBeVisible();
	expect(requests("POST", `${connectionsUrl}/connection-1/sync`)).toHaveLength(
		1,
	);
});

it("shows a failed Sync Now's message", async () => {
	stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [makeConnection()],
		links: [makeLink()],
		syncRun: {
			ok: false,
			error: "SimpleFIN is unavailable. Try again later.",
			importedCount: 0,
		},
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Sync Now" }).click();

	await expect
		.element(page.getByText("SimpleFIN is unavailable. Try again later."))
		.toBeVisible();
});

it("shows links read-only to a Viewer, with no mapping or Sync Now", async () => {
	stubBankSyncApi({
		role: "viewer",
		status: enabledStatus,
		connections: [twoAccounts],
		links: [makeLink()],
	});
	await renderBankSyncSettings();

	await expect
		.element(page.getByText("Linked to Joint Checking from Dec 1, 2025"))
		.toBeVisible();
	await expect.element(page.getByText("Not linked")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Link Accounts" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Sync Now" }))
		.not.toBeInTheDocument();
});
