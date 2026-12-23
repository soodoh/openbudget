import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { makeAccount } from "../../account-fixture";
import {
	registerApi as api,
	makeAttachment,
	makeTransaction,
	registerBudgetId,
	renderRegister,
	stubRegisterApi,
} from "./register-harness";

const tx = makeTransaction({
	id: "tx-1",
	payeeName: "Hardware Store",
	amount: -4200,
});

const PNG_BYTES = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n");

const png = () => new File([PNG_BYTES], "receipt.png", { type: "image/png" });
const pdf = () =>
	new File([PDF_BYTES], "invoice.pdf", { type: "application/pdf" });

const addButton = () =>
	page.getByRole("button", { name: "Add attachment for Hardware Store" });

async function openPanel(trigger = addButton()) {
	await trigger.click();
	return page.getByRole("dialog", { name: "Attachments" });
}

describe("Register Attachments panel", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("lets an Editor upload a PNG and a PDF, preview the PNG, open the PDF and delete one after confirming", async () => {
		const { attachmentUploads, attachmentDeletes } = stubRegisterApi("editor", [
			tx,
		]);
		renderRegister();
		const panel = await openPanel();
		await expect.element(panel.getByText("No attachments yet.")).toBeVisible();

		const input = panel.getByLabelText("Choose files to attach");
		await expect
			.element(input)
			.toHaveAttribute("accept", "image/*,application/pdf");
		await userEvent.upload(input, [png(), pdf()]);

		await expect.element(panel.getByText("receipt.png")).toBeVisible();
		await expect.element(panel.getByText("invoice.pdf")).toBeVisible();
		expect(attachmentUploads.map((file) => file.name)).toEqual([
			"receipt.png",
			"invoice.pdf",
		]);
		await expect
			.element(
				panel.getByTestId("attachment-att-receipt.png").getByText("8 bytes"),
			)
			.toBeVisible();

		await panel.getByRole("button", { name: "Preview receipt.png" }).click();
		const lightbox = page.getByRole("dialog", { name: "receipt.png" });
		await expect
			.element(lightbox.getByRole("img", { name: "receipt.png" }))
			.toHaveAttribute("src", `${api}/attachments/att-receipt.png`);
		await userEvent.keyboard("{Escape}");

		await expect
			.element(panel.getByRole("link", { name: "Download invoice.pdf" }))
			.toHaveAttribute("href", `${api}/attachments/att-invoice.pdf`);
		const tab = { location: { href: "" }, close: vi.fn() };
		const open = vi
			.spyOn(window, "open")
			.mockImplementation(() => tab as unknown as Window);
		await panel.getByRole("button", { name: "Open invoice.pdf" }).click();
		await vi.waitFor(() => expect(tab.location.href).toMatch(/^blob:/));
		expect(open).toHaveBeenCalledOnce();
		open.mockRestore();

		await panel.getByRole("button", { name: "Delete receipt.png" }).click();
		const confirm = page.getByRole("dialog", {
			name: "Delete receipt.png?",
		});
		await confirm.getByRole("button", { name: "Cancel" }).click();
		expect(attachmentDeletes).toEqual([]);
		await panel.getByRole("button", { name: "Delete receipt.png" }).click();
		await confirm.getByRole("button", { name: "Delete" }).click();
		await expect
			.element(panel.getByText("receipt.png"))
			.not.toBeInTheDocument();
		await expect.element(panel.getByText("invoice.pdf")).toBeVisible();
		expect(attachmentDeletes).toEqual(["att-receipt.png"]);
	});
	it("shows a Viewer the list, preview and download, but no upload zone or delete", async () => {
		stubRegisterApi("viewer", [tx], {
			attachments: {
				"tx-1": [
					makeAttachment({ id: "att-1", filename: "receipt.png" }),
					makeAttachment({
						id: "att-2",
						filename: "invoice.pdf",
						mimeType: "application/pdf",
						sizeBytes: 3 * 1024 * 1024,
					}),
				],
			},
		});
		renderRegister();
		const badge = page.getByRole("button", {
			name: "2 attachments for Hardware Store",
		});
		await expect.element(badge).toBeVisible();
		await expect.element(addButton()).not.toBeInTheDocument();
		const panel = await openPanel(badge);

		await expect.element(panel.getByText("receipt.png")).toBeVisible();
		await expect.element(panel.getByText("2 KiB")).toBeVisible();
		await expect.element(panel.getByText("3 MiB")).toBeVisible();
		await expect
			.element(panel.getByRole("button", { name: "Preview receipt.png" }))
			.toBeVisible();
		await expect
			.element(panel.getByRole("button", { name: "Open invoice.pdf" }))
			.toBeVisible();
		await expect
			.element(panel.getByRole("link", { name: "Download receipt.png" }))
			.toBeVisible();
		await expect
			.element(panel.getByLabelText("Choose files to attach"))
			.not.toBeInTheDocument();
		await expect
			.element(panel.getByText("Drag and drop", { exact: false }))
			.not.toBeInTheDocument();
		await expect
			.element(panel.getByRole("button", { name: /^Delete / }))
			.not.toBeInTheDocument();
	});

	it("lets an Editor add an Attachment to a row on a closed account", async () => {
		const { attachmentUploads } = stubRegisterApi("editor", [tx], {
			accounts: [
				makeAccount({
					id: tx.accountId,
					budgetId: registerBudgetId,
					name: "Checking",
					type: "checking",
					closed: true,
				}),
			],
		});
		renderRegister();
		const panel = await openPanel();

		await userEvent.upload(panel.getByLabelText("Choose files to attach"), [
			png(),
		]);
		await expect.element(panel.getByText("receipt.png")).toBeVisible();
		expect(attachmentUploads.map((file) => file.name)).toEqual(["receipt.png"]);
	});

	it.each([
		{
			title: "a disallowed file type",
			status: 415,
			error:
				"Unsupported file type: upload a JPEG, PNG, WebP, HEIC or PDF file.",
		},
		{
			title: "an oversized file",
			status: 413,
			error: "Attachments can be at most 10 MiB.",
		},
		{
			title: "a sixth file on the transaction",
			status: 409,
			error: "A transaction can have at most 5 attachments.",
		},
	])(
		"shows the API's error inline for $title and adds nothing",
		async ({ status, error }) => {
			const existing = makeAttachment({ id: "att-1", filename: "kept.png" });
			stubRegisterApi("editor", [tx], {
				attachments: { "tx-1": [existing] },
				uploadAttachment: () => ({ status, error }),
			});
			renderRegister();
			const panel = await openPanel();
			await expect.element(panel.getByText("kept.png")).toBeVisible();

			await userEvent.upload(panel.getByLabelText("Choose files to attach"), [
				new File(["<html>"], "page.jpg", { type: "image/jpeg" }),
			]);

			await expect
				.element(panel.getByTestId("attachments-errors"))
				.toMatchTextContent(`page.jpg: ${error}`);
			await expect.element(panel.getByTestId("attachment-att-1")).toBeVisible();
			await expect
				.element(panel.getByTestId("attachment-att-page.jpg"))
				.not.toBeInTheDocument();
			expect(
				panel.element().querySelectorAll('[data-testid^="attachment-att-"]'),
			).toHaveLength(1);
		},
	);

	it("uploads files dropped on the zone and keeps going after one is rejected", async () => {
		const { attachmentUploads } = stubRegisterApi("editor", [tx], {
			uploadAttachment: (file) =>
				file.type === "image/gif"
					? { status: 415, error: "Unsupported file type." }
					: makeAttachment({
							id: `att-${file.name}`,
							filename: file.name,
							mimeType: "image/png",
							sizeBytes: file.size,
						}),
		});
		renderRegister();
		const panel = await openPanel();

		const transfer = new DataTransfer();
		transfer.items.add(new File(["GIF89a"], "anim.gif", { type: "image/gif" }));
		transfer.items.add(png());
		panel
			.getByTestId("attachments-dropzone")
			.element()
			.dispatchEvent(
				new DragEvent("drop", {
					dataTransfer: transfer,
					bubbles: true,
					cancelable: true,
				}),
			);

		await expect.element(panel.getByText("receipt.png")).toBeVisible();
		await expect
			.element(panel.getByTestId("attachments-errors"))
			.toMatchTextContent("anim.gif: Unsupported file type.");
		expect(attachmentUploads.map((file) => file.name)).toEqual([
			"anim.gif",
			"receipt.png",
		]);
	});

	it("fits the panel to a mobile viewport", async () => {
		stubRegisterApi("editor", [tx], {
			attachments: {
				"tx-1": [
					makeAttachment({
						id: "att-1",
						filename: `${"a-very-long-receipt-name-".repeat(6)}.png`,
					}),
				],
			},
		});
		const original = { width: window.innerWidth, height: window.innerHeight };
		await page.viewport(375, 700);
		try {
			renderRegister();
			const panel = await openPanel();
			await expect.element(panel.getByTestId("attachment-att-1")).toBeVisible();
			const sheet = panel.element() as HTMLElement;
			expect(sheet.getBoundingClientRect().width).toBeLessThanOrEqual(375);
			expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
			await expect
				.element(panel.getByRole("button", { name: "Choose files" }))
				.toBeVisible();
		} finally {
			await page.viewport(original.width, original.height);
		}
	});
	it("tells the user when the browser blocks the new tab for a PDF", async () => {
		stubRegisterApi("editor", [tx], {
			attachments: {
				"tx-1": [
					makeAttachment({
						id: "att-2",
						filename: "invoice.pdf",
						mimeType: "application/pdf",
					}),
				],
			},
		});
		renderRegister();
		const panel = await openPanel();
		const open = vi.spyOn(window, "open").mockImplementation(() => null);
		try {
			await panel.getByRole("button", { name: "Open invoice.pdf" }).click();
			await expect
				.element(panel.getByTestId("attachments-errors"))
				.toMatchTextContent("your browser blocked the new tab");
		} finally {
			open.mockRestore();
		}
	});

	it("previews JPEG, PNG and WebP, but offers Open for HEIC, which most browsers cannot draw", async () => {
		stubRegisterApi("editor", [tx], {
			attachments: {
				"tx-1": [
					makeAttachment({
						id: "att-jpeg",
						filename: "a.jpg",
						mimeType: "image/jpeg",
					}),
					makeAttachment({
						id: "att-png",
						filename: "b.png",
						mimeType: "image/png",
					}),
					makeAttachment({
						id: "att-webp",
						filename: "c.webp",
						mimeType: "image/webp",
					}),
					makeAttachment({
						id: "att-heic",
						filename: "IMG_0001.heic",
						mimeType: "image/heic",
					}),
				],
			},
		});
		renderRegister();
		const panel = await openPanel();

		for (const name of ["a.jpg", "b.png", "c.webp"]) {
			await expect
				.element(panel.getByRole("button", { name: `Preview ${name}` }))
				.toBeVisible();
			await expect
				.element(panel.getByRole("button", { name: `Open ${name}` }))
				.not.toBeInTheDocument();
		}
		await expect
			.element(panel.getByRole("button", { name: "Open IMG_0001.heic" }))
			.toBeVisible();
		await expect
			.element(panel.getByRole("button", { name: "Preview IMG_0001.heic" }))
			.not.toBeInTheDocument();
		await expect
			.element(panel.getByRole("link", { name: "Download IMG_0001.heic" }))
			.toBeVisible();

		const tab = { location: { href: "" }, close: vi.fn() };
		const open = vi
			.spyOn(window, "open")
			.mockImplementation(() => tab as unknown as Window);
		try {
			await panel.getByRole("button", { name: "Open IMG_0001.heic" }).click();
			await vi.waitFor(() => expect(tab.location.href).toMatch(/^blob:/));
			expect(tab.close).not.toHaveBeenCalled();
		} finally {
			open.mockRestore();
		}
	});

	it.each([
		{
			name: "shows the server's error",
			failure: { status: 404, body: { error: "Attachment file not found" } },
			message: "invoice.pdf: Attachment file not found",
		},
		{
			name: "falls back to the status when the body is not JSON",
			failure: { status: 502, body: "Bad Gateway" },
			message: "invoice.pdf: could not open the file (502).",
		},
		{
			name: "falls back to the status when there is no body",
			failure: { status: 500 },
			message: "invoice.pdf: could not open the file (500).",
		},
		{
			name: "falls back to the status when error is not a string",
			failure: { status: 400, body: { error: { code: 7 } } },
			message: "invoice.pdf: could not open the file (400).",
		},
	])(
		"when Open fails, $name and closes the pre-opened tab",
		async ({ failure, message }) => {
			stubRegisterApi("editor", [tx], {
				attachments: {
					"tx-1": [
						makeAttachment({
							id: "att-pdf",
							filename: "invoice.pdf",
							mimeType: "application/pdf",
						}),
					],
				},
				failAttachmentFile: () => failure,
			});
			renderRegister();
			const panel = await openPanel();
			const tab = { location: { href: "" }, close: vi.fn() };
			const open = vi
				.spyOn(window, "open")
				.mockImplementation(() => tab as unknown as Window);
			try {
				await panel.getByRole("button", { name: "Open invoice.pdf" }).click();
				await expect
					.element(panel.getByTestId("attachments-errors"))
					.toMatchTextContent(message);
				expect(tab.close).toHaveBeenCalledOnce();
				expect(tab.location.href).toBe("");
			} finally {
				open.mockRestore();
			}
		},
	);
});
