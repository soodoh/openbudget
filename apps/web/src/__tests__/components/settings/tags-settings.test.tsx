import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { TagsSettings } from "@/components/settings/tags-settings";
import type { BudgetRole } from "@/lib/contracts/common";
import type { TagSummary } from "@/lib/contracts/ledger";

const budgetId = "budget-1";
const tagsUrl = `/api/budgets/${budgetId}/tags`;

function makeTag(overrides: Partial<TagSummary> = {}): TagSummary {
	const usageCount = overrides.usageCount ?? 0;
	return {
		id: "tag-1",
		budgetId,
		name: "Tax",
		color: "purple",
		isArchived: false,
		sortOrder: 0,
		usageCount,
		usage: {
			transactions: usageCount,
			splits: 0,
			scheduledTransactions: 0,
			total: usageCount,
		},
		...overrides,
	};
}

async function renderTagsSettings(role: BudgetRole) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await render(
		<QueryClientProvider client={client}>
			<TagsSettings budgetId={budgetId} role={role} />
		</QueryClientProvider>,
	);
	return { client };
}

afterEach(() => vi.unstubAllGlobals());

it.each(["owner", "editor"] as const)(
	"lets %s create, rename, recolor, reorder, archive/unarchive, and delete tags with a usage-count confirmation prompt",
	async (role) => {
		let tags: TagSummary[] = [
			makeTag({
				id: "tag-tax",
				name: "Tax",
				color: "purple",
				sortOrder: 0,
				usageCount: 4,
			}),
			makeTag({
				id: "tag-reimburse",
				name: "Reimburse",
				color: "blue",
				sortOrder: 1,
				usageCount: 0,
			}),
		];
		const mutations = vi.fn();

		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				const method = init?.method ?? "GET";
				if (method === "GET" && url === tagsUrl) {
					return Response.json(tags);
				}
				const body = init?.body ? JSON.parse(String(init.body)) : undefined;
				mutations(url, method, body);

				if (method === "POST" && url === tagsUrl) {
					if (
						tags.some(
							(t) =>
								t.name.toLocaleLowerCase() ===
								String(body.name).trim().toLocaleLowerCase(),
						)
					) {
						return Response.json(
							{ error: "A tag with this name already exists" },
							{ status: 409 },
						);
					}
					const created = makeTag({
						id: "tag-vacation",
						name: String(body.name).trim(),
						color: body.color ?? "slate",
						sortOrder: tags.length,
						usageCount: 0,
					});
					tags = [...tags, created];
					return Response.json(created, { status: 201 });
				}

				if (method === "PUT" && url === `${tagsUrl}/reorder`) {
					const order = body.orderedIds as string[];
					const byId = new Map(tags.map((t) => [t.id, t]));
					tags = order
						.map((id, sortOrder) => {
							const item = byId.get(id);
							return item ? { ...item, sortOrder } : null;
						})
						.filter((item): item is TagSummary => item !== null);
					return Response.json(tags);
				}

				if (method === "PATCH" && url.startsWith(`${tagsUrl}/`)) {
					const id = url.slice(`${tagsUrl}/`.length);
					let updated: TagSummary | undefined;
					tags = tags.map((t) => {
						if (t.id !== id) return t;
						const nextTag: TagSummary = { ...t, ...body };
						updated = nextTag;
						return nextTag;
					});
					return Response.json(updated);
				}

				if (method === "DELETE" && url.startsWith(`${tagsUrl}/`)) {
					const id = url.slice(`${tagsUrl}/`.length);
					const removed = tags.find((t) => t.id === id);
					tags = tags.filter((t) => t.id !== id);
					return Response.json({
						ok: true,
						deletedTagId: id,
						removedUsageCount: removed?.usageCount ?? 0,
					});
				}

				throw new Error(`Unexpected request ${method} ${url}`);
			}),
		);

		await renderTagsSettings(role);

		await expect.element(page.getByText("Tax")).toBeVisible();
		await expect.element(page.getByText("4 uses")).toBeVisible();
		await expect.element(page.getByText("Reimburse")).toBeVisible();
		await expect.element(page.getByText("0 uses")).toBeVisible();

		// Duplicate name shows server error alert
		await page.getByLabelText("Tag Name").fill("tax");
		await page.getByRole("button", { name: "Add Tag" }).click();
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("A tag with this name already exists");

		// Create new tag with explicit color
		await page.getByLabelText("Tag Name").fill("Vacation");
		await page.getByRole("combobox", { name: "Color", exact: true }).click();
		await page.getByRole("option", { name: "Green" }).click();
		await page.getByRole("button", { name: "Add Tag" }).click();
		await expect.element(page.getByText("Vacation")).toBeVisible();

		// Reorder: move Reimburse up above Tax
		await page.getByRole("button", { name: "Move Reimburse up" }).click();
		expect(mutations).toHaveBeenCalledWith(`${tagsUrl}/reorder`, "PUT", {
			orderedIds: ["tag-reimburse", "tag-tax", "tag-vacation"],
		});

		// Rename & recolor Vacation
		await page.getByRole("button", { name: "Edit Vacation" }).click();
		await page.getByLabelText("Edit name for Vacation").fill("Trip 2026");
		await page
			.getByRole("combobox", { name: "Edit color for Vacation" })
			.click();
		await page.getByRole("option", { name: "Pink" }).click();
		await page.getByRole("button", { name: "Save" }).click();
		await expect.element(page.getByText("Trip 2026")).toBeVisible();

		// Archive and then unarchive Reimburse
		await page.getByRole("button", { name: "Archive Reimburse" }).click();
		await expect.element(page.getByText("Archived")).toBeVisible();
		await page.getByRole("button", { name: "Unarchive Reimburse" }).click();
		await expect
			.element(page.getByRole("button", { name: "Archive Reimburse" }))
			.toBeVisible();

		// Delete Tax via confirmation dialog displaying usage count (4 uses)
		await page.getByRole("button", { name: "Delete Tax" }).click();
		const dialog = page.getByRole("dialog");
		await expect.element(dialog.getByText(/Delete tag "Tax"\?/)).toBeVisible();
		await expect.element(dialog.getByText(/used on 4 items/i)).toBeVisible();
		await dialog.getByRole("button", { name: "Delete Tag" }).click();
		await expect.element(page.getByText("Tax")).not.toBeInTheDocument();

		expect(mutations).toHaveBeenCalledWith(tagsUrl, "POST", {
			name: "Vacation",
			color: "green",
		});
		expect(mutations).toHaveBeenCalledWith(`${tagsUrl}/tag-vacation`, "PATCH", {
			name: "Trip 2026",
			color: "pink",
		});
		expect(mutations).toHaveBeenCalledWith(
			`${tagsUrl}/tag-reimburse`,
			"PATCH",
			{ isArchived: true },
		);
		expect(mutations).toHaveBeenCalledWith(
			`${tagsUrl}/tag-reimburse`,
			"PATCH",
			{ isArchived: false },
		);
		expect(mutations).toHaveBeenCalledWith(
			`${tagsUrl}/tag-tax`,
			"DELETE",
			undefined,
		);
	},
);

