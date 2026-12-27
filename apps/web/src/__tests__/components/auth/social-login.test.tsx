import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import type { EnabledSocialProviders } from "@/lib/social-providers";
import { Route as LoginRoute } from "@/routes/login";
import { Route as RegisterRoute } from "@/routes/register";

const { getEnabledSocialProviders, fetchStub } = vi.hoisted(() => {
	// better-auth holds on to the `fetch` it finds when its client is created,
	// so the stub has to be in place before the imports below run.
	const realFetch = window.fetch.bind(window);
	const fetchStub = vi.fn<typeof fetch>(realFetch);
	window.fetch = fetchStub;
	return { getEnabledSocialProviders: vi.fn(), fetchStub };
});
vi.mock("@/lib/social-providers-fn", () => ({ getEnabledSocialProviders }));

const rootRoute = createRootRoute({ component: Outlet });
// What the generated route tree does for these two files.
const routeTree = rootRoute.addChildren(
	[
		{ route: LoginRoute, path: "/login" },
		{ route: RegisterRoute, path: "/register" },
	].map(({ route, path }) =>
		route.update({ id: path, path, getParentRoute: () => rootRoute } as never),
	),
);

async function renderPage(
	url: string,
	enabled: Partial<EnabledSocialProviders>,
): Promise<void> {
	getEnabledSocialProviders.mockResolvedValue({
		google: false,
		github: false,
		...enabled,
	});
	const router = createRouter({
		routeTree,
		history: createMemoryHistory({ initialEntries: [url] }),
	});
	await render(<RouterProvider router={router} />);
	await expect.element(page.getByLabelText("Email")).toBeVisible();
}

const googleButton = page.getByRole("button", { name: "Continue with Google" });
const githubButton = page.getByRole("button", { name: "Continue with GitHub" });
const separator = page.getByText("OR", { exact: true });

beforeEach(() => {
	fetchStub.mockClear();
});

describe.each(["/login", "/register"])("social sign-in on %s", (path) => {
	it("offers neither button nor the separator with no provider configured", async () => {
		await renderPage(path, {});

		await expect.element(googleButton).not.toBeInTheDocument();
		await expect.element(githubButton).not.toBeInTheDocument();
		await expect.element(separator).not.toBeInTheDocument();
	});

	it("offers only the configured provider", async () => {
		await renderPage(path, { github: true });

		await expect.element(githubButton).toBeVisible();
		await expect.element(separator).toBeVisible();
		await expect.element(googleButton).not.toBeInTheDocument();
	});

	it("offers both configured providers", async () => {
		await renderPage(path, { google: true, github: true });

		await expect.element(googleButton).toBeVisible();
		await expect.element(githubButton).toBeVisible();
		await expect.element(separator).toBeVisible();
	});

	it("shows the error the server returns", async () => {
		fetchStub.mockResolvedValueOnce(
			Response.json({ message: "Provider not found" }, { status: 404 }),
		);
		await renderPage(`${path}?invite=abc`, { google: true });

		await googleButton.click();

		await expect.element(page.getByText("Provider not found")).toBeVisible();
		const [url, init] = fetchStub.mock.calls[0] ?? [];
		expect(String(url)).toContain("/api/auth/sign-in/social");
		expect(JSON.parse(String(init?.body))).toEqual({
			provider: "google",
			callbackURL: "/invite/abc",
		});
	});

	it("shows a fallback when the error has no message", async () => {
		fetchStub.mockResolvedValueOnce(new Response(null, { status: 500 }));
		await renderPage(path, { github: true });

		await githubButton.click();

		await expect
			.element(page.getByText("GitHub sign-in failed. Please try again."))
			.toBeVisible();
		expect(fetchStub).toHaveBeenCalledOnce();
	});

	it("shows a fallback when the request never completes", async () => {
		fetchStub.mockRejectedValueOnce(new TypeError("Failed to fetch"));
		await renderPage(path, { google: true });

		await googleButton.click();

		await expect
			.element(page.getByText("Google sign-in failed. Please try again."))
			.toBeVisible();
		expect(fetchStub).toHaveBeenCalledOnce();
	});
});

describe.each([
	{
		path: "/login",
		fields: ["Email", "Password"],
		submit: "Sign in",
		fallback: "Login failed. Please try again.",
	},
	{
		path: "/register",
		fields: ["Name", "Email", "Password"],
		submit: "Create account",
		fallback: "Registration failed. Please try again.",
	},
])("email form on $path", ({ path, fields, submit, fallback }) => {
	it("shows a fallback and can be retried when the request never completes", async () => {
		fetchStub.mockRejectedValueOnce(new TypeError("Failed to fetch"));
		await renderPage(path, {});
		for (const field of fields) {
			await page
				.getByLabelText(field)
				.fill(field === "Email" ? "ada@example.com" : "correct-horse");
		}
		const submitButton = page.getByRole("button", { name: submit });

		await submitButton.click();

		await expect.element(page.getByText(fallback)).toBeVisible();
		await expect.element(submitButton).toBeEnabled();
		expect(fetchStub).toHaveBeenCalledOnce();
	});
});
