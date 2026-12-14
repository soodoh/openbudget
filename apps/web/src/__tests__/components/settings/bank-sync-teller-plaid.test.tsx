import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { openTellerConnect } from "@/components/settings/provider-widgets";
import {
	BANK_SYNC_CONNECT_LABELS,
	TELLER_DISCONNECT_QUOTA_WARNING,
} from "@/lib/contracts/common";
import {
	bankSyncUrl,
	connectionsUrl,
	enabledStatus,
	makeConnection,
	renderBankSyncSettings,
	stubBankSyncApi,
} from "./bank-sync-settings-harness";

const CERT = [
	"-----BEGIN CERTIFICATE-----",
	"MIIBszCCAVmgAwIBAgIUbXRscy10ZXN0LWNlcnRpZmljYXRlMA0GCSqGSIb3DQEB",
	"-----END CERTIFICATE-----",
].join("\n");

const KEY = [
	"-----BEGIN PRIVATE KEY-----",
	"MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgN3ZhdWx0LXNlY3JldC1rZXk=",
	"-----END PRIVATE KEY-----",
].join("\n");

afterEach(() => {
	for (const src of [
		"https://cdn.teller.io/connect/connect.js",
		"https://cdn.plaid.com/link/v2/stable/link-initialize.js",
	]) {
		document.querySelector(`script[src="${src}"]`)?.remove();
	}
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(window, "TellerConnect");
	Reflect.deleteProperty(window, "Plaid");
});

it("launches Teller Connect with uploaded/pasted mTLS PEM cert & key and shows the 100 lifetime quota warning before disconnecting", async () => {
	const tellerSetup = vi.fn((config: Record<string, unknown>) => ({
		open: () => {
			const onSuccess = config.onSuccess as (enrollment: unknown) => void;
			onSuccess({
				accessToken: "token_teller_enroll_1",
				enrollment: {
					id: "enr_teller_99",
					institution: { name: "Chase" },
				},
			});
		},
	}));
	Object.assign(window, { TellerConnect: { setup: tellerSetup } });

	const tellerConnection = makeConnection({
		id: "conn-teller-1",
		provider: "teller",
		displayName: "Teller (Chase)",
	});
	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connected: tellerConnection,
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Connect Teller" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("Application ID").fill("app_teller_42");
	await dialog.getByLabelText("Environment").selectOptions("Development");

	// Upload PEM certificate via file input and paste PEM private key.
	const certFile = new File([CERT], "certificate.pem", { type: "text/plain" });
	await userEvent.upload(
		dialog.getByLabelText("Upload certificate file"),
		certFile,
	);
	await dialog.getByLabelText("Private Key (PEM)").fill(KEY);
	await dialog.getByRole("button", { name: "Launch Teller Connect" }).click();

	await expect
		.element(page.getByRole("heading", { name: "Teller (Chase)" }))
		.toBeVisible();
	expect(tellerSetup).toHaveBeenCalledWith(
		expect.objectContaining({
			applicationId: "app_teller_42",
			environment: "development",
			products: ["balance", "transactions"],
		}),
	);
	const posted = requests("POST", connectionsUrl);
	expect(posted).toHaveLength(1);
	expect(posted[0].provider).toBe("teller");
	expect(JSON.parse(posted[0].setupToken)).toEqual({
		applicationId: "app_teller_42",
		environment: "development",
		certificate: CERT,
		privateKey: KEY,
		accessToken: "token_teller_enroll_1",
		enrollmentId: "enr_teller_99",
		institutionName: "Chase",
	});

	// Verify explicit Teller quota warning banner before disconnecting.
	await page.getByRole("button", { name: "Disconnect" }).click();
	const disconnectDialog = page.getByRole("dialog");
	await expect
		.element(disconnectDialog.getByText(TELLER_DISCONNECT_QUOTA_WARNING))
		.toBeVisible();
	await disconnectDialog.getByRole("button", { name: "Disconnect" }).click();
	await expect.element(page.getByText("No bank connections yet")).toBeVisible();
});

