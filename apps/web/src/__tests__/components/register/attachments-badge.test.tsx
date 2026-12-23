import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { TagSummary } from "@/lib/contracts/ledger";
import {
	makeAttachment,
	makeTransaction,
	renderRegister,
	stubRegisterApi,
} from "./register-harness";

const work: TagSummary = {
	id: "tag-work",
	name: "Work",
	color: "teal",
	isArchived: false,
	budgetId: "budget-1",
	sortOrder: 0,
	usageCount: 0,
	usage: { transactions: 0, splits: 0, scheduledTransactions: 0, total: 0 },
};
const workRef = {
	id: work.id,
	name: work.name,
	color: work.color,
	isArchived: false,
};

const none = makeTransaction({ id: "tx-none", payeeName: "Bakery" });
const one = makeTransaction({ id: "tx-one", payeeName: "Hardware Store" });
const three = makeTransaction({
	id: "tx-three",
	payeeName: "Insurance",
	tags: [workRef],
});
const tagged = makeTransaction({
	id: "tx-tagged",
	payeeName: "Cafe",
	tags: [workRef],
});

const files = (transactionId: string, count: number) =>
	Array.from({ length: count }, (_, n) =>
		makeAttachment({
			id: `${transactionId}-att-${n}`,
			transactionId,
			filename: `file-${n}.png`,
		}),
	);

const badge = (transactionId: string) =>
	page.getByTestId(`attachments-badge-${transactionId}`);

const paperclips = (transactionId: string) =>
	page
		.getByTestId(`transaction-row-${transactionId}`)
		.element()
		.querySelectorAll(".lucide-paperclip");

