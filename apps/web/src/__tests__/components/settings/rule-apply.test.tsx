import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
	makeRule,
	renderRulesSettings,
	rulesUrl,
	stubRulesApi,
} from "./rules-settings-harness";

const dining = makeRule({
	id: "r-dining",
	name: "Chipotle is Dining",
	conditions: [
		{
			field: "payee",
			enabled: true,
			operator: "is",
			payeeIds: ["p-blue-bottle"],
		},
	],
	actions: {
		classification: { type: "setCategory", categoryId: "c-coffee" },
		addTagIds: [],
		removeTagIds: [],
	},
});
const other = makeRule({ id: "r-other", name: "Other rule" });

/** The worked example's counts: (a) open, (b) reconciled, (c) split. */
const workedExample = ({ ruleId }: { ruleId: string | null }) => ({
	ruleId,
	willUpdate: 1,
	reconciledMatched: 1,
	alreadySplitGuarded: 1,
	previewVersion: `v-${ruleId ?? "all"}`,
});

afterEach(() => {
	vi.unstubAllGlobals();
});

const dialog = () => page.getByRole("dialog");
it("previews a rule's counts and applies it without reconciled rows", async () => {
	const { mutations } = stubRulesApi(
		[dining, other],
		{},
		{
			applyPreview: workedExample,
			apply: () => ({
				batchId: "batch-1",
				updatedCount: 1,
				expiresAt: "2026-03-02T00:00:00.000Z",
			}),
		},
	);
	await renderRulesSettings("editor");

	await userEvent.click(
		page.getByRole("button", { name: "Apply Chipotle is Dining" }),
	);

	await expect
		.element(dialog().getByLabelText("Will update"))
		.toHaveTextContent("1");
	await expect
		.element(dialog().getByLabelText("Reconciled matched"))
		.toHaveTextContent("1");
	await expect
		.element(dialog().getByLabelText("Already-split guarded"))
		.toHaveTextContent("1");
	expect(mutations).toHaveBeenCalledWith(`${rulesUrl}/apply-preview`, "POST", {
		ruleId: "r-dining",
	});

	await userEvent.click(
		dialog().getByRole("button", { name: "Apply to 1 transaction" }),
	);

	expect(mutations).toHaveBeenCalledWith(`${rulesUrl}/apply`, "POST", {
		ruleId: "r-dining",
		includeReconciled: false,
		previewVersion: "v-r-dining",
	});
	await expect
		.element(page.getByRole("status", { name: "Apply result" }))
		.toMatchTextContent("Updated 1 transaction");
	await expect.element(dialog()).not.toBeInTheDocument();
});

it("runs every rule, opts in to reconciled rows, and undoes the batch", async () => {
	const { mutations } = stubRulesApi(
		[dining, other],
		{},
		{
			applyPreview: workedExample,
			apply: () => ({
				batchId: "batch-1",
				updatedCount: 2,
				expiresAt: "2026-03-02T00:00:00.000Z",
			}),
			undo: () => ({ restoredCount: 2 }),
		},
	);
	await renderRulesSettings("owner");

	await userEvent.click(page.getByRole("button", { name: "Run All…" }));
	await expect
		.element(dialog().getByLabelText("Will update"))
		.toHaveTextContent("1");
	await userEvent.click(
		dialog().getByRole("checkbox", { name: /Also update reconciled/ }),
	);
	await expect
		.element(dialog().getByLabelText("Will update"))
		.toHaveTextContent("2");
	await userEvent.click(
		dialog().getByRole("button", { name: "Apply to 2 transactions" }),
	);

	expect(mutations).toHaveBeenCalledWith(`${rulesUrl}/apply-preview`, "POST", {
		ruleId: null,
	});
	expect(mutations).toHaveBeenCalledWith(`${rulesUrl}/apply`, "POST", {
		ruleId: null,
		includeReconciled: true,
		previewVersion: "v-all",
	});
	await expect
		.element(page.getByRole("status", { name: "Apply result" }))
		.toMatchTextContent("Updated 2 transactions");

	await userEvent.click(page.getByRole("button", { name: "Undo" }));

	expect(mutations).toHaveBeenCalledWith(`${rulesUrl}/undo`, "POST", {
		batchId: "batch-1",
	});
	await expect
		.element(page.getByRole("status", { name: "Apply result" }))
		.toMatchTextContent("Restored 2 transactions");
	await expect
		.element(page.getByRole("button", { name: "Undo" }))
		.not.toBeInTheDocument();
});

