import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { makeAccount } from "../../account-fixture";
import {
	connectionsUrl,
	enabledStatus,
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
					syncMode: "transactions_and_balance",
				},
				{
					externalAccountId: "ACT-2",
					target: { kind: "existing", accountId: "card" },
					syncMode: "transactions_and_balance",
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

it("does not offer account mapping to an Editor", async () => {
	stubBankSyncApi({
		role: "editor",
		status: enabledStatus,
		connections: [makeConnection()],
		links: [makeLink()],
	});
	await renderBankSyncSettings();

	await expect
		.element(page.getByText("Linked to Joint Checking from Dec 1, 2025"))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Link Accounts" }))
		.not.toBeInTheDocument();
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

it("defaults a Tracking Account to Balance Only, with no Sync Start Date, and lets the Owner choose Transactions + Balance", async () => {
	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [twoAccounts],
		accounts: [
			makeAccount({ id: "house", name: "House", type: "real_estate" }),
		],
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Link Accounts" }).click();
	const dialog = page.getByRole("dialog");
	await dialog
		.getByLabelText("How to link Everyday Checking")
		.selectOptions("Link to Existing");
	await dialog
		.getByLabelText("Account for Everyday Checking")
		.selectOptions("House");
	await expect
		.element(dialog.getByLabelText("Sync Mode for Everyday Checking"))
		.toHaveValue("balance_only");
	await expect
		.element(dialog.getByLabelText("Sync Start Date for Everyday Checking"))
		.not.toBeInTheDocument();
	await dialog
		.getByLabelText("How to link Rewards Card")
		.selectOptions("Create New");
	await dialog
		.getByLabelText("Account type for Rewards Card")
		.selectOptions("Vehicle");
	await dialog
		.getByLabelText("Sync Mode for Rewards Card")
		.selectOptions("Transactions + Balance");
	await expect
		.element(dialog.getByLabelText("Sync Start Date for Rewards Card"))
		.toBeVisible();
	await dialog.getByRole("button", { name: "Link and Import" }).click();

	await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
	expect(requests("POST", `${connectionsUrl}/connection-1/links`)).toEqual([
		{
			links: [
				{
					externalAccountId: "ACT-1",
					target: { kind: "existing", accountId: "house" },
					syncMode: "balance_only",
				},
				{
					externalAccountId: "ACT-2",
					target: { kind: "new", name: "Rewards Card", type: "vehicle" },
					syncMode: "transactions_and_balance",
				},
			],
		},
	]);
});

it("offers only Transactions + Balance for a Budget Account", async () => {
	stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [makeConnection()],
		accounts: [makeAccount()],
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

	const mode = dialog.getByLabelText("Sync Mode for Everyday Checking");
	await expect.element(mode).toHaveValue("transactions_and_balance");
	await expect.element(mode).toBeDisabled();
});

it("lets the Owner change a linked Tracking Account's Sync Mode on the card", async () => {
	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [makeConnection()],
		links: [
			makeLink({
				accountName: "House",
				accountType: "real_estate",
				syncMode: "balance_only",
			}),
		],
	});
	await renderBankSyncSettings();

	const mode = page.getByLabelText("Sync Mode for Everyday Checking");
	await expect.element(mode).toHaveValue("balance_only");
	await mode.selectOptions("Transactions + Balance");

	await expect.element(mode).toHaveValue("transactions_and_balance");
	expect(
		requests("PATCH", `${connectionsUrl}/connection-1/links/link-1`),
	).toEqual([{ syncMode: "transactions_and_balance" }]);
});

it("shows a Budget Account's Sync Mode without a control", async () => {
	stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [makeConnection()],
		links: [makeLink()],
	});
	await renderBankSyncSettings();

	await expect
		.element(page.getByText("Sync Mode: Transactions + Balance"))
		.toBeVisible();
	await expect
		.element(page.getByLabelText("Sync Mode for Everyday Checking"))
		.not.toBeInTheDocument();
});

it.each(["editor", "viewer"] as const)(
	"shows a Tracking Account's Sync Mode read-only to an %s",
	async (role) => {
		stubBankSyncApi({
			role,
			status: enabledStatus,
			connections: [makeConnection()],
			links: [
				makeLink({
					accountName: "House",
					accountType: "real_estate",
					syncMode: "balance_only",
				}),
			],
		});
		await renderBankSyncSettings();

		await expect
			.element(page.getByText("Sync Mode: Balance Only"))
			.toBeVisible();
		await expect
			.element(page.getByLabelText("Sync Mode for Everyday Checking"))
			.not.toBeInTheDocument();
	},
);
