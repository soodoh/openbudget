import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { PayeeListItem } from "@/lib/contracts/ledger";
import {
	makePayee,
	payeeCounts,
	payeesUrl,
	renderPayeesSettings,
	stubPayeesApi,
} from "./payees-settings-harness";

function payee(
	id: string,
	name: string,
	uses: number,
	isSystem = false,
): PayeeListItem {
	return makePayee({
		id,
		name,
		isSystem,
		references: payeeCounts({ transactions: uses }),
	});
}

const starbucksRaw = payee("p-sb-raw", "STARBUCKS #1234", 5);
const starbucks = payee("p-sb", "Starbucks", 2);
const acmeInc = payee("p-acme-inc", "Acme Inc.", 1);
const acme = payee("p-acme", "ACME", 4);
const landlord = payee("p-landlord", "Landlord", 1);
const target = payee("p-target", "Target", 1);
const targetedAds = payee("p-targeted", "Targeted Ads", 1);

const payeeList = () => page.getByRole("list", { name: "Payees" });
const banner = () =>
	page.getByRole("region", { name: "Duplicate suggestions" });
const drawer = () => page.getByRole("dialog", { name: "Possible duplicates" });
const group = (name: string) => drawer().getByRole("group", { name });

afterEach(() => vi.unstubAllGlobals());

it("shows no banner when no payees share a stem", async () => {
	stubPayeesApi([landlord, target, targetedAds]);
	await renderPayeesSettings("owner");

	await expect.element(payeeList()).toMatchTextContent("Targeted Ads");
	await expect.element(banner()).not.toBeInTheDocument();
});

it.each(["owner", "editor"] as const)(
	"lets %s merge each suggested group until the banner clears",
	async (role) => {
		const { mutations } = stubPayeesApi([
			landlord,
			starbucksRaw,
			acmeInc,
			starbucks,
			acme,
		]);
		await renderPayeesSettings(role);

		await expect
			.element(banner())
			.toMatchTextContent("2 groups of possible duplicate payees");
		await banner().getByRole("button", { name: "Review" }).click();

		const starbucksGroup = group("Starbucks, STARBUCKS #1234");
		await expect.element(group("ACME, Acme Inc.")).toBeVisible();
		// The most-used payee is suggested as the name to keep.
		await expect
			.element(starbucksGroup.getByRole("radio", { name: /STARBUCKS #1234/ }))
			.toBeChecked();
		await starbucksGroup.getByRole("radio", { name: /^Starbucks/ }).click();
		await starbucksGroup.getByRole("button", { name: "Merge" }).click();

		expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/merge`, "POST", {
			survivorId: starbucks.id,
			sourceIds: [starbucksRaw.id],
		});
		await expect.element(starbucksGroup).not.toBeInTheDocument();
		await drawer().getByRole("button", { name: "Close" }).click();
		await expect
			.element(banner())
			.toMatchTextContent("1 group of possible duplicate payees");
		await expect
			.element(payeeList().getByRole("button", { name: "STARBUCKS #1234" }))
			.not.toBeInTheDocument();

		await banner().getByRole("button", { name: "Review" }).click();
		await group("ACME, Acme Inc.")
			.getByRole("button", { name: "Merge" })
			.click();

		expect(mutations).toHaveBeenLastCalledWith(`${payeesUrl}/merge`, "POST", {
			survivorId: acme.id,
			sourceIds: [acmeInc.id],
		});
		await expect.element(banner()).not.toBeInTheDocument();
		await expect.element(drawer()).not.toBeInTheDocument();
		await expect.element(payeeList()).toMatchTextContent("Starbucks");
		await expect.element(payeeList()).not.toMatchTextContent("Acme Inc.");
	},
);

it("only offers the system payee as the name to keep", async () => {
	const opening = payee("p-opening", "Starting Balance", 1, true);
	const copy = payee("p-opening-2", "STARTING BALANCE 2", 3);
	const { mutations } = stubPayeesApi([copy, opening]);
	await renderPayeesSettings("owner");

	await banner().getByRole("button", { name: "Review" }).click();
	const systemGroup = group("Starting Balance, STARTING BALANCE 2");
	await expect
		.element(systemGroup.getByRole("radio", { name: /^Starting Balance/ }))
		.toBeChecked();
	await expect
		.element(systemGroup.getByRole("radio", { name: /STARTING BALANCE 2/ }))
		.toBeDisabled();
	await systemGroup.getByRole("button", { name: "Merge" }).click();

	expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/merge`, "POST", {
		survivorId: opening.id,
		sourceIds: [copy.id],
	});
	await expect.element(banner()).not.toBeInTheDocument();
});

it("shows Viewers the suggestions without a Merge action", async () => {
	const { mutations } = stubPayeesApi([starbucksRaw, starbucks, landlord]);
	await renderPayeesSettings("viewer");

	await banner().getByRole("button", { name: "Review" }).click();
	const starbucksGroup = group("Starbucks, STARBUCKS #1234");
	await expect.element(starbucksGroup).toMatchTextContent("5 uses");
	expect(starbucksGroup.getByRole("radio").elements()).toHaveLength(0);
	expect(
		drawer().getByRole("button", { name: "Merge" }).elements(),
	).toHaveLength(0);
	expect(mutations).not.toHaveBeenCalled();
});
