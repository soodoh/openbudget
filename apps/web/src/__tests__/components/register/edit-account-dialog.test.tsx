import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { EditAccountDialog } from "@/components/register/edit-account-dialog";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { AMOUNT_MASK, HideAmountsProvider } from "@/lib/hide-amounts";
import { makeAccount } from "../../account-fixture";
import { pairingResponses } from "../../loan-pairing-fixture";

afterEach(() => vi.unstubAllGlobals());

function renderDialog(
	account: AccountSummary,
	onOpenChange = vi.fn(),
	hideAmounts = false,
) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<HideAmountsProvider hideAmounts={hideAmounts}>
				<EditAccountDialog
					budgetId="household"
					account={account}
					currency="USD"
					open
					onOpenChange={onOpenChange}
				/>
			</HideAmountsProvider>
		</QueryClientProvider>,
	);
}

describe("EditAccountDialog", () => {
	it("lets Owner/Editor change a Tracking Account subtype and edit Account Notes", async () => {
		const trackingAccount: AccountSummary = makeAccount({
			id: "acc-home",
			budgetId: "household",
			name: "Primary Home",
			type: "real_estate",
			onBudget: false,
			notes: "123 Oak St",
			workingBalance: 45000000,
			clearedBalance: 45000000,
		});
		let patchPayload: unknown = null;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				if (
					url !== "/api/budgets/household/accounts/acc-home" ||
					init?.method !== "PATCH"
				) {
					throw new Error(`Unexpected request ${url}`);
				}
				patchPayload = JSON.parse(String(init.body));
				return Response.json({
					...trackingAccount,
					...(patchPayload as object),
				});
			}),
		);

		const onOpenChange = vi.fn();
		await renderDialog(trackingAccount, onOpenChange);

		const dialog = page.getByRole("dialog", { name: "Edit Account" });
		await expect
			.element(dialog.getByLabelText("Account Notes"))
			.toHaveValue("123 Oak St");

		await dialog
			.getByRole("combobox", { name: "Tracking Account Subtype" })
			.click();
		await page.getByRole("option", { name: "Vehicle" }).click();

		await dialog.getByLabelText("Account Name").fill("Family SUV");
		await dialog.getByLabelText("Account Notes").fill("2024 Outback");
		await dialog.getByRole("button", { name: "Save Changes" }).click();

		await expect.poll(() => onOpenChange.mock.calls.length).toBe(1);
		expect(onOpenChange).toHaveBeenCalledWith(false);
		expect(patchPayload).toEqual({
			name: "Family SUV",
			type: "vehicle",
			notes: "2024 Outback",
		});
	});

	it("lets users edit or clear Account Notes on Budget Accounts without showing Tracking Account Subtype", async () => {
		const checkingAccount: AccountSummary = makeAccount({
			id: "acc-checking",
			budgetId: "household",
			name: "Checking",
			type: "checking",
			notes: "Routing 011000015",
			workingBalance: 10000,
			clearedBalance: 10000,
		});
		let patchPayload: unknown = null;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				if (
					url !== "/api/budgets/household/accounts/acc-checking" ||
					init?.method !== "PATCH"
				) {
					throw new Error(`Unexpected request ${url}`);
				}
				patchPayload = JSON.parse(String(init.body));
				return Response.json({
					...checkingAccount,
					...(patchPayload as object),
				});
			}),
		);

		const onOpenChange = vi.fn();
		await renderDialog(checkingAccount, onOpenChange);

		const dialog = page.getByRole("dialog", { name: "Edit Account" });
		await expect
			.element(
				dialog.getByRole("combobox", { name: "Tracking Account Subtype" }),
			)
			.not.toBeInTheDocument();
		await dialog.getByLabelText("Account Notes").fill("   ");
		await dialog.getByRole("button", { name: "Save Changes" }).click();

		await expect.poll(() => onOpenChange.mock.calls.length).toBe(1);
		expect(patchPayload).toEqual({
			name: "Checking",
			notes: null,
		});
	});

	it("lets Owner/Editor switch an Investment Account subtype among all 7 subtypes", async () => {
		const investmentAccount: AccountSummary = makeAccount({
			id: "acc-inv",
			budgetId: "household",
			name: "Retirement",
			type: "inv_ira",
			onBudget: false,
			notes: "Vanguard IRA",
			valuationMode: "holdings",
			cashSettlementBalance: 0,
			workingBalance: 500_000,
			clearedBalance: 500_000,
		});
		let patchPayload: unknown = null;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				if (
					url !== "/api/budgets/household/accounts/acc-inv" ||
					init?.method !== "PATCH"
				) {
					throw new Error(`Unexpected request ${url}`);
				}
				patchPayload = JSON.parse(String(init.body));
				return Response.json({
					...investmentAccount,
					...(patchPayload as object),
				});
			}),
		);

		const onOpenChange = vi.fn();
		await renderDialog(investmentAccount, onOpenChange);

		const dialog = page.getByRole("dialog", { name: "Edit Account" });
		await dialog
			.getByRole("combobox", { name: "Investment Account Subtype" })
			.click();
		await page.getByRole("option", { name: "401(k) / 403(b)" }).click();
		await dialog.getByRole("button", { name: "Save Changes" }).click();

		await expect.poll(() => onOpenChange.mock.calls.length).toBe(1);
		expect(patchPayload).toEqual({
			name: "Retirement",
			type: "inv_401k_403b",
			notes: "Vanguard IRA",
		});
	});

	describe("Loan Accounts", () => {
		const loan = makeAccount({
			id: "acc-loan",
			budgetId: "household",
			name: "Car",
			type: "loan_personal",
			onBudget: false,
			workingBalance: -900_000,
			loanTerms: {
				aprBasisPoints: 499,
				minimumPayment: 30_000,
				monthlyEscrowFees: 1_000,
				paymentDueDay: 12,
			},
			autoInterestEnabled: true,
		});

		function stubPatch() {
			const bodies: unknown[] = [];
			vi.stubGlobal(
				"fetch",
				vi.fn(async (url: string, init?: RequestInit) => {
					if (
						url !== "/api/budgets/household/accounts/acc-loan" ||
						init?.method !== "PATCH"
					)
						throw new Error(`Unexpected request ${url}`);
					bodies.push(JSON.parse(String(init.body)));
					return Response.json(loan);
				}),
			);
			return bodies;
		}

		it("switches loan type and saves only the terms that changed", async () => {
			const bodies = stubPatch();
			const onOpenChange = vi.fn();
			await renderDialog(loan, onOpenChange);
			const dialog = page.getByRole("dialog", { name: "Edit Account" });
			await expect.element(dialog.getByLabelText("APR %")).toHaveValue(4.99);

			await dialog
				.getByRole("combobox", { name: "Loan Account Subtype" })
				.click();
			await expect
				.element(page.getByRole("option", { name: "Other Liability" }))
				.not.toBeInTheDocument();
			await page.getByRole("option", { name: "Auto Loan" }).click();
			await dialog.getByLabelText("Minimum Monthly Payment (USD)").fill("5.00");
			await dialog.getByRole("button", { name: "Save Changes" }).click();
			await expect
				.element(dialog.getByRole("alert"))
				.toMatchTextContent("they can't exceed it");
			expect(bodies).toEqual([]);

			await dialog
				.getByLabelText("Minimum Monthly Payment (USD)")
				.fill("350.00");
			await dialog.getByRole("button", { name: "Save Changes" }).click();
			await expect.poll(() => onOpenChange.mock.calls.length).toBe(1);
			expect(bodies).toEqual([
				{
					name: "Car",
					type: "loan_auto",
					loanTerms: { minimumPayment: 35_000 },
					notes: null,
				},
			]);
		});

		describe("pairing", () => {
			/** Answers what pairing reads and collects each PATCH body. */
			function stubPairing(mode?: "forecast") {
				const bodies: Record<string, unknown>[] = [];
				const responses = pairingResponses("household", { mode });
				const van = makeAccount({
					id: "van",
					type: "loan_auto",
					pairedCategoryId: "van-payment",
				});
				const current = { ...loan };
				vi.stubGlobal(
					"fetch",
					vi.fn(async (url: string, init?: RequestInit) => {
						if (init?.method === "PATCH") {
							bodies.push(JSON.parse(String(init.body)));
							return Response.json(loan);
						}
						if (url === "/api/budgets/household/accounts")
							return Response.json([current, van]);
						const response = responses[url.split("?")[0]];
						if (!response) throw new Error(`Unexpected request ${url}`);
						return Response.json(response);
					}),
				);
				return { bodies, current };
			}
			const dialog = page.getByRole("dialog", { name: "Edit Account" });
			const choose = async (name: string) => {
				await dialog
					.getByRole("combobox", { name: "Category", exact: true })
					.click();
				await page.getByRole("option", { name, exact: true }).click();
			};
			const save = () =>
				dialog.getByRole("button", { name: "Save Changes" }).click();
			const amount = () => dialog.getByLabelText("Monthly Target (USD)");
			const alert = () => dialog.getByRole("alert");

			it("offers visible expense Categories no other loan has, and saves the one chosen", async () => {
				const { bodies } = stubPairing();
				await renderDialog(loan);

				await dialog
					.getByRole("combobox", { name: "Category", exact: true })
					.click();
				await expect
					.element(page.getByRole("option", { name: "Car Payment" }))
					.toBeVisible();
				expect(
					page
						.getByRole("option")
						.elements()
						.map(({ textContent }) => textContent),
				).toEqual(["Not paired", "New Category…", "Car Payment", "Insurance"]);
				await page.getByRole("option", { name: "Car Payment" }).click();
				await expect.element(dialog).toMatchTextContent("$450.00");
				await expect.element(dialog).not.toMatchTextContent("Pairing replaces");

				await amount().fill("299.99");
				await save();
				await expect.element(alert()).toMatchTextContent("minimum payment");
				await amount().fill("400");
				await save();
				await expect.element(alert()).toMatchTextContent("$450.00 or more");
				expect(bodies).toEqual([]);
				await amount().fill("500");
				await save();

				await expect.poll(() => bodies).toHaveLength(1);
				expect(bodies[0].pairing).toEqual({
					categoryId: "car-payment",
					targetAmount: 50_000,
				});
			});

			it("warns before replacing a Target that isn't monthly", async () => {
				const { bodies } = stubPairing();
				await renderDialog(loan);

				await choose("Insurance");

				await expect
					.element(dialog.getByRole("status"))
					.toMatchTextContent(
						"Pairing replaces this Category's Target (Yearly",
					);
				await save();
				await expect.poll(() => bodies).toHaveLength(1);
				expect(bodies[0].pairing).toEqual({ categoryId: "insurance" });
			});

			it("creates a Category in a chosen group, asking for an amount without a minimum", async () => {
				const { bodies } = stubPairing();
				await renderDialog(loan);
				await dialog.getByLabelText("Minimum Monthly Payment (USD)").fill("0");
				await dialog.getByLabelText("Monthly Escrow and Fees (USD)").fill("0");
				await choose("New Category…");

				await save();
				await expect
					.element(alert())
					.toMatchTextContent("enter a Target amount");
				await amount().fill("350");
				await save();
				await expect
					.element(alert())
					.toMatchTextContent("choose a Category Group");
				await dialog.getByLabelText("New Category Name").fill("Auto loan");
				await dialog.getByRole("combobox", { name: "Category Group" }).click();
				await page.getByRole("option", { name: "Debt" }).click();
				await save();

				await expect.poll(() => bodies).toHaveLength(1);
				expect(bodies[0].pairing).toEqual({
					newCategory: { groupId: "debt", name: "Auto loan" },
					targetAmount: 35_000,
				});
			});

			it("leaves an unchanged pairing out, and unpairs", async () => {
				const { bodies, current } = stubPairing();
				current.pairedCategoryId = "car-payment";
				await renderDialog(current);
				await expect
					.element(dialog.getByRole("combobox", { name: "Category" }))
					.toMatchTextContent("Car Payment");

				await save();
				await expect.poll(() => bodies).toHaveLength(1);
				expect(bodies[0]).not.toHaveProperty("pairing");

				await choose("Not paired");
				await save();
				await expect.poll(() => bodies).toHaveLength(2);
				expect(bodies[1].pairing).toBeNull();
			});

			it("masks amounts and locks pairing under Hide Amounts", async () => {
				stubPairing();
				await renderDialog(
					{ ...loan, pairedCategoryId: "car-payment" },
					vi.fn(),
					true,
				);

				await expect
					.element(dialog.getByRole("combobox", { name: "Category" }))
					.toBeDisabled();
				await expect.element(amount()).toBeDisabled();
				await expect.element(dialog).not.toMatchTextContent("$450.00");
			});

			it("isn't offered in Forecast Mode", async () => {
				stubPairing("forecast");
				await renderDialog(loan);

				await vi.waitFor(() =>
					expect(fetch).toHaveBeenCalledWith("/api/budgets"),
				);
				await expect
					.element(dialog.getByRole("group", { name: "Loan terms" }))
					.toBeVisible();
				await expect
					.element(dialog.getByRole("group", { name: "Paired Category" }))
					.not.toBeInTheDocument();
			});
		});

		it.each([true, false])(
			"turns auto-interest from %s to the opposite",
			async (autoInterestEnabled) => {
				const bodies = stubPatch();
				const onOpenChange = vi.fn();
				await renderDialog({ ...loan, autoInterestEnabled }, onOpenChange);
				const dialog = page.getByRole("dialog", { name: "Edit Account" });
				const toggle = dialog.getByRole("checkbox", {
					name: "Post interest automatically",
				});
				if (autoInterestEnabled) await expect.element(toggle).toBeChecked();
				else await expect.element(toggle).not.toBeChecked();

				await toggle.click();
				await dialog.getByRole("button", { name: "Save Changes" }).click();

				await expect.poll(() => onOpenChange.mock.calls.length).toBe(1);
				expect(bodies).toEqual([
					{
						name: "Car",
						autoInterestEnabled: !autoInterestEnabled,
						notes: null,
					},
				]);
			},
		);

		it("shows no auto-interest toggle for other accounts", async () => {
			await renderDialog(makeAccount({ type: "other_liability" }));
			const dialog = page.getByRole("dialog", { name: "Edit Account" });
			await expect.element(dialog.getByLabelText("Account Name")).toBeVisible();

			await expect
				.element(dialog.getByRole("checkbox"))
				.not.toBeInTheDocument();
		});

		it("masks and locks the minimum and escrow with Hide Amounts", async () => {
			const bodies = stubPatch();
			const onOpenChange = vi.fn();
			await renderDialog(loan, onOpenChange, true);
			const dialog = page.getByRole("dialog", { name: "Edit Account" });

			for (const label of [
				"Minimum Monthly Payment (USD)",
				"Monthly Escrow and Fees (USD)",
			]) {
				const field = dialog.getByLabelText(label);
				await expect.element(field).toHaveValue(AMOUNT_MASK);
				await expect.element(field).toBeDisabled();
			}
			await dialog.getByLabelText("Payment Due Day").fill("28");
			await dialog.getByRole("button", { name: "Save Changes" }).click();
			await expect.poll(() => onOpenChange.mock.calls.length).toBe(1);
			expect(bodies).toEqual([
				{ name: "Car", loanTerms: { paymentDueDay: 28 }, notes: null },
			]);
		});
	});
});

