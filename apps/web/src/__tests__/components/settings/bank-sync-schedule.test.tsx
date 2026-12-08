import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import {
	connectionsUrl,
	enabledStatus,
	makeConnection,
	makeLink,
	renderBankSyncSettings,
	stubBankSyncApi,
} from "./bank-sync-settings-harness";

afterEach(() => vi.unstubAllGlobals());

const timestamp = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});
const shown = (iso: string) => timestamp.format(new Date(iso));

const scheduled = makeConnection({
	lastSyncedAt: "2025-12-02T09:00:00.000Z",
	nextSyncAt: "2025-12-02T15:07:00.000Z",
});

it("shows when the connection last synced and syncs next, and the Owner changes the frequency", async () => {
	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [scheduled],
		links: [makeLink()],
		rescheduled: { nextSyncAt: "2025-12-03T09:07:00.000Z" },
	});
	await renderBankSyncSettings();

	await expect
		.element(page.getByText(`Last synced ${shown("2025-12-02T09:00:00Z")}`))
		.toBeVisible();
	await expect
		.element(page.getByText(`Next sync ${shown("2025-12-02T15:07:00Z")}`))
		.toBeVisible();
	await page.getByLabelText("Sync frequency").selectOptions("Once a day");

	await expect
		.element(page.getByText(`Next sync ${shown("2025-12-03T09:07:00Z")}`))
		.toBeVisible();
	expect(requests("PATCH", `${connectionsUrl}/connection-1`)).toEqual([
		{ syncIntervalMinutes: 1440 },
	]);
});

it("lets an Editor Sync Now but not change the frequency", async () => {
	stubBankSyncApi({
		role: "editor",
		status: enabledStatus,
		connections: [scheduled],
		links: [makeLink()],
	});
	await renderBankSyncSettings();

	await expect
		.element(page.getByText("Sync frequency: Every 6 hours"))
		.toBeVisible();
	await expect
		.element(page.getByLabelText("Sync frequency"))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Sync Now", exact: true }))
		.toBeEnabled();
	await expect
		.element(page.getByRole("button", { name: "Sync Joint Checking now" }))
		.toBeEnabled();
});

it("hides Sync Now and the frequency selector from a Viewer", async () => {
	stubBankSyncApi({
		role: "viewer",
		status: enabledStatus,
		connections: [scheduled],
		links: [makeLink()],
	});
	await renderBankSyncSettings();

	await expect
		.element(page.getByText("Sync frequency: Every 6 hours"))
		.toBeVisible();
	await expect
		.element(page.getByLabelText("Sync frequency"))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Sync Now", exact: true }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Sync Joint Checking now" }))
		.not.toBeInTheDocument();
});

it("starts Sync Now in the background, shows it syncing, then the new Last synced time", async () => {
	const { requests, finishSync } = stubBankSyncApi({
		role: "editor",
		status: enabledStatus,
		connections: [scheduled],
		links: [makeLink()],
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Sync Now", exact: true }).click();

	await expect.element(page.getByText("Syncing…")).toBeVisible();
	expect(requests("POST", `${connectionsUrl}/connection-1/sync`)).toHaveLength(
		1,
	);
	finishSync("connection-1", { lastSyncedAt: "2025-12-02T09:30:00.000Z" });
	await expect
		.element(page.getByText(`Last synced ${shown("2025-12-02T09:30:00Z")}`), {
			timeout: 5000,
		})
		.toBeVisible();
});

it("syncs one linked account on its own", async () => {
	const { requests } = stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [scheduled],
		links: [makeLink()],
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Sync Joint Checking now" }).click();

	await expect.element(page.getByText("Syncing…")).toBeVisible();
	expect(
		requests("POST", `${connectionsUrl}/connection-1/links/link-1/sync`),
	).toHaveLength(1);
	expect(requests("POST", `${connectionsUrl}/connection-1/sync`)).toEqual([]);
});

it("shows when to retry after a second Sync Now within 5 minutes", async () => {
	stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [scheduled],
		links: [makeLink()],
		syncFailure: {
			status: 429,
			error: "Sync Now is available again in 3 minutes.",
			retryAfterSeconds: 180,
		},
	});
	await renderBankSyncSettings();

	await page.getByRole("button", { name: "Sync Now", exact: true }).click();

	await expect
		.element(page.getByText("Sync Now is available again in 3 minutes."))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Sync Now", exact: true }))
		.toBeDisabled();
	await expect
		.element(page.getByRole("button", { name: "Sync Joint Checking now" }))
		.toBeDisabled();
});
