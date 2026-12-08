import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { PendingTransactionDto } from "@/lib/contracts/bank-sync";
import {
	registerApi as api,
	makeTransaction,
	renderRegister,
	stubRegisterApi,
} from "./register-harness";

const starbucks: PendingTransactionDto = {
	id: "pending-starbucks",
	accountId: "acc-checking",
	accountName: "Checking",
	date: "2025-12-01",
	amount: -4_210,
	originalStatement: "STARBUCKS #123",
	payeeName: "Starbucks",
	firstSeenAt: "2025-12-01T12:00:00.000Z",
	expiresAt: "2025-12-15T12:00:00.000Z",
};
const otherAccount: PendingTransactionDto = {
	...starbucks,
	id: "pending-savings",
	accountId: "acc-savings",
	accountName: "Savings",
	payeeName: "Elsewhere",
};

describe("Register Pending section", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("lists the account's Pending Transactions, and Enter Now moves one into the register after refresh", async () => {
		const { mutations } = stubRegisterApi("editor", [], {
			pending: [starbucks, otherAccount],
			enterNow: (row) =>
				makeTransaction({
					id: "tx-entered",
					date: row.date,
					amount: row.amount,
					payeeName: row.payeeName,
					originalStatement: row.originalStatement,
					matchedFromPendingId: row.id,
				}),
		});
		renderRegister();

		const section = page.getByTestId("pending-transactions-section");
		await expect.element(section).toMatchTextContent("Pending");
		await expect
			.element(page.getByTestId("pending-count"))
			.toHaveTextContent("1");
		await expect
			.element(page.getByTestId("pending-row-pending-starbucks"))
			.toMatchTextContent("Starbucks");
		await expect
			.element(page.getByTestId("pending-row-pending-savings"))
			.not.toBeInTheDocument();

		await page.getByRole("button", { name: "Enter Now Starbucks" }).click();

		expect(mutations).toHaveBeenCalledWith(
			`${api}/bank-sync/pending/pending-starbucks/enter`,
			"POST",
			undefined,
		);
		await expect
			.element(page.getByTestId("transaction-row-tx-entered"))
			.toBeInTheDocument();
		await expect.element(section).not.toBeInTheDocument();
	});

	it("collapses and expands", async () => {
		stubRegisterApi("editor", [], { pending: [starbucks] });
		renderRegister();

		const row = page.getByTestId("pending-row-pending-starbucks");
		await expect.element(row).toBeInTheDocument();
		await page.getByRole("button", { name: /Pending/ }).click();
		await expect.element(row).not.toBeInTheDocument();
		await page.getByRole("button", { name: /Pending/ }).click();
		await expect.element(row).toBeInTheDocument();
	});

	it("shows a Viewer the Pending section without Enter Now", async () => {
		stubRegisterApi("viewer", [], { pending: [starbucks] });
		renderRegister();

		await expect
			.element(page.getByTestId("pending-row-pending-starbucks"))
			.toMatchTextContent("Starbucks");
		await expect
			.element(page.getByRole("button", { name: "Enter Now Starbucks" }))
			.not.toBeInTheDocument();
	});
});