it("preloads the disconnected Teller enrollmentId when replacing an mTLS certificate so lifetime quota is preserved", async () => {
	const tellerSetup = vi.fn((config: Record<string, unknown>) => ({
		open: () => {
			const onSuccess = config.onSuccess as (enrollment: unknown) => void;
			onSuccess({
				accessToken: "token_teller_rotated_1",
				enrollment: {
					id: "enr_stub_1",
					institution: { name: "Chase" },
				},
			});
		},
	}));
	Object.assign(window, { TellerConnect: { setup: tellerSetup } });

	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [
			makeConnection({
				id: "conn-teller-reconnect",
				provider: "teller",
				displayName: "Teller (Chase)",
				status: "reconnect_required",
				lastError:
					"This Teller enrollment is disconnected. Reconnect Teller to continue.",
			}),
		],
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Replace mTLS certificate" }).click();
	const dialog = page.getByRole("dialog");
	await expect
		.element(dialog.getByLabelText("Application ID"))
		.toHaveValue("app_stub_1");
	await dialog.getByLabelText("Client Certificate (PEM)").fill(CERT);
	await dialog.getByLabelText("Private Key (PEM)").fill(KEY);
	await dialog.getByRole("button", { name: "Launch Teller Connect" }).click();

	await expect.element(page.getByText("Connected")).toBeVisible();
	expect(tellerSetup).toHaveBeenCalledWith(
		expect.objectContaining({
			applicationId: "app_stub_1",
			environment: "development",
			enrollmentId: "enr_stub_1",
		}),
	);
	expect(
		requests(
			"POST",
			`${connectionsUrl}/conn-teller-reconnect/reconnect-session`,
		),
	).toHaveLength(1);
});

it("connects BYO Plaid via Plaid Link and launches Plaid Link Update Mode from the Reconnect banner on ITEM_LOGIN_REQUIRED", async () => {
	const destroy = vi.fn();
	const plaidCreate = vi.fn((config: Record<string, unknown>) => ({
		open: () => {
			const onSuccess = config.onSuccess as (
				publicToken: string,
				metadata: unknown,
			) => void;
			onSuccess("public-sandbox-xyz", {
				institution: { name: "Royal Bank", institution_id: "ins_1" },
			});
		},
		destroy,
	}));
	Object.assign(window, { Plaid: { create: plaidCreate } });

	const plaidConnection = makeConnection({
		id: "conn-plaid-1",
		provider: "plaid",
		displayName: "Plaid (Royal Bank)",
		status: "reconnect_required",
		lastError:
			"Your bank login needs attention (ITEM_LOGIN_REQUIRED). Reconnect with Plaid Link Update Mode.",
	});
	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connected: plaidConnection,
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Connect Plaid" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("Client ID").fill("plaid_cid_1");
	await dialog.getByLabelText("Secret").fill("plaid_sec_1");
	await dialog.getByLabelText("Environment").selectOptions("Production");
	await dialog.getByRole("button", { name: "Launch Plaid Link" }).click();

	await expect
		.element(page.getByRole("heading", { name: "Plaid (Royal Bank)" }))
		.toBeVisible();
	expect(requests("POST", `${bankSyncUrl}/plaid/link-token`)).toEqual([
		{
			clientId: "plaid_cid_1",
			secret: "plaid_sec_1",
			environment: "production",
		},
	]);
	expect(plaidCreate).toHaveBeenCalledWith(
		expect.objectContaining({ token: "link-sandbox-stub-1" }),
	);
	const posted = requests("POST", connectionsUrl);
	expect(posted).toHaveLength(1);
	expect(posted[0].provider).toBe("plaid");
	expect(JSON.parse(posted[0].setupToken)).toEqual({
		clientId: "plaid_cid_1",
		secret: "plaid_sec_1",
		environment: "production",
		publicToken: "public-sandbox-xyz",
		institutionName: "Royal Bank",
	});

	// Now click Reconnect on the ITEM_LOGIN_REQUIRED banner -> launches Plaid Link Update Mode!
	plaidCreate.mockClear();
	const banner = page.getByRole("alert");
	await expect.element(banner).toMatchTextContent(/ITEM_LOGIN_REQUIRED/);
	await banner.getByRole("button", { name: "Reconnect" }).click();

	await expect.element(page.getByText("Connected")).toBeVisible();
	expect(
		requests("POST", `${connectionsUrl}/conn-plaid-1/reconnect-session`),
	).toHaveLength(1);
	expect(plaidCreate).toHaveBeenCalledWith(
		expect.objectContaining({ token: "link-sandbox-update-stub-1" }),
	);
	expect(requests("POST", `${connectionsUrl}/conn-plaid-1/reconnect`)).toEqual([
		{},
	]);
});

