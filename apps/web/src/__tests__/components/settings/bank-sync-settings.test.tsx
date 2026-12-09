import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import {
	enabledStatus,
	invalidKeyMessage,
	invalidKeyStatus,
	missingKeyStatus,
	renderBankSyncSettings,
	stubBankSyncApi,
} from "./bank-sync-settings-harness";

afterEach(() => vi.unstubAllGlobals());

it.each(["owner", "editor", "viewer"] as const)(
	"shows %s how to set the encryption key when Bank Sync is disabled",
	async (role) => {
		stubBankSyncApi({ role, status: missingKeyStatus });

		await renderBankSyncSettings();

		await expect
			.element(page.getByRole("heading", { name: "Bank Sync is not set up" }))
			.toBeVisible();
		await expect
			.element(
				page.getByText("OPENBUDGET_ENCRYPTION_KEY_FILE=<path to the file>"),
			)
			.toBeVisible();
		await expect
			.element(page.getByText("openssl rand -base64 32").first())
			.toBeVisible();
		await expect
			.element(page.getByText("No bank connections yet"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Connect SimpleFIN" }))
			.not.toBeInTheDocument();
	},
);

it("explains why a configured key was rejected", async () => {
	stubBankSyncApi({ role: "owner", status: invalidKeyStatus });

	await renderBankSyncSettings();

	await expect.element(page.getByText(invalidKeyMessage)).toBeVisible();
});

it("shows the Owner an empty state with the Connect action when Bank Sync is enabled", async () => {
	stubBankSyncApi({ role: "owner", status: enabledStatus });

	await renderBankSyncSettings();

	await expect.element(page.getByText("No bank connections yet")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Connect SimpleFIN" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("heading", { name: "Bank Sync is not set up" }))
		.not.toBeInTheDocument();
});

it.each(["editor", "viewer"] as const)(
	"shows %s the empty state without configuration actions",
	async (role) => {
		stubBankSyncApi({ role, status: enabledStatus });

		await renderBankSyncSettings();

		await expect
			.element(page.getByText("No bank connections yet"))
			.toBeVisible();
		await expect
			.element(page.getByText("Only the budget Owner can connect banks."))
			.toBeVisible();
		await expect
			.element(page.getByRole("button", { name: "Connect SimpleFIN" }))
			.not.toBeInTheDocument();
	},
);
