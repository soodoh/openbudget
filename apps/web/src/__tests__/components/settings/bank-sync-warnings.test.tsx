import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { BudgetRole } from "@/lib/contracts/common";
import {
	enabledStatus,
	makeConnection,
	makeLink,
	renderBankSyncSettings,
	stubBankSyncApi,
} from "./bank-sync-settings-harness";

afterEach(() => vi.unstubAllGlobals());

const warnedLink = makeLink({
	warnings: [
		{
			kind: "reconciled_changed",
			transactionId: "tx-1",
			externalTransactionId: "TRN-1",
			date: "2025-11-24",
			amount: -4_000,
			providerDate: "2025-11-24",
			providerAmount: -4_500,
			at: "2025-12-05T12:00:00.000Z",
		},
		{
			kind: "reconciled_removed",
			transactionId: "tx-2",
			externalTransactionId: "TRN-2",
			date: "2025-11-20",
			amount: -1_500,
			at: "2025-12-05T12:00:00.000Z",
		},
	],
});

it.each<BudgetRole>(["owner", "viewer"])(
	"shows reconciled-row warnings on the health card (%s)",
	async (role) => {
		stubBankSyncApi({
			role,
			status: enabledStatus,
			connections: [makeConnection()],
			links: [warnedLink],
		});
		await renderBankSyncSettings();

		const warnings = page.getByRole("region", {
			name: "Reconciled transactions left unchanged",
		});
		await expect
			.element(warnings.getByRole("listitem").nth(0))
			.toHaveTextContent(
				"Joint Checking: the bank changed a reconciled transaction on Nov 24, 2025 from -$40.00 to -$45.00 on Nov 24, 2025. It was left unchanged.",
			);
		await expect
			.element(warnings.getByRole("listitem").nth(1))
			.toHaveTextContent(
				"Joint Checking: the bank removed a reconciled transaction on Nov 20, 2025 (-$15.00). It was left in place.",
			);
	},
);

it("shows no warnings section when no link has warnings", async () => {
	stubBankSyncApi({
		role: "owner",
		status: enabledStatus,
		connections: [makeConnection()],
		links: [makeLink()],
	});
	await renderBankSyncSettings();

	await expect.element(page.getByText("Everyday Checking")).toBeVisible();
	await expect
		.element(
			page.getByRole("region", {
				name: "Reconciled transactions left unchanged",
			}),
		)
		.not.toBeInTheDocument();
});