it.each(["editor", "viewer"] as const)(
	"hides Connect Teller and Connect Plaid from %s",
	async (role) => {
		stubBankSyncApi({ role, status: enabledStatus });
		await renderBankSyncSettings();

		for (const name of [
			"Connect SimpleFIN",
			"Connect Teller",
			"Connect Plaid",
		]) {
			await expect
				.element(page.getByRole("button", { name, exact: true }))
				.not.toBeInTheDocument();
		}
	},
);

it("does not pop open the full credential-replacement dialog on transient or widget reconnect errors and preserves Teller enrollmentId", async () => {
	let shouldFailWidget = true;
	const tellerSetup = vi.fn((config: Record<string, unknown>) => ({
		open: () => {
			if (shouldFailWidget) {
				const onFailure = config.onFailure as (f: { message: string }) => void;
				onFailure({ message: "Bank MFA code expired. Try again." });
				return;
			}
			const onSuccess = config.onSuccess as (enrollment: unknown) => void;
			onSuccess({
				accessToken: "token_teller_repaired_2",
				enrollment: {
					id: config.enrollmentId ?? "enr_wrong_new_id",
					institution: { name: "Chase" },
				},
			});
		},
	}));
	Object.assign(window, { TellerConnect: { setup: tellerSetup } });

	stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [
			makeConnection({
				id: "conn-teller-err",
				provider: "teller",
				displayName: "Teller (Chase)",
				status: "reconnect_required",
				lastError:
					"Your bank requires multi-factor authentication. Reconnect Teller to continue.",
			}),
			makeConnection({
				id: "conn-plaid-err",
				provider: "plaid",
				displayName: "Plaid (Royal Bank)",
				status: "reconnect_required",
				lastError:
					"Your bank login needs attention (ITEM_LOGIN_REQUIRED). Reconnect with Plaid Link Update Mode.",
			}),
		],
		reconnectFailure: {
			status: 503,
			error: "Plaid is temporarily unavailable (HTTP 503). Try again later.",
		},
	});
	Object.assign(window, {
		Plaid: {
			create: vi.fn((config: Record<string, unknown>) => ({
				open: () => {
					const onSuccess = config.onSuccess as (t: string) => void;
					onSuccess("public-update-1");
				},
			})),
		},
	});
	await renderBankSyncSettings();

	const alerts = page.getByRole("alert");
	// 1. Teller widget failure shows error in banner and does NOT open TellerConnectDialog.
	await alerts.nth(0).getByRole("button", { name: "Reconnect" }).click();
	await expect
		.element(alerts.nth(0))
		.toMatchTextContent(/Bank MFA code expired/);
	await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

	// 2. Plaid transient 503 failure shows error in banner and does NOT open PlaidConnectDialog.
	await alerts.nth(1).getByRole("button", { name: "Reconnect" }).click();
	await expect
		.element(alerts.nth(1))
		.toMatchTextContent(/temporarily unavailable/);
	await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

	// 3. Connect dialogs use canonical BANK_SYNC_CONNECT_LABELS titles.
	await page
		.getByRole("button", { name: BANK_SYNC_CONNECT_LABELS.plaid })
		.click();
	await expect
		.element(
			page
				.getByRole("dialog")
				.getByRole("heading", { name: BANK_SYNC_CONNECT_LABELS.plaid }),
		)
		.toBeVisible();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Close" })
		.first()
		.click();

	// 4. Opening "Replace mTLS certificate" still carries the preloaded enrollmentId.
	shouldFailWidget = false;
	tellerSetup.mockClear();
	await alerts
		.nth(0)
		.getByRole("button", { name: "Replace mTLS certificate" })
		.click();
	const dialog = page.getByRole("dialog");
	await expect
		.element(dialog.getByLabelText("Application ID"))
		.toHaveValue("app_stub_1");
	await dialog.getByLabelText("Client Certificate (PEM)").fill(CERT);
	await dialog.getByLabelText("Private Key (PEM)").fill(KEY);
	await dialog.getByRole("button", { name: "Launch Teller Connect" }).click();
	expect(tellerSetup).toHaveBeenCalledWith(
		expect.objectContaining({ enrollmentId: "enr_stub_1" }),
	);
});