it("keeps the dialog open with fresh counts when the preview went stale", async () => {
	let previews = 0;
	stubRulesApi(
		[dining],
		{},
		{
			applyPreview: ({ ruleId }) => {
				previews += 1;
				return { ...workedExample({ ruleId }), willUpdate: previews };
			},
			apply: () =>
				Response.json(
					{
						error:
							"Transactions changed since the preview. Review the new counts and apply again.",
					},
					{ status: 409 },
				),
		},
	);
	await renderRulesSettings("editor");

	await userEvent.click(page.getByRole("button", { name: "Run All…" }));
	await userEvent.click(
		dialog().getByRole("button", { name: "Apply to 1 transaction" }),
	);

	await expect
		.element(dialog().getByRole("alert"))
		.toMatchTextContent("changed since the preview");
	await expect
		.element(dialog().getByLabelText("Will update"))
		.toHaveTextContent("2");
	await expect
		.element(page.getByRole("status", { name: "Apply result" }))
		.not.toBeInTheDocument();
});

it("explains when Undo is refused", async () => {
	stubRulesApi(
		[dining],
		{},
		{
			applyPreview: workedExample,
			apply: () => ({
				batchId: "batch-1",
				updatedCount: 1,
				expiresAt: "2026-03-02T00:00:00.000Z",
			}),
			undo: () =>
				Response.json(
					{
						error:
							"Some transactions changed after the apply, so Undo changed nothing.",
					},
					{ status: 409 },
				),
		},
	);
	await renderRulesSettings("editor");

	await userEvent.click(page.getByRole("button", { name: "Run All…" }));
	await userEvent.click(
		dialog().getByRole("button", { name: "Apply to 1 transaction" }),
	);
	await userEvent.click(page.getByRole("button", { name: "Undo" }));

	await expect
		.element(page.getByRole("alert"))
		.toMatchTextContent("Undo changed nothing");
});

it("applies a saved rule from the editor footer", async () => {
	const { mutations } = stubRulesApi(
		[dining],
		{},
		{
			preview: () => ({ total: 3, rows: [] }),
			applyPreview: workedExample,
		},
	);
	await renderRulesSettings("editor", {
		initialEditor: { ruleId: "r-dining" },
	});

	await userEvent.click(page.getByRole("button", { name: "Apply to 3…" }));

	await expect
		.element(dialog().getByLabelText("Will update"))
		.toHaveTextContent("1");
	expect(mutations).toHaveBeenCalledWith(`${rulesUrl}/apply-preview`, "POST", {
		ruleId: "r-dining",
	});
});

it("hides the editor's Apply while the rule has unsaved edits", async () => {
	stubRulesApi([dining], {}, { preview: () => ({ total: 3, rows: [] }) });
	await renderRulesSettings("editor", {
		initialEditor: { ruleId: "r-dining" },
	});
	await expect
		.element(page.getByRole("button", { name: "Apply to 3…" }))
		.toBeInTheDocument();

	await userEvent.fill(page.getByRole("textbox", { name: "Rule name" }), "x");

	await expect
		.element(page.getByRole("button", { name: "Apply to 3…" }))
		.not.toBeInTheDocument();
});

it("gives Viewers no way to apply rules", async () => {
	stubRulesApi([dining]);
	await renderRulesSettings("viewer");

	await expect
		.element(page.getByRole("button", { name: "Chipotle is Dining" }))
		.toBeInTheDocument();
	expect(
		page.getByRole("button", { name: "Run All…" }).elements(),
	).toHaveLength(0);
	expect(
		page.getByRole("button", { name: "Apply Chipotle is Dining" }).elements(),
	).toHaveLength(0);
});
