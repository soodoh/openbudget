import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import {
	registerApi as api,
	makeTransaction,
	renderRegister,
	stubRegisterApi,
} from "./register-harness";

const matched = makeTransaction({
	id: "tx-starbucks",
	date: "2025-12-01",
	amount: -500,
	payeeName: "Starbucks",
	categoryId: "c-coffee",
	categoryName: "Coffee",
	originalStatement: "STARBUCKS #123",
	cleared: true,
	reviewStatus: "needs_review",
	externalTransactionId: "TRN-SB",
	matchState: "matched",
});
const restored = makeTransaction({
	...matched,
	originalStatement: null,
	cleared: false,
	reviewStatus: "reviewed",
	externalTransactionId: null,
	matchState: "none",
});
const imported = makeTransaction({
	id: "tx-import",
	date: "2025-12-02",
	amount: -500,
	originalStatement: "STARBUCKS #123",
	payeeName: "STARBUCKS #123",
	cleared: true,
	reviewStatus: "needs_review",
	externalTransactionId: "TRN-SB",
	matchState: "none",
});

describe("Register Transaction Match badge", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("shows Matched with Unmatch for an Editor, and Unmatch splits the row in two after refresh", async () => {
		const { mutations } = stubRegisterApi("editor", [matched], {
			unmatch: () => [restored, imported],
		});
		renderRegister();

		await expect
			.element(page.getByTestId("matched-badge-tx-starbucks"))
			.toHaveTextContent("Matched");
		await page.getByRole("button", { name: "Unmatch Starbucks" }).click();

		expect(mutations).toHaveBeenCalledWith(
			`${api}/bank-sync/transactions/tx-starbucks/unmatch`,
			"POST",
			undefined,
		);
		await expect
			.element(page.getByTestId("original-statement-trigger-tx-import"))
			.toBeInTheDocument();
		await expect
			.element(page.getByTestId("matched-badge-tx-starbucks"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Unmatch Starbucks" }))
			.not.toBeInTheDocument();
	});

	it("shows the Matched badge to a Viewer without Unmatch", async () => {
		stubRegisterApi("viewer", [matched]);
		renderRegister();

		await expect
			.element(page.getByTestId("matched-badge-tx-starbucks"))
			.toHaveTextContent("Matched");
		await expect
			.element(page.getByRole("button", { name: "Unmatch Starbucks" }))
			.not.toBeInTheDocument();
	});
});

const autoPaired = makeTransaction({
	id: "tx-visa-payment",
	date: "2025-12-02",
	amount: -50_000,
	originalStatement: "VISA PAYMENT",
	cleared: true,
	reviewStatus: "needs_review",
	externalTransactionId: "CHK-PAY",
	transferTransactionId: "tx-visa-side",
	matchState: "transfer_auto_paired",
});
const unlinked = makeTransaction({
	...autoPaired,
	payeeName: "VISA PAYMENT",
	categoryId: "c-card",
	categoryName: "Card payment",
	transferTransactionId: null,
	matchState: "none",
});

describe("Register auto-paired transfer badge", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("shows Auto-paired with Unlink for an Editor, and Unlink leaves an independent row after refresh", async () => {
		const { mutations } = stubRegisterApi("editor", [autoPaired], {
			unlink: () => [unlinked],
		});
		renderRegister();

		await expect
			.element(page.getByTestId("auto-paired-badge-tx-visa-payment"))
			.toHaveTextContent("Auto-paired");
		await page.getByRole("button", { name: "Unlink Transfer" }).click();

		expect(mutations).toHaveBeenCalledWith(
			`${api}/bank-sync/transactions/tx-visa-payment/unlink`,
			"POST",
			undefined,
		);
		await expect
			.element(page.getByTestId("auto-paired-badge-tx-visa-payment"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByTestId("original-statement-trigger-tx-visa-payment"))
			.toHaveTextContent("VISA PAYMENT");
		await expect
			.element(page.getByRole("button", { name: "Unlink Transfer" }))
			.not.toBeInTheDocument();
	});

	it("shows the Auto-paired badge to a Viewer without Unlink", async () => {
		stubRegisterApi("viewer", [autoPaired]);
		renderRegister();

		await expect
			.element(page.getByTestId("auto-paired-badge-tx-visa-payment"))
			.toHaveTextContent("Auto-paired");
		await expect
			.element(page.getByRole("button", { name: "Unlink Transfer" }))
			.not.toBeInTheDocument();
	});
});