it("removes a failed external widget <script> element on load error so a retry succeeds", async () => {
	const originalAppendChild = document.head.appendChild.bind(document.head);
	let attempts = 0;
	vi.spyOn(document.head, "appendChild").mockImplementation(
		<T extends Node>(node: T): T => {
			if (
				node instanceof HTMLScriptElement &&
				node.src === "https://cdn.teller.io/connect/connect.js"
			) {
				attempts += 1;
				node.type = "text/plain";
				const appended = originalAppendChild(node);
				if (attempts === 1) {
					queueMicrotask(() => {
						node.onerror?.(new Event("error"));
					});
				} else {
					queueMicrotask(() => {
						Object.assign(window, {
							TellerConnect: {
								setup: (config: { onSuccess: (payload: unknown) => void }) => ({
									open: () =>
										config.onSuccess({
											accessToken: "token_retry_ok",
											enrollment: {
												id: "enr_retry_ok",
												institution: { name: "Chase" },
											},
										}),
								}),
							},
						});
						node.onload?.(new Event("load"));
					});
				}
				return appended;
			}
			return originalAppendChild(node);
		},
	);

	await expect(
		openTellerConnect({
			applicationId: "app_retry_1",
			environment: "development",
		}),
	).rejects.toThrow(/Unable to load Teller Connect/);
	expect(
		document.querySelector(
			'script[src="https://cdn.teller.io/connect/connect.js"]',
		),
	).toBeNull();

	const enrolled = await openTellerConnect({
		applicationId: "app_retry_1",
		environment: "development",
	});
	expect(attempts).toBe(2);
	expect(enrolled).toEqual({
		accessToken: "token_retry_ok",
		enrollmentId: "enr_retry_ok",
		institutionName: "Chase",
	});
});

it("rejects malformed or passphrase-encrypted PEM inputs before launching Teller Connect so development enrollment quota is never burned", async () => {
	const tellerSetup = vi.fn();
	Object.assign(window, { TellerConnect: { setup: tellerSetup } });
	stubBankSyncApi({ role: "owner", status: enabledStatus });
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Connect Teller" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("Application ID").fill("app_teller_quota_guard");
	await dialog.getByLabelText("Client Certificate (PEM)").fill(CERT);
	await dialog
		.getByLabelText("Private Key (PEM)")
		.fill(
			"-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIGHAgEAMBMG\n-----END ENCRYPTED PRIVATE KEY-----",
		);
	await dialog.getByRole("button", { name: "Launch Teller Connect" }).click();

	await expect
		.element(dialog.getByRole("alert"))
		.toMatchTextContent(/Passphrase-encrypted Teller private keys/);
	expect(tellerSetup).not.toHaveBeenCalled();
});