const CARD_TERMS = { aprBasisPoints: 1999, minimumPayment: 12_000 };

const card = (overrides: Partial<AccountSummary> = {}) =>
	makeAccount({
		id: "visa",
		budgetId: "household",
		name: "Visa",
		type: "credit_card",
		...overrides,
	}) as AccountSummary;

describe("EditAccountDialog card terms", () => {
	/** Renders the dialog and records each PATCH body. */
	async function openCard(account: AccountSummary, hideAmounts = false) {
		const patches: unknown[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (_url: string, init?: RequestInit) => {
				patches.push(JSON.parse(String(init?.body)));
				return Response.json(account);
			}),
		);
		await renderDialog(account, vi.fn(), hideAmounts);
		const dialog = page.getByRole("dialog", { name: "Edit Account" });
		return {
			patches,
			dialog,
			apr: dialog.getByLabelText("APR %"),
			minimum: dialog.getByLabelText("Minimum Monthly Payment (USD)"),
			save: () => dialog.getByRole("button", { name: "Save Changes" }).click(),
		};
	}

	it.each<[string, typeof CARD_TERMS | null, string, string, unknown]>([
		["adds", null, "19.99", "120", CARD_TERMS],
		[
			"changes",
			CARD_TERMS,
			"15",
			"120.00",
			{ aprBasisPoints: 1500, minimumPayment: 12_000 },
		],
		["clears", CARD_TERMS, "", "", null],
	])("%s a card's terms", async (_, saved, aprText, minimumText, expected) => {
		const { apr, minimum, save, patches } = await openCard(
			card({ cardTerms: saved }),
		);

		await apr.fill(aprText);
		await minimum.fill(minimumText);
		await save();

		await expect.poll(() => patches).toHaveLength(1);
		expect(patches[0]).toEqual({
			name: "Visa",
			notes: null,
			cardTerms: expected,
		});
	});

	it.each([
		["only an APR", "19.99", ""],
		["only a minimum payment", "", "120"],
	])("refuses %s", async (_, aprText, minimumText) => {
		const { apr, minimum, save, dialog, patches } = await openCard(card());

		await apr.fill(aprText);
		await minimum.fill(minimumText);
		await save();

		await expect
			.element(dialog.getByRole("alert"))
			.toMatchTextContent("Enter both");
		expect(patches).toEqual([]);
	});

	it("masks and locks the minimum payment under Hide Amounts", async () => {
		const { minimum, save, patches } = await openCard(
			card({ cardTerms: CARD_TERMS }),
			true,
		);

		await expect.element(minimum).toBeDisabled();
		await expect.element(minimum).toHaveValue(AMOUNT_MASK);
		await save();

		await expect.poll(() => patches).toHaveLength(1);
		expect(patches[0]).toEqual({ name: "Visa", notes: null });
	});

	it.each<[string, Partial<AccountSummary>]>([
		["a checking account", { type: "checking" }],
		["an off-budget card", { onBudget: false }],
	])("offers no card terms on %s", async (_, overrides) => {
		const { dialog, apr } = await openCard(card(overrides));

		await expect.element(dialog).toBeVisible();
		await expect.element(apr).not.toBeInTheDocument();
	});
});