function fetchedUrls() {
	return vi
		.mocked(fetch)
		.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`);
}

describe("Register Attachment badge and Has Attachments filter", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("shows a bare paperclip for one Attachment, the count for three, and nothing for none", async () => {
		stubRegisterApi("editor", [none, one, three], {
			attachments: {
				"tx-one": files("tx-one", 1),
				"tx-three": files("tx-three", 3),
			},
		});
		renderRegister();

		await expect.element(badge("tx-one")).toBeVisible();
		await expect.element(badge("tx-one")).toHaveTextContent("");
		await expect
			.element(badge("tx-one"))
			.toHaveAccessibleName("1 attachment for Hardware Store");
		await expect.element(badge("tx-three")).toHaveTextContent("3");
		await expect
			.element(badge("tx-three"))
			.toHaveAccessibleName("3 attachments for Insurance");
		await expect.element(badge("tx-none")).not.toBeInTheDocument();
	});

	it("draws a paperclip only on rows that have Attachments, and offers every row an add action", async () => {
		stubRegisterApi("editor", [none, one, three], {
			attachments: {
				"tx-one": files("tx-one", 1),
				"tx-three": files("tx-three", 3),
			},
		});
		renderRegister();
		await expect.element(badge("tx-one")).toBeVisible();

		expect(paperclips("tx-none")).toHaveLength(0);
		expect(paperclips("tx-one")).toHaveLength(1);
		expect(paperclips("tx-three")).toHaveLength(1);
		for (const payee of ["Bakery", "Hardware Store", "Insurance"]) {
			await expect
				.element(
					page.getByRole("button", { name: `Add attachment for ${payee}` }),
				)
				.toBeVisible();
		}
	});

	it("gives a Viewer no add action, so a row with no Attachments has no Attachment control", async () => {
		stubRegisterApi("viewer", [none, one], {
			attachments: { "tx-one": files("tx-one", 1) },
		});
		renderRegister();
		await expect.element(badge("tx-one")).toBeVisible();

		await expect
			.element(page.getByRole("button", { name: /^Add attachment for / }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: /attachments? for Bakery$/i }))
			.not.toBeInTheDocument();
		expect(paperclips("tx-none")).toHaveLength(0);
	});

	it("opens the Attachments panel from the badge", async () => {
		stubRegisterApi("viewer", [one], {
			attachments: { "tx-one": files("tx-one", 1) },
		});
		renderRegister();

		await badge("tx-one").click();
		const panel = page.getByRole("dialog", { name: "Attachments" });
		await expect.element(panel.getByText("file-0.png")).toBeVisible();
	});

	it("loads every count with the rows, with no request per row", async () => {
		const { transactionListRequests } = stubRegisterApi(
			"editor",
			[none, one, three, tagged],
			{ attachments: { "tx-one": files("tx-one", 1) } },
		);
		renderRegister();
		await expect.element(badge("tx-one")).toBeVisible();

		expect(transactionListRequests).toHaveLength(1);
		expect(
			fetchedUrls().filter((request) => request.includes("/attachments")),
		).toEqual([]);
	});

	it("combines Has Attachments with a Tag filter, and drops a row once its last Attachment is deleted", async () => {
		const { transactionListRequests } = stubRegisterApi(
			"editor",
			[none, one, three, tagged],
			{
				tags: [work],
				attachments: {
					"tx-one": files("tx-one", 1),
					"tx-three": files("tx-three", 1),
				},
			},
		);
		renderRegister();
		await expect.element(page.getByText("Cafe")).toBeVisible();

		const toggle = page.getByRole("button", { name: "Has Attachments" });
		await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
		await toggle.click();
		await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
		await expect.element(page.getByText("Cafe")).not.toBeInTheDocument();
		await expect.element(page.getByText("Bakery")).not.toBeInTheDocument();
		await expect.element(page.getByText("Hardware Store")).toBeVisible();
		await expect.element(page.getByText("Insurance")).toBeVisible();

		await page.getByLabelText("Filter by tags").click();
		await page
			.getByRole("listbox", { name: "Filter by tags options" })
			.getByRole("option", { name: "Work" })
			.click();
		await userEvent.keyboard("{Escape}");

		await expect.element(page.getByText("Insurance")).toBeVisible();
		await expect
			.element(page.getByText("Hardware Store"))
			.not.toBeInTheDocument();
		await expect.element(page.getByText("Cafe")).not.toBeInTheDocument();
		expect(transactionListRequests.at(-1)).toContain("hasAttachments=true");
		expect(transactionListRequests.at(-1)).toContain("tagIds=tag-work");

		await badge("tx-three").click();
		const panel = page.getByRole("dialog", { name: "Attachments" });
		await panel.getByRole("button", { name: "Delete file-0.png" }).click();
		await page
			.getByRole("dialog", { name: "Delete file-0.png?" })
			.getByRole("button", { name: "Delete" })
			.click();
		await expect.element(panel.getByText("No attachments yet.")).toBeVisible();
		await userEvent.keyboard("{Escape}");

		await expect.element(badge("tx-three")).not.toBeInTheDocument();
		await expect.element(page.getByText("Insurance")).not.toBeInTheDocument();
		await expect
			.element(page.getByText("No transactions match", { exact: false }))
			.toBeVisible();
	});

	it("keeps the selection of rows still shown when another selected row leaves the filtered view", async () => {
		stubRegisterApi("editor", [one, three], {
			attachments: {
				"tx-one": files("tx-one", 1),
				"tx-three": files("tx-three", 1),
			},
		});
		renderRegister();
		await page.getByRole("button", { name: "Has Attachments" }).click();
		await page
			.getByRole("checkbox", { name: "Select transaction Hardware Store" })
			.click();
		await page
			.getByRole("checkbox", { name: "Select transaction Insurance" })
			.click();
		await expect.element(page.getByText("2 selected")).toBeVisible();

		await badge("tx-three").click();
		const panel = page.getByRole("dialog", { name: "Attachments" });
		await panel.getByRole("button", { name: "Delete file-0.png" }).click();
		await page
			.getByRole("dialog", { name: "Delete file-0.png?" })
			.getByRole("button", { name: "Delete" })
			.click();
		await expect.element(panel.getByText("No attachments yet.")).toBeVisible();
		await userEvent.keyboard("{Escape}");

		await expect.element(page.getByText("Insurance")).not.toBeInTheDocument();
		await expect.element(page.getByText("1 selected")).toBeVisible();
		await expect
			.element(
				page.getByRole("checkbox", {
					name: "Select transaction Hardware Store",
				}),
			)
			.toBeChecked();
	});

	it("updates the badge after an upload without reloading the page", async () => {
		stubRegisterApi("editor", [one]);
		renderRegister();
		await expect.element(badge("tx-one")).not.toBeInTheDocument();

		await page
			.getByRole("button", { name: "Add attachment for Hardware Store" })
			.click();
		const panel = page.getByRole("dialog", { name: "Attachments" });
		await userEvent.upload(panel.getByLabelText("Choose files to attach"), [
			new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "a.png", {
				type: "image/png",
			}),
		]);
		await expect.element(panel.getByText("a.png")).toBeVisible();
		await expect.element(badge("tx-one")).toBeVisible();
		await expect.element(badge("tx-one")).toHaveTextContent("");

		await userEvent.upload(panel.getByLabelText("Choose files to attach"), [
			new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "b.png", {
				type: "image/png",
			}),
		]);
		await expect.element(badge("tx-one")).toHaveTextContent("2");
	});
});