it("renders strictly read-only for Viewer members", async () => {
	const tags: TagSummary[] = [
		makeTag({
			id: "tag-tax",
			name: "Tax",
			color: "purple",
			sortOrder: 0,
			usageCount: 2,
		}),
		makeTag({
			id: "tag-old",
			name: "Legacy",
			color: "slate",
			isArchived: true,
			sortOrder: 1,
			usageCount: 1,
		}),
	];

	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url === tagsUrl) return Response.json(tags);
			throw new Error(`Unexpected request ${url}`);
		}),
	);

	await renderTagsSettings("viewer");

	await expect
		.element(page.getByText(/Viewers have read-only access to tags/i))
		.toBeVisible();
	await expect.element(page.getByText("Tax")).toBeVisible();
	await expect.element(page.getByText("2 uses")).toBeVisible();
	await expect.element(page.getByText("Legacy")).toBeVisible();
	await expect.element(page.getByText("1 use")).toBeVisible();
	await expect.element(page.getByText("Archived")).toBeVisible();

	await expect.element(page.getByLabelText("Tag Name")).not.toBeInTheDocument();
	await expect
		.element(
			page.getByRole("button", {
				name: /Add Tag|Edit|Move|Archive|Unarchive|Delete/,
			}),
		)
		.not.toBeInTheDocument();
});
