import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { InviteLinks } from "@/components/settings/invite-links";

const budgetUrl = "/api/budgets/b/invites";

function stubInvites(initial: object[] = []) {
	let pending = initial;
	const writes = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (url === budgetUrl && !init?.method) return Response.json(pending);
			writes(
				url,
				init?.method,
				init?.body ? JSON.parse(String(init.body)) : null,
			);
			if (url === budgetUrl && init?.method === "POST") {
				pending = [
					{
						id: "i1",
						budgetId: "b",
						role: "editor",
						createdByUserId: "ana",
						createdAt: "2026-01-01T00:00:00.000Z",
						expiresAt: "2026-01-15T00:00:00.000Z",
					},
				];
				return Response.json(
					{ invite: { id: "i1" }, token: "tok-123-secret-value" },
					{ status: 201 },
				);
			}
			if (url === `${budgetUrl}/i1` && init?.method === "DELETE") {
				pending = [];
				return Response.json({ ok: true });
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	return writes;
}

function renderInvites() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<InviteLinks budgetId="b" />
		</QueryClientProvider>,
	);
}

afterEach(() => vi.unstubAllGlobals());

it("creates a one-time link for the chosen role and shows it once", async () => {
	const writes = stubInvites();
	await renderInvites();
	await page.getByRole("button", { name: "Create invite link" }).click();
	await expect
		.element(page.getByLabelText("One-time invite link"))
		.toHaveValue(`${window.location.origin}/invite/tok-123-secret-value`);
	expect(writes).toHaveBeenCalledWith(budgetUrl, "POST", { role: "viewer" });
	await expect
		.element(page.getByRole("list", { name: "Pending invite links" }))
		.toBeVisible();
});

it("lists pending links without the secret and revokes one", async () => {
	const writes = stubInvites([
		{
			id: "i1",
			budgetId: "b",
			role: "editor",
			createdByUserId: "ana",
			createdAt: "2026-01-01T00:00:00.000Z",
			expiresAt: "2026-01-15T00:00:00.000Z",
		},
	]);
	await renderInvites();
	const list = page.getByRole("list", { name: "Pending invite links" });
	await expect.element(list).toMatchTextContent(/Editor invite/);
	await page.getByRole("button", { name: /Revoke Editor invite/ }).click();
	await expect
		.element(page.getByRole("list", { name: "Pending invite links" }))
		.not.toBeInTheDocument();
	expect(writes).toHaveBeenCalledWith(`${budgetUrl}/i1`, "DELETE", null);
});
