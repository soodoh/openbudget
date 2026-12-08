import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import {
	connectionsUrl,
	enabledStatus,
	makeConnection,
	renderBankSyncSettings,
	stubBankSyncApi,
} from "./bank-sync-settings-harness";

afterEach(() => vi.unstubAllGlobals());

const SETUP_TOKEN = "aHR0cHM6Ly9icmlkZ2UuZXhhbXBsZS5jb20vY2xhaW0vVE9LRU4=";

const reconnectRequired = makeConnection({
	status: "reconnect_required",
	lastError:
		"SimpleFIN rejected the saved credentials. Reconnect SimpleFIN with a new Setup Token.",
});

it("connects SimpleFIN with a Setup Token and shows the reported accounts and provider messages", async () => {
	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connected: makeConnection({
			providerErrors: [
				{
					code: "con.auth",
					message: "First Bank needs you to sign in again.",
				},
			],
		}),
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Connect SimpleFIN" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("Setup Token").fill(SETUP_TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();

	await expect
		.element(
			page.getByRole("heading", { name: "SimpleFIN (bridge.example.com)" }),
		)
		.toBeVisible();
	await expect.element(page.getByText("Everyday Checking")).toBeVisible();
	await expect.element(page.getByText("First Bank").first()).toBeVisible();
	await expect.element(page.getByText("$1,234.56")).toBeVisible();
	await expect
		.element(page.getByText("First Bank needs you to sign in again."))
		.toBeVisible();
	await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
	expect(requests("POST", connectionsUrl)).toEqual([
		{ provider: "simplefin", setupToken: SETUP_TOKEN },
	]);
});

it("keeps the Connect dialog open with the server's message when the token is rejected", async () => {
	stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connectFailure: {
			status: 422,
			error:
				"This Setup Token is invalid or has already been used. Create a new one in SimpleFIN.",
		},
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Connect SimpleFIN" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("Setup Token").fill(SETUP_TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();

	await expect.element(dialog.getByText(/has already been used/)).toBeVisible();
	await expect.element(page.getByText("No bank connections yet")).toBeVisible();
});

it("shows the Reconnect banner and restores the same connection with a new Setup Token", async () => {
	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [reconnectRequired],
	});
	await renderBankSyncSettings();

	const banner = page.getByRole("alert");
	await expect.element(banner).toMatchTextContent(/Reconnect required/);
	await expect
		.element(banner)
		.toMatchTextContent(/rejected the saved credentials/);
	await banner.getByRole("button", { name: "Reconnect" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("Setup Token").fill(SETUP_TOKEN);
	await dialog.getByRole("button", { name: "Reconnect" }).click();

	await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
	await expect.element(page.getByText("Connected")).toBeVisible();
	expect(
		requests("POST", `${connectionsUrl}/${reconnectRequired.id}/reconnect`),
	).toEqual([{ setupToken: SETUP_TOKEN }]);
});

it("checks the connection and shows the Reconnect banner when authentication fails", async () => {
	stubBankSyncApi({
		role: "editor",
		status: enabledStatus,
		connections: [makeConnection()],
		refreshed: {
			status: "reconnect_required",
			lastError: reconnectRequired.lastError,
		},
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Check Connection" }).click();

	await expect
		.element(page.getByRole("alert"))
		.toMatchTextContent(/Reconnect required/);
	await expect
		.element(page.getByText("Ask the budget Owner to reconnect."))
		.toBeVisible();
});

it("disconnects after confirming that imported transactions stay", async () => {
	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [makeConnection()],
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Disconnect" }).click();
	const dialog = page.getByRole("dialog");
	await expect
		.element(dialog)
		.toMatchTextContent(/transactions already imported stay/i);
	await dialog.getByRole("button", { name: "Disconnect" }).click();

	await expect.element(page.getByText("No bank connections yet")).toBeVisible();
	expect(requests("DELETE", `${connectionsUrl}/connection-1`)).toHaveLength(1);
});

it.each(["editor", "viewer"] as const)(
	"shows %s the health card read-only",
	async (role) => {
		stubBankSyncApi({
			role,
			status: enabledStatus,
			connections: [reconnectRequired],
		});
		await renderBankSyncSettings();

		await expect.element(page.getByText("Everyday Checking")).toBeVisible();
		await expect
			.element(page.getByRole("alert"))
			.toMatchTextContent(/Reconnect required/);
		await expect
			.element(page.getByText("Ask the budget Owner to reconnect."))
			.toBeVisible();
		for (const name of ["Reconnect", "Disconnect", "Connect SimpleFIN"]) {
			await expect
				.element(page.getByRole("button", { name, exact: true }))
				.not.toBeInTheDocument();
		}
	},
);

it("hides Check Connection from a viewer", async () => {
	stubBankSyncApi({
		role: "viewer",
		status: enabledStatus,
		connections: [makeConnection()],
	});
	await renderBankSyncSettings();

	await expect.element(page.getByText("Everyday Checking")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Check Connection" }))
		.not.toBeInTheDocument();
});
